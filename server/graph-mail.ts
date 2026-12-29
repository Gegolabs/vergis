/**
 * Envío de correo por Microsoft Graph (`POST /users/{casilla}/sendMail`) para el destino
 * `email-graph` de `VERGIS_NOTIFY`. Hermano de `./smtp`: el mismo `MailMessage`, el mismo MIME, otro
 * transporte. Sirve para que el aviso salga desde una casilla de Microsoft 365 con la llave de
 * aplicación (client credentials) que la instancia ya tiene, sin una cuenta SMTP.
 *
 * Lo que hace y por qué:
 *  - El mensaje va como MIME en base64, no como JSON: es la única forma de Graph de escribir
 *    `In-Reply-To`, `References` y `Auto-Submitted` (el JSON solo admite cabeceras `x-…`). Esas
 *    cabeceras van SIN plegar por prudencia, como en el lector de buzón; que plegarlas rompa el hilo
 *    no está medido.
 *  - Token por client credentials, en memoria y con caché hasta dos minutos antes de su vencimiento.
 *    El secreto se lee del ARCHIVO en cada pedido de token (rotarlo no exige reiniciar); ni el
 *    secreto ni el token aparecen jamás en un error.
 *  - Ninguna petición sigue una redirección: un 3xx es un error, porque seguirlo reenviaría
 *    `Authorization` (o el secreto) a otro destino.
 *  - Un 401 del envío descarta el token (si sigue siendo el que se usó) y reintenta UNA vez con uno
 *    nuevo; un segundo 401 es error.
 *  - Solo un 202 es éxito. 429, 5xx, cualquier otro status o una red caída son un `GraphMailError` reportado, nunca un
 *    éxito silencioso. Sin reintento: el puerto de avisos es at-most-once, igual que por SMTP.
 */
import { readFileSync, statSync, type Stats } from 'node:fs'
import { isAbsolute } from 'node:path'
import { buildMime, envelopeAddr, type MailMessage } from './smtp'

export const GRAPH_LOGIN_URL = 'https://login.microsoftonline.com'
export const GRAPH_API_URL = 'https://graph.microsoft.com/v1.0'
const SCOPE = 'https://graph.microsoft.com/.default'
/** Margen antes del vencimiento declarado en que el token ya no se reusa. */
const MARGEN_TOKEN_MS = 120_000
const DEFAULT_TIMEOUT_MS = 30_000
/** Lo que se le exige a cada destinatario en Graph: una dirección desnuda, sin nombre ni espacios. */
const DESTINATARIO_GRAPH = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+$/
/** ¿`s` es un destinatario que Graph acepta? La misma regla al arrancar (literales del `to`) y al enviar. */
export const esDestinatarioGraph = (s: string): boolean => DESTINATARIO_GRAPH.test(s)

export class GraphMailError extends Error {
  constructor(
    message: string,
    public phase: 'secreto' | 'token' | 'mime' | 'envio',
    public status?: number,
  ) {
    super(message)
    this.name = 'GraphMailError'
  }
}

/** Respuesta mínima que el cliente lee (status y cuerpo). */
export interface GraphResponseLike {
  status: number
  text(): Promise<string>
}
/** Fetch inyectable (tests). El default es el global con `redirect: 'manual'`. */
export type GraphFetchLike = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; redirect: 'manual'; signal?: AbortSignal },
) => Promise<GraphResponseLike>

export interface GraphMailConfig {
  tenantId: string
  clientId: string
  /** Ruta ABSOLUTA del archivo que contiene el client secret (nunca el valor). */
  clientSecretFile: string
  /** La casilla que envía (`a@b` o `Nombre <a@b>`); la ruta de Graph usa la dirección desnuda. */
  from: string
}

export interface GraphMailOpts {
  fetch?: GraphFetchLike
  now?: () => number
  timeoutMs?: number
}

export interface GraphMailClient {
  send(mail: MailMessage): Promise<void>
}

/**
 * Comprueba el archivo del secreto: ruta absoluta, archivo regular, SIN permisos para el grupo ni
 * para otros (modo 600 o 400) y con contenido. LANZA nombrando la ruta, jamás el contenido. Se llama
 * al crear el destino (arranque y recarga) y antes de cada pedido de token.
 */
export function leerSecretoDeArchivo(ruta: string): string {
  if (!isAbsolute(ruta)) throw new GraphMailError(`clientSecretFile '${ruta}' no es una ruta absoluta.`, 'secreto')
  let st: Stats
  try {
    st = statSync(ruta)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? 'error'
    throw new GraphMailError(`no se pudo leer clientSecretFile '${ruta}' (${code}).`, 'secreto')
  }
  if (!st.isFile()) throw new GraphMailError(`clientSecretFile '${ruta}' no es un archivo regular.`, 'secreto')
  const modo = st.mode & 0o777
  if ((modo & 0o077) !== 0)
    throw new GraphMailError(`clientSecretFile '${ruta}' es legible por otros (modo ${modo.toString(8)}); debe ser 600 o 400.`, 'secreto')
  let valor: string
  try {
    valor = readFileSync(ruta, 'utf8').trim()
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? 'error'
    throw new GraphMailError(`no se pudo leer clientSecretFile '${ruta}' (${code}).`, 'secreto')
  }
  if (!valor) throw new GraphMailError(`clientSecretFile '${ruta}' está vacío.`, 'secreto')
  if (/[\r\n]/.test(valor)) throw new GraphMailError(`clientSecretFile '${ruta}' tiene más de una línea.`, 'secreto')
  return valor
}

const fetchGlobal: GraphFetchLike = async (url, init) => await fetch(url, init)

/** El código de error de Graph (`error.code`, p. ej. `ErrorAccessDenied`) o de AAD (`error` y sus
 *  `error_codes` numéricos, p. ej. `invalid_client · AADSTS 7000215`) si el cuerpo los trae con forma
 *  segura; nada más del cuerpo entra al mensaje (puede traer eco de la solicitud). */
async function codigoDeError(r: GraphResponseLike): Promise<string> {
  try {
    const o = JSON.parse(await r.text()) as { error?: unknown; error_codes?: unknown }
    const e = o.error
    const c = typeof e === 'string' ? e : e != null && typeof e === 'object' ? (e as { code?: unknown }).code : undefined
    const partes: string[] = []
    if (typeof c === 'string' && /^[A-Za-z_.]{1,80}$/.test(c)) partes.push(c)
    if (Array.isArray(o.error_codes)) {
      const nums = o.error_codes.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < 1e9).slice(0, 5)
      if (nums.length) partes.push(`AADSTS ${nums.join(', ')}`)
    }
    return partes.length ? ` (${partes.join(' · ')})` : ''
  } catch {
    return ''
  }
}

export function createGraphMailClient(cfg: GraphMailConfig, opts: GraphMailOpts = {}): GraphMailClient {
  const pedir = opts.fetch ?? fetchGlobal
  const now = opts.now ?? Date.now
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const casilla = envelopeAddr(cfg.from)
  const urlToken = `${GRAPH_LOGIN_URL}/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`
  const urlEnvio = `${GRAPH_API_URL}/users/${encodeURIComponent(casilla).replace(/%40/g, '@')}/sendMail`
  let token: string | null = null
  let vence = 0

  const llamar = async (url: string, init: Omit<Parameters<GraphFetchLike>[1], 'redirect' | 'signal'>, phase: 'token' | 'envio'): Promise<GraphResponseLike> => {
    try {
      return await pedir(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
    } catch (e) {
      const nombre = e instanceof Error ? e.name : 'error'
      throw new GraphMailError(`Graph inalcanzable en la fase ${phase} (${nombre}).`, phase)
    }
  }

  const obtenerToken = async (): Promise<string> => {
    if (token && now() < vence - MARGEN_TOKEN_MS) return token
    const secreto = leerSecretoDeArchivo(cfg.clientSecretFile)
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: cfg.clientId, client_secret: secreto, scope: SCOPE }).toString()
    const r = await llamar(urlToken, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body }, 'token')
    if (r.status >= 300 && r.status < 400) throw new GraphMailError(`el pedido de token respondió una redirección (${r.status}); no se sigue.`, 'token', r.status)
    if (r.status !== 200) throw new GraphMailError(`token de Graph rechazado (${r.status})${await codigoDeError(r)}.`, 'token', r.status)
    let cuerpo: string
    try {
      cuerpo = await r.text()
    } catch (e) {
      throw new GraphMailError(`Graph inalcanzable en la fase token al leer la respuesta (${e instanceof Error ? e.name : 'error'}).`, 'token', r.status)
    }
    let datos: { access_token?: unknown; expires_in?: unknown }
    try {
      datos = JSON.parse(cuerpo) as typeof datos
    } catch {
      throw new GraphMailError('token de Graph con respuesta ilegible.', 'token', r.status)
    }
    const t = datos.access_token
    if (typeof t !== 'string' || !t || /[\x00-\x20\x7f]/.test(t)) throw new GraphMailError('token de Graph con forma inválida.', 'token', r.status)
    const segundos = Number(datos.expires_in)
    token = t
    vence = now() + (Number.isFinite(segundos) && segundos > 0 ? segundos : 3600) * 1000
    return t
  }

  /** Envía con el token vigente; devuelve la respuesta y el token con que se envió. */
  const enviarUnaVez = async (b64: string): Promise<{ r: GraphResponseLike; t: string }> => {
    const t = await obtenerToken()
    return { r: await llamar(urlEnvio, { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'text/plain' }, body: b64 }, 'envio'), t }
  }
  /** Un 401 anula el token en caché solo si es el que se usó: otro envío pudo renovarlo entretanto. */
  const anular = (t: string): void => {
    if (token === t) token = null
  }

  return {
    send: async (mail) => {
      // El MIME se arma ANTES de pedir token: un mensaje mal formado no toca Graph.
      if (!mail.to.length || mail.to.some((d) => !esDestinatarioGraph(d)))
        throw new GraphMailError('graph[mime]: un destinatario no es una dirección desnuda (a@b).', 'mime')
      let mime: string
      try {
        mime = buildMime(mail, now(), { plegarHilo: false, autoGenerado: true })
      } catch (e) {
        throw new GraphMailError(`graph[mime]: ${e instanceof Error ? e.message : String(e)}`, 'mime')
      }
      const b64 = Buffer.from(mime, 'utf8').toString('base64')
      let { r, t } = await enviarUnaVez(b64)
      if (r.status === 401) {
        // El token pudo revocarse o rotar antes de su vencimiento: se pide uno nuevo UNA vez.
        anular(t)
        ;({ r, t } = await enviarUnaVez(b64))
      }
      // `sendMail` acepta con 202; cualquier otro 2xx no es la respuesta documentada y no se da por enviado.
      if (r.status === 202) return
      if (r.status === 401) anular(t)
      if (r.status >= 300 && r.status < 400) throw new GraphMailError(`Graph sendMail respondió una redirección (${r.status}); no se sigue.`, 'envio', r.status)
      throw new GraphMailError(`Graph sendMail → ${r.status}${await codigoDeError(r)}.`, 'envio', r.status)
    },
  }
}
