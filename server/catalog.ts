/**
 * Render del CATÁLOGO de PIs (índice `/`). Función pura (sin efectos de servidor) para poder testearla
 * y previsualizarla aislada. Va bajo la BARRA SUPERIOR de la plataforma (CAP-238) — la misma de cada PI,
 * con las dos marcas de la instancia y el AVATAR de identidad (`avatarMenu` en `ui.ts`).
 */
import { escapeHtml, renderTopBar, TOPBAR_CSS, type InstanceBrand } from '@vergis/capabilities'
import { AVATAR_CSS, TOKENS_CSS } from './ui'
import { VERGIS_VERSION } from '../packages/capabilities/src/version'

export interface CatalogItem {
  code: string
  slug: string
  name: string
  /** Dueño del PI (gobierno). Vacío = sin asignar. */
  owner?: string
  /** Colaboradores ESPECÍFICOS del PI (líder técnico + compartidos ad-hoc; ya resueltos a etiqueta). */
  collaborators?: string[]
  /** Colaboradores por DEFAULT vigentes (grupos transversales, p.ej. Centro de Excelencia): no se
   * listan por PI (serían iguales en todos), solo se anotan en un tooltip. Quitables por PI. */
  defaultCollaborators?: string[]
}

/** Columna de gobierno (derecha de la tarjeta): 2 líneas justificadas a la derecha — Dueño y
 * Colaboradores específicos, con un ⓘ que explicita los colaboradores default (transversales,
 * p.ej. Centro de Excelencia) que ese PI tiene vigentes pero que no se listan por fila. */
function govLine(it: CatalogItem): string {
  const owner = it.owner ? escapeHtml(it.owner) : '<span class="na">— sin asignar</span>'
  const collabs = it.collaborators && it.collaborators.length ? it.collaborators.map(escapeHtml).join(', ') : '<span class="na">—</span>'
  const info = it.defaultCollaborators && it.defaultCollaborators.length
    ? ` <span class="ginfo" title="También colabora por default (acceso transversal a todos los PIs, quitable por PI): ${escapeHtml(it.defaultCollaborators.join(', '))}">ⓘ</span>`
    : ''
  return `<div class="gov"><div class="gl"><span class="gk">Dueño ·</span> ${owner}</div><div class="gl"><span class="gk">Colaboradores ·</span> ${collabs}${info}</div></div>`
}

export function indexHtml(
  items: CatalogItem[],
  title: string,
  opts: { brand?: InstanceBrand; avatar?: string; cargar?: boolean } = {},
): string {
  const lis = items.map((r) => `<li><a href="/${encodeURIComponent(r.slug)}"><div class="pi-id"><span class="c">${escapeHtml(r.code)}</span> ${escapeHtml(r.name)}</div>${govLine(r)}</a></li>`).join('')
  // Sin marca declarada (un llamador que no es el serving), la plataforma es el título en texto.
  const brand: InstanceBrand = opts.brand ?? { plataforma: { nombre: title } }
  const barra = renderTopBar({ plataforma: brand.plataforma, organizacion: brand.organizacion, titulo: title, avatar: opts.avatar })
  // La versión ENLAZA a `/novedades` (issue #308), igual que el pie de la bandeja: el catálogo es la
  // otra puerta por la que un consumidor llega sin pasar por un PI. Sin versión declarada, el pie
  // queda byte a byte como estaba — jamás un número fantasma.
  const version = VERGIS_VERSION ? ` · <a href="/novedades">v${escapeHtml(VERGIS_VERSION)}</a>` : ''
  // Theme oscuro (default, gruvbox) / blanco — vía CSS vars + data-theme; el toggle vive en el avatar.
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><style>
${TOKENS_CSS}
body{--vpad:40px;font-family:-apple-system,system-ui,sans-serif;background:var(--bg);color:var(--fg);margin:0;padding:40px;transition:background .15s,color .15s;min-height:100vh;box-sizing:border-box;display:flex;flex-direction:column}
.head{display:flex;gap:14px;align-items:center;justify-content:flex-end;margin-bottom:6px}.head:empty{display:none}
ul{list-style:none;padding:0;max-width:680px}li a{display:flex;justify-content:space-between;align-items:center;gap:18px;padding:13px 16px;margin:8px 0;background:var(--card);border:1px solid var(--border);border-radius:10px;color:var(--fg);text-decoration:none}
li a:hover{border-color:var(--accent)}.c{font-family:ui-monospace,Menlo,monospace;color:var(--accent);font-weight:700}.f{margin-top:auto;padding-top:24px;color:var(--muted);font-size:11px;opacity:.7}
.f a{color:var(--muted);text-decoration:none}.f a:hover{color:var(--accent);text-decoration:underline}
.head .cargar{font-size:13px;font-weight:600;color:var(--accent);text-decoration:none;border:1px solid var(--border);border-radius:8px;padding:7px 12px}.head .cargar:hover{border-color:var(--accent)}
.pi-id{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gov{flex:none;text-align:right;font-size:11px;color:var(--muted);line-height:1.5;white-space:nowrap}.gov .gk{text-transform:uppercase;letter-spacing:.04em;font-size:9px;opacity:.7}.gov .na{font-style:italic;opacity:.7}.gov .ginfo{cursor:help;opacity:.6;margin-left:2px}
${AVATAR_CSS}${TOPBAR_CSS}
@media (max-width:640px){body{--vpad:16px;padding:16px}}</style></head>
<body>${barra}<div class="head">${opts.cargar ? '<a class="cargar" href="/cargar">Cargar archivos</a>' : ''}</div><ul>${lis}</ul><div class="f">Powered by Vergis${version}</div>
<script>
(function(){var t='oscuro';try{t=localStorage.getItem('vergis:index-theme')||'oscuro'}catch(e){}document.documentElement.setAttribute('data-theme',t)})();
</script></body></html>`
}
