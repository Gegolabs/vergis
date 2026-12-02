"""Arnés de #78: ¿algo del PDF queda fuera de la caja de la página?

Convierte cada HTML con WeasyPrint (el motor del sidecar `vergis-pdf`, con su mismo url_fetcher que
solo admite data:) y mide el PDF RESULTANTE con PyMuPDF, sin recorte a la página: cada trozo de texto
y cada trazo (bordes y rellenos de la tabla) se compara con la caja de contenido (página menos el
margen de `@page`, 12 mm en los dos themes) y con la página misma.

    python medir-pdf.py a.html [b.html …]            # imprime una línea por archivo
    MARGEN_MM=12 TOL_PT=1 python medir-pdf.py …
    FILAS_RE='\\b1[0-2]\\d{4}\\b' FILAS_N=60 python medir-pdf.py …   # además: ¿están todas las filas?

Dos defectos, dos medidas: DESBORDA (algo fuera de la caja de contenido) e INCOMPLETO (el PDF trae
menos filas distintas que las que declara FILAS_N, contadas por FILAS_RE sobre el texto del PDF).

rc 0 = todo dentro · rc 1 = algún archivo desborda · rc 2 = no pude medir (falta el motor o la librería).
El control negativo es responsabilidad de quien llama: pasar un HTML forzado a desbordar y exigir que
su línea diga DESBORDA (ver `correr.sh`).
"""
import os
import sys

try:
    import fitz  # PyMuPDF
    from weasyprint import HTML, default_url_fetcher
    import weasyprint
except Exception as e:  # noqa: BLE001
    print(f"NO PUDE MEDIR: {e}")
    sys.exit(2)

MM = 72 / 25.4
MARGEN = float(os.environ.get("MARGEN_MM", "12")) * MM
TOL = float(os.environ.get("TOL_PT", "1"))


def fetcher(url, *a, **k):
    if url.startswith("data:"):
        return default_url_fetcher(url, *a, **k)
    raise ValueError("bloqueado: " + url[:80])


def medir(path):
    html = open(path, encoding="utf-8").read()
    pdf = HTML(string=html, base_url=None, url_fetcher=fetcher).write_pdf()
    out_pdf = os.path.splitext(path)[0] + ".pdf"
    open(out_pdf, "wb").write(pdf)
    doc = fitz.open(stream=pdf, filetype="pdf")
    fuera_caja = fuera_pagina = 0
    max_x = 0.0
    ejemplo = ""
    flags = fitz.TEXTFLAGS_DICT & ~fitz.TEXT_MEDIABOX_CLIP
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
                    if not caja.contains(r):
                        fuera_caja += 1
                        if not ejemplo:
                            ejemplo = f"«{sp['text'][:28]}» x1={r.x1:.0f}pt (caja hasta {W - MARGEN:.0f}, página {W:.0f}) p{p.number + 1}"
                    if r.x1 > W + TOL or r.x0 < -TOL:
                        fuera_pagina += 1
        for d in p.get_drawings():
            r = d["rect"]
            if r.width <= 0 and r.height <= 0:
                continue
            max_x = max(max_x, r.x1)
            if r.x1 > W - MARGEN + TOL:
                fuera_caja += 1
    falta = ""
    if os.environ.get("FILAS_RE") and os.path.basename(path).startswith(os.environ.get("FILAS_PREFIJO", "")):
        import re
        texto = "".join(p.get_text("text", flags=fitz.TEXTFLAGS_TEXT & ~fitz.TEXT_MEDIABOX_CLIP) for p in doc)
        vistas = len(set(re.findall(os.environ["FILAS_RE"], texto)))
        esperadas = int(os.environ.get("FILAS_N", "0"))
        falta = f" · filas {vistas} de {esperadas}" + (" INCOMPLETO" if vistas < esperadas else "")
    veredicto = "DESBORDA" if fuera_caja else "DENTRO"
    print(f"{veredicto} {os.path.basename(path)} · weasyprint {weasyprint.__version__} · {len(doc)} pág · "
          f"{doc[0].rect.width:.0f}×{doc[0].rect.height:.0f} pt · x máx {max_x:.0f} pt · "
          f"fuera de la caja {fuera_caja} · fuera de la página {fuera_pagina}" + falta + (f" · p.ej. {ejemplo}" if ejemplo else ""))
    return bool(fuera_caja) or "INCOMPLETO" in falta


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("uso: medir-pdf.py a.html [b.html …]")
        sys.exit(2)
    malos = [medir(f) for f in sys.argv[1:]]
    sys.exit(1 if any(malos) else 0)
