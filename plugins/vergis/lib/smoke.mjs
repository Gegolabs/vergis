// smoke.mjs — `vergis-ops smoke`: ¿cada Let responde, en cada una de sus vistas, con la identidad de
// sondeo? Núcleo portado del smoke del primer adoptante (la sonda que cerró P-187, P-206 y el cruce de
// P-144), con sus lecciones con nombre intactas:
//
//   · La sonda entra con la IDENTIDAD DE SERVICIO de la corrida (`acceso.mjs`): por el BORDE público
//     (por omisión) o, con `--anillo <contenedor>`, dentro de ese anillo. Nunca firma como otro. Por el
//     borde mide la cadena entera —TLS, borde, nodo, spec, gobierno/RLS, dato— salvo el login humano del
//     SSO, que una máquina no hace.
//   · Las vistas se DERIVAN de los specs (`pages[].id`), jamás se cablean: por el borde, de los specs del
//     ESPEJO (que `parity` garantiza iguales a los montados); dentro del anillo, de los montados. La 1ª en `/<slug>`,
//     las demás en `/<slug>?page=<id>`. Un `?page=` desconocido NO da 404: cae en silencio a la 1ª vista
//     con 200 (P-206) ⇒ se coteja QUÉ vista sirvieron, leyendo la nav.
//   · Las vistas de drill (las que declaran `context:`) exigen `?ctx.*`: se LISTAN como no medidas.
//   · La ruta se normaliza (el router quita UN solo `/`: `//pi-01` daba 404 en todos los Lets sanos, P-187).
//   · El inventario se RECONCILIA con `/healthz`: si los Lets probados ≠ `lets.total`, es medición a
//     medias (7), no un verde.
//   · La variable del grupo no se llama `GROUPS` en ningún shell: en bash es un arreglo especial y la
//     asignación se ignora en silencio (la sonda forjaba el gid del usuario).
//
// Inyector `PROBE_FAULT` (solo controles negativos; cada valor solo puede DAÑAR la medición):
//   mute → 5 · nonce → 3 · count → 7 · page → 1

import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { EXIT, fail, out, err, worst } from './util.mjs'
import { resolveInstallation, requireKey, localPath, mirrorRoot } from './declaration.mjs'
import { identidadDe, correrSonda } from './acceso.mjs'

const SMOKE_JS = String.raw`
const cfg = JSON.parse(Buffer.from(process.env.VO_CFG || '', 'base64').toString('utf8'))
const { readdirSync, readFileSync } = await import('node:fs')
const servedPage = (t) => { const am = t.match(/<a href="\?page=([^"&]*)[^"]*" class="active"/); return am ? decodeURIComponent(am[1]) : '' }
async function pedir(url) {
  try {
    const r = await fetch(BASE + url, { headers: cabeceras(), signal: AbortSignal.timeout(120000) })
    return { status: r.status, text: await r.text() }
  } catch (e) { return { status: null, error: String(e && e.message).slice(0, 100) } }
}
if (cfg.mode === 'all') {
  const DIR = process.env.VERGIS_SPECS_DIR || '/specs'
  const slugify = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const pagesOf = (txt) => {
    const out = []; let inP = false, cur = null
    for (const ln of txt.split(/\r?\n/)) {
      if (/^pages:/.test(ln)) { inP = true; continue }
      if (!inP) continue
      if (/^[^ \t#]/.test(ln)) break
      const mi = ln.match(/^  - id:[ \t]*["']?([A-Za-z0-9_-]+)/)
      if (mi) { cur = { id: mi[1], ctx: false }; out.push(cur); continue }
      if (cur && /^    context:/.test(ln)) cur.ctx = true
    }
    return out
  }
  let pis = []
  try {
    // Por el borde, los specs vienen del ESPEJO en la config; dentro del anillo, de los montados.
    const fuentes = cfg.specs ? cfg.specs : readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f) && !f.startsWith('._')).sort().map((f) => ({ f, txt: readFileSync(DIR + '/' + f, 'utf8') }))
    for (const { txt } of fuentes) {
      const m = txt.match(/^identity:\s*$([\s\S]*?)(?=^\S)/m)
      const c = (m ? m[1] : txt).match(/^\s+code:\s*["']?([^"'\r\n]+)/m)
      if (!c) continue
      const pg = pagesOf(txt)
      pis.push({ slug: slugify(c[1].trim()), nav: pg.filter((p) => !p.ctx).map((p) => p.id), drill: pg.filter((p) => p.ctx).map((p) => p.id) })
    }
  } catch (e) { console.log('SPECS-ERROR ' + String(e).slice(0, 120)) }
  { const seen = new Set(); pis = pis.filter((p) => seen.has(p.slug) ? false : (seen.add(p.slug), true)) }
  let hz = {}; let hzerr = ''
  try {
    const r = await fetch(BASE + '/healthz', { headers: cabeceras(), signal: AbortSignal.timeout(10000) })
    if (r.status === 401 || r.status === 403) throw new Error('/healthz respondió ' + r.status + (r.status === 403 ? ': la identidad no declara la superficie healthz' : ': credencial rechazada'))
    hz = JSON.parse(await r.text())
  } catch (e) { hzerr = String(e && e.message || e) }
  let ok = 0, bad = 0, errs = 0, vistas = 0, drill = 0
  for (const p of pis) {
    const nav = p.nav.length ? p.nav : [null]
    let pok = 0
    for (let i = 0; i < nav.length; i++) {
      const id = nav[i]
      let url = '/' + p.slug + (i === 0 ? '' : '?page=' + encodeURIComponent(id))
      if (cfg.faultPage && i > 0) url = '/' + p.slug + '?page=NO-EXISTE-' + i
      const etiq = p.slug + (i === 0 ? '' : '?page=' + id)
      vistas++
      const r = await pedir(url)
      if (r.status === null) { console.log('ERR ' + etiq + ' no se pudo pedir: ' + r.error); errs++; continue }
      const served = servedPage(r.text)
      const pedida = id != null ? (cfg.faultPage && i > 0 ? 'NO-EXISTE-' + i : id) : (p.nav.length ? p.nav[0] : '')
      let nota = ''
      if (pedida && served && served !== pedida) nota = ' SIRVIÓ page=' + served + ' (pedí ' + pedida + '; un ?page= desconocido cae en silencio a la 1ª vista)'
      else if (pedida && !served && p.nav.length > 1) nota = ' sin nav en el HTML: no pude cotejar QUÉ vista sirvieron'
      const bien = r.status === 200 && !nota.startsWith(' SIRVIÓ')
      if (bien) { ok++; pok++ } else { bad++; console.log('MAL ' + etiq + ' status=' + r.status + ' bytes=' + r.text.length + nota) }
      if (bien && nota) console.log('NOTA ' + etiq + nota)
    }
    console.log('LET ' + p.slug + ' vistas=' + nav.length + ' ok=' + pok + (p.drill.length ? ' drill-no-medidas=' + p.drill.join(',') : ''))
    drill += p.drill.length
  }
  if (hzerr) console.log('ERR healthz no se pudo leer: ' + hzerr.slice(0, 100))
  const hzb = (hz.lets && hz.lets.total != null) ? hz.lets : hz.pis
  const total = (hzb && hzb.total != null ? hzb.total : -1) + (cfg.faultCount ? 1 : 0)
  const serving = (hzb && hzb.serving != null ? hzb.serving : -1)
  console.log('SMOKE pis=' + pis.length + ' vistas=' + vistas + ' ok=' + ok + ' mal=' + bad + ' err=' + errs + ' drill=' + drill + ' hz_total=' + total + ' hz_serving=' + serving + ' hz_block=' + (hz.lets ? 'lets' : hz.pis ? 'pis' : '-'))
} else if (cfg.mode === 'route') {
  const r = await pedir('/' + cfg.route)
  if (r.status === null) { console.log('ROUTE-ERR ' + r.error); process.exit(0) }
  const served = cfg.page ? servedPage(r.text) : ''
  console.log('ROUTE status=' + r.status + ' bytes=' + r.text.length + (cfg.page ? ' served=' + (served || '-') : ''))
  for (const n of cfg.needles || []) console.log('NEEDLE ' + Buffer.from(n).toString('base64') + ' ' + (r.text.split(n).length - 1))
} else if (cfg.mode === 'rls') {
  for (const c of cfg.checks) {
    const r = await pedir('/' + c.route)
    if (r.status === null) { console.log('RLS-ERR ' + c.route + ' ' + c.identity + ' ' + r.error); continue }
    const faltan = (c.present || []).filter((n) => !r.text.includes(n))
    const sobran = (c.absent || []).filter((n) => r.text.includes(n))
    const ok = r.status === 200 && !faltan.length && !sobran.length
    console.log('RLS ' + (ok ? 'OK' : 'MAL') + ' ' + c.route + ' ' + c.identity + ' status=' + r.status + (faltan.length ? ' faltan=' + Buffer.from(JSON.stringify(faltan)).toString('base64') : '') + (sobran.length ? ' sobran=' + Buffer.from(JSON.stringify(sobran)).toString('base64') : ''))
  }
}
`

/**
 * Los specs para derivar las vistas cuando la sonda va por el BORDE: los del espejo. `probe_specs` si
 * la instalación lo declara; si no, la familia `specs` del espejo. Dentro del anillo no hacen falta.
 */
function specsDelEspejo(decl, ins) {
  let dir = ins.probe_specs ? localPath(decl, ins.probe_specs) : null
  if (!dir) {
    const fam = (ins.mirror?.families ?? []).find((f) => f.id === 'specs' && f.kind === 'sweep')
    if (fam) dir = join(mirrorRoot(decl, ins), fam.local)
  }
  if (!dir) fail(EXIT.NOT_RUN, `smoke por el borde: la instalación «${ins.id}» no declara «probe_specs» ni una familia «specs» en el espejo, y las vistas se derivan de los specs (sin specs no hay inventario que medir)`)
  if (!existsSync(dir)) fail(EXIT.NOT_RUN, `smoke por el borde: el directorio de specs ${dir} no existe`)
  return readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f) && !f.startsWith('._'))
    .sort()
    .map((f) => ({ f, txt: readFileSync(join(dir, f), 'utf8') }))
}

function normalizeRoute(raw) {
  const [path, q] = raw.split('?')
  const route = path.replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/').toLowerCase()
  if (!route) fail(EXIT.NOT_RUN, `la ruta quedó vacía tras normalizar «${raw}» (la raíz no es un Let; usa smoke sin ruta)`)
  if (/[^a-z0-9/_-]/.test(route)) fail(EXIT.NOT_RUN, `la ruta «${route}» tiene caracteres fuera de [a-z0-9/_-]`)
  let page = ''
  if (q !== undefined) {
    if (!q.startsWith('page=')) fail(EXIT.NOT_RUN, `de la query solo se admite «?page=<id>» (llegó «?${q}»): los drills (?ctx.*) no se pueden inventar`)
    page = q.slice(5)
    if (!/^[A-Za-z0-9_-]+$/.test(page)) fail(EXIT.NOT_RUN, `«?page=${page}»: el id de vista va en [A-Za-z0-9_-]`)
  }
  const norm = route + (page ? `?page=${page}` : '')
  if (norm !== raw) err(`ℹ ruta normalizada: «${raw}» → «${norm}» (el router del nodo no tolera slashes de más — P-187)`)
  return { route: norm, page }
}

const FAULT = () => process.env.PROBE_FAULT || ''

async function remote(decl, ins, cfg, ident, o, verb) {
  const f = FAULT()
  if (f && !['mute', 'nonce', 'count', 'page'].includes(f)) fail(EXIT.NOT_RUN, `PROBE_FAULT=«${f}» no existe (mute · nonce · count · page)`)
  if (f) err(`!! PROBE_FAULT=${f} — INYECTOR DE FALLAS ACTIVO (solo controles negativos) !!`)
  // `mute` y `nonce` son fallas del TRANSPORTE de la instalación: solo existen dentro del anillo.
  if ((f === 'mute' || f === 'nonce') && !o.anillo) fail(EXIT.NOT_RUN, `PROBE_FAULT=${f} es una falla del transporte de la instalación: va con --anillo <contenedor>`)
  return correrSonda(decl, ins, { js: SMOKE_JS, cfg, ident, anillo: o.anillo, verb, inyectar: { mute: f === 'mute', crossed: f === 'nonce' } })
}

/** Smoke total: todas las vistas de todos los Lets, reconciliado con /healthz. Devuelve el código. */
export async function smokeAll(decl, ins, o, { quiet = false } = {}) {
  const id = identidadDe(ins, o.identity, 'smoke')
  const f = FAULT()
  const r = await remote(decl, ins, { mode: 'all', faultCount: f === 'count', faultPage: f === 'page', ...(o.anillo ? {} : { specs: specsDelEspejo(decl, ins) }) }, id, o, 'smoke')
  const say = quiet ? () => {} : out
  const s = r.lines.find((l) => l.startsWith('SMOKE '))
  if (!s) fail(EXIT.MUTE, `smoke: el anillo no devolvió el resumen (¿node reventó dentro del contenedor?)\n${r.lines.slice(-5).map((l) => `   | ${l}`).join('\n')}`)
  const kv = Object.fromEntries(s.slice(6).split(' ').map((p) => p.split('=')))
  const N = Number(kv.pis), V = Number(kv.vistas), OK = Number(kv.ok), MAL = Number(kv.mal), ERR = Number(kv.err), DRILL = Number(kv.drill), HZT = Number(kv.hz_total)
  say(`== vergis-ops smoke · ${ins.id} · ${r.via} · identidad ${id.id} (${id.servicio}) ==`)
  for (const l of r.lines) if (/^(LET|MAL|ERR|NOTA|SPECS-ERROR) /.test(l)) say(`   ${l}`)
  say(`   -- ${N} Let(s) · ${V} vista(s) · ok ${OK} · mal ${MAL} · err ${ERR} · drill no medidas ${DRILL} · /healthz total=${HZT} serving=${kv.hz_serving} (${kv.hz_block}) --`)
  say(o.anillo ? '   (mide el anillo nombrado desde dentro, con la identidad de servicio: el borde queda fuera)' : '   (mide por el borde público con la identidad de servicio: el login humano del SSO queda fuera)')
  // Un motor sin servibilidad por Let publica /healthz SIN bloque de conteos (el predicado de anillos lo
  // admite: queda en la fase). Ahí no hay contra qué reconciliar: se dice, y el inventario es el de los
  // specs montados. Un /healthz ilegible, en cambio, sigue siendo medición a medias.
  const sinConteos = kv.hz_block === '-' && HZT === -1 && !r.lines.some((l) => l.startsWith('ERR healthz'))
  if (sinConteos) say('   ℹ el nodo no publica conteos de Lets en /healthz (motor sin servibilidad por Let): la reconciliación no aplica; el inventario es el de los specs montados.')
  if (N === 0 || (!sinConteos && N !== HZT) || ERR > 0) {
    say(`⚠ MEDICIÓN PARCIAL (exit 7): se probaron ${N} Let(s) y /healthz declara ${HZT}${ERR ? `, con ${ERR} vista(s) que no se pudieron pedir` : ''}. Lo no medido no cuenta como OK.`)
    return EXIT.PARTIAL
  }
  if (MAL > 0) {
    say(`⚠ HALLAZGO (exit 1): ${MAL} de ${V} vista(s) no respondieron 200 o sirvieron otra vista. El instrumento midió bien; el terreno está mal.`)
    return EXIT.FINDING
  }
  say(`✓ SMOKE VERDE (exit 0): ${OK}/${V} vistas de ${N} Lets en 200, cada una sirviendo la vista pedida, reconciliado con /healthz.${DRILL ? ` ${DRILL} vista(s) de drill quedaron fuera (exigen ?ctx.*).` : ''}`)
  return EXIT.OK
}

/** Las comprobaciones de RLS declaradas. `null` si la instalación no declara ninguna. */
export async function smokeRls(decl, ins, { quiet = false, anillo } = {}) {
  const checks = ins.rls_checks ?? []
  if (!checks.length) return null
  const ids = requireKey(ins, 'probe_identities', 'smoke --rls')
  for (const c of checks) if (!ids.some((i) => i.id === c.identity)) fail(EXIT.NOT_RUN, `rls_checks: la identidad «${c.identity}» no está en probe_identities`)
  // Una corrida de sonda POR IDENTIDAD: cada una entra con su propio token, y es el nodo quien la
  // resuelve — la sonda no declara ni forja quién es.
  const lines = []
  for (const id of ids.filter((i) => checks.some((c) => c.identity === i.id))) {
    const suyas = checks.filter((c) => c.identity === id.id)
    const r = await remote(decl, ins, { mode: 'rls', checks: suyas }, id, { anillo }, 'smoke --rls')
    lines.push(...r.lines.filter((l) => l.startsWith('RLS')))
  }
  const say = quiet ? () => {} : out
  let code = EXIT.OK
  for (const l of lines) {
    const dec = l.replace(/(faltan|sobran)=(\S+)/g, (_, k, v) => `${k}=${Buffer.from(v, 'base64').toString('utf8')}`)
    say(`   ${dec}`)
    if (l.startsWith('RLS-ERR')) code = worst([code, EXIT.PARTIAL])
    else if (l.startsWith('RLS MAL')) code = worst([code, EXIT.FINDING])
  }
  if (lines.length !== checks.length) code = worst([code, EXIT.PARTIAL])
  return code
}

export async function runSmoke(common, o) {
  const { decl, ins } = resolveInstallation(common)
  const raw = o._[0]
  if (!raw) {
    let code = await smokeAll(decl, ins, o)
    if (o.rls) {
      out('   -- RLS por identidad (rls_checks) --')
      const c = await smokeRls(decl, ins, { anillo: o.anillo })
      if (c === null) out('   RLS no verificada: la instalación no declara rls_checks.')
      else code = worst([code, c])
    }
    return code
  }
  const { route, page } = normalizeRoute(raw)
  const needles = [o.needle ?? []].flat()
  for (const n of needles) if (/['`$\\]/.test(n)) fail(EXIT.NOT_RUN, `needle con carácter no admitido (' \` $ \\): «${n}»`)
  const id = identidadDe(ins, o.identity, 'smoke')
  const r = await remote(decl, ins, { mode: 'route', route, page, needles }, id, o, 'smoke')
  const e = r.lines.find((l) => l.startsWith('ROUTE-ERR '))
  if (e) { out(`✗ NO PUDE MEDIR (exit 5): el fetch al nodo falló (${r.via}) — ${e.slice(10)}`); return EXIT.MUTE }
  const st = r.lines.find((l) => l.startsWith('ROUTE '))
  if (!st) fail(EXIT.MUTE, 'el anillo no devolvió el status de la ruta')
  const kv = Object.fromEntries(st.slice(6).split(' ').map((p) => p.split('=')))
  out(`== vergis-ops smoke ${route} · ${ins.id} · ${r.via} · identidad ${id.id} (${id.servicio}) ==`)
  out(`   status ${kv.status} · ${kv.bytes} B${page ? ` · vista servida ${kv.served}` : ''}`)
  let code = EXIT.OK
  for (const l of r.lines.filter((x) => x.startsWith('NEEDLE '))) {
    const [, n, c] = l.split(' ')
    const txt = Buffer.from(n, 'base64').toString('utf8')
    out(`   «${txt}»: ${c}`)
    if (Number(c) === 0) code = EXIT.FINDING
  }
  if (kv.status === '401') { out(`✗ NO PUDE ENTRAR (exit 5): la credencial de ${id.servicio} fue rechazada (401: vencida, revocada o de otra instancia).`); return EXIT.MUTE }
  if (kv.status !== '200') { out(`⚠ HALLAZGO (exit 1): ${route} respondió ${kv.status}, no 200${kv.status === '403' ? ' (403: fuera del alcance de la identidad)' : ''}.`); return EXIT.FINDING }
  if (page && kv.served !== '-' && kv.served !== page) { out(`⚠ HALLAZGO (exit 1): pedí ?page=${page} y sirvieron ?page=${kv.served} (un id inexistente cae en silencio a la 1ª vista).`); return EXIT.FINDING }
  if (page && kv.served === '-') out('   ℹ el HTML no trae nav: QUÉ vista sirvieron no está medido.')
  out(code === EXIT.OK ? '✓ MEDÍ (exit 0).' : '⚠ HALLAZGO (exit 1): alguna needle no aparece.')
  return code
}
