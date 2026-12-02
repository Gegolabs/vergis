/**
 * BARRA SUPERIOR de la plataforma (CAP-238) — la misma en toda página de un PI vivo y en el catálogo.
 *
 * Cinco elementos, siempre en este orden:
 *  1. Marca de la plataforma → el catálogo (`CATALOGO_HREF`, que muestra el catálogo aunque la
 *     identidad vea un solo PI).
 *  2. Título del PI, `<código> · <nombre>` → la vista de entrada del PI, sin drill ni parámetros.
 *  3. Vista actual (`› <vista>`): solo indica; el drill se navega en el cuerpo («← Volver»).
 *  4. Bandeja y avatar.
 *  5. Marca de la organización → el destino que declare la instancia; sin destino, sin enlace.
 *
 * La instancia puede llevar la marca de la organización al otro extremo (`organizacion.lado:
 * izquierda`): entonces va primera, a la izquierda de la de la plataforma, y el resto conserva su orden.
 * Por omisión (`derecha`) la barra es la de siempre, byte a byte.
 *
 * La estructura es del Producto: el theme solo pone colores y tipografía (las reglas usan sus variables
 * con fallback). En papel no va: el PDF y el reporte congelado son documentos, no navegación.
 */

import { escapeHtml } from './markdown'

/** Ruta del catálogo que no se resuelve al único PI visible (`/` a secas sí lo hace). */
export const CATALOGO_HREF = '/?catalogo'

/** Una marca: nombre (texto alternativo o rótulo) y, opcionales, logo y destino. */
export interface BrandMark {
  nombre: string
  /** `data:` URI o URL del logo. Sin logo, la marca es su nombre en texto. */
  logo?: string
  /** Solo la organización: a dónde lleva su marca. Vacío ⇒ la marca no enlaza. */
  url?: string
  /** Solo la organización: en qué extremo de la barra va. Ausente ⇒ `derecha` (la barra de siempre). */
  lado?: BrandSide
}

/** Extremo de la barra donde va la marca de la organización (`VERGIS_BRAND` → `organizacion.lado`). */
export type BrandSide = 'izquierda' | 'derecha'

/** El vocabulario cerrado de `organizacion.lado`. */
export const BRAND_SIDES: readonly BrandSide[] = ['izquierda', 'derecha']

/** La marca de la instancia (`VERGIS_BRAND`), ya resuelta por el serving. */
export interface InstanceBrand {
  plataforma: BrandMark
  organizacion?: BrandMark
}

/** Lo que el serving pasa al render de un PI vivo para componer la barra. */
export interface TopbarParams extends InstanceBrand {
  /** Destino del título: la vista de entrada del PI (`/<slug>`). */
  inicioUrl: string
  /** El menú de identidad (`avatarMenu` del nodo), ya renderizado. Sin identidad, ausente. */
  avatar?: string
}

/** Lo que dibuja la barra, ya decidido por quien la llama. */
export interface TopbarView extends InstanceBrand {
  titulo: string
  /** Destino del título. Ausente ⇒ el título no enlaza (catálogo: ya se está ahí). */
  tituloHref?: string
  /** Nombre de la vista actual. Ausente ⇒ no se dibuja. */
  vista?: string
  /** El botón de la bandeja, ya renderizado (solo en un PI). */
  bandeja?: string
  avatar?: string
  /** Relleno lateral de la página (px) que la barra anula; sin declarar, el de la hoja (`--vpad`). */
  pagePad?: number
}

/** El separador de la marca de la organización cuando va a la izquierda (ver `marcaOrganizacion`). */
const ORG_IZQ_STYLE = 'padding-left:0;border-left:none;padding-right:12px;border-right:1px solid var(--border,#e2e8f0)'

/** Marca de la plataforma: siempre enlaza al catálogo. */
function marcaPlataforma(p: BrandMark): string {
  const nombre = escapeHtml(p.nombre)
  const logo = p.logo ? `<img class="vtop-logo" src="${escapeHtml(p.logo)}" alt="${nombre}">` : ''
  return (
    `<a class="vtop-plat${p.logo ? ' con-logo' : ''}" href="${CATALOGO_HREF}" title="Ir al catálogo" aria-label="${nombre} · ir al catálogo">` +
    `${logo}<span class="vtop-plat-nombre">${nombre}</span></a>`
  )
}

/**
 * Marca de la organización: enlaza solo si la instancia declaró su destino. A la izquierda lleva la
 * clase `vtop-org-izq` y su separador pasa al lado que da a la marca de la plataforma. Ese separador va
 * en el atributo `style` y no en `TOPBAR_CSS` a propósito: así la barra con `derecha` (u omitido) sale
 * byte a byte igual que antes de existir `lado`, hoja de estilo incluida. En el teléfono la oculta la
 * misma regla de siempre (`.vtop-org`), en los dos lados.
 */
function marcaOrganizacion(o: BrandMark): string {
  const nombre = escapeHtml(o.nombre)
  const cara = o.logo ? `<img class="vtop-logo" src="${escapeHtml(o.logo)}" alt="${nombre}">` : `<span class="vtop-org-nombre">${nombre}</span>`
  const url = (o.url ?? '').trim()
  const attrs = o.lado === 'izquierda' ? `class="vtop-org vtop-org-izq" style="${ORG_IZQ_STYLE}"` : 'class="vtop-org"'
  return url
    ? `<a ${attrs} href="${escapeHtml(url)}" title="${nombre}" rel="noopener">${cara}</a>`
    : `<span ${attrs} title="${nombre}">${cara}</span>`
}

/** La barra. Sin `organizacion`, su lugar queda vacío; el resto existe siempre. */
export function renderTopBar(v: TopbarView): string {
  const titulo = escapeHtml(v.titulo)
  const pi = v.tituloHref
    ? `<a class="vtop-pi" href="${escapeHtml(v.tituloHref)}" title="Ir al inicio de «${titulo}»">${titulo}</a>`
    : `<span class="vtop-pi">${titulo}</span>`
  const vista = v.vista ? `<span class="vtop-vista" aria-label="Vista actual">› ${escapeHtml(v.vista)}</span>` : ''
  const orgIzq = v.organizacion?.lado === 'izquierda'
  return (
    `<header class="vtop" role="banner"${v.pagePad != null ? ` style="--vpad:${Math.max(0, Math.round(v.pagePad))}px"` : ''}>` +
    (v.organizacion && orgIzq ? marcaOrganizacion(v.organizacion) : '') +
    marcaPlataforma(v.plataforma) +
    `<div class="vtop-ident">${pi}${vista}</div>` +
    `<div class="vtop-acc">${v.bandeja ?? ''}${v.avatar ? `<div class="vtop-avatar">${v.avatar}</div>` : ''}</div>` +
    (v.organizacion && !orgIzq ? marcaOrganizacion(v.organizacion) : '') +
    `</header>`
  )
}

/**
 * Botón de la bandeja en la barra: el mismo `label` del interruptor CSS de siempre. En un reporte
 * (CAP-239) la bandeja abre en sus anotaciones, y el botón lo dice: «Anotaciones N».
 */
export function renderTopBarTray(anotaciones?: number): string {
  if (anotaciones !== undefined) {
    return (
      `<label for="vergis-tray-toggle" class="vtop-tray vtop-tray-notas" title="Anotaciones y bandeja" aria-label="Abrir las anotaciones">` +
      `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 4h11M2.5 8h11M2.5 12h7"/></svg>` +
      `<span class="vtop-tray-txt">Anotaciones</span><span class="vtop-nanot">${Math.max(0, Math.trunc(anotaciones))}</span><span class="faceta-count" id="vergis-count"></span>` +
      `</label>`
    )
  }
  return (
    `<label for="vergis-tray-toggle" class="vtop-tray" title="Bandeja" aria-label="Abrir la bandeja">` +
    `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M2 4.5h12M2 8h12M2 11.5h12"/><circle cx="6" cy="4.5" r="1.7" fill="currentColor" stroke="none"/><circle cx="10.5" cy="8" r="1.7" fill="currentColor" stroke="none"/><circle cx="5" cy="11.5" r="1.7" fill="currentColor" stroke="none"/></svg>` +
    `<span class="vtop-tray-txt">Bandeja</span><span class="faceta-count" id="vergis-count"></span>` +
    `</label>`
  )
}

/**
 * CSS de la barra. Usa las variables del theme del PI (`--panel`, `--fg`, `--fg-dim`, `--green`) y, en
 * su ausencia, las del catálogo (`--card`, `--muted`, `--accent`), con un fallback claro al final.
 * `--vpad` es el relleno lateral de la página: la barra lo anula con margen negativo para ir de borde a
 * borde y pegarse arriba.
 *
 * La banda de contexto (`.vctxbar`, también sticky) se apila DEBAJO de la barra: su `top` es el alto
 * de la barra (`min-height:50px`; nada en ella envuelve). Sin esa regla las dos se pegan en `top:0` y la
 * barra, que va encima, tapa la banda al bajar.
 *
 * Teléfono: se ocultan, en este orden, la vista actual, el nombre de la plataforma (queda su logo) y la
 * marca de la organización (a la derecha o a la izquierda). El título, la bandeja y el avatar no se ocultan nunca.
 */
export const TOPBAR_CSS = `
.vtop{position:sticky;top:0;z-index:40;display:flex;align-items:center;gap:12px;min-height:50px;box-sizing:border-box;padding:7px var(--vpad,20px);margin:calc(-1 * var(--vpad,20px)) calc(-1 * var(--vpad,20px)) 16px;background:var(--panel,var(--card,#fff));color:var(--fg,#1f2937);border-bottom:1px solid var(--border,#e2e8f0);font-size:14px;line-height:1.25}
.vtop a{color:inherit;text-decoration:none}
.vtop-plat{display:inline-flex;align-items:center;gap:8px;flex:none;padding-right:12px;border-right:1px solid var(--border,#e2e8f0);font-weight:600;white-space:nowrap}
.vtop-logo{display:block;height:30px;width:auto;max-width:132px;object-fit:contain}
.vtop-ident{display:flex;align-items:baseline;gap:8px;flex:1;min-width:0}
.vtop-pi{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
a.vtop-pi:hover,.vtop-plat:hover{color:var(--green,var(--accent,#2563eb))}
.vtop-vista{flex:none;max-width:40%;color:var(--fg-dim,var(--muted,#64748b));font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vtop-acc{display:flex;align-items:center;gap:10px;flex:none}
.vtop-tray{display:inline-flex;align-items:center;gap:6px;cursor:pointer;padding:6px 10px;border:1px solid var(--border,#e2e8f0);border-radius:7px;font-size:12.5px;color:var(--fg,#1f2937);background:var(--card,transparent);user-select:none}
.vtop-tray:hover,.vtop-tray:has(.faceta-count:not(:empty)){color:var(--green,var(--accent,#2563eb));border-color:var(--green,var(--accent,#2563eb))}
.vtop-tray .faceta-count:not(:empty){font-size:10px;font-weight:700}
.vtop-tray-notas{color:var(--green,var(--accent,#2563eb));border-color:var(--green,var(--accent,#2563eb))}.vtop-nanot{font-weight:700;font-size:12px}
.vtop-org{display:inline-flex;align-items:center;flex:none;padding-left:12px;border-left:1px solid var(--border,#e2e8f0);font-size:12px;color:var(--fg-dim,var(--muted,#64748b));white-space:nowrap}
.vtop .avm{position:relative;top:auto;right:auto;z-index:auto}
.vtop .av{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:50%;background:var(--green,var(--accent,#2563eb));color:var(--bg,#fff);font-weight:700;font-size:12px;cursor:pointer;list-style:none;user-select:none}
.vtop .av::-webkit-details-marker{display:none}.vtop .av::marker{content:""}
.vtop .avmenu{position:absolute;right:0;top:40px;z-index:60;background:var(--panel,var(--card,#fff));border:1px solid var(--border,#e2e8f0);border-radius:11px;padding:6px;min-width:188px;box-shadow:0 10px 30px rgba(0,0,0,.28)}
.vtop .avmenu a,.vtop .avmenu button{display:block;width:100%;box-sizing:border-box;text-align:left;padding:8px 11px;border-radius:7px;color:var(--fg,#1f2937);font-size:13px;background:none;border:none;cursor:pointer;font-family:inherit;text-decoration:none}
.vtop .avmenu a:hover,.vtop .avmenu button:hover{background:var(--bg,#f1f5f9)}
.vtop .avhead{font-size:11px;color:var(--fg-dim,var(--muted,#64748b));padding:6px 11px 8px;border-bottom:1px solid var(--border,#e2e8f0);margin-bottom:4px;word-break:break-all}
.vtop .avhead .avrole{display:block;margin-top:4px;font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:var(--green,var(--accent,#2563eb));word-break:normal}
.vtop .avmenu .sep{border-top:1px solid var(--border,#e2e8f0);margin:4px 0}
.vtop .avmenu .avlbl{font-size:10px;color:var(--fg-dim,var(--muted,#64748b));text-transform:uppercase;letter-spacing:.05em;padding:6px 11px 2px}
.app-header-asof{justify-content:flex-end;margin-bottom:12px;padding-right:0}
.vtop~.vctxbar{top:50px}
@media (max-width:900px){.vtop-vista{display:none}}
@media (max-width:640px){.vtop{gap:8px}.vtop-plat{padding-right:8px}.vtop-plat.con-logo .vtop-plat-nombre{display:none}.vtop-tray-txt{display:none}}
@media (max-width:480px){.vtop-org{display:none}}
@media print{.vtop{display:none}}
`
