# Lector de buzón de la carga por correo de Vergis (plan work/462, P5). Autocontenido: se construye
# desde este directorio y solo usa la biblioteca estándar de Python (cero dependencias de terceros).
# Misma base que el sidecar PDF, fijada por digest (multi-arch amd64/arm64).
FROM python:3.12-slim-bookworm@sha256:392307d22300de8b5986851a12d9176dfc0fc073e65bf6523ebd7dcbeb23564e

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv
COPY buzon/ /srv/buzon/
# Legible por todos y escribible por nadie: el subproceso que revisa los adjuntos corre como `nobody`
# y tiene que poder importar el código, no modificarlo.
RUN chmod -R a+rX,go-w /srv && python -c "import compileall,sys; sys.exit(not compileall.compile_dir('/srv/buzon', quiet=1))"

# CORRE COMO ROOT, Y ES A PROPÓSITO. La revisión de cada adjunto se hace en un subproceso que baja a
# `nobody` (uid 65534) antes de leer un solo byte: así no puede leer los dos archivos de secreto
# (modo 600, dueño root) ni el directorio de estado. Bajar de usuario exige CAP_SETUID/CAP_SETGID, y
# un proceso no root no las tiene. El compose de referencia le quita TODAS las demás capacidades
# (`cap_drop: [ALL]`, `cap_add: [SETUID, SETGID]`), monta la raíz de solo lectura y prohíbe ganar
# privilegios (`no-new-privileges`). Sin DAC_OVERRIDE, este root solo lee lo que es suyo.
LABEL org.opencontainers.image.description="Vergis — lector de buzón de la carga por correo (Microsoft Graph). Qué exige: CHANGELOG.md del Producto."
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s CMD ["python", "-m", "buzon", "salud"]
CMD ["python", "-m", "buzon", "correr"]
