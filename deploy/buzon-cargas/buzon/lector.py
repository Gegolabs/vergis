"""El ciclo del lector: compuertas en orden, entrega al nodo y disposición del correo.

Orden de compuertas (plan work/462, P5):
  1. bucles y respuestas automáticas  ⇒ `procesados`, sin respuesta
  2. autenticación fail-closed        ⇒ `cuarentena` + operador, sin respuesta
  3. remitente no declarado (lo dice el nodo) ⇒ `cuarentena` + operador, sin respuesta (J-4)
  4. adjuntos .xlsx, revisados en un subproceso aislado ⇒ el lote es el correo
  5. entrega al nodo por `POST /cargar/servicio`

Regla de disposición: el correo se MUEVE (nunca se borra) a su carpeta ANTES de responder. Si el
movimiento falla, se registra en el estado «respondido» antes de responder, y el ciclo siguiente solo
reintenta el movimiento: un `move` que falla no produce una respuesta cada dos minutos.

El lector responde solo el acuse y los rechazos de entrada. El desenlace de la carga lo manda el nodo.
"""

from __future__ import annotations

import logging
import re

from . import compuertas
from .graph import GraphError
from .nodo import NodoDetenido, NodoTransitorio, cabecera_acto
from .xlsx import revisar_aislado

log = logging.getLogger("buzon")

MAX_FALLAS = 5
FIRMA = "\n\n— Carga de archivos por correo (mensaje automático)"
_IMAGEN = re.compile(r"\.(png|jpe?g|gif|bmp|tiff?|webp|emz|wmz|svg)$", re.I)


def _corto(s, n=200) -> str:
    return re.sub(r"[\x00-\x1f\x7f]", " ", str(s or ""))[:n]


class Lector:
    def __init__(self, cfg, graph, nodo, estado, revisar=revisar_aislado):
        self.cfg = cfg
        self.graph = graph
        self.nodo = nodo
        self.estado = estado
        self.revisar = revisar

    # --- avisos y respuestas ---------------------------------------------------------------
    def avisar_operador(self, asunto: str, texto: str) -> None:
        if not self.estado.consumir_tope("operador", self.cfg.tope_avisos_hora):
            log.warning("aviso al operador omitido por tope: %s", asunto)
            return
        try:
            self.graph.enviar(self.cfg.operador, "[buzón de cargas] " + asunto, texto + FIRMA)
        except Exception as e:  # noqa: BLE001 — un aviso que falla no tumba el ciclo
            log.error("no se pudo avisar al operador: %s", e)

    def _responder(self, hilo: dict, para: str, texto: str) -> None:
        if not self.estado.consumir_tope("resp:" + para, self.cfg.tope_respuestas_hora):
            log.warning("respuesta a %s omitida por tope", para)
            return
        try:
            self.graph.responder(para, hilo.get("asunto") or "tu correo", texto + FIRMA,
                                 hilo.get("message_id") or "", hilo.get("references") or "")
        except Exception as e:  # noqa: BLE001 — una respuesta que falla no tumba el ciclo
            log.error("no se pudo responder: %s", e)

    def disponer(self, gid: str, carpeta: str, para=None, texto=None, hilo=None, aviso=None) -> None:
        """Mueve el correo a `carpeta` y, solo después, responde (si corresponde).

        `aviso` = (asunto, texto) para el operador. Sale SOLO cuando el movimiento resultó, y una sola
        vez por correo: si el `move` falla, queda guardado con la disposición y sale cuando el
        reintento del movimiento resulte."""
        responde = para is not None and texto is not None
        try:
            self.graph.mover(gid, self.graph.carpeta(carpeta))
            movido = True
        except GraphError as e:
            log.error("no se pudo mover %s a %s: %s", gid[:16], carpeta, e)
            movido = False
        if movido:
            self.estado.olvidar(gid)
        else:
            # Se registra ANTES de responder: el ciclo siguiente solo reintenta el movimiento.
            self.estado.registrar_disposicion(gid, carpeta, responde, aviso)
        if responde:
            self._responder(hilo or {}, para, texto)
        if movido and aviso:
            self.avisar_operador(*aviso)

    def _cuarentena(self, gid: str, asunto: str, texto: str) -> None:
        self.disponer(gid, self.cfg.carpeta_cuarentena, aviso=(asunto, texto))

    # --- ciclo -----------------------------------------------------------------------------
    def ciclo(self) -> None:
        if self.estado.detenido:
            return
        try:
            ids = self.graph.pendientes()
        except GraphError as e:
            log.error("no se pudo listar la bandeja: %s", e)
            return
        for gid in ids:
            if not self.estado.puede_intentar(gid):
                continue
            try:
                self.procesar(gid)
            except NodoDetenido as e:
                self.detener(str(e))
                return
            except GraphError as e:
                log.error("Graph falló procesando %s: %s", gid[:16], e)
                if e.status in (401, 429):
                    return  # del ciclo entero, no del correo
                self._falla(gid, transitoria=e.status is None or e.status >= 500)
            except Exception:  # noqa: BLE001 — un correo raro no tumba el ciclo ni genera respuesta
                log.exception("error inesperado procesando %s", gid[:16])
                self._falla(gid, transitoria=False)

    def _falla(self, gid: str, transitoria: bool) -> None:
        """Cuenta las fallas consecutivas del mismo correo. Tras MAX_FALLAS:
        - una falla transitoria de Graph (5xx, timeout) aparta el correo con espera creciente, sin
          cuarentena: una caída de Graph no debe mandar la bandeja entera a cuarentena;
        - una falla propia (4xx, error inesperado) lo manda a cuarentena.
        En los dos casos, un correo atascado no tapa la fila."""
        n = self.estado.contar_falla(gid)
        if n < MAX_FALLAS:
            return
        if transitoria:
            self.estado.programar_reintento(gid, self.cfg.reintento_base_s, self.cfg.reintento_max_s)
            return
        try:
            self._cuarentena(gid, "correo en cuarentena", f"Motivo: {n} errores al procesarlo (id {gid[:24]})")
        except Exception:  # noqa: BLE001
            log.exception("no se pudo mandar a cuarentena %s", gid[:16])

    def detener(self, motivo: str) -> None:
        log.error("lector DETENIDO: %s", motivo)
        self.estado.detener(motivo)
        self.avisar_operador(
            "lector detenido",
            f"El lector de buzón se detuvo y no procesará correos hasta que se reanude.\nMotivo: {motivo}\n"
            "La carga por pantalla sigue disponible. Para reanudar: `python -m buzon reanudar` dentro del contenedor.",
        )

    def procesar(self, gid: str) -> None:
        previo = self.estado.disposicion(gid)
        if previo:
            # Ya se decidió (y quizá se respondió): solo se reintenta el movimiento, y el aviso
            # pendiente sale ahora que el movimiento resultó.
            self.graph.mover(gid, self.graph.carpeta(previo["destino"]))
            self.estado.olvidar(gid)
            log.info("movido en reintento: %s → %s", gid[:16], previo["destino"])
            if previo.get("aviso"):
                self.avisar_operador(*previo["aviso"])
            return

        m = self.graph.mensaje(gid)
        cab = m.get("internetMessageHeaders") or []
        resumen = f"Message-ID: {_corto(m.get('internetMessageId'))}\nAsunto: {_corto(m.get('subject'))}"

        # 1 · bucles y respuestas automáticas
        motivo = compuertas.es_bucle(cab, self.cfg.casilla)
        if motivo:
            log.info("archivado sin respuesta (%s): %s", motivo, gid[:16])
            self.disponer(gid, self.cfg.carpeta_procesados)
            return

        # 2 · autenticación fail-closed
        auth = compuertas.autenticar(cab, self.cfg.interno_habilitado, self.cfg.dominios_internos, self.cfg.tenant_id)
        if isinstance(auth, compuertas.Rechazo):
            log.warning("cuarentena (autenticación): %s", auth.motivo)
            self._cuarentena(gid, "correo en cuarentena", f"Motivo: {auth.motivo}\n{resumen}")
            return
        mid = str(m.get("internetMessageId") or "").strip()
        # La forma que el nodo exige para `message_id` (P1): entre ángulos, sin espacios.
        if not re.fullmatch(r"<[^<>\s]{3,996}>", mid):
            self._cuarentena(gid, "correo en cuarentena", f"Motivo: Message-ID ausente o inválido\n{resumen}")
            return
        de = auth.direccion

        # La casilla tiene que figurar en To o Cc: corta el replay de un correo legítimo firmado por
        # DKIM que alguien reenvía a la casilla con otro sobre.
        if not compuertas.casilla_destinataria(cab, self.cfg.casilla):
            self._cuarentena(gid, "correo en cuarentena", f"Motivo: la casilla no figura en To ni Cc\nDe: {de}\n{resumen}")
            return
        hilo = {
            "message_id": mid,
            "asunto": str(m.get("subject") or ""),
            "references": " ".join(compuertas.valores(cab, "references"))[:8000],
        }

        # 4 · adjuntos: el lote es el correo
        planillas, rechazos = self._adjuntos(gid)
        if not rechazos and not planillas:
            rechazos = [("", "el correo no trae planillas .xlsx")]
        if rechazos:
            texto = "No cargamos ningún archivo de tu correo:\n" + "\n".join(
                f"- {_corto(n, 120)}: {mot}" if n else f"- {mot}" for n, mot in rechazos
            )
            # J-4: solo se le contesta a quien el nodo ya reconoció como remitente declarado.
            if self.estado.es_declarado_conocido(de):
                self.disponer(gid, self.cfg.carpeta_cuarentena, de, texto, hilo)
            else:
                self._cuarentena(gid, "adjuntos rechazados (sin respuesta)", f"De: {de}\n{resumen}\n{texto}")
            return

        # 5 · entrega al nodo
        acto = cabecera_acto(mid, de, auth.authentication_results, auth.authas)
        try:
            res = self.nodo.cargar(de, acto, planillas)
        except NodoTransitorio as e:
            n = self.estado.programar_reintento(gid, self.cfg.reintento_base_s, self.cfg.reintento_max_s)
            log.warning("nodo no disponible (%s); reintento %d del mismo acto más tarde", e, n)
            if n == 10:
                self.avisar_operador("carga reintentada 10 veces", f"De: {de}\n{resumen}\nÚltimo error: {e}")
            return

        if res.declarado:
            self.estado.conocer_declarado(de)
        elif res.tipo == "no-declarado":
            self.estado.olvidar_declarado(de)
        nombres = "\n".join(f"- {_corto(n, 120)}" for n, _ in planillas)
        if res.tipo == "ya-procesado":
            self.disponer(gid, self.cfg.carpeta_procesados)
        elif res.tipo in ("cargado", "ya-estaba", "rechazo") and res.declarado:
            if res.tipo == "cargado":
                texto = f"Recibimos {len(planillas)} planilla(s):\n{nombres}\nSe están cargando; el resultado te llegará en otro correo."
                if self.cfg.url_cargar:
                    texto += f"\nPuedes seguirla en {self.cfg.url_cargar}"
            elif res.tipo == "ya-estaba":
                texto = "No volvimos a cargar tu correo:\n" + (res.mensaje or "ese archivo ya estaba cargado.")
            else:
                texto = "No cargamos ningún archivo de tu correo:\n" + res.mensaje
            self.disponer(gid, self.cfg.carpeta_procesados, de, texto, hilo)
        elif res.tipo in ("cargado", "ya-estaba"):
            # El nodo cargó sin decir que la persona es declarada: no se le contesta (J-4).
            self.disponer(gid, self.cfg.carpeta_procesados,
                          aviso=("carga sin remitente declarado (sin respuesta)", f"De: {de}\n{resumen}\nEstado: {res.tipo}"))
        elif res.tipo in ("rechazo", "no-declarado"):
            # J-4: remitente no declarado ⇒ silencio y aviso al operador.
            self._cuarentena(gid, "remitente no declarado (sin respuesta)", f"De: {de}\n{resumen}\nNodo: {_corto(res.mensaje)}")
        else:
            self._cuarentena(gid, "respuesta inesperada del nodo", f"De: {de}\n{resumen}\n{_corto(res.mensaje)}")

    def _adjuntos(self, gid: str):
        planillas, rechazos = [], []
        for a in self.graph.adjuntos(gid):
            nombre = str(a.get("name") or "")
            tipo = str(a.get("contentType") or "").lower()
            if a.get("@odata.type") not in (None, "#microsoft.graph.fileAttachment"):
                rechazos.append((nombre, "adjunto que no es un archivo"))
                continue
            # Las imágenes (firmas) se ignoran: solo cuentan las planillas.
            if tipo.startswith("image/") or _IMAGEN.search(nombre):
                continue
            bajo = nombre.lower()
            if bajo.endswith(".xlsm"):
                rechazos.append((nombre, "contiene macros (.xlsm)"))
                continue
            if not bajo.endswith(".xlsx"):
                rechazos.append((nombre, "solo se aceptan planillas .xlsx"))
                continue
            if int(a.get("size") or 0) > self.cfg.max_adjunto_bytes:
                rechazos.append((nombre, "supera el tamaño máximo"))
                continue
            if len(planillas) >= self.cfg.max_adjuntos:
                rechazos.append((nombre, f"más de {self.cfg.max_adjuntos} planillas en un correo"))
                continue
            try:
                datos = self.graph.adjunto_bytes(gid, a["id"], self.cfg.max_adjunto_bytes)
            except GraphError as e:
                if e.status == 413:
                    rechazos.append((nombre, "supera el tamaño máximo"))
                    continue
                raise
            motivo = self.revisar(datos, self.cfg)
            if motivo:
                rechazos.append((nombre, motivo))
            else:
                planillas.append((nombre, datos))
        return planillas, rechazos
