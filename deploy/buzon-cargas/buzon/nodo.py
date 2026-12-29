"""Cliente HTTP del nodo Vergis. TODO el contrato con el nodo (P1 del plan work/462) vive en este
módulo, para ajustarlo en un solo lugar cuando las rutas del nodo queden fijadas.

El lector apunta SIEMPRE al conmutador de anillos (`caddy:8079`, el anillo activo), nunca a un anillo
fijo. Una request con `Authorization: Bearer vgs_…` la desvía el borde a la ruta de servicio.

Contrato con el nodo (P1, `server/cargar-servicio.ts`, PR #102):

- `POST /servicio/renovar` con `Authorization: Bearer <credencial de renovación vgs_…>`.
  200 ⇒ `{identidad, token, token_id, vence, renovacion, renovacion_id, renovacion_vence}`. La
  credencial usada queda invalidada: la nueva se escribe en su archivo ANTES de usar el token.
  409 `{error: 'standby'}` ⇒ reintentar luego. 401 `{error: 'credencial-rechazada', motivo}` ⇒ el
  lector se detiene. 404 ⇒ nodo sin la ruta: el lector se detiene.
- `POST /cargar/servicio`, multipart con un campo `file` por adjunto, `Authorization: Bearer <token>`,
  `X-Vergis-A-Nombre-De: <dirección>` y `X-Vergis-Acto`: JSON estricto con exactamente
  `message_id` (`<id@dominio>`, con ángulos), `de` (igual a `X-Vergis-A-Nombre-De`),
  `authentication_results` y `authas`. Toda respuesta de la ruta es JSON con `estado`, `archivos[]`,
  `acto_ref`, `remitente_declarado` y `mensaje` (el texto para la persona):
    - 200 `cargado` | `ya-estaba` | `ya-procesado`; un 200 sin `estado` conocido es un error propio;
    - 400 `cabecera-invalida`, `cuerpo-invalido` o `sin-adjuntos` ⇒ defecto del lector: cuarentena,
      operador y silencio. Los demás 400 traen `remitente_declarado: true` ⇒ rechazo que se contesta;
    - 403 `remitente-no-declarado` (`remitente_declarado: false`) ⇒ silencio (J-4);
    - 403 `no-autorizado` (`remitente_declarado: true`, `mensaje`) ⇒ rechazo que se contesta;
    - 403 que no es el JSON de la ruta (HTML de otra capa) ⇒ falla: el lector se detiene;
    - 413 ⇒ el cuerpo pasa de 60 MB;
    - 409 `standby` | `acto-en-curso`, todo 5xx (503 `carga-deshabilitada` | `registro-no-disponible`),
      3xx o corte ⇒ reintentar el mismo acto más tarde. Un 3xx jamás se sigue: reenviaría el token;
    - 401 (texto plano del despachador de tokens) ⇒ renovar una vez y repetir, sin parsearlo;
    - 404 ⇒ el nodo volvió a una versión sin la ruta: el lector se detiene.
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field

from .estado import escribir_atomico

_CTL = re.compile(r"[\x00-\x1f\x7f]")


class _SinRedirecciones(urllib.request.HTTPRedirectHandler):
    """Un 3xx no se sigue: se devuelve tal cual como HTTPError. Seguirlo reenviaría `Authorization`
    (el token de servicio o el de Graph) a otro destino."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


ABRIDOR_SIN_REDIRECCIONES = urllib.request.build_opener(_SinRedirecciones)


class NodoDetenido(Exception):
    """El lector debe detenerse (404 de la ruta, credencial muerta)."""


class NodoTransitorio(Exception):
    """Reintentar el mismo acto más tarde (409, 503, corte)."""


@dataclass
class Resultado:
    tipo: str  # cargado | ya-procesado | ya-estaba | rechazo | no-declarado | error-propio
    mensaje: str = ""
    declarado: bool = False
    archivos: list = field(default_factory=list)


def _sin_ctl(s: str) -> str:
    return _CTL.sub(" ", s)


def cabecera_acto(message_id: str, direccion: str, ar: str, authas: str) -> str:
    mid = _sin_ctl(message_id).strip()
    if not (mid.startswith("<") and mid.endswith(">")):
        mid = f"<{mid.strip('<>')}>"
    return json.dumps({
        "message_id": mid,
        "de": direccion,
        "authentication_results": _sin_ctl(ar),
        "authas": _sin_ctl(authas),
    }, ensure_ascii=True, separators=(",", ":"))


def multipart(archivos: list) -> tuple:
    frontera = "----vergis-buzon-" + uuid.uuid4().hex
    partes = []
    for nombre, datos in archivos:
        seguro = _sin_ctl(nombre).replace('"', "'").replace("\\", "_")
        partes.append(
            f"--{frontera}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{seguro}\"\r\n"
            f"Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n".encode()
            + datos + b"\r\n"
        )
    cuerpo = b"".join(partes) + f"--{frontera}--\r\n".encode()
    return cuerpo, f"multipart/form-data; boundary={frontera}"


def interpretar(status: int, cuerpo: bytes) -> Resultado:
    """Traduce la respuesta de `POST /cargar/servicio` a lo que el lector hace. Levanta
    NodoTransitorio / NodoDetenido en los casos que no producen un desenlace del correo.
    El 401 (texto plano del despachador de tokens) no llega aquí: lo maneja `Nodo.cargar`."""
    if status == 409 or status >= 500 or 300 <= status < 400:
        # 409 `standby` | `acto-en-curso`; todo 5xx (503 `carga-deshabilitada` |
        # `registro-no-disponible`, 500 de un nodo que tropezó); 3xx jamás se sigue.
        raise NodoTransitorio(f"nodo {status}")
    if status == 404:
        raise NodoDetenido("POST /cargar/servicio → 404: el nodo no tiene la ruta")
    try:
        d = json.loads(cuerpo or b"")
    except ValueError:
        d = None
    if not isinstance(d, dict) or not isinstance(d.get("estado"), str):
        if status == 403:
            # Un 403 que no es el JSON de la ruta (HTML de otra capa): no es silencio, es una falla.
            raise NodoDetenido("POST /cargar/servicio → 403 sin el JSON de la ruta")
        return Resultado("error-propio", f"respuesta del nodo sin JSON de la ruta ({status})")
    estado = d["estado"]
    error = str(d.get("error") or "")
    mensaje = str(d.get("mensaje") or "")[:4000]
    declarado = d.get("remitente_declarado") is True
    archivos = d.get("archivos") if isinstance(d.get("archivos"), list) else []
    if status == 200:
        # Un 200 sin `estado` explícito y conocido NO es «cargado»: cuarentena y operador.
        if estado not in ("cargado", "ya-procesado", "ya-estaba"):
            return Resultado("error-propio", f"200 con un estado desconocido: {estado[:40]}")
        # «ya-procesado» nunca enseña que alguien es declarado: puede repetir un acto ajeno.
        return Resultado(estado, mensaje, declarado and estado != "ya-procesado", archivos)
    if error in ("cabecera-invalida", "cuerpo-invalido", "sin-adjuntos"):
        # El defecto es del lector, no de la persona: silencio, cuarentena y operador.
        return Resultado("error-propio", f"el nodo rechazó la petición ({error}): {str(d.get('detalle') or '')[:300]}")
    if status == 403 and (error == "remitente-no-declarado" or d.get("motivo") == "remitente-no-declarado"):
        return Resultado("no-declarado", "", False)
    if status in (400, 403, 413):
        if not mensaje and status == 413:
            mensaje = "el correo supera el tamaño máximo de una carga."
        return Resultado("rechazo", mensaje or str(d.get("detalle") or f"el nodo rechazó la carga ({status})")[:2000], declarado)
    return Resultado("error-propio", f"respuesta inesperada del nodo: {status}")


class Nodo:
    def __init__(self, cfg, reloj=time.time, timeout: int = 300):
        self.cfg = cfg
        self.reloj = reloj
        self.timeout = timeout
        self._token = None
        self._vence = 0.0

    def _post(self, ruta: str, cabeceras: dict, cuerpo: bytes):
        req = urllib.request.Request(self.cfg.nodo_url + ruta, data=cuerpo, method="POST", headers=cabeceras)
        try:
            with ABRIDOR_SIN_REDIRECCIONES.open(req, timeout=self.timeout) as r:
                return r.status, r.read(1024 * 1024)
        except urllib.error.HTTPError as e:
            return e.code, e.read(1024 * 1024)
        except (urllib.error.URLError, OSError) as e:
            raise NodoTransitorio(f"nodo inalcanzable: {type(e).__name__}") from None

    # --- credencial de servicio ------------------------------------------------------------
    def _leer_renovacion(self) -> str:
        try:
            with open(self.cfg.renovacion_archivo, "r", encoding="ascii") as f:
                cred = f.read().strip()
        except (FileNotFoundError, PermissionError, UnicodeDecodeError) as e:
            raise NodoDetenido(f"credencial de renovación ilegible: {type(e).__name__}") from None
        if not cred.startswith("vgs_") or _CTL.search(cred):
            raise NodoDetenido("credencial de renovación con forma inválida")
        return cred

    def renovar(self) -> None:
        """Rota la credencial: un token nuevo (≤ 24 h) y una credencial de renovación nueva, que se
        escribe atómicamente en su archivo 600 antes de usar el token."""
        cred = self._leer_renovacion()
        status, cuerpo = self._post("/servicio/renovar", {"Authorization": f"Bearer {cred}", "Content-Length": "0"}, b"")
        if status == 409 or status >= 500 or 300 <= status < 400:
            raise NodoTransitorio(f"renovación {status}")
        if status != 200:
            motivo = ""
            try:
                d = json.loads(cuerpo)
                if isinstance(d, dict):
                    motivo = _sin_ctl(f" ({d.get('error') or ''}: {d.get('motivo') or ''})")[:200]
            except ValueError:
                pass
            raise NodoDetenido(f"POST /servicio/renovar → {status}{motivo}")
        try:
            d = json.loads(cuerpo)
            token, nueva = str(d["token"]), str(d["renovacion"])
        except (ValueError, KeyError, TypeError):
            raise NodoDetenido("renovación con respuesta ilegible") from None
        if not token.startswith("vgs_") or not nueva.startswith("vgs_") or _CTL.search(token + nueva):
            raise NodoDetenido("renovación con credenciales de forma inválida")
        escribir_atomico(self.cfg.renovacion_archivo, (nueva + "\n").encode("ascii"))
        self._token = token
        self._vence = self.reloj() + _segundos_hasta(d.get("vence"), self.reloj(), 3600)

    def _token_vigente(self) -> str:
        if not self._token or self.reloj() > self._vence - 600:
            self.renovar()
        return self._token

    # --- carga ------------------------------------------------------------------------------
    def cargar(self, direccion: str, acto: str, archivos: list) -> Resultado:
        cuerpo, ctype = multipart(archivos)
        for intento in (1, 2):
            cab = {
                "Authorization": f"Bearer {self._token_vigente()}",
                "Content-Type": ctype,
                "X-Vergis-A-Nombre-De": direccion,
                "X-Vergis-Acto": acto,
            }
            status, resp = self._post("/cargar/servicio", cab, cuerpo)
            if status == 401 and intento == 1:
                self._token = None
                continue
            if status == 401:
                # El 401 del despachador de tokens es texto plano: no se parsea.
                raise NodoDetenido("POST /cargar/servicio → 401 con un token recién renovado")
            return interpretar(status, resp)
        raise NodoDetenido("inalcanzable")  # pragma: no cover


def _segundos_hasta(iso, ahora: float, defecto: int) -> float:
    if not iso:
        return defecto
    from datetime import datetime

    try:
        t = datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return defecto
    return max(0.0, t - ahora)


def leer_archivo_secreto(ruta: str) -> str:
    with open(ruta, "r", encoding="utf-8") as f:
        valor = f.read().strip()
    if not valor:
        raise ValueError("archivo de secreto vacío")
    return valor


def modo_archivo(ruta: str) -> int:
    return os.stat(ruta).st_mode & 0o777
