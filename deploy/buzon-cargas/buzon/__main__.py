"""`python -m buzon [correr|salud|reanudar]`."""

from __future__ import annotations

import logging
import os
import signal
import sys
import time

from . import __version__, config
from .estado import Estado
from .graph import Graph
from .lector import Lector
from .nodo import Nodo, leer_archivo_secreto

# En el directorio de estado (700, del lector), no en /tmp: nadie más puede plantar ahí un enlace.
LATIDO = os.path.join(os.environ.get("BUZON_ESTADO_DIR", "/var/lib/buzon-cargas"), "latido")


def _verificar_secreto(ruta: str, nombre: str) -> None:
    """Fail-closed: el archivo existe, es regular, modo 600 y es del mismo uid que el proceso."""
    st = os.stat(ruta)
    if not os.path.isfile(ruta):
        raise SystemExit(f"{nombre}: {ruta} no es un archivo regular")
    if st.st_mode & 0o777 != 0o600:
        raise SystemExit(f"{nombre}: {ruta} debe tener modo 600 (tiene {oct(st.st_mode & 0o777)})")
    if st.st_uid != os.geteuid():
        raise SystemExit(f"{nombre}: {ruta} debe ser del uid {os.geteuid()} (es de {st.st_uid})")


def _latir(valor: str) -> None:
    """Escribe el latido sin seguir un enlace simbólico plantado en /tmp."""
    fd = os.open(LATIDO, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o644)
    try:
        os.write(fd, valor.encode())
    finally:
        os.close(fd)


def correr() -> int:
    cfg = config.cargar()
    log = logging.getLogger("buzon")
    _verificar_secreto(cfg.secreto_archivo, "secreto de Graph")
    _verificar_secreto(cfg.renovacion_archivo, "credencial de renovación")
    if os.geteuid() != 0 and not cfg.permitir_sin_aislar:
        raise SystemExit("el lector corre como root para revisar los adjuntos con otro usuario (ver Dockerfile)")
    estado = Estado(cfg.estado_archivo)
    graph = Graph(cfg, lambda: leer_archivo_secreto(cfg.secreto_archivo))
    lector = Lector(cfg, graph, Nodo(cfg), estado)
    log.info("lector de buzón %s · casilla %s · nodo %s · interno %s", __version__, cfg.casilla, cfg.nodo_url,
             "HABILITADO" if cfg.interno_habilitado else "deshabilitado")

    parar = {"si": False}

    def _senal(*_):
        parar["si"] = True

    signal.signal(signal.SIGTERM, _senal)
    signal.signal(signal.SIGINT, _senal)
    avisado = False
    while not parar["si"]:
        if estado.detenido:
            # `reanudar` lo escribe otro proceso: se relee del disco.
            estado.__init__(cfg.estado_archivo)
            if not estado.detenido:
                log.info("lector reanudado")
                avisado = False
                continue
            if not avisado:
                log.error("lector detenido: %s", estado.detenido.get("motivo"))
                avisado = True
        else:
            lector.ciclo()
        try:
            _latir("detenido" if estado.detenido else str(int(time.time())))
        except OSError as e:
            # Sin latido, el healthcheck marca el contenedor enfermo: eso es la señal, no un motivo
            # para tumbar el lector.
            log.error("no se pudo escribir el latido: %s", e)
        for _ in range(cfg.intervalo_s):
            if parar["si"]:
                break
            time.sleep(1)
    return 0


def salud() -> int:
    """Sano ⇔ latido reciente y no detenido."""
    try:
        fd = os.open(LATIDO, os.O_RDONLY | os.O_NOFOLLOW)
        try:
            v = os.read(fd, 64).decode().strip()
        finally:
            os.close(fd)
    except (OSError, UnicodeDecodeError):
        return 1
    if v == "detenido":
        return 1
    intervalo = int(os.environ.get("BUZON_INTERVALO_S", "120"))
    try:
        return 0 if time.time() - int(v) < 3 * intervalo + 300 else 1
    except ValueError:
        return 1


def reanudar() -> int:
    cfg = config.cargar()
    Estado(cfg.estado_archivo).reanudar()
    print("reanudado: el lector vuelve a leer en su próximo ciclo (reinicia el contenedor si ya estaba en espera)")
    return 0


def main(argv) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    orden = argv[1] if len(argv) > 1 else "correr"
    if orden == "correr":
        return correr()
    if orden == "salud":
        return salud()
    if orden == "reanudar":
        return reanudar()
    print("uso: python -m buzon [correr|salud|reanudar]", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
