"""Apoyo de las pruebas: planillas de prueba, un Graph simulado y un nodo simulado, ambos HTTP
reales en 127.0.0.1 (el adaptador Graph y el cliente del nodo se prueban con su transporte)."""

from __future__ import annotations

import base64
import email
import email.policy
import email.utils
import io
import json
import os
import struct
import tempfile
import threading
import urllib.parse
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from buzon.config import Config

CT_OK = (
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    "</Types>"
)
CT_MACROS = CT_OK.replace(
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
    "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
)
CT_DOCX = CT_OK.replace("spreadsheetml.sheet.main+xml", "wordprocessingml.document.main+xml")


def xlsx(extra: dict | None = None, ct: str = CT_OK, workbook: bool = True) -> bytes:
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", ct)
        if workbook:
            z.writestr("xl/workbook.xml", "<workbook/>")
        z.writestr("xl/worksheets/sheet1.xml", "<worksheet><sheetData><row r=\"1\"/></sheetData></worksheet>")
        for nombre, contenido in (extra or {}).items():
            z.writestr(nombre, contenido)
    return b.getvalue()


def bomba(bytes_inflados: int) -> bytes:
    # Espacios y no NUL: una parte XML con NUL se rechaza por eso antes de medir la razón.
    return xlsx({"xl/worksheets/sheet2.xml": b" " * bytes_inflados})


def falsear_tamano(datos: bytes, entrada: str, nuevo: int) -> bytes:
    """Reescribe el tamaño descomprimido declarado de `entrada` (cabecera local y directorio central)
    sin tocar los datos: un ZIP que miente sobre su tamaño."""
    zf = zipfile.ZipFile(io.BytesIO(datos))
    info = zf.getinfo(entrada)
    d = bytearray(datos)
    off = info.header_offset
    struct.pack_into("<I", d, off + 22, nuevo)
    # Directorio central: se busca la firma de la entrada por su nombre.
    firma = b"PK\x01\x02"
    i = d.find(firma)
    while i >= 0:
        largo = struct.unpack_from("<H", d, i + 28)[0]
        nombre = bytes(d[i + 46:i + 46 + largo]).decode()
        if nombre == entrada:
            struct.pack_into("<I", d, i + 24, nuevo)
            break
        i = d.find(firma, i + 4)
    return bytes(d)


def cabeceras(**kw) -> list:
    """Cabeceras de un correo externo legítimo; `kw` reemplaza o agrega (valor lista = repetida)."""
    base = {
        "From": "Ana Pérez <Ana.Perez@Ejemplo.cl>",
        "To": "cargas@cliente.example",
        "Subject": "planilla",
        "Message-ID": "<abc123@ejemplo.cl>",
        # La forma medida el 29-12 en la casilla real (con dominios de ejemplo): una sola AR, del
        # receptor de Microsoft, y AuthAs: Anonymous.
        "Authentication-Results": "mx.microsoft.com 1; spf=pass (sender IP is 1.2.3.4) smtp.mailfrom=ejemplo.cl; "
                                  "dkim=pass (signature was verified) header.d=ejemplo.cl;dmarc=pass action=none "
                                  "header.from=ejemplo.cl;compauth=pass reason=100",
        "X-MS-Exchange-Organization-AuthAs": "Anonymous",
    }
    for k, v in kw.items():
        k = k.replace("_", "-")
        if v is None:
            base.pop(k, None)
        else:
            base[k] = v
    out = []
    for k, v in base.items():
        for x in (v if isinstance(v, list) else [v]):
            out.append({"name": k, "value": x})
    return out


def ar(cuerpo: str, authserv: str = "mx.microsoft.com 1") -> str:
    return f"{authserv}; {cuerpo}"


class Reloj:
    def __init__(self, t: float = 1_800_000_000.0):
        self.t = t

    def __call__(self) -> float:
        return self.t


def config(tmp: str, graph_url: str = "http://127.0.0.1:9/v1.0", login_url: str = "http://127.0.0.1:9/login",
           nodo_url: str = "http://127.0.0.1:9", **kw) -> Config:
    secreto = os.path.join(tmp, "graph.secret")
    with open(secreto, "w") as f:
        f.write("secreto-de-prueba\n")
    os.chmod(secreto, 0o600)
    estado = os.path.join(tmp, "estado")
    os.makedirs(estado, mode=0o700, exist_ok=True)
    ren = os.path.join(estado, "renovacion")
    with open(ren, "w") as f:
        f.write("vgs_ren_0\n")
    os.chmod(ren, 0o600)
    cfg = Config(
        tenant_id="tenant-x", client_id="cliente-x", casilla="cargas@cliente.example",
        secreto_archivo=secreto, estado_dir=estado, nodo_url=nodo_url, operador="operador@ejemplo.cl",
        graph_url=graph_url, login_url=login_url, permitir_sin_aislar=os.geteuid() != 0,
    )
    for k, v in kw.items():
        setattr(cfg, k, v)
    return cfg


# ------------------------------------------------------------------------------------------------
# Servidor HTTP genérico
# ------------------------------------------------------------------------------------------------

class _Servidor:
    def __init__(self):
        dueno = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _manejar(self):
                largo = int(self.headers.get("Content-Length") or 0)
                cuerpo = self.rfile.read(largo) if largo else b""
                status, cab, resp = dueno.manejar(self.command, self.path, self.headers, cuerpo)
                self.send_response(status)
                for k, v in cab.items():
                    self.send_header(k, v)
                self.send_header("Content-Length", str(len(resp)))
                self.end_headers()
                self.wfile.write(resp)

            do_GET = do_POST = do_PATCH = _manejar

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.puerto = self.httpd.server_address[1]
        self.hilo = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.hilo.start()

    def cerrar(self):
        self.httpd.shutdown()
        self.httpd.server_close()


def _json(status, obj):
    return status, {"Content-Type": "application/json"}, json.dumps(obj).encode()


# ------------------------------------------------------------------------------------------------
# Graph simulado
# ------------------------------------------------------------------------------------------------

class GraphSimulado(_Servidor):
    """Una casilla con bandeja de entrada y subcarpetas. Registra cada acto en `eventos`, en orden."""

    def __init__(self, casilla="cargas@cliente.example"):
        self.casilla = casilla
        self.mensajes = {}
        self.bandeja = []
        self.carpetas = {}
        self.en_carpeta = {}
        self.eventos = []
        self.rutas = []
        self.falla_mover = False
        self.por_pagina = 1000
        self.redirigir = False
        self.falla_get = set()
        self.next_ajeno = False
        self.borradores = {}
        self.enviados = []
        self.avisos = []
        self._n = 0
        self.token = "token-graph-simulado"
        super().__init__()

    @property
    def graph_url(self):
        return f"http://127.0.0.1:{self.puerto}/v1.0"

    @property
    def login_url(self):
        return f"http://127.0.0.1:{self.puerto}/login"

    def agregar(self, gid, headers, adjuntos=(), imid="<abc123@ejemplo.cl>", asunto="planilla"):
        self.mensajes[gid] = {"id": gid, "internetMessageId": imid, "subject": asunto,
                              "internetMessageHeaders": headers, "adjuntos": list(adjuntos)}
        self.bandeja.append(gid)

    def manejar(self, metodo, ruta, cab, cuerpo):
        self.rutas.append((metodo, ruta))
        u = urllib.parse.urlparse(ruta)
        p = urllib.parse.unquote(u.path)
        q = urllib.parse.parse_qs(u.query)
        if p.startswith("/login/") and p.endswith("/oauth2/v2.0/token"):
            form = urllib.parse.parse_qs(cuerpo.decode())
            if form.get("client_secret") != ["secreto-de-prueba"] or form.get("grant_type") != ["client_credentials"]:
                return _json(401, {"error": "invalid_client"})
            return _json(200, {"access_token": self.token, "expires_in": 3600})
        if cab.get("Authorization") != f"Bearer {self.token}":
            return _json(401, {"error": "sin token"})
        if self.redirigir:
            return 302, {"Location": f"http://127.0.0.1:{self.puerto}/otra"}, b""
        pref = f"/v1.0/users/{self.casilla}"
        if not p.startswith(pref):
            return _json(403, {"error": "otra casilla"})
        p = p[len(pref):]
        if p == "/mailFolders/inbox/childFolders" and metodo == "GET":
            nombre = q["$filter"][0].split("'")[1]
            return _json(200, {"value": [{"id": cid, "displayName": n} for n, cid in self.carpetas.items() if n == nombre]})
        if p == "/mailFolders/inbox/childFolders" and metodo == "POST":
            nombre = json.loads(cuerpo)["displayName"]
            self.carpetas[nombre] = "carpeta-" + nombre
            return _json(201, {"id": self.carpetas[nombre], "displayName": nombre})
        if p == "/mailFolders/inbox/messages":
            desde = int(q.get("$skip", ["0"])[0])
            pagina = self.bandeja[desde:desde + self.por_pagina]
            r = {"value": [{"id": g} for g in pagina]}
            if desde + self.por_pagina < len(self.bandeja):
                base = "http://127.0.0.1:1/v1.0" if self.next_ajeno else self.graph_url
                r["@odata.nextLink"] = f"{base}/users/{self.casilla}/mailFolders/inbox/messages?$skip={desde + self.por_pagina}"
            return _json(200, r)
        if p == "/sendMail":
            # Lo que el lector envía va en MIME (base64), como Graph lo admite con text/plain.
            assert (cab.get("Content-Type") or "").startswith("text/plain"), "sendMail sin MIME"
            m = email.message_from_bytes(base64.b64decode(cuerpo), policy=email.policy.default)
            env = {"to": [a.lower() for _, a in email.utils.getaddresses(m.get_all("To", []))],
                   "texto": m.get_content(), "mime": m}
            if m["In-Reply-To"]:
                self.enviados.append(env)
                self.eventos.append(("responder", m["In-Reply-To"], env["to"]))
            else:
                self.avisos.append(env)
                self.eventos.append(("aviso", env["to"][0]))
            return 202, {}, b""
        partes = p.split("/")  # ['', 'messages', id, ...]
        if len(partes) >= 3 and partes[1] == "messages":
            gid = partes[2]
            resto = partes[3:]
            if not resto and metodo == "GET":
                if gid in self.falla_get:
                    return _json(503, {"error": "Graph caído para este correo"})
                m = self.mensajes.get(gid)
                if not m:
                    return _json(404, {})
                return _json(200, {k: v for k, v in m.items() if k != "adjuntos"})
            if not resto and metodo == "PATCH":
                self.borradores[gid].update(json.loads(cuerpo))
                return _json(200, {"id": gid})
            if resto == ["attachments"]:
                m = self.mensajes[gid]
                todos = [
                    {"@odata.type": a.get("odata", "#microsoft.graph.fileAttachment"), "id": a["id"], "name": a["name"],
                     "contentType": a.get("contentType", "application/octet-stream"), "size": len(a.get("bytes", b"")),
                     "isInline": a.get("isInline", False)} for a in m["adjuntos"]]
                desde = int(q.get("$skip", ["0"])[0])
                r = {"value": todos[desde:desde + 1]}
                if desde + 1 < len(todos):  # una por página: se mide que el lector siga nextLink
                    r["@odata.nextLink"] = f"{self.graph_url}/users/{self.casilla}/messages/{gid}/attachments?$skip={desde + 1}"
                return _json(200, r)
            if len(resto) == 3 and resto[0] == "attachments" and resto[2] == "$value":
                for a in self.mensajes[gid]["adjuntos"]:
                    if a["id"] == resto[1]:
                        return 200, {"Content-Type": "application/octet-stream"}, a["bytes"]
                return _json(404, {})
            if resto == ["move"]:
                if self.falla_mover:
                    return _json(503, {"error": "move falla"})
                destino = json.loads(cuerpo)["destinationId"]
                self._n += 1
                nuevo = f"{gid}-movido{self._n}"
                self.bandeja.remove(gid)
                self.mensajes[nuevo] = dict(self.mensajes.pop(gid), id=nuevo)
                self.en_carpeta[nuevo] = destino
                self.eventos.append(("mover", gid, destino))
                return _json(201, {"id": nuevo})
            if resto == ["createReply"]:
                self._n += 1
                bid = f"borrador{self._n}"
                # Lo que haría Graph: el borrador apunta al Reply-To si lo hay.
                self.borradores[bid] = {"original": gid, "toRecipients": [{"emailAddress": {"address": "reply-to@otro.cl"}}]}
                return _json(201, {"id": bid})
            if resto == ["send"]:
                b = self.borradores[gid]
                self.enviados.append(b)
                self.eventos.append(("responder", b["original"], [r["emailAddress"]["address"] for r in b["toRecipients"]]))
                return 202, {}, b""
        return _json(404, {"error": "ruta desconocida " + p})


# ------------------------------------------------------------------------------------------------
# Nodo simulado (P1 está en construcción en paralelo: este simulado encarna el contrato supuesto
# que documenta buzon/nodo.py)
# ------------------------------------------------------------------------------------------------

class NodoSimulado(_Servidor):
    def __init__(self):
        self.renovacion = "vgs_ren_0"
        self.usadas = set()
        self.tokens = set()
        self.respuestas = []  # cola de (status, dict)
        self.cargas = []
        self.renovaciones = 0
        self.falla_renovar = None
        self.peticiones = 0
        self.redirigir = False
        self._n = 0
        super().__init__()

    @property
    def url(self):
        return f"http://127.0.0.1:{self.puerto}"

    def manejar(self, metodo, ruta, cab, cuerpo):
        bearer = (cab.get("Authorization") or "").removeprefix("Bearer ")
        self.peticiones += 1
        if self.redirigir:
            return 302, {"Location": f"http://127.0.0.1:{self.puerto}/robar"}, b""
        if ruta == "/servicio/renovar" and metodo == "POST":
            if self.falla_renovar:
                return _json(self.falla_renovar, {"error": "standby" if self.falla_renovar == 409 else "credencial-rechazada", "motivo": "x"})
            if bearer in self.usadas:
                self.tokens.clear()
                return _json(401, {"error": "credencial-rechazada", "motivo": "reusada"})
            if bearer != self.renovacion:
                return _json(401, {"error": "credencial-rechazada", "motivo": "desconocida"})
            self.usadas.add(bearer)
            self._n += 1
            self.renovaciones += 1
            self.renovacion = f"vgs_ren_{self._n}"
            token = f"vgs_tok_{self._n}"
            self.tokens.add(token)
            return _json(200, {"identidad": "servicio:buzon-cargas", "token": token, "token_id": f"t{self._n}",
                               "vence": "2099-01-01T00:00:00Z", "renovacion": self.renovacion,
                               "renovacion_id": f"r{self._n}", "renovacion_vence": "2099-02-01T00:00:00Z"})
        if ruta == "/cargar/servicio" and metodo == "POST":
            if bearer not in self.tokens:
                # El despachador de tokens contesta 401 en TEXTO PLANO, no JSON.
                return 401, {"Content-Type": "text/plain"}, b"token de servicio invalido"
            nombres = [x.split(b'"')[0].decode() for x in cuerpo.split(b'filename="')[1:]]
            self.cargas.append({
                "a_nombre_de": cab.get("X-Vergis-A-Nombre-De"),
                "acto": json.loads(cab.get("X-Vergis-Acto") or "{}"),
                "archivos": nombres,
                "campos": cuerpo.count(b'name="file"'),
            })
            acto = self.cargas[-1]["acto"]
            assert sorted(acto) == ["authas", "authentication_results", "de", "message_id"], acto
            assert acto["de"] == self.cargas[-1]["a_nombre_de"]
            status, obj = self.respuestas.pop(0) if self.respuestas else (200, {"estado": "cargado", "remitente_declarado": True})
            if isinstance(obj, bytes):
                return status, {"Content-Type": "text/html"}, obj
            obj = dict({"archivos": [], "acto_ref": acto["message_id"], "mensaje": ""}, **obj)
            return _json(status, obj)
        return _json(404, {"error": "sin ruta"})


def tmpdir():
    return tempfile.TemporaryDirectory()
