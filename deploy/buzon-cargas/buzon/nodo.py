"""Cliente HTTP del nodo Vergis. TODO el contrato con el nodo (P1 del plan work/462) vive en este
módulo, para ajustarlo en un solo lugar cuando las rutas del nodo queden fijadas.

El lector apunta SIEMPRE al conmutador de anillos (`caddy:8079`, el anillo activo), nunca a un anillo
fijo. Una request con `Authorization: Bearer vgs_…` la desvía el borde a la ruta de servicio.

Contrato supuesto (P1, construido en paralelo; los supuestos están marcados SUPUESTO):

- `POST /servicio/renovar` con `Authorization: Bearer <credencial de renovación vgs_…>`.
  200 ⇒ JSON `{"token": "vgs_…", "vence": "<ISO-8601>", "renovacion": "vgs_…"}` (SUPUESTO: nombres
  de campo). La credencial usada queda invalidada: la nueva se escribe en su archivo ANTES de usar
  el token. 409 ⇒ nodo en espera (se reintenta luego). 401/403 ⇒ credencial muerta o reusada (el
  lector se detiene). 404 ⇒ el nodo no tiene la ruta (el lector se detiene).
- `POST /cargar/servicio`, multipart con un campo `file` por adjunto (el mismo nombre de campo que la
  pantalla, SUPUESTO), con `Authorization: Bearer <token>`, `X-Vergis-A-Nombre-De: <dirección>` y
  `X-Vergis-Acto: <JSON compacto>` con `message_id`, `de`, `authentication_results` y `authas`
  (SUPUESTO: el plan pide esos datos, no fija la forma). Respuestas (SUPUESTO: forma del cuerpo):
    - 200 `{"estado": "cargado" | "ya-procesado" | "ya-estaba", "archivos": [...], "mensaje": "…"}`;
    - 403 `{"motivo": "remitente-no-declarado"}` ⇒ silencio (J-4);
    - 400/403/413/422 con `"remitente_declarado": true` y `"mensaje"` ⇒ rechazo de entrada que el
      lector le contesta al remitente; sin `remitente_declarado: true`, silencio + operador;
    - 409 / 503 / 502 / 504 / corte ⇒ reintentar el mismo acto más tarde;
    - 401 ⇒ token vencido: renovar una vez y repetir;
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
    return json.dumps({
        "message_id": _sin_ctl(message_id),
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
    NodoTransitorio / NodoDetenido en los casos que no producen un desenlace del correo."""
    try:
        d = json.loads(cuerpo or b"{}")
        if not isinstance(d, dict):
            d = {}
    except ValueError:
        d = {}
    mensaje = str(d.get("mensaje") or d.get("error") or "")[:2000]
    if status in (409, 502, 503, 504):
        raise NodoTransitorio(f"nodo {status}")
    if status == 404:
        raise NodoDetenido("POST /cargar/servicio → 404: el nodo no tiene la ruta")
    if status == 200:
        estado = str(d.get("estado") or "cargado")
        if estado not in ("cargado", "ya-procesado", "ya-estaba"):
            return Resultado("error-propio", f"estado desconocido del nodo: {estado[:40]}")
        return Resultado(estado, mensaje, True, list(d.get("archivos") or []))
    if status == 403 and d.get("motivo") == "remitente-no-declarado":
        return Resultado("no-declarado", mensaje, False)
    if status in (400, 403, 413, 415, 422):
        return Resultado("rechazo", mensaje or f"el nodo rechazó la carga ({status})", d.get("remitente_declarado") is True)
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
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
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
        if status in (409, 502, 503, 504):
            raise NodoTransitorio(f"renovación {status}")
        if status != 200:
            raise NodoDetenido(f"POST /servicio/renovar → {status}")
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
