"""Revisión de un adjunto `.xlsx` (compuerta 4, J-9).

`revisar_bytes` es la revisión en sí; corre SIEMPRE dentro de un subproceso (`revisar_aislado`):
- sin variables de entorno (ningún secreto viaja por el entorno);
- con otro usuario (`nobody`) cuando el lector corre como root, así el hijo no puede leer los
  archivos de secreto (modo 600, dueño root) ni el directorio de estado (700);
- con límites de memoria, CPU, archivos abiertos y tamaño de archivo escrito (0: no escribe nada);
- el adjunto entra por stdin y el veredicto sale por stdout como JSON.

Los topes se miden AL INFLAR, en streaming y desde la cabecera local de cada entrada: bytes reales
producidos, número de entradas y razón de compresión. Los tamaños que declara el ZIP no deciden nada:
se exige que el inflado real calce con ellos y con el CRC, y si no calza el archivo se rechaza.
"""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import zipfile
import zlib
from xml.etree import ElementTree

FIRMA_ZIP = b"PK\x03\x04"
CT_XLSX = b"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
CT_MACROS = (
    b"application/vnd.ms-excel.sheet.macroenabled.main+xml",
    b"application/vnd.ms-office.vbaproject",
    b"application/vnd.ms-excel.template.macroenabled.main+xml",
)
NOMBRES_PROHIBIDOS = ("vbaproject", "embeddings/", "externallink", "activex")
TROZO = 64 * 1024
# Partes que se leen como XML (sin NUL ni UTF-16). Ninguna entrada, XML o no, puede declarar un DTD
# ni entidades (XXE, «billion laughs»).
EXT_XML = (".xml", ".rels", ".vml")
MARCAS_DTD = (b"<!doctype", b"<!entity")


class Invalido(Exception):
    pass


def _revisar_trozo(trozo: bytes, cola: bytes, es_xml: bool) -> bytes:
    """En TODA entrada: ni DTD ni entidades (incluido el borde con el trozo anterior). En las partes
    XML, además: ni NUL ni BOM UTF-16 (un XML en UTF-16 escondería `<!DOCTYPE` a una búsqueda en
    bytes). Devuelve la cola para el trozo siguiente."""
    if es_xml:
        if b"\x00" in trozo:
            raise Invalido("una parte XML trae bytes NUL")
    ventana = (cola + trozo).lower()
    for marca in MARCAS_DTD:
        if marca in ventana:
            raise Invalido("una parte del archivo declara un DTD o entidades")
    return ventana[-16:]


def _inflar(datos: bytes, info, presupuesto: int, max_razon: int, guardar: bool, es_xml: bool = False):
    """Infla una entrada desde su cabecera local, en streaming, sin fiarse de los tamaños declarados.
    Devuelve (bytes_reales, contenido_si_guardar)."""
    off = info.header_offset
    if off < 0 or off + 30 > len(datos) or datos[off:off + 4] != FIRMA_ZIP:
        raise Invalido("ZIP inválido: cabecera local ausente")
    largo_nombre = int.from_bytes(datos[off + 26:off + 28], "little")
    largo_extra = int.from_bytes(datos[off + 28:off + 30], "little")
    codificacion = "utf-8" if info.flag_bits & 0x800 else "cp437"
    try:
        esperado = info.orig_filename.encode(codificacion)
    except UnicodeEncodeError:
        raise Invalido("ZIP inválido: nombre de entrada ilegible") from None
    if bytes(datos[off + 30:off + 30 + largo_nombre]) != esperado:
        # Dos nombres para la misma entrada: un lector del ZIP vería una cosa y otro, otra.
        raise Invalido("ZIP inválido: el nombre de la cabecera local no calza con el directorio central")
    inicio = off + 30 + largo_nombre + largo_extra
    if inicio > len(datos):
        raise Invalido("ZIP inválido: entrada fuera del archivo")
    crudo = memoryview(datos)[inicio:]
    guardado = bytearray()
    crc = 0
    if info.compress_type == zipfile.ZIP_STORED:
        if info.compress_size > len(crudo):
            raise Invalido("ZIP corrupto: entrada truncada")
        trozo = bytes(crudo[:info.compress_size])
        reales = len(trozo)
        if reales > presupuesto:
            raise Invalido("el contenido inflado supera el tope")
        crc = zlib.crc32(trozo)
        _revisar_trozo(trozo, b"", es_xml)
        cabeza = trozo[:2]
        if guardar:
            guardado += trozo
    elif info.compress_type == zipfile.ZIP_DEFLATED:
        cola = b""
        cabeza = b""
        d = zlib.decompressobj(-15)
        reales = 0
        pos = 0
        # Se alimenta la entrada por trozos y la salida se pide acotada: nunca se materializa más de
        # TROZO bytes inflados de una vez, aunque el flujo sea una bomba.
        while not d.eof:
            if d.unconsumed_tail:
                entrada = d.unconsumed_tail
            else:
                if pos >= len(crudo):
                    raise Invalido("ZIP corrupto: flujo deflate sin final")
                entrada = bytes(crudo[pos:pos + TROZO])
                pos += len(entrada)
            try:
                salida = d.decompress(entrada, TROZO)
            except zlib.error:
                raise Invalido("ZIP corrupto: flujo deflate inválido") from None
            reales += len(salida)
            if reales > presupuesto:
                raise Invalido("el contenido inflado supera el tope")
            consumidos = pos - len(d.unconsumed_tail) - len(d.unused_data)
            if reales > TROZO and reales > max_razon * max(consumidos, 1):
                raise Invalido(f"razón de compresión mayor que {max_razon}")
            crc = zlib.crc32(salida, crc)
            if salida:
                cola = _revisar_trozo(salida, cola, es_xml)
                if len(cabeza) < 2:
                    cabeza += salida[:2 - len(cabeza)]
            if guardar:
                guardado += salida
                if len(guardado) > 4 * 1024 * 1024:
                    raise Invalido("[Content_Types].xml desmedido")
        consumidos = pos - len(d.unused_data)
        if consumidos != info.compress_size:
            raise Invalido("tamaño comprimido declarado falso")
    else:
        raise Invalido("método de compresión no admitido")
    if es_xml and cabeza in (b"\xff\xfe", b"\xfe\xff"):
        raise Invalido("una parte XML viene en UTF-16")
    if reales != info.file_size:
        raise Invalido("tamaño declarado falso")
    if (crc & 0xFFFFFFFF) != info.CRC:
        raise Invalido("ZIP corrupto: CRC no calza")
    if reales > max_razon * max(info.compress_size, 1) and reales > TROZO:
        raise Invalido(f"razón de compresión mayor que {max_razon}")
    return reales, bytes(guardado)


def revisar_bytes(datos: bytes, max_inflado: int, max_entradas: int, max_razon: int) -> None:
    """Levanta Invalido(motivo) si el contenido no es un .xlsx admisible."""
    if not datos.startswith(FIRMA_ZIP):
        raise Invalido("no es un .xlsx: falta la firma ZIP")
    try:
        zf = zipfile.ZipFile(io.BytesIO(datos))
    except (zipfile.BadZipFile, ValueError, OSError, NotImplementedError) as e:
        raise Invalido(f"ZIP inválido: {type(e).__name__}") from None
    infos = zf.infolist()
    if len(infos) > max_entradas:
        raise Invalido(f"demasiadas entradas en el ZIP ({len(infos)} > {max_entradas})")
    vistos = set()
    for info in infos:
        n = info.filename.replace("\\", "/").lower()
        if n in vistos:
            raise Invalido("entradas duplicadas en el ZIP")
        vistos.add(n)
        for prohibido in NOMBRES_PROHIBIDOS:
            if prohibido in n:
                raise Invalido(f"contenido no admitido: {prohibido.rstrip('/')}")
        if info.flag_bits & 0x1:
            raise Invalido("ZIP cifrado")
    if "[content_types].xml" not in vistos:
        raise Invalido("no es un .xlsx: falta [Content_Types].xml")
    if "xl/workbook.xml" not in vistos:
        raise Invalido("no es un .xlsx: falta xl/workbook.xml")

    total = 0
    ct = b""
    for info in infos:
        es_ct = info.filename.replace("\\", "/").lower() == "[content_types].xml"
        es_xml = info.filename.lower().endswith(EXT_XML)
        reales, contenido = _inflar(datos, info, max_inflado - total, max_razon, es_ct, es_xml)
        total += reales
        if es_ct:
            ct = contenido
    tipos = _tipos_de_contenido(ct)
    if any(t in CT_MACROS or b"macroenabled" in t for t in tipos):
        raise Invalido("contiene macros")
    if CT_XLSX not in tipos:
        raise Invalido("no es un .xlsx: [Content_Types].xml no declara una hoja de cálculo")


def _tipos_de_contenido(ct: bytes) -> set:
    """Los `ContentType` de `[Content_Types].xml`, parseado como XML (ya se verificó que no trae DTD
    ni entidades). En minúsculas."""
    try:
        raiz = ElementTree.fromstring(ct)
    except ElementTree.ParseError:
        raise Invalido("no es un .xlsx: [Content_Types].xml ilegible") from None
    tipos = set()
    for el in raiz.iter():
        if el.tag.rsplit("}", 1)[-1] in ("Default", "Override"):
            v = el.get("ContentType")
            if v:
                tipos.add(v.strip().lower().encode())
    return tipos


def _hijo() -> int:
    """Punto de entrada del subproceso: lee el adjunto de stdin, escribe el veredicto en stdout."""
    max_inflado, max_entradas, max_razon = (int(x) for x in sys.argv[2:5])
    datos = sys.stdin.buffer.read()
    try:
        revisar_bytes(datos, max_inflado, max_entradas, max_razon)
        veredicto = {"ok": True}
    except Invalido as e:
        veredicto = {"ok": False, "motivo": str(e)}
    sys.stdout.write(json.dumps(veredicto))
    return 0


def _preparar_hijo(bajar_usuario: bool, max_mem: int, cpu_s: int):
    def preexec():
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (max_mem, max_mem))
        resource.setrlimit(resource.RLIMIT_CPU, (cpu_s, cpu_s))
        resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
        resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        if bajar_usuario:
            os.setgroups([])
            os.setresgid(65534, 65534, 65534)
            os.setresuid(65534, 65534, 65534)
            if os.geteuid() == 0 or os.getegid() == 0:
                os._exit(97)

    return preexec


def revisar_aislado(datos: bytes, cfg) -> str | None:
    """Revisa un adjunto en un subproceso aislado. Devuelve None si sirve, o el motivo del rechazo.
    Fail-closed: si el hijo no puede aislarse, muere o no contesta, el adjunto se rechaza."""
    es_root = os.geteuid() == 0
    if not es_root and not cfg.permitir_sin_aislar:
        return "revisión no aislada: el lector no puede bajar de usuario (no corre como root)"
    # Se ejecuta el archivo, no el paquete: `-I` aísla sys.path y el entorno, `-S` no carga site,
    # `-B` no escribe bytecode (con RLIMIT_FSIZE=0 escribir un .pyc lo mataría con SIGXFSZ). El
    # módulo solo importa la biblioteca estándar.
    cmd = [
        sys.executable, "-I", "-S", "-B", os.path.abspath(__file__), "--hijo",
        str(cfg.max_inflado_bytes), str(cfg.max_entradas), str(cfg.max_razon),
    ]
    try:
        r = subprocess.run(
            cmd,
            input=datos,
            capture_output=True,
            timeout=cfg.revision_timeout_s,
            env={},
            cwd="/",
            close_fds=True,
            preexec_fn=_preparar_hijo(es_root, 512 * 1024 * 1024, cfg.revision_timeout_s),
        )
    except subprocess.TimeoutExpired:
        return "la revisión del archivo excedió su tiempo"
    except (subprocess.SubprocessError, OSError):
        # El hijo no pudo arrancar aislado (p. ej. no se pudo bajar de usuario): fail-closed.
        return "revisión no aislada: el subproceso de revisión no pudo arrancar"
    if r.returncode != 0:
        return f"la revisión del archivo falló (código {r.returncode})"
    try:
        v = json.loads(r.stdout.decode() or "{}")
    except ValueError:
        return "la revisión del archivo no devolvió un veredicto"
    if v.get("ok") is True:
        return None
    return str(v.get("motivo") or "archivo rechazado")


if __name__ == "__main__" and len(sys.argv) > 1 and sys.argv[1] == "--hijo":
    sys.exit(_hijo())
