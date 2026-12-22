"""Arnés de la CAJA DE PÁGINA (#78, #84), parte 2 de 2: convierte y mide.

Lee el `manifiesto.json` que escribe `scripts/arnes-pdf-caja.ts`, convierte cada HTML con WeasyPrint
—con el mismo `url_fetcher` del sidecar `vergis-pdf`, que solo admite `data:`— y mide el PDF
RESULTANTE con PyMuPDF, sin recortar a la página:

  · DESBORDA   algún trozo de texto o trazo (bordes y rellenos de la tabla) cae fuera de la caja de
               contenido: la página menos el margen de `@page` (12 mm en los dos themes), con 1 pt de
               tolerancia.
  · INCOMPLETO el PDF trae menos filas distintas que las del caso (se cuentan los folios, la llave
               de la fila, sobre el texto del PDF).
  · DENTRO     ninguna de las dos.
  · OTRA FORMA el caso declara la forma que la tabla tiene que tener en el papel (`forma`: `entera`
               o `partida`; y partida, el texto de `repite`) y el PDF salió con otra (#84).

Además informa el cuerpo de letra más chico del PDF, en pt («letra mín»): es el de la tabla cuando el
papel la achica.

El PIE DE PÁGINA de un reporte (0.54.0: `@page` con su nombre a la izquierda y «Página N de M» a la
derecha) va, como todo pie, en el margen inferior: fuera de la caja de contenido y dentro de la hoja.
No cuenta como desborde SOLO si es exactamente eso —el texto declarado en el `@bottom-left` del
documento o «Página N de M», en la franja del margen inferior, entre los márgenes laterales—; se informa
aparte («pie N»). Cualquier otro texto en esa franja, o el pie fuera de ella, sigue siendo DESBORDA.

    python scripts/arnes-pdf-caja.py <OUT>

rc 0 = controles válidos y todos los casos DENTRO, completos y con su forma · rc 1 = controles válidos
y algún caso DESBORDA, INCOMPLETO u OTRA FORMA · rc 2 = no pude medir (falta WeasyPrint 63.1 o PyMuPDF, o el manifiesto) ·
rc 3 = los controles no dieron lo esperado: la corrida no vale, sea cual sea el veredicto de los casos.

La versión importa: el sidecar fija WeasyPrint 63.1 (`deploy/pdf-sidecar/Dockerfile`), y otra versión
parte (o no parte) las páginas distinto. Con otra versión el arnés sale con rc 2: una medición con
otro motor no dice nada del PDF que sirve el producto. `ARNES_WEASYPRINT` cambia la exigida.
"""
import json
import os
import re
import sys

EXIGIDA = os.environ.get("ARNES_WEASYPRINT", "63.1")

try:
    import fitz  # PyMuPDF
    import weasyprint
    from weasyprint import HTML, default_url_fetcher
except Exception as e:  # noqa: BLE001
    print(f"NO PUDE MEDIR: {e}")
    sys.exit(2)

if weasyprint.__version__ != EXIGIDA:
    print(f"NO PUDE MEDIR: WeasyPrint {weasyprint.__version__}, el sidecar usa {EXIGIDA}")
    sys.exit(2)

MM = 72 / 25.4
MARGEN = float(os.environ.get("MARGEN_MM", "12")) * MM
TOL = float(os.environ.get("TOL_PT", "1"))


def fetcher(url, *a, **k):
    if url.startswith("data:"):
        return default_url_fetcher(url, *a, **k)
    raise ValueError("bloqueado: " + url[:80])


PAGINA_RE = re.compile(r"^Página \d+ de \d+$")


def pie_declarado(html):
    """El texto del `@bottom-left` del documento (el pie de un reporte), o None."""
    m = re.search(r'@bottom-left\{content:"((?:[^"\\]|\\.)*)"', html)
    if not m:
        return None
    return re.sub(r"\\(.)", r"\1", m.group(1)).replace("\\3c ", "<")


def es_pie(sp_text, r, W, H, pie):
    """¿Es este trozo el pie de página declarado, en la franja del margen inferior?"""
    en_franja = r.y0 >= H - MARGEN - TOL and r.y1 <= H + TOL and r.x0 >= MARGEN - TOL and r.x1 <= W - MARGEN + TOL
    if not en_franja:
        return False
    t = sp_text.strip()
    return bool(PAGINA_RE.match(t)) or (pie is not None and t in pie)


def medir(path, filas_re, filas_n):
    html = open(path, encoding="utf-8").read()
    pie = pie_declarado(html)
    pies = 0
    pdf = HTML(string=html, base_url=None, url_fetcher=fetcher).write_pdf()
    open(os.path.splitext(path)[0] + ".pdf", "wb").write(pdf)
    doc = fitz.open(stream=pdf, filetype="pdf")
    fuera = 0
    max_x = 0.0
    letra_min = 0.0
    ejemplo = ""
    flags = fitz.TEXTFLAGS_DICT & ~fitz.TEXT_MEDIABOX_CLIP
    texto = []
    for p in doc:
        W, H = p.rect.width, p.rect.height
        caja = fitz.Rect(MARGEN - TOL, MARGEN - TOL, W - MARGEN + TOL, H - MARGEN + TOL)
        for b in p.get_text("dict", flags=flags)["blocks"]:
            for ln in b.get("lines", []):
                for sp in ln["spans"]:
                    if not sp["text"].strip():
                        continue
                    r = fitz.Rect(sp["bbox"])
                    max_x = max(max_x, r.x1)
                    letra_min = sp["size"] if letra_min == 0 else min(letra_min, sp["size"])
                    if not caja.contains(r) and es_pie(sp["text"], r, W, H, pie):
                        pies += 1
                        continue
                    if not caja.contains(r):
                        fuera += 1
                        if not ejemplo:
                            ejemplo = f"«{sp['text'][:24]}» x1={r.x1:.0f}pt p{p.number + 1}"
        for d in p.get_drawings():
            r = d["rect"]
            if r.width <= 0 and r.height <= 0:
                continue
            max_x = max(max_x, r.x1)
            if r.x1 > W - MARGEN + TOL or r.x0 < MARGEN - TOL:
                fuera += 1
        texto.append(p.get_text("text", flags=fitz.TEXTFLAGS_TEXT & ~fitz.TEXT_MEDIABOX_CLIP))
    todo = "".join(texto)
    plano = " ".join(todo.split())
    vistas = len(set(re.findall(filas_re, todo)))
    caja_x = doc[0].rect.width - MARGEN
    return {
        "veredicto": "DESBORDA" if fuera else "DENTRO",
        "incompleto": vistas < filas_n,
        "paginas": len(doc),
        "fuera": fuera,
        "pies": pies,
        "max_x": max_x,
        "caja_x": caja_x,
        "filas": vistas,
        "ejemplo": ejemplo,
        "partida": "bloques de columnas" in plano,
        "compacta": "compacta para el ancho" in plano,
        "letra_min": letra_min,
        "texto": plano,
    }


def main():
    if len(sys.argv) != 2:
        print("uso: arnes-pdf-caja.py <OUT>")
        return 2
    out = sys.argv[1]
    try:
        man = json.load(open(os.path.join(out, "manifiesto.json"), encoding="utf-8"))
    except Exception as e:  # noqa: BLE001
        print(f"NO PUDE MEDIR: sin manifiesto en {out} ({e})")
        return 2
    print(f"WeasyPrint {weasyprint.__version__} · caja = página − {MARGEN / MM:.0f} mm, tolerancia {TOL} pt")
    controles_ok = True
    malos = 0
    for c in man["casos"]:
        m = medir(os.path.join(out, c["archivo"]), man["filasRe"], c["filas"])
        estado = m["veredicto"] + (" INCOMPLETO" if m["incompleto"] else "")
        forma = " · partida" if m["partida"] else (" · compacta" if m["compacta"] else "")
        # #84 · La forma exigida: entera = no partida; partida = partida y con lo que tiene que repetir.
        otra = False
        if c.get("forma") == "entera":
            otra = m["partida"]
        elif c.get("forma") == "partida":
            otra = not m["partida"] or (c.get("repite") is not None and c["repite"] not in m["texto"])
        if otra:
            estado += " OTRA FORMA"
        linea = (f"{estado:<20} {c['archivo']:<38} {m['paginas']:>3} pág · fuera {m['fuera']:>4} · pie {m['pies']:>3} · "
                 f"x máx {m['max_x']:.0f}/{m['caja_x']:.0f} pt · filas {m['filas']}/{c['filas']} · letra mín {m['letra_min']:.2f} pt{forma}"
                 + (f" · p.ej. {m['ejemplo']}" if m["ejemplo"] else ""))
        if c.get("espera"):
            # Los controles miden el instrumento, no el producto: solo cuenta la caja.
            bien = m["veredicto"] == c["espera"]
            controles_ok &= bien
            print(("CONTROL ok   " if bien else "CONTROL MAL  ") + linea + f" (espera {c['espera']})")
        else:
            malos += 1 if (m["veredicto"] != "DENTRO" or m["incompleto"] or otra) else 0
            print("             " + linea)
    if not controles_ok:
        print("LA CORRIDA NO VALE: un control no dio lo esperado (negativo DESBORDA, positivo DENTRO)")
        return 3
    print(f"medición válida (negativo DESBORDA, positivo DENTRO) · casos con defecto: {malos}")
    return 1 if malos else 0


if __name__ == "__main__":
    sys.exit(main())
