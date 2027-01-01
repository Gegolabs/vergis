"""Compuertas de cabecera, en orden: (1) bucles y respuestas automáticas, (2) autenticación
fail-closed. Funciones puras sobre la lista de cabeceras que Graph devuelve en
`internetMessageHeaders` (una entrada por cabecera, repeticiones incluidas).

Lo que cuenta es la dirección del `From`, alineada con DMARC según la `Authentication-Results` que
puso el receptor de Microsoft. Nunca `Reply-To`, `Sender` ni el nombre visible (regla dura 9).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from email import policy
from email.utils import getaddresses

AUTHSERV_MICROSOFT = "mx.microsoft.com"
CABECERA_AR = "authentication-results"
CABECERA_AUTHAS = "x-ms-exchange-organization-authas"
CABECERA_TENANT = "x-ms-exchange-crosstenant-id"
CABECERA_CT_AUTHAS = "x-ms-exchange-crosstenant-authas"

# Una dirección con una sola arroba, sin espacios ni controles, dominio con al menos un punto.
_DIRECCION = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$")


def _valores(cabeceras, nombre: str) -> list:
    nombre = nombre.lower()
    return [str(h.get("value", "")) for h in cabeceras if str(h.get("name", "")).strip().lower() == nombre]


def valores(cabeceras, nombre: str) -> list:
    """Los valores (desplegados) de todas las cabeceras `nombre`."""
    return [_desplegar(v) for v in _valores(cabeceras, nombre)]


def _desplegar(valor: str) -> str:
    return re.sub(r"\r?\n[ \t]*", " ", valor).strip()


# --------------------------------------------------------------------------------------------
# Compuerta 1 · bucles y respuestas automáticas
# --------------------------------------------------------------------------------------------

def _direcciones_laxas(cabeceras) -> list:
    """Parseo laxo, SOLO para la compuerta de bucles (archivar sin responder es el lado seguro)."""
    froms = _valores(cabeceras, "from")
    return [a.lower() for _, a in getaddresses([_desplegar(v) for v in froms]) if a]


def es_bucle(cabeceras, casilla: str):
    """Devuelve el motivo si el correo es una respuesta automática, un rebote, una lista o viene de
    la propia casilla; None si no. Se archiva sin responder."""
    for v in _valores(cabeceras, "auto-submitted"):
        if _desplegar(v).lower().split(";")[0].strip() != "no":
            return "Auto-Submitted"
    for v in _valores(cabeceras, "precedence"):
        if _desplegar(v).lower() in ("bulk", "list", "junk", "auto_reply"):
            return "Precedence"
    for nombre in ("x-autoreply", "x-autorespond", "x-auto-response-suppress-ack"):
        if _valores(cabeceras, nombre):
            return nombre
    for v in _valores(cabeceras, "return-path"):
        if _desplegar(v) in ("<>", ""):
            return "Return-Path vacío (rebote)"
    for v in _valores(cabeceras, "content-type"):
        if "multipart/report" in v.lower():
            return "multipart/report (rebote)"
    direcciones = _direcciones_laxas(cabeceras)
    if not direcciones:
        return "remitente vacío"
    if casilla.lower() in direcciones:
        return "From es la propia casilla"
    return None


def casilla_destinataria(cabeceras, casilla: str) -> bool:
    """La casilla figura en `To` o `Cc`. Un correo legítimo firmado por DKIM y reenviado a la casilla
    con otro sobre (replay) no la nombra: no se acepta."""
    valores = [_desplegar(v) for n in ("to", "cc") for v in _valores(cabeceras, n)]
    return casilla.lower() in [a.lower() for _, a in getaddresses(valores) if a]


# --------------------------------------------------------------------------------------------
# Compuerta 2 · autenticación fail-closed
# --------------------------------------------------------------------------------------------

@dataclass
class Autenticado:
    direccion: str
    via: str  # "externo" | "interno"
    authentication_results: str
    authas: str


@dataclass
class Rechazo:
    motivo: str


def direccion_from(cabeceras):
    """Exactamente una cabecera `From` con exactamente una dirección, parseada con rigor por dos
    parsers que tienen que coincidir. Devuelve la dirección en minúsculas o un Rechazo."""
    froms = _valores(cabeceras, "from")
    if len(froms) != 1:
        return Rechazo(f"{len(froms)} cabeceras From")
    valor = _desplegar(froms[0])
    if not valor or "\x00" in valor:
        return Rechazo("From vacío")
    try:
        h = policy.default.header_factory("from", valor)
    except Exception:  # noqa: BLE001 — cualquier error de parseo es fail-closed
        return Rechazo("From imparseable")
    if getattr(h, "defects", None):
        return Rechazo("From con defectos: " + ", ".join(type(d).__name__ for d in h.defects))
    grupos = list(getattr(h, "groups", ()))
    if len(grupos) != 1 or grupos[0].display_name is not None:
        return Rechazo("From con grupo o más de una dirección")
    addrs = list(h.addresses)
    if len(addrs) != 1:
        return Rechazo(f"From con {len(addrs)} direcciones")
    a = addrs[0]
    spec = f"{a.username}@{a.domain}" if a.domain else a.username
    otra = getaddresses([valor])
    if len(otra) != 1 or otra[0][1].lower() != spec.lower():
        return Rechazo("From ambiguo entre parsers")
    spec = spec.lower()
    if not _DIRECCION.match(spec):
        return Rechazo("From sin forma de dirección")
    return spec


def _sin_comentarios(s: str) -> str:
    # Quita comentarios RFC 5322 entre paréntesis, anidados incluidos.
    salida, prof = [], 0
    for c in s:
        if c == "(":
            prof += 1
        elif c == ")" and prof:
            prof -= 1
        elif prof == 0:
            salida.append(c)
    return "".join(salida)


def authserv_id(valor: str) -> str:
    cabeza = _sin_comentarios(_desplegar(valor)).split(";", 1)[0].strip()
    return cabeza.split()[0].lower() if cabeza.split() else ""


def resultados_ar(valor: str) -> list:
    """Lista de (metodo, resultado, {propiedad: valor}) de una Authentication-Results."""
    cuerpo = _sin_comentarios(_desplegar(valor))
    partes = cuerpo.split(";")[1:]
    salida = []
    for p in partes:
        tokens = p.strip().split()
        if not tokens or "=" not in tokens[0]:
            continue
        metodo, _, resultado = tokens[0].partition("=")
        props = {}
        for t in tokens[1:]:
            if "=" in t:
                k, _, v = t.partition("=")
                props[k.lower()] = v.strip('"').lower()
        salida.append((metodo.lower(), resultado.lower(), props))
    return salida


def autenticar(cabeceras, interno_habilitado: bool = False, dominios_internos=(), tenant_id: str = ""):
    """Compuerta 2. Devuelve Autenticado o Rechazo (cuarentena + aviso al operador, sin respuesta)."""
    direccion = direccion_from(cabeceras)
    if isinstance(direccion, Rechazo):
        return direccion
    dominio = direccion.rsplit("@", 1)[1]

    # Exactamente UNA Authentication-Results en total, y del receptor de Microsoft. Lo medido en la
    # casilla real (29-12) es eso: una sola. Una segunda, de quien sea, es algo que no sabemos explicar
    # y va a cuarentena; no se elige «la buena» entre varias.
    ars = _valores(cabeceras, CABECERA_AR)
    if len(ars) != 1:
        return Rechazo(f"{len(ars)} Authentication-Results (se exige exactamente una)")
    if authserv_id(ars[0]) != AUTHSERV_MICROSOFT:
        return Rechazo(f"la Authentication-Results no es de {AUTHSERV_MICROSOFT}")
    authas_v = _valores(cabeceras, CABECERA_AUTHAS)
    if len(authas_v) != 1:
        return Rechazo(f"{len(authas_v)} X-MS-Exchange-Organization-AuthAs (se exige exactamente una)")
    ar = _desplegar(ars[0])
    authas = _desplegar(authas_v[0])

    if authas.lower() == "anonymous":
        dmarcs = [r for r in resultados_ar(ar) if r[0] == "dmarc"]
        if len(dmarcs) != 1:
            return Rechazo(f"{len(dmarcs)} resultados dmarc en la Authentication-Results")
        _, resultado, props = dmarcs[0]
        if resultado != "pass":
            return Rechazo(f"dmarc={resultado}")
        if props.get("header.from", "").rstrip(".") != dominio:
            return Rechazo("dmarc header.from no coincide con el dominio del From")
        return Autenticado(direccion, "externo", ar, authas)

    if authas.lower() == "internal":
        if not interno_habilitado:
            return Rechazo("AuthAs: Internal con la compuerta interna deshabilitada")
        if dominio not in dominios_internos:
            return Rechazo("AuthAs: Internal desde un dominio que no es interno")
        # Lo que distingue el origen interno es AuthAs MÁS X-MS-Exchange-CrossTenant-AuthAs: medido en la
        # casilla real (30-12), el interno trae «Internal» en las dos y el externo «Anonymous» en las dos.
        # Prueba el origen SOLO bajo un supuesto no medido: que Exchange estampa o borra esas cabeceras
        # cuando el correo entra anónimo (no se probó con una forjada). CrossTenant-AuthAs es redundancia
        # de la misma fuente, no una prueba independiente. Exactamente UNA, con valor Internal.
        ct_authas = _valores(cabeceras, CABECERA_CT_AUTHAS)
        if not ct_authas:
            return Rechazo("AuthAs: Internal sin X-MS-Exchange-CrossTenant-AuthAs")
        if len(ct_authas) != 1:
            return Rechazo(f"{len(ct_authas)} X-MS-Exchange-CrossTenant-AuthAs (se exige exactamente una)")
        if _desplegar(ct_authas[0]).lower() != "internal":
            return Rechazo(f"AuthAs: Internal con X-MS-Exchange-CrossTenant-AuthAs: {_desplegar(ct_authas[0])[:40]}")
        # X-MS-Exchange-CrossTenant-Id es solo coherencia, no prueba de origen (el externo también trae
        # una, con el tenant propio): exactamente UNA, y que sea el tenant de la casilla. Ausente,
        # repetida o de otro tenant va a cuarentena; sin tenant declarado no se acepta ningún interno.
        tenants = _valores(cabeceras, CABECERA_TENANT)
        if not tenants:
            return Rechazo("AuthAs: Internal sin X-MS-Exchange-CrossTenant-Id")
        if len(tenants) != 1:
            return Rechazo(f"{len(tenants)} X-MS-Exchange-CrossTenant-Id (se exige exactamente una)")
        propio = (tenant_id or "").strip().lower()
        if not propio:
            return Rechazo("AuthAs: Internal sin tenant declarado en la configuración")
        tenant = _desplegar(tenants[0]).lower()
        if tenant != propio:
            return Rechazo(f"AuthAs: Internal con X-MS-Exchange-CrossTenant-Id de otro tenant: {tenant[:40]}")
        return Autenticado(direccion, "interno", ar, authas)

    return Rechazo(f"AuthAs no admitido: {authas[:40]}")
