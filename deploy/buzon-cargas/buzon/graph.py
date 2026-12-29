"""Adaptador de Microsoft Graph: la única vía por la que el lector toca la casilla (J-12). Se
descarta IMAP porque no trae la autenticación que puso el receptor de Microsoft.

Credencial: client credentials (tenant, client id y el secreto leído de su archivo 600). El token de
Graph vive solo en memoria y nunca se escribe en el log. Ninguna petición sigue una redirección: un
3xx es un error, porque seguirlo reenviaría `Authorization` a otro destino.

Lo que el lector envía (acuses, rechazos y avisos) sale como MIME por `sendMail`: es la única forma de
Graph de poner `Auto-Submitted` (el JSON solo admite cabeceras `x-…`), y así el hilo
(`In-Reply-To`/`References`) y el único destinatario quedan escritos por el lector, no deducidos.
"""

from __future__ import annotations

import base64
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from email.message import EmailMessage
from email.policy import SMTP

from .nodo import ABRIDOR_SIN_REDIRECCIONES

_CTL = re.compile(r"[\x00-\x1f\x7f]")
MAX_PAGINAS = 20


class GraphError(Exception):
    def __init__(self, mensaje: str, status: int | None = None):
        super().__init__(mensaje)
        self.status = status


# Un Message-ID que se puede escribir tal cual en una cabecera: ASCII imprimible, `<izq@der>`.
_MSGID = re.compile(r"<[\x21-\x3b\x3d\x3f-\x7e]+@[\x21-\x3b\x3d\x3f-\x7e]+>")
MAX_HILO = 900
# Las cabeceras se serializan SIN plegar: un id largo plegado sale como `=?utf-8?q?…?=` y el cliente
# de correo pierde el hilo. El cuerpo se codifica antes, con la política SMTP normal: el codificador
# quoted-printable exige un largo de línea (con 0 revienta).
_SIN_PLEGAR = SMTP.clone(max_line_length=0)


def hilo(in_reply_to: str, references: str) -> tuple:
    """(In-Reply-To, References) listos para escribir, o ("", "") si el id no sirve o no cabe: en ese
    caso el mensaje sale sin hilo. `References` se acota descartando ids ENTEROS desde la izquierda
    (los más viejos), nunca cortando uno a la mitad."""
    irt = (in_reply_to or "").strip()
    if not _MSGID.fullmatch(irt) or len(irt) > MAX_HILO:
        return "", ""
    ids = [i for i in _MSGID.findall(references or "") if i != irt] + [irt]
    while len(" ".join(ids)) > MAX_HILO:
        ids.pop(0)
    return irt, " ".join(ids)


def mime(remitente: str, para: str, asunto: str, texto: str, in_reply_to: str = "", references: str = "") -> bytes:
    """Un correo de texto con las marcas de mensaje automático. El asunto se normaliza (sin saltos
    ni controles): una cabecera jamás se arma con un salto de línea venido del correo entrante."""
    m = EmailMessage(policy=SMTP)
    m["From"] = remitente
    m["To"] = para
    m["Subject"] = " ".join(_CTL.sub(" ", asunto).split())[:200]
    irt, refs = hilo(in_reply_to, references)
    m["Auto-Submitted"] = "auto-replied" if irt else "auto-generated"
    m["X-Auto-Response-Suppress"] = "All"
    if irt:
        m["In-Reply-To"] = irt
        m["References"] = refs
    m.set_content(texto)
    return m.as_bytes(policy=_SIN_PLEGAR)


class Graph:
    def __init__(self, cfg, leer_secreto, reloj=time.time, timeout: int = 60):
        self.cfg = cfg
        self._leer_secreto = leer_secreto
        self.reloj = reloj
        self.timeout = timeout
        self._token = None
        self._vence = 0.0
        self._carpetas = {}
        self.casilla_q = urllib.parse.quote(cfg.casilla, safe="@")

    # --- credencial -----------------------------------------------------------------------
    def _token_graph(self) -> str:
        if self._token and self.reloj() < self._vence - 120:
            return self._token
        url = f"{self.cfg.login_url}/{urllib.parse.quote(self.cfg.tenant_id)}/oauth2/v2.0/token"
        cuerpo = urllib.parse.urlencode({
            "grant_type": "client_credentials",
            "client_id": self.cfg.client_id,
            "client_secret": self._leer_secreto(),
            "scope": "https://graph.microsoft.com/.default",
        }).encode()
        req = urllib.request.Request(url, data=cuerpo, method="POST",
                                     headers={"Content-Type": "application/x-www-form-urlencoded"})
        try:
            with ABRIDOR_SIN_REDIRECCIONES.open(req, timeout=self.timeout) as r:
                datos = json.loads(r.read())
            token = datos["access_token"]
            vence = int(datos.get("expires_in", 3600))
            if not isinstance(token, str) or not token or _CTL.search(token):
                raise ValueError("token con forma inválida")
        except urllib.error.HTTPError as e:
            # Sin el cuerpo: puede traer eco de la solicitud.
            raise GraphError(f"token de Graph rechazado ({e.code})", e.code) from None
        except (urllib.error.URLError, OSError) as e:
            raise GraphError(f"token de Graph inalcanzable: {type(e).__name__}") from None
        except (ValueError, KeyError, TypeError) as e:
            raise GraphError(f"token de Graph con respuesta inesperada: {type(e).__name__}") from None
        self._token = token
        self._vence = self.reloj() + vence
        return self._token

    # --- transporte -----------------------------------------------------------------------
    def _url(self, ruta: str, params: dict | None = None) -> str:
        url = f"{self.cfg.graph_url}/users/{self.casilla_q}{ruta}"
        if params:
            url += "?" + urllib.parse.urlencode(params, safe="$,'()", quote_via=urllib.parse.quote)
        return url

    def _pedir(self, metodo: str, ruta: str, params=None, cuerpo=None, crudo=False, max_bytes=None,
               url=None, datos=None, tipo=None):
        cab = {"Authorization": f"Bearer {self._token_graph()}"}
        if cuerpo is not None:
            datos = json.dumps(cuerpo).encode()
            tipo = "application/json"
        if tipo:
            cab["Content-Type"] = tipo
        destino = url or self._url(ruta, params)
        req = urllib.request.Request(destino, data=datos, method=metodo, headers=cab)
        try:
            with ABRIDOR_SIN_REDIRECCIONES.open(req, timeout=self.timeout) as r:
                if crudo:
                    leido = r.read(max_bytes + 1) if max_bytes is not None else r.read()
                    if max_bytes is not None and len(leido) > max_bytes:
                        raise GraphError("adjunto mayor que el tope", 413)
                    return leido
                contenido = r.read()
                return json.loads(contenido) if contenido else {}
        except urllib.error.HTTPError as e:
            if e.code == 401:
                self._token = None
            raise GraphError(f"Graph {metodo} {(ruta or '').split('?')[0][:60]} → {e.code}", e.code) from None
        except (urllib.error.URLError, OSError) as e:
            raise GraphError(f"Graph inalcanzable: {type(e).__name__}") from None
        except ValueError:
            raise GraphError(f"Graph {metodo} devolvió un cuerpo ilegible") from None

    def _paginas(self, ruta: str, params: dict) -> list:
        """Sigue `@odata.nextLink`, solo dentro de la misma base de Graph (el token no sale de ahí)."""
        valores, url = [], None
        for _ in range(MAX_PAGINAS):
            r = self._pedir("GET", ruta, params, url=url)
            valores.extend(r.get("value", []))
            siguiente = r.get("@odata.nextLink")
            if not siguiente:
                return valores
            if not isinstance(siguiente, str) or not siguiente.startswith(self.cfg.graph_url + "/"):
                raise GraphError("@odata.nextLink fuera de la base de Graph")
            url = siguiente
        return valores

    # --- carpetas -------------------------------------------------------------------------
    def carpeta(self, nombre: str) -> str:
        """Id de la subcarpeta `nombre` de la bandeja de entrada; la crea si no existe."""
        if nombre in self._carpetas:
            return self._carpetas[nombre]
        filtro = "displayName eq '" + nombre.replace("'", "''") + "'"
        r = self._pedir("GET", "/mailFolders/inbox/childFolders", {"$filter": filtro, "$select": "id,displayName"})
        hallados = [c for c in r.get("value", []) if c.get("displayName") == nombre]
        if hallados:
            cid = hallados[0]["id"]
        else:
            cid = self._pedir("POST", "/mailFolders/inbox/childFolders", cuerpo={"displayName": nombre})["id"]
        self._carpetas[nombre] = cid
        return cid

    # --- lectura --------------------------------------------------------------------------
    def pendientes(self, por_pagina: int = 50) -> list:
        """Toda la bandeja (paginada, hasta MAX_PAGINAS): unos correos atascados no tapan los nuevos."""
        return [m["id"] for m in self._paginas("/mailFolders/inbox/messages", {
            "$select": "id,receivedDateTime",
            "$orderby": "receivedDateTime asc",
            "$top": str(por_pagina),
        })]

    def mensaje(self, mid: str) -> dict:
        return self._pedir("GET", f"/messages/{urllib.parse.quote(mid, safe='')}", {
            "$select": "id,internetMessageId,subject,hasAttachments,internetMessageHeaders",
        })

    def adjuntos(self, mid: str) -> list:
        return self._paginas(f"/messages/{urllib.parse.quote(mid, safe='')}/attachments", {
            "$select": "id,name,contentType,size,isInline",
        })

    def adjunto_bytes(self, mid: str, aid: str, max_bytes: int) -> bytes:
        """Contenido crudo por `/$value`, con tope: nunca por `contentBytes` en base64."""
        ruta = f"/messages/{urllib.parse.quote(mid, safe='')}/attachments/{urllib.parse.quote(aid, safe='')}/$value"
        return self._pedir("GET", ruta, crudo=True, max_bytes=max_bytes)

    # --- escritura ------------------------------------------------------------------------
    def mover(self, mid: str, carpeta_id: str) -> str:
        r = self._pedir("POST", f"/messages/{urllib.parse.quote(mid, safe='')}/move",
                        cuerpo={"destinationId": carpeta_id})
        return r["id"]

    def _enviar_mime(self, crudo: bytes) -> None:
        self._pedir("POST", "/sendMail", datos=base64.b64encode(crudo), tipo="text/plain")

    def responder(self, para: str, asunto: str, texto: str, in_reply_to: str, references: str = "") -> None:
        """Responde EN EL HILO y SOLO a `para` (la dirección autenticada), jamás a `Reply-To`."""
        if not asunto.lower().startswith("re:"):
            asunto = "Re: " + asunto
        self._enviar_mime(mime(self.cfg.casilla, para, asunto, texto, in_reply_to, references))

    def enviar(self, para: str, asunto: str, texto: str) -> None:
        """Correo nuevo (avisos al operador)."""
        self._enviar_mime(mime(self.cfg.casilla, para, asunto, texto))
