// leer.mjs — `vergis-ops leer <ruta>`: pedir UNA ruta del nodo con la identidad de servicio de la
// corrida y devolver lo que sirvió. Es el reemplazo directo de los scripts de sondeo ad hoc que pedían
// al nodo por detrás del borde firmando como otro (diseño `work/022-acceso-de-agentes` §6.1).
//
//   leer <ruta> [--identity id] [--anillo <contenedor>] [--resumen]
//
// Por omisión imprime el cuerpo tal cual; con `--resumen`, status, bytes, título y la vista servida.
// Salida: 0 sirvió (200) · 1 hallazgo (otro status) · 5 no pude entrar (sin token legible, o 401:
// credencial rechazada) · 6 fuera de alcance (403). 2 si la ruta o la declaración no sirven.

import { EXIT, fail, out } from './util.mjs'
import { resolveInstallation } from './declaration.mjs'
import { identidadDe, correrSonda, codigoDeStatus } from './acceso.mjs'

const LEER_JS = String.raw`
const cfg = JSON.parse(Buffer.from(process.env.VO_CFG || '', 'base64').toString('utf8'))
try {
  const r = await fetch(BASE + cfg.ruta, { headers: cabeceras(), signal: AbortSignal.timeout(120000) })
  const t = await r.text()
  const titulo = (t.match(/<title>([^<]*)<\/title>/i) || [])[1] || ''
  const am = t.match(/<a href="\?page=([^"&]*)[^"]*" class="active"/)
  console.log('LEER status=' + r.status + ' bytes=' + Buffer.byteLength(t) + ' served=' + (am ? decodeURIComponent(am[1]) : '-') + ' titulo=' + Buffer.from(titulo).toString('base64'))
  if (!cfg.resumen) console.log('CUERPO ' + Buffer.from(t).toString('base64'))
} catch (e) { console.log('LEER-ERR ' + String(e && e.message).slice(0, 160)) }
`

export async function runLeer(common, o) {
  const { decl, ins } = resolveInstallation(common)
  const raw = o._[0]
  if (!raw) fail(EXIT.NOT_RUN, 'leer <ruta> [--identity id] [--anillo <contenedor>] [--resumen]')
  const ruta = '/' + raw.replace(/^\/+/, '')
  if (!/^\/[A-Za-z0-9._~\/-]*(\?[A-Za-z0-9._~=&%+-]*)?$/.test(ruta)) fail(EXIT.NOT_RUN, `ruta «${raw}» con caracteres fuera de lo admitido`)
  const id = identidadDe(ins, o.identity, 'leer')
  const r = await correrSonda(decl, ins, { js: LEER_JS, cfg: { ruta, resumen: !!o.resumen }, ident: id, anillo: o.anillo, verb: 'leer' })
  const e = r.lines.find((l) => l.startsWith('LEER-ERR '))
  if (e) { out(`✗ NO PUDE MEDIR (exit 5): el fetch falló (${r.via}) — ${e.slice(9)}`); return EXIT.MUTE }
  const st = r.lines.find((l) => l.startsWith('LEER '))
  if (!st) fail(EXIT.MUTE, `la sonda no devolvió el status (${r.via})`)
  const kv = Object.fromEntries(st.slice(5).split(' ').map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]))
  const v = codigoDeStatus(Number(kv.status))
  const cuerpo = r.lines.find((l) => l.startsWith('CUERPO '))
  if (cuerpo && v.code === EXIT.OK) {
    process.stdout.write(Buffer.from(cuerpo.slice(7), 'base64').toString('utf8'))
    return EXIT.OK
  }
  out(`== vergis-ops leer ${ruta} · ${ins.id} · ${r.via} · identidad ${id.id} (${id.servicio}) ==`)
  out(`   status ${kv.status} · ${kv.bytes} B · vista ${kv.served} · título «${Buffer.from(kv.titulo ?? '', 'base64').toString('utf8')}»`)
  out(`${v.code === EXIT.OK ? '✓' : v.code === EXIT.FINDING ? '⚠' : '✗'} ${v.que} (exit ${v.code})`)
  return v.code
}
