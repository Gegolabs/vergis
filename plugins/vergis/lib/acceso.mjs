// acceso.mjs — CÓMO entra una sonda al nodo: con la IDENTIDAD DE SERVICIO de la corrida (CAP-231 del
// Producto), nunca firmando como otro.
//
// Dos transportes, y por qué (diseño `work/022-acceso-de-agentes` §3.3):
//
//   · `borde` (por omisión) — desde esta máquina a `public_url` con `Authorization: Bearer <token>`. Mide
//     lo que sirve el anillo ACTIVO pasando por el borde real (TLS incluido), y no exige el principal de
//     operador: la sesión que solo mide no necesita poder operar.
//   · `anillo` (`--anillo <contenedor>`) — por el transporte de la instalación, `docker exec` al anillo
//     nombrado y `127.0.0.1:8080` con el Bearer. Es para el anillo EN ESPERA antes de un `promote`, que
//     el borde no alcanza. Es un acto de operador, y el token no viaja en el script: lo lee el host de
//     `<host.root>/local/servicio-<nombre>.token` (modo 600), que el operador instaló por su canal.
//
// EL TOKEN. La declaración nombra el ÍTEM de la bóveda y la VARIABLE que trae la ruta del archivo
// (`token_env`, por omisión `MIRA_TOKEN_FILE`); nunca el valor. El valor no pasa por argv ni por el
// entorno de ningún proceso de esta máquina: la sonda hija recibe la RUTA y lee el archivo. Sin archivo
// legible, el verbo sale con 5 («no pude entrar»), nunca con un verde.
//
// Un 401 del nodo es la credencial rechazada (vencida, revocada, desconocida); un 403, fuera de alcance.
// Las dos cosas se distinguen en la salida: no son lo mismo, y ninguna es «el PI está roto».

import { spawn } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { EXIT, OpsExit, fail, err, b64, shq, assertToken } from './util.mjs'
import { requireKey } from './declaration.mjs'
import { runRemote } from './transport.mjs'

/** La forma de un token de servicio de Vergis (`vgs_<instancia>_<tokenId>_<secreto>`). */
export const TOKEN_RE = /^vgs_[a-z0-9][a-z0-9-]{0,39}_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/

/**
 * Lo que la sonda hija usa para armar sus cabeceras. Va como TEXTO al principio de cada programa de
 * sonda (corre en esta máquina o dentro del anillo): una sola definición de «cómo se presenta una sonda».
 */
export const CABECERAS_JS = String.raw`
const { readFileSync: __leer } = await import('node:fs')
const __token = (() => {
  if (process.env.VO_TOKEN_FILE) return __leer(process.env.VO_TOKEN_FILE, 'utf8').trim()
  return (process.env.VO_TOKEN || '').trim()
})()
const cabeceras = () => ({ authorization: 'Bearer ' + __token })
const BASE = process.env.VO_NODE_BASE || 'http://127.0.0.1:8080'
`

/** La identidad de sondeo: `--identity <id>` o la primera de `probe_identities`. */
export function identidadDe(ins, id, verb) {
  const ids = requireKey(ins, 'probe_identities', verb)
  if (id) {
    const x = ids.find((i) => i.id === id)
    if (!x) fail(EXIT.NOT_RUN, `--identity «${id}» no está en probe_identities (${ids.map((i) => i.id).join(' · ')})`)
    return x
  }
  return ids[0]
}

/** La identidad con que se lee `/contrato`: `contract_identity`, que tiene la superficie `contrato`. */
export function identidadDelContrato(ins, verb) {
  const id = requireKey(ins, 'contract_identity', verb)
  return identidadDe(ins, id, verb)
}

/** El nombre del archivo del token EN EL HOST, para el transporte `anillo`. */
export function tokenEnHost(ins, ident) {
  const nombre = ident.servicio.replace(/^servicio:/, 'servicio-')
  return `${ins.host.root.replace(/\/+$/, '')}/local/${nombre}.token`
}

/**
 * La ruta LOCAL del token de esta identidad, validada: la variable existe, el archivo se lee, trae un
 * token `vgs_` y nadie más que su dueño puede leerlo. No devuelve el valor.
 */
export function rutaDelToken(ident) {
  const env = ident.token_env ?? 'MIRA_TOKEN_FILE'
  const ruta = process.env[env]
  const sin = (por) => new OpsExit(EXIT.MUTE, `✗ NO PUDE ENTRAR (exit 5): ${por}. La corrida necesita el token de ${ident.servicio} (bóveda: «${ident.item ?? 'sin ítem declarado'}») en un archivo modo 600, con su RUTA en $${env}.`)
  if (!ruta) throw sin(`$${env} no está definida`)
  let st
  try {
    st = statSync(ruta)
  } catch {
    throw sin(`$${env} apunta a ${ruta}, que no existe`)
  }
  let texto
  try {
    texto = readFileSync(ruta, 'utf8').trim()
  } catch {
    throw sin(`no puedo leer ${ruta}`)
  }
  if (!TOKEN_RE.test(texto)) throw sin(`${ruta} no trae un token de servicio de Vergis (vgs_<instancia>_<id>_<secreto>)`)
  if ((st.mode & 0o077) !== 0) err(`⚠ ${ruta} lo pueden leer otros usuarios de esta máquina (modo ${(st.mode & 0o777).toString(8)}): debería ser 600.`)
  return ruta
}

/** URL del borde: `public_url` de la instalación. */
export function urlDelBorde(ins, verb) {
  const u = requireKey(ins, 'public_url', verb).replace(/\/+$/, '')
  if (!/^https?:\/\/[^\s'"`$\\]+$/.test(u)) fail(EXIT.NOT_RUN, `public_url «${u}» no es una URL http(s)`)
  return u
}

/**
 * La configuración de la sonda, como TEXTO del programa: `VO_CFG` es una constante que el programa
 * trae puesta, no una variable de entorno. Viaja con el programa por stdin en los dos transportes, y
 * así ningún tope de entorno la alcanza: en Linux una variable no pasa de 128 KB (MAX_ARG_STRLEN) y
 * por el borde la configuración lleva los specs del espejo (medido al promover 0.55.1: 471 KB → `spawn
 * E2BIG`). El base64 no trae comillas ni barras invertidas: el literal no se escapa.
 */
export function conConfig(cfg, js) {
  return `const VO_CFG = JSON.parse(Buffer.from('${b64(JSON.stringify(cfg))}', 'base64').toString('utf8'))\n` + CABECERAS_JS + js
}

/** Corre un programa de sonda EN ESTA MÁQUINA contra el borde. El token viaja como RUTA. */
function correrLocal(js, env) {
  return new Promise((resolve) => {
    const h = spawn(process.execPath, ['--input-type=module', '-'], {
      env: { PATH: process.env.PATH ?? '', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let o = ''
    let e = ''
    h.stdout.on('data', (d) => (o += d))
    h.stderr.on('data', (d) => (e += d))
    h.on('close', (rc) => resolve({ rc, lines: o.split('\n').filter((l) => l !== ''), stderr: e }))
    h.stdin.end(js)
  })
}

/**
 * Corre una sonda: `js` es el programa (lee la constante `VO_CFG`, usa `cabeceras()` y `BASE`), `cfg` su
 * configuración. Devuelve `{ lines, via }`. `o.anillo` elige el transporte `anillo`.
 */
export async function correrSonda(decl, ins, { js, cfg, ident, anillo, verb, inyectar }) {
  const programa = conConfig(cfg, js)
  if (!anillo) {
    const base = urlDelBorde(ins, verb)
    const tokenFile = rutaDelToken(ident)
    const r = await correrLocal(programa, { VO_NODE_BASE: base, VO_TOKEN_FILE: tokenFile })
    if (r.rc !== 0 && !r.lines.length) fail(EXIT.MUTE, `la sonda local murió sin salida (rc=${r.rc}): ${r.stderr.split('\n').slice(-3).join(' | ')}`)
    return { lines: r.lines, via: `borde ${base}` }
  }
  assertToken(anillo, '--anillo', /^[A-Za-z0-9][A-Za-z0-9_.-]*$/)
  const enHost = tokenEnHost(ins, ident)
  const cuerpo = String.raw`VO_TF=${shq(enHost)}
if [ ! -r "$VO_TF" ]; then echo NOTOKEN; exit 0; fi
if ! $DOCKER inspect ${shq(anillo)} >/dev/null 2>&1; then echo NORING; exit 0; fi
VO_TOKEN=$(cat "$VO_TF"); export VO_TOKEN
$DOCKER exec -i -e VO_TOKEN ${shq(anillo)} node --input-type=module - <<'VO_JS'
${programa}
VO_JS
`
  // `inyectar` son los inyectores de falla del TRANSPORTE (controles negativos de una sonda).
  const r = await runRemote(decl, ins, cuerpo, inyectar)
  if (r.lines.includes('NOTOKEN')) fail(EXIT.MUTE, `✗ NO PUDE ENTRAR (exit 5): el host no tiene ${enHost} (el token de ${ident.servicio} para el transporte anillo lo instala el operador, modo 600).`)
  if (r.lines.includes('NORING')) fail(EXIT.NOT_RUN, `--anillo «${anillo}»: ese contenedor no existe en el host`)
  return { lines: r.lines, via: `anillo ${anillo}` }
}

/** El veredicto de un status HTTP de la sonda, con las dos negativas que no son «el PI está roto». */
export function codigoDeStatus(status) {
  if (status === 401) return { code: EXIT.MUTE, que: 'credencial de servicio rechazada (401): vencida, revocada o de otra instancia' }
  if (status === 403) return { code: 6, que: 'fuera del alcance de la identidad (403): el PI o la superficie no está en su declaración' }
  if (status === 200) return { code: EXIT.OK, que: 'sirvió' }
  return { code: EXIT.FINDING, que: `respondió ${status}` }
}
