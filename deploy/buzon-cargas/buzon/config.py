"""Configuración del lector, leída del entorno. Ningún secreto vive en una variable: las variables
dicen DÓNDE están los dos archivos de secreto, nunca su contenido."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field


class ConfigError(Exception):
    pass


def _bool(nombre: str, defecto: bool) -> bool:
    v = os.environ.get(nombre)
    if v is None or v.strip() == "":
        return defecto
    v = v.strip().lower()
    if v in ("1", "true", "si", "sí", "yes", "on"):
        return True
    if v in ("0", "false", "no", "off"):
        return False
    raise ConfigError(f"{nombre}: valor booleano no reconocido")


def _int(nombre: str, defecto: int, minimo: int = 0) -> int:
    v = os.environ.get(nombre)
    if v is None or v.strip() == "":
        return defecto
    try:
        n = int(v)
    except ValueError as e:
        raise ConfigError(f"{nombre}: se espera un entero") from e
    if n < minimo:
        raise ConfigError(f"{nombre}: mínimo {minimo}")
    return n


def _req(nombre: str) -> str:
    v = (os.environ.get(nombre) or "").strip()
    if not v:
        raise ConfigError(f"{nombre} es obligatoria")
    return v


_GUID = re.compile(r"[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}")


@dataclass
class Config:
    tenant_id: str
    client_id: str
    casilla: str
    secreto_archivo: str
    estado_dir: str
    nodo_url: str
    operador: str
    graph_url: str = "https://graph.microsoft.com/v1.0"
    login_url: str = "https://login.microsoftonline.com"
    intervalo_s: int = 120
    carpeta_procesados: str = "procesados"
    carpeta_cuarentena: str = "cuarentena"
    # Compuerta interna (AuthAs: Internal): APAGADA por omisión. La marca del correo interno se midió
    # en una casilla real (AuthAs y CrossTenant-AuthAs: Internal), pero que una cabecera forjada no
    # sobreviva NO se midió: encenderla descansa en el supuesto de que Exchange estampa o borra esas
    # cabeceras cuando el correo entra anónimo. Ese supuesto lo acepta o lo mide el dueño de la
    # instalación antes de encenderla.
    interno_habilitado: bool = False
    dominios_internos: tuple = field(default_factory=tuple)
    tope_respuestas_hora: int = 10
    tope_avisos_hora: int = 20
    max_adjunto_bytes: int = 25 * 1024 * 1024
    max_adjuntos: int = 20
    max_inflado_bytes: int = 200 * 1024 * 1024
    max_entradas: int = 5000
    max_razon: int = 200
    revision_timeout_s: int = 60
    # Solo pruebas: permite revisar sin bajar de usuario cuando el proceso no es root.
    permitir_sin_aislar: bool = False
    url_cargar: str = ""
    # Espera antes de reintentar el mismo acto ante 409/503/corte: mayor que la retención del
    # conmutador de anillos (~90 s).
    reintento_base_s: int = 120
    reintento_max_s: int = 1800

    @property
    def renovacion_archivo(self) -> str:
        return os.path.join(self.estado_dir, "renovacion")

    @property
    def estado_archivo(self) -> str:
        return os.path.join(self.estado_dir, "estado.json")


def cargar() -> Config:
    casilla = _req("BUZON_CASILLA").lower()
    operador = _req("BUZON_OPERADOR").lower()
    dominios = tuple(
        d.strip().lower() for d in (os.environ.get("BUZON_DOMINIOS_INTERNOS") or "").split(",") if d.strip()
    )
    cfg = Config(
        tenant_id=_req("BUZON_TENANT_ID"),
        client_id=_req("BUZON_CLIENT_ID"),
        casilla=casilla,
        secreto_archivo=os.environ.get("BUZON_SECRETO_ARCHIVO", "/run/secrets/buzon-graph"),
        estado_dir=os.environ.get("BUZON_ESTADO_DIR", "/var/lib/buzon-cargas"),
        nodo_url=os.environ.get("BUZON_NODO_URL", "http://caddy:8079").rstrip("/"),
        operador=operador,
        graph_url=os.environ.get("BUZON_GRAPH_URL", "https://graph.microsoft.com/v1.0").rstrip("/"),
        login_url=os.environ.get("BUZON_LOGIN_URL", "https://login.microsoftonline.com").rstrip("/"),
        intervalo_s=_int("BUZON_INTERVALO_S", 120, 30),
        carpeta_procesados=os.environ.get("BUZON_CARPETA_PROCESADOS", "procesados"),
        carpeta_cuarentena=os.environ.get("BUZON_CARPETA_CUARENTENA", "cuarentena"),
        interno_habilitado=_bool("BUZON_INTERNO_HABILITADO", False),
        dominios_internos=dominios,
        tope_respuestas_hora=_int("BUZON_TOPE_RESPUESTAS_HORA", 10),
        tope_avisos_hora=_int("BUZON_TOPE_AVISOS_HORA", 20),
        max_adjunto_bytes=_int("BUZON_MAX_ADJUNTO_BYTES", 25 * 1024 * 1024, 1),
        max_adjuntos=_int("BUZON_MAX_ADJUNTOS", 20, 1),
        max_inflado_bytes=_int("BUZON_MAX_INFLADO_BYTES", 200 * 1024 * 1024, 1),
        max_entradas=_int("BUZON_MAX_ENTRADAS", 5000, 1),
        max_razon=_int("BUZON_MAX_RAZON", 200, 1),
        revision_timeout_s=_int("BUZON_REVISION_TIMEOUT_S", 60, 1),
        permitir_sin_aislar=_bool("BUZON_PERMITIR_SIN_AISLAR", False),
        url_cargar=os.environ.get("BUZON_URL_CARGAR", ""),
    )
    if cfg.interno_habilitado and not cfg.dominios_internos:
        raise ConfigError("BUZON_INTERNO_HABILITADO exige BUZON_DOMINIOS_INTERNOS")
    # La compuerta interna compara X-MS-Exchange-CrossTenant-Id con este valor: tiene que ser el GUID
    # del tenant (un dominio del tenant, que el login también acepta, nunca coincidiría).
    if cfg.interno_habilitado and not _GUID.fullmatch(cfg.tenant_id):
        raise ConfigError("BUZON_INTERNO_HABILITADO exige que BUZON_TENANT_ID sea el GUID del tenant")
    if not cfg.nodo_url.startswith("http://") and not cfg.nodo_url.startswith("https://"):
        raise ConfigError("BUZON_NODO_URL debe ser http(s)")
    return cfg
