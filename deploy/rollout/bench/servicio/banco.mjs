#!/usr/bin/env node
// BANCO DEL BORDE de las identidades de servicio (diseño 022 §6.4 · CAP-231).
//
// Levanta, en local y sin Docker ni VM, la cadena del borde de referencia con BINARIOS REALES:
//
//   cliente → Caddy (ingress, el bloque `>>> servicio` de deploy/Caddyfile.reference TAL CUAL)
//               ├─ Bearer vgs_… → Caddy conmutador → nodo
//               └─ el resto      → oauth2-proxy (contra un emisor OIDC falso) → Caddy conmutador → nodo
//
// y corre los casos contra el borde, no contra el nodo. El nodo es el router de producción con el
// gate A10 activo (`nodo.ts`). Todo escucha en 127.0.0.1; nada sale de la máquina salvo la descarga
// de los dos binarios, que se verifica contra su sha256.
//
//   node banco.mjs                     # los casos; sale 0 si todos dan lo esperado
//   node banco.mjs --control sin-borrado   # CONTROL NEGATIVO: el bloque sin los `request_header -…`
//   node banco.mjs --control sin-desvio    # CONTROL NEGATIVO: el ingress sin el bloque `@servicio`
//   node banco.mjs --control sin-confianza # CONTROL NEGATIVO: el conmutador sin `trusted_proxies`
//
// Un control sale 0 si el banco VE el defecto inyectado (los casos que lo delatan se ponen rojos).
// Los datos de la corrida quedan en `.run/servicio/` (gitignored).
import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, chmodSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const AQUI = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(AQUI, '../../../..')
const RUN = join(AQUI, '..', '.run', 'servicio')
const BIN = join(AQUI, '..', '.run', 'bin')
const P = { edge: 47180, o2p: 47181, sw: 47182, admin: 47183, nodo: 47184, oidc: 47185 }
const control = process.argv.includes('--control') ? process.argv[process.argv.indexOf('--control') + 1] : null
if (control && !['sin-borrado', 'sin-desvio', 'sin-confianza'].includes(control)) {
  console.error(`control desconocido '${control}' (sin-borrado | sin-desvio | sin-confianza)`)
  process.exit(2)
}

// ─── Binarios (versiones fijas, sha256 de los tarballs publicados) ────────────────────────────────
const ARCH = { arm64: 'arm64', x64: 'amd64' }[process.arch]
if (!ARCH) {
  console.error(`arquitectura no soportada por el banco: ${process.arch}`)
  process.exit(2)
}
const BINARIOS = {
  caddy: {
    url: `https://github.com/caddyserver/caddy/releases/download/v2.10.2/caddy_2.10.2_linux_${ARCH}.tar.gz`,
    sha256: { arm64: '501e955fa634c5aab63247458c3ac655cfdd6cbf1e0436528f41248451c190ac', amd64: '5c218bc34c9197369263da7e9317a83acdbd80ef45d94dca5eff76e727c67cdd' }[ARCH],
    miembro: 'caddy',
  },
  'oauth2-proxy': {
    url: `https://github.com/oauth2-proxy/oauth2-proxy/releases/download/v7.12.0/oauth2-proxy-v7.12.0.linux-${ARCH}.tar.gz`,
    sha256: { arm64: 'ceeca933cdeaa9a40c7cab7c4ddf18ad8923750647d076f442d5a936ded35fac', amd64: 'e8238d882c549c9341d63ad037bdd476fbd1a40b47f3456ef73db7970b3330dc' }[ARCH],
    miembro: `oauth2-proxy-v7.12.0.linux-${ARCH}/oauth2-proxy`,
  },
}
function binario(nombre) {
  const b = BINARIOS[nombre]
  const dest = join(BIN, nombre)
  if (existsSync(dest)) return dest
  mkdirSync(BIN, { recursive: true })
  const tgz = join(BIN, `${nombre}.tgz`)
  execFileSync('curl', ['-sSfL', '-o', tgz, b.url])
  const sha = createHash('sha256').update(readFileSync(tgz)).digest('hex')
  if (sha !== b.sha256) {
    rmSync(tgz)
    throw new Error(`${nombre}: sha256 ${sha} no es el esperado ${b.sha256} — no se ejecuta`)
  }
  execFileSync('tar', ['xzf', tgz, '-C', BIN, b.miembro])
  if (b.miembro !== nombre) execFileSync('mv', [join(BIN, b.miembro), dest])
  chmodSync(dest, 0o755)
  rmSync(tgz)
  return dest
}

// ─── El Caddyfile del banco: el bloque de la referencia, sin tocarlo ───────────────────────────────
function caddyfile() {
  const ref = readFileSync(join(REPO, 'deploy/Caddyfile.reference'), 'utf8')
  const ini = ref.indexOf('# >>> servicio')
  const fin = ref.indexOf('# <<< servicio')
  if (ini < 0 || fin < 0) throw new Error('deploy/Caddyfile.reference perdió los marcadores `>>> servicio` / `<<< servicio`')
  let bloque = ref.slice(ini, fin).replaceAll('localhost:8079', `127.0.0.1:${P.sw}`)
  const confianza = ref.match(/\tservers :8079 \{[\s\S]*?\n\t\}/)
  if (!confianza) throw new Error('deploy/Caddyfile.reference perdió el bloque `servers :8079` (trusted_proxies)')
  if (control === 'sin-borrado') bloque = bloque.replace(/^\s*request_header -X-[A-Za-z*-]+\s*$/gm, '')
  if (control === 'sin-desvio') bloque = ''
  return `{
	admin 127.0.0.1:${P.admin}
	auto_https off
${control === 'sin-confianza' ? '' : confianza[0].replace(':8079', `:${P.sw}`)}
}
:${P.edge} {
	${bloque}
	handle {
		reverse_proxy 127.0.0.1:${P.o2p}
	}
}
:${P.sw} {
	reverse_proxy 127.0.0.1:${P.nodo}
}
`
}

// ─── Procesos ─────────────────────────────────────────────────────────────────────────────────────
const hijos = []
function lanzar(nombre, cmd, args, env = {}) {
  const h = spawn(cmd, args, { cwd: REPO, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  const salida = []
  h.stdout.on('data', (d) => salida.push(String(d)))
  h.stderr.on('data', (d) => salida.push(String(d)))
  h.on('exit', (code) => writeFileSync(join(RUN, `${nombre}.salida.txt`), salida.join('')) || code)
  hijos.push({ nombre, h, salida })
  return h
}
function apagar() {
  // Solo los hijos de ESTA corrida, por PID: nada de patrones amplios (wingcoding, Regla 2).
  for (const { h } of hijos) if (h.exitCode === null) h.kill('SIGTERM')
}
process.on('exit', apagar)
process.on('SIGINT', () => process.exit(130))

function pedir(path, { method = 'GET', headers = {}, puerto = P.edge, localAddress } = {}) {
  return new Promise((ok) => {
    const r = request({ host: '127.0.0.1', port: puerto, path, method, headers, ...(localAddress ? { localAddress } : {}) }, (res) => {
      let body = ''
      res.on('data', (d) => (body += d))
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body }))
    })
    r.on('error', (e) => ok({ status: 0, headers: {}, body: String(e) }))
    r.end()
  })
}
async function esperar(desc, pred, ms = 20000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await pred()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`no arrancó a tiempo: ${desc}`)
}
const lineas = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

// ─── La corrida ───────────────────────────────────────────────────────────────────────────────────
rmSync(RUN, { recursive: true, force: true })
mkdirSync(RUN, { recursive: true })
const caddy = binario('caddy')
const o2p = binario('oauth2-proxy')
writeFileSync(join(RUN, 'Caddyfile'), caddyfile())

lanzar('oidc', process.execPath, [join(AQUI, 'oidc-falso.mjs'), String(P.oidc)])
lanzar('nodo', join(REPO, 'node_modules/.bin/tsx'), [join(AQUI, 'nodo.ts'), RUN, String(P.nodo)])
await esperar('emisor OIDC', async () => (await pedir('/.well-known/openid-configuration', { puerto: P.oidc })).status === 200)
await esperar('nodo', async () => existsSync(join(RUN, 'tokens.json')) && (await pedir('/healthz', { puerto: P.nodo })).status !== 0)
lanzar('oauth2-proxy', o2p, [
  '--provider=oidc',
  `--oidc-issuer-url=http://127.0.0.1:${P.oidc}`,
  '--client-id=banco',
  '--client-secret=banco-secreto',
  `--cookie-secret=${'b'.repeat(32)}`,
  '--cookie-secure=false',
  '--email-domain=*',
  `--upstream=http://127.0.0.1:${P.sw}`,
  `--http-address=127.0.0.1:${P.o2p}`,
  `--redirect-url=http://127.0.0.1:${P.edge}/oauth2/callback`,
  '--reverse-proxy=true',
  '--pass-user-headers=true',
  '--skip-provider-button=true',
])
lanzar('caddy', caddy, ['run', '--config', join(RUN, 'Caddyfile'), '--adapter', 'caddyfile'])
await esperar('oauth2-proxy', async () => (await pedir('/ping', { puerto: P.o2p })).status === 200)
await esperar('caddy', async () => (await pedir('/config/', { puerto: P.admin })).status === 200)

const tokens = JSON.parse(readFileSync(join(RUN, 'tokens.json'), 'utf8'))
const B = (t) => ({ authorization: `Bearer ${t}` })
const nodoVio = () => lineas(join(RUN, 'nodo.jsonl')).length
const registro = () => lineas(join(RUN, 'servicio-accesos.banco.log'))
const casos = []
const caso = (id, desc, esperado, obtenido, ok) => casos.push({ id, desc, esperado, obtenido, ok })

// C8 · Regla 3 de wingcoding: el matcher se lee del SUJETO vivo (admin API), no del archivo.
{
  const vivo = await pedir('/config/', { puerto: P.admin })
  const tiene = vivo.body.includes('"header_regexp"') && vivo.body.includes('^Bearer\\\\s+vgs_')
  caso('C8', 'el Caddy VIVO tiene el matcher del desvío', 'header_regexp ^Bearer\\s+vgs_ en /config/', tiene ? 'presente' : 'ausente', tiene)
}
// C1 · el camino humano no cambió: sin token ni cookie, al login del IdP, y el nodo no ve nada.
{
  const antes = nodoVio()
  const r = await pedir('/qw-04')
  const loc = String(r.headers.location ?? '')
  const ok = r.status === 302 && loc.startsWith(`http://127.0.0.1:${P.oidc}/authorize`) && nodoVio() === antes
  caso('C1', 'sin token ni cookie → 302 al IdP; el nodo no ve la request', '302 → /authorize del IdP', `${r.status} → ${loc.slice(0, 60)}`, ok)
}
// P1 · token válido, PI en alcance
{
  const r = await pedir('/qw-04', { headers: B(tokens.lector.token) })
  await new Promise((x) => setTimeout(x, 100))
  const fila = registro().find((e) => e.type === 'acceso-servicio' && e.path === '/qw-04' && e.tokenId === tokens.lector.tokenId)
  caso('P1', 'Bearer válido, PI en alcance → 200 como el servicio; fila en el registro', '200 · servicio:lector · fila', `${r.status} · ${r.body.slice(0, 40)} · ${fila ? 'fila' : 'sin fila'}`, r.status === 200 && r.body.includes('servicio:lector') && !!fila)
}
{
  const r = await pedir('/qw-05', { headers: B(tokens.lector.token) })
  caso('P2', 'Bearer válido, PI fuera de alcance', '403', String(r.status), r.status === 403)
}
{
  const r = await pedir('/qw-04', { method: 'POST', headers: B(tokens.lector.token) })
  caso('P3', 'Bearer válido de lectura, POST', '403', String(r.status), r.status === 403)
}
// C2 · token basura + cabecera de admin: 401, y el nodo NO VIO la cabecera (la borró el borde).
{
  const antes = nodoVio()
  const r = await pedir('/qw-04', { headers: { authorization: 'Bearer vgs_basura', 'x-forwarded-email': 'admin@ejemplo.test', 'x-forwarded-area': 'norte', 'x-gate-token': 'adivinado' } })
  const vistas = lineas(join(RUN, 'nodo.jsonl')).slice(antes)
  const cabeceras = vistas.flatMap((v) => v.cabeceras)
  caso('C2', 'Bearer basura + X-Forwarded-Email admin → 401, y el nodo no vio la cabecera', '401 · el nodo vio []', `${r.status} · el nodo vio ${JSON.stringify(cabeceras)}`, r.status === 401 && vistas.length === 1 && cabeceras.length === 0)
}
// C3 · token válido + cabeceras de admin: es el servicio; /admin 403.
{
  const h = { ...B(tokens.lector.token), 'x-forwarded-email': 'admin@ejemplo.test', 'x-forwarded-groups': 'admin' }
  const r = await pedir('/qw-04', { headers: h })
  const a = await pedir('/admin', { headers: h })
  caso('C3', 'Bearer válido + cabeceras de admin → 200 como servicio; /admin 403', '200 servicio:lector · 403', `${r.status} ${r.body.includes('servicio:lector') ? 'servicio:lector' : r.body.slice(0, 30)} · ${a.status}`, r.status === 200 && r.body.includes('servicio:lector') && a.status === 403)
}
// C4 · revocado → 401, con la latencia medida desde que la Administración escribe.
{
  const antes = await pedir('/qw-04', { headers: B(tokens.revocable.token) })
  const t0 = Date.now()
  await pedir('/__banco/revocar', { method: 'POST', puerto: P.nodo + 100 })
  let r
  do r = await pedir('/qw-04', { headers: B(tokens.revocable.token) })
  while (r.status !== 401 && Date.now() - t0 < 3000)
  caso('C4', 'token revocado → 401 en la request siguiente', `200 antes · 401 después`, `${antes.status} antes · ${r.status} después · ${Date.now() - t0} ms`, antes.status === 200 && r.status === 401)
}
// C9 · rutas que no resuelven identidad, por el borde: Bearer basura → 401.
{
  const r = await pedir('/healthz', { headers: { authorization: 'Bearer vgs_basura' } })
  caso('C9', 'Bearer basura a /healthz por el borde', '401', String(r.status), r.status === 401)
}
// C11 · variantes de forma que el borde desvía: el nodo las ve (desvío) y responde 401.
for (const [nombre, auth] of [
  ['dos espacios', 'Bearer  vgs_basura'],
  ['tabulador', 'Bearer\tvgs_basura'],
]) {
  const antes = nodoVio()
  const r = await pedir('/qw-04', { headers: { authorization: auth, 'x-forwarded-email': 'admin@ejemplo.test' } })
  caso('C11', `variante «${nombre}»: el borde la desvía y el nodo da 401`, 'desviada · 401', `${nodoVio() > antes ? 'desviada' : 'no desviada'} · ${r.status}`, nodoVio() > antes && r.status === 401)
}
// C12 · DOS cabeceras `Authorization` (C-1 del juicio del PR): el `header_regexp` del borde calza si
// CUALQUIER valor calza, y Node se queda con el PRIMERO. Con `Basic …` delante, la request se desvía
// sin SSO y el nodo la veía como una del proxy. Tiene que dar 401 en toda ruta, en los dos órdenes,
// también en las que no resuelven identidad (`/healthz`, que con el gate A10 era la que quedaba abierta).
for (const [nombre, valores] of [
  ['Basic + Bearer vgs_', ['Basic eDp5', 'Bearer vgs_x']],
  ['Bearer vgs_ + Basic', ['Bearer vgs_x', 'Basic eDp5']],
  ['Basic + Bearer válido', ['Basic eDp5', `Bearer ${tokens.lector.token}`]],
]) {
  for (const ruta of ['/healthz', '/qw-04', '/']) {
    const antes = nodoVio()
    const r = await pedir(ruta, { headers: { authorization: valores, 'x-forwarded-email': 'admin@ejemplo.test' } })
    const desviada = nodoVio() > antes
    caso('C12', `dos Authorization «${nombre}» a ${ruta}: el borde la desvía y el nodo da 401`, 'desviada · 401', `${desviada ? 'desviada' : 'no desviada'} · ${r.status}`, desviada && r.status === 401)
  }
}
// C13 · una cabecera de claim (VERGIS_GATE_CLAIMS, p. ej. `X-Forwarded-Area`) escrita por el cliente
// no llega al nodo por el camino de servicio: el borde la borra con el resto de `X-Forwarded-*`.
{
  const antes = nodoVio()
  const r = await pedir('/qw-04', { headers: { ...B(tokens.lector.token), 'x-forwarded-area': 'sur', 'x-forwarded-groups': 'admin' } })
  const cabeceras = lineas(join(RUN, 'nodo.jsonl')).slice(antes).flatMap((v) => v.cabeceras)
  caso('C13', 'Bearer válido + X-Forwarded-Area/Groups del cliente → 200 y el nodo no vio esas cabeceras', '200 · el nodo vio []', `${r.status} · el nodo vio ${JSON.stringify(cabeceras)}`, r.status === 200 && cabeceras.length === 0)
}
// IP · el registro anota la IP del cliente, no la de Caddy, aunque el cliente mande otro X-Forwarded-For.
{
  const r = await pedir('/qw-04', { headers: { ...B(tokens.lector.token), 'x-forwarded-for': '6.6.6.6' }, localAddress: '127.0.0.2' })
  await new Promise((x) => setTimeout(x, 100))
  const fila = registro().filter((e) => e.type === 'acceso-servicio').pop()
  caso('IP', 'el registro anota la IP del cliente (127.0.0.2), no la forjada ni la de Caddy', '127.0.0.2', `${r.status} · ${fila?.ip}`, r.status === 200 && fila?.ip === '127.0.0.2')
}

// W · carga por correo (P1): el canal de escritura POR EL BORDE.
// W1 · la credencial de renovación (`vgs_<inst>_r<id>_…`) la desvía el matcher de hoy y el nodo renueva.
let renovado = null
{
  const antes = nodoVio()
  const r = await pedir('/servicio/renovar', { method: 'POST', headers: B(tokens.escritor.renovacion.credencial) })
  try { renovado = JSON.parse(r.body) } catch { renovado = null }
  const ok = nodoVio() > antes && r.status === 200 && typeof renovado?.token === 'string' && renovado.token.startsWith('vgs_banco_')
  caso('W1', 'credencial de renovación por el borde: desviada, 200 y token nuevo', 'desviada · 200 · token', `${nodoVio() > antes ? 'desviada' : 'no desviada'} · ${r.status} · ${renovado?.token ? 'token' : 'sin token'}`, ok)
}
// W2 · el token de escritura (el renovado) solo pasa por POST /cargar/servicio.
{
  const t = renovado?.token ?? tokens.escritor.token
  const carga = await pedir('/cargar/servicio', { method: 'POST', headers: B(t) })
  const otras = []
  for (const [m, ruta] of [['GET', '/qw-04'], ['POST', '/admin'], ['POST', '/cargar'], ['GET', '/healthz']]) otras.push((await pedir(ruta, { method: m, headers: B(t) })).status)
  caso('W2', 'token de escritura: POST /cargar/servicio 200; GET un PI, /admin, /cargar y /healthz 403', '200 · 403,403,403,403', `${carga.status} · ${otras.join(',')}`, carga.status === 200 && carga.body.includes('servicio:escritor') && otras.every((x) => x === 403))
}
// W3 · reusar la credencial ya usada revoca la cadena: 401, y el token renovado deja de cargar.
{
  const r = await pedir('/servicio/renovar', { method: 'POST', headers: B(tokens.escritor.renovacion.credencial) })
  const despues = await pedir('/cargar/servicio', { method: 'POST', headers: B(renovado?.token ?? 'vgs_x') })
  caso('W3', 'credencial reusada por el borde → 401 y el token renovado queda revocado', '401 · 401', `${r.status} · ${despues.status}`, r.status === 401 && despues.status === 401)
}

// ─── Veredicto ────────────────────────────────────────────────────────────────────────────────────
const rojos = casos.filter((c) => !c.ok).map((c) => c.id)
for (const c of casos) console.log(`${c.ok ? 'VERDE' : 'ROJO '}  ${c.id.padEnd(4)} ${c.desc}\n        esperado: ${c.esperado}\n        obtenido: ${c.obtenido}`)
const delata = { 'sin-borrado': ['C2', 'C13'], 'sin-desvio': ['P1', 'C3', 'C9', 'C11', 'W1'], 'sin-confianza': ['IP'] }[control] ?? []
const veredicto = control
  ? { control, delata, rojos, ok: delata.every((id) => rojos.includes(id)) }
  : { control: null, rojos, ok: rojos.length === 0 }
writeFileSync(join(RUN, 'veredicto.json'), JSON.stringify({ ...veredicto, casos, caddy: '2.10.2', oauth2Proxy: '7.12.0' }, null, 2))
console.log(
  control
    ? `\nCONTROL ${control}: ${veredicto.ok ? `el banco VE el defecto (rojos: ${rojos.join(', ')})` : `el banco NO vio el defecto (esperaba rojos en ${delata.join(', ')}; rojos: ${rojos.join(', ') || 'ninguno'})`}`
    : `\n${veredicto.ok ? 'TODOS VERDES' : `ROJOS: ${rojos.join(', ')}`} · datos en ${RUN}`,
)
apagar()
process.exit(veredicto.ok ? 0 : 1)
