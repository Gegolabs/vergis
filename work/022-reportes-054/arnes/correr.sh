#!/bin/sh
# Reproducción y arnés de #78, con sus dos controles. Sale 0 solo si la MEDICIÓN es válida:
#   · el control negativo (tabla forzada a 3.000 px) da DESBORDA, y
#   · el control positivo (tabla de 4 columnas y 10 filas) da DENTRO.
# El veredicto sobre los reportes anchos se imprime; no decide el rc (hoy se espera DESBORDA/INCOMPLETO).
#   PY=/ruta/a/python-con-weasyprint-63.1-y-pymupdf sh work/022-reportes-054/arnes/correr.sh
set -eu
AQUI=$(cd "$(dirname "$0")" && pwd)
OUT=${OUT:-/tmp/vergis-022}; export OUT
PY=${PY:-python3}
npx tsx "$AQUI/repro-78.ts"
cd "$OUT"
FILAS_RE='\b1[0-2]\d{4}\b' FILAS_N=60 FILAS_PREFIJO=pdf-d "$PY" "$AQUI/medir-pdf.py" pdf-default.html 2>/dev/null || true
FILAS_RE='\b1[0-2]\d{4}\b' FILAS_N=60 FILAS_PREFIJO=pdf-r "$PY" "$AQUI/medir-pdf.py" pdf-roble.html 2>/dev/null || true
if "$PY" "$AQUI/medir-pdf.py" pdf-negativo.html 2>/dev/null; then echo "CONTROL NEGATIVO NO FALLÓ: el arnés no ve el desborde"; exit 3; fi
"$PY" "$AQUI/medir-pdf.py" pdf-angosta.html 2>/dev/null || { echo "CONTROL POSITIVO FALLÓ: el arnés ve desborde donde no lo hay"; exit 3; }
echo "medición válida (negativo DESBORDA, positivo DENTRO)"
