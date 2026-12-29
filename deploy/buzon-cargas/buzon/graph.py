"""Adaptador de Microsoft Graph: la única vía por la que el lector toca la casilla (J-12). Se
descarta IMAP porque no trae la autenticación que puso el receptor de Microsoft.

Credencial: client credentials (tenant, client id y el secreto leído de su archivo 600). El token de
Graph vive solo en memoria y nunca se escribe en el log.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request


class GraphError(Exception):
    def __init__(self, mensaje: str, status: int | None = None):
        super().__init__(mensaje)
        self.status = status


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
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                datos = json.loads(r.read())
        except urllib.error.HTTPError as e:
            # Sin el cuerpo: puede traer eco de la solicitud.
            raise GraphError(f"token de Graph rechazado ({e.code})", e.code) from None
        except (urllib.error.URLError, OSError) as e:
            raise GraphError(f"token de Graph inalcanzable: {type(e).__name__}") from None
        self._token = datos["access_token"]
        self._vence = self.reloj() + int(datos.get("expires_in", 3600))
        return self._token

    # --- transporte -----------------------------------------------------------------------
    def _url(self, ruta: str, params: dict | None = None) -> str:
        url = f"{self.cfg.graph_url}/users/{self.casilla_q}{ruta}"
        if params:
            url += "?" + urllib.parse.urlencode(params, safe="$,'()", quote_via=urllib.parse.quote)
        return url

    def _pedir(self, metodo: str, ruta: str, params=None, cuerpo=None, crudo=False, max_bytes=None):
        datos = None
        cab = {"Authorization": f"Bearer {self._token_graph()}"}
        if cuerpo is not None:
            datos = json.dumps(cuerpo).encode()
            cab["Content-Type"] = "application/json"
        req = urllib.request.Request(self._url(ruta, params), data=datos, method=metodo, headers=cab)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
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
            raise GraphError(f"Graph {metodo} {ruta.split('?')[0][:60]} → {e.code}", e.code) from None
        except (urllib.error.URLError, OSError) as e:
            raise GraphError(f"Graph inalcanzable: {type(e).__name__}") from None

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
    def pendientes(self, tope: int = 25) -> list:
        r = self._pedir("GET", "/mailFolders/inbox/messages", {
            "$select": "id,receivedDateTime",
            "$orderby": "receivedDateTime asc",
            "$top": str(tope),
        })
        return [m["id"] for m in r.get("value", [])]

    def mensaje(self, mid: str) -> dict:
        return self._pedir("GET", f"/messages/{urllib.parse.quote(mid, safe='')}", {
            "$select": "id,internetMessageId,subject,hasAttachments,internetMessageHeaders",
        })

    def adjuntos(self, mid: str) -> list:
        r = self._pedir("GET", f"/messages/{urllib.parse.quote(mid, safe='')}/attachments", {
            "$select": "id,name,contentType,size,isInline",
        })
        return r.get("value", [])

    def adjunto_bytes(self, mid: str, aid: str, max_bytes: int) -> bytes:
        """Contenido crudo por `/$value`, con tope: nunca por `contentBytes` en base64."""
        ruta = f"/messages/{urllib.parse.quote(mid, safe='')}/attachments/{urllib.parse.quote(aid, safe='')}/$value"
        return self._pedir("GET", ruta, crudo=True, max_bytes=max_bytes)

    # --- escritura ------------------------------------------------------------------------
    def mover(self, mid: str, carpeta_id: str) -> str:
        r = self._pedir("POST", f"/messages/{urllib.parse.quote(mid, safe='')}/move",
                        cuerpo={"destinationId": carpeta_id})
        return r["id"]

    def responder(self, mid: str, para: str, texto: str) -> None:
        """Responde EN EL HILO y SOLO a `para` (la dirección autenticada). Se arma con createReply y
        se reescriben los destinatarios: el reply de Graph seguiría `Reply-To`, y eso no se admite."""
        borrador = self._pedir("POST", f"/messages/{urllib.parse.quote(mid, safe='')}/createReply", cuerpo={})
        bid = urllib.parse.quote(borrador["id"], safe="")
        self._pedir("PATCH", f"/messages/{bid}", cuerpo={
            "toRecipients": [{"emailAddress": {"address": para}}],
            "ccRecipients": [],
            "bccRecipients": [],
            "replyTo": [],
            "body": {"contentType": "Text", "content": texto},
        })
        self._pedir("POST", f"/messages/{bid}/send", cuerpo={})

    def enviar(self, para: str, asunto: str, texto: str) -> None:
        """Correo nuevo (avisos al operador)."""
        self._pedir("POST", "/sendMail", cuerpo={
            "message": {
                "subject": asunto,
                "body": {"contentType": "Text", "content": texto},
                "toRecipients": [{"emailAddress": {"address": para}}],
            },
            "saveToSentItems": True,
        })
