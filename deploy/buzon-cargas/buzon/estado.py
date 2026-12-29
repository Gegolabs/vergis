"""Estado durable del lector: qué correo ya tiene destino y respuesta, cuándo se reintenta un acto,
los topes por hora y si el lector está detenido. Un archivo JSON escrito de forma atómica.

La llave de un correo pendiente es su id de Graph, que no cambia mientras el correo siga en la
bandeja (cambia al moverlo). Así un correo forjado con el mismo Message-ID que uno legítimo no hereda
su estado. La idempotencia del ACTO (Message-ID + dirección autenticada) vive en el nodo, no aquí.
"""

from __future__ import annotations

import json
import os
import time


def escribir_atomico(ruta: str, datos: bytes, modo: int = 0o600) -> None:
    """Escribe en un temporal del mismo directorio con modo `modo`, fsync, rename y fsync del
    directorio. Un lector concurrente ve el archivo viejo o el nuevo, nunca uno a medias."""
    directorio = os.path.dirname(ruta) or "."
    tmp = os.path.join(directorio, f".{os.path.basename(ruta)}.{os.getpid()}.tmp")
    try:
        os.unlink(tmp)
    except FileNotFoundError:
        pass
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, modo)
    try:
        os.fchmod(fd, modo)
        os.write(fd, datos)
        os.fsync(fd)
    finally:
        os.close(fd)
    os.replace(tmp, ruta)
    dfd = os.open(directorio, os.O_RDONLY)
    try:
        os.fsync(dfd)
    finally:
        os.close(dfd)


class Estado:
    def __init__(self, ruta: str, reloj=time.time):
        self.ruta = ruta
        self.reloj = reloj
        self.datos = {"mensajes": {}, "reintentos": {}, "topes": {}, "declarados": {}, "fallas": {}, "detenido": None}
        if os.path.exists(ruta):
            with open(ruta, "rb") as f:
                cargado = json.loads(f.read() or b"{}")
            for k in self.datos:
                if k in cargado:
                    self.datos[k] = cargado[k]

    def guardar(self) -> None:
        escribir_atomico(self.ruta, json.dumps(self.datos, ensure_ascii=True, sort_keys=True).encode())

    # --- correos con destino decidido -------------------------------------------------------
    def disposicion(self, graph_id: str):
        return self.datos["mensajes"].get(graph_id)

    def registrar_disposicion(self, graph_id: str, destino: str, respondido: bool, aviso=None) -> None:
        self.datos["mensajes"][graph_id] = {"destino": destino, "respondido": respondido, "desde": self.reloj(),
                                            "aviso": list(aviso) if aviso else None}
        self.guardar()

    def olvidar(self, graph_id: str) -> None:
        cambio = self.datos["mensajes"].pop(graph_id, None) is not None
        cambio = self.datos["reintentos"].pop(graph_id, None) is not None or cambio
        cambio = self.datos["fallas"].pop(graph_id, None) is not None or cambio
        if cambio:
            self.guardar()

    # --- reintentos del mismo acto ------------------------------------------------------------
    def puede_intentar(self, graph_id: str) -> bool:
        r = self.datos["reintentos"].get(graph_id)
        return r is None or self.reloj() >= r["proximo"]

    def programar_reintento(self, graph_id: str, base: int, maximo: int) -> int:
        r = self.datos["reintentos"].get(graph_id) or {"intentos": 0}
        r["intentos"] += 1
        espera = min(base * (2 ** (r["intentos"] - 1)), maximo)
        r["proximo"] = self.reloj() + espera
        self.datos["reintentos"][graph_id] = r
        self.guardar()
        return r["intentos"]

    def contar_falla(self, graph_id: str) -> int:
        n = int(self.datos["fallas"].get(graph_id, 0)) + 1
        self.datos["fallas"][graph_id] = n
        self.guardar()
        return n

    # --- topes por hora -----------------------------------------------------------------------
    def consumir_tope(self, clave: str, tope: int) -> bool:
        """True si todavía cabe un envío para `clave` en la última hora (y lo descuenta)."""
        ahora = self.reloj()
        marcas = [t for t in self.datos["topes"].get(clave, []) if ahora - t < 3600]
        if len(marcas) >= tope:
            self.datos["topes"][clave] = marcas
            self.guardar()
            return False
        marcas.append(ahora)
        self.datos["topes"][clave] = marcas
        self.guardar()
        return True

    # --- remitentes que el nodo ya reconoció como declarados ----------------------------------
    def conocer_declarado(self, direccion: str) -> None:
        conocidos = self.datos["declarados"]
        if direccion not in conocidos:
            conocidos[direccion] = self.reloj()
            self.guardar()

    def olvidar_declarado(self, direccion: str) -> None:
        if self.datos["declarados"].pop(direccion, None) is not None:
            self.guardar()

    def es_declarado_conocido(self, direccion: str) -> bool:
        return direccion in self.datos["declarados"]

    # --- detención ---------------------------------------------------------------------------
    def detener(self, motivo: str) -> None:
        self.datos["detenido"] = {"motivo": motivo, "desde": self.reloj()}
        self.guardar()

    def reanudar(self) -> None:
        self.datos["detenido"] = None
        self.guardar()

    @property
    def detenido(self):
        return self.datos["detenido"]
