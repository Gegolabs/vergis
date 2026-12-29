import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { composeCargaUserNotice, createSinks, crearTopePorHora, fanout, parseNotifyConfig, type Notification } from '../server/notify'
import { createGraphMailClient, GraphMailError, leerSecretoDeArchivo, type GraphFetchLike } from '../server/graph-mail'
import { buildMime, MAX_MESSAGE_ID_SIN_PLEGAR } from '../server/smtp'

/**
 * Destino `email-graph` de `VERGIS_NOTIFY`: el aviso sale por Microsoft Graph (`sendMail` en MIME)
 * desde una casilla de Microsoft 365, con la llave de una aplicación. Graph es un simulador
 * in-process (`GraphFetchLike`): registra cada pedido y responde lo que cada prueba programa.
 *
 * Cada mecanismo con su control negativo: el secreto (ausente, vacío, legible por otros), el token
 * (caché, vencimiento, 401 que renueva UNA vez), las redirecciones (no se siguen), el hilo (sin
 * plegar, con ids largos) y el éxito solo a quien cargó.
 */
const TENANT = '11111111-2222-3333-4444-555555555555'
const CLIENT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const CASILLA = 'cargas-mira@cliente.example'
const UPLOADER = 'ana@cliente.example'
const OPS = 'ops@cliente.example'
const SECRETO = 'valor-del-secreto-de-prueba'
const TOKEN_URL = `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`
const SEND_URL = `https://graph.microsoft.com/v1.0/users/${CASILLA}/sendMail`
const T0 = Date.parse('2026-12-29T12:00:00.000Z')

const dir = mkdtempSync(join(tmpdir(), 'notify-graph-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
let n = 0
/** Un archivo de secreto nuevo con `contenido` y `modo`. */
function secreto(contenido = SECRETO, modo = 0o600): string {
  const ruta = join(dir, `secreto-${++n}`)
  writeFileSync(ruta, contenido)
  chmodSync(ruta, modo)
  return ruta
}

interface Llamada {
  url: string
  init: Parameters<GraphFetchLike>[1]
}
type Respuesta = { status: number; body?: string }
/** Graph simulado: cola de respuestas por URL (la última se repite) y registro de cada pedido. */
function graphSimulado(prog: { token?: Respuesta[]; send?: Respuesta[] } = {}) {
  const llamadas: Llamada[] = []
  let tokens = 0
  const colas: Record<string, Respuesta[]> = {
    [TOKEN_URL]: prog.token ?? [{ status: 200 }],
    [SEND_URL]: prog.send ?? [{ status: 202 }],
  }
  const fetch: GraphFetchLike = async (url, init) => {
    llamadas.push({ url, init })
    const cola = colas[url]
    if (!cola) return { status: 404, text: async () => '' }
    const r = cola.length > 1 ? cola.shift()! : cola[0]!
    const body = r.body ?? (url === TOKEN_URL && r.status === 200 ? JSON.stringify({ access_token: `tok-${++tokens}`, expires_in: 3600, token_type: 'Bearer' }) : '')
    return { status: r.status, text: async () => body }
  }
  return {
    fetch,
    llamadas,
    aToken: () => llamadas.filter((l) => l.url === TOKEN_URL),
    aSend: () => llamadas.filter((l) => l.url === SEND_URL),
  }
}

/** Cabeceras (sin desplegar: una continuación queda a la vista como línea que empieza con espacio). */
function mimeDe(l: Llamada): { raw: string; lineas: string[]; h: Record<string, string> } {
  const raw = Buffer.from(l.init.body, 'base64').toString('utf8')
  const lineas = raw.split('\r\n\r\n')[0]!.split('\r\n')
  const h: Record<string, string> = {}
  for (const x of lineas) {
    const i = x.indexOf(':')
    if (i > 0 && !/^\s/.test(x)) h[x.slice(0, i).toLowerCase()] = x.slice(i + 1).trim()
  }
  return { raw, lineas, h }
}

const destino = (extra: Record<string, unknown> = {}, graph: Record<string, unknown> = {}) => ({
  id: 'aviso-graph',
  type: 'email-graph',
  events: ['cargas-usuario'],
  graph: { tenantId: TENANT, clientId: CLIENT, clientSecretFile: secreto(), ...graph },
  from: `Cargas <${CASILLA}>`,
  to: ['$uploader', OPS],
  replyTo: CASILLA,
  ...extra,
})

function aviso(severity: 'ok' | 'warning', inReplyTo?: string, uploadedBy = UPLOADER): Notification {
  const a = composeCargaUserNotice({
    filename: 'ventas.xlsx',
    desenlace: severity === 'ok' ? 'procesada' : 'fallida',
    motivo: severity === 'ok' ? undefined : 'ancho inesperado',
    uploadedBy,
    uploadedAt: '2026-12-29T11:50:00.000Z',
    slotId: 'ventas',
    slotLabel: 'Ventas',
    domainId: 'd',
    baseUrl: 'https://mira.cliente.example',
    ...(inReplyTo ? { inReplyTo } : {}),
  })
  return a
}

function sinkCon(sim: ReturnType<typeof graphSimulado>, d: Record<string, unknown> = destino(), reloj = { t: T0 }) {
  const cfg = parseNotifyConfig({ destinations: [d] })
  return createSinks(cfg, undefined, undefined, { graphFetch: sim.fetch, now: () => reloj.t, tope: crearTopePorHora(() => reloj.t) })[0]!
}

describe('email-graph · la declaración en VERGIS_NOTIFY', () => {
  it('parsea el destino con su bloque graph y las mismas claves comunes que email-smtp', () => {
    const d = destino({ uploaderMaxPerHour: 5 })
    const cfg = parseNotifyConfig({ destinations: [d] })
    expect(cfg.destinations[0]).toEqual({
      id: 'aviso-graph',
      type: 'email-graph',
      events: ['cargas-usuario'],
      graph: { tenantId: TENANT, clientId: CLIENT, clientSecretFile: (d.graph as { clientSecretFile: string }).clientSecretFile },
      from: `Cargas <${CASILLA}>`,
      to: ['$uploader', OPS],
      replyTo: CASILLA,
      uploaderMaxPerHour: 5,
    })
  })

  it('forma inválida LANZA en el arranque nombrando el destino', () => {
    const p = (d: Record<string, unknown>) => () => parseNotifyConfig({ destinations: [d] })
    expect(p(destino({}, { clientSecret: SECRETO }))).toThrow(/declara clientSecret con el valor/)
    expect(p(destino({ clientSecret: SECRETO }))).toThrow(/declara clientSecret con el valor/)
    expect(p(destino({}, { clientSecretFile: 'relativo/secreto' }))).toThrow(/sin graph\.clientSecretFile con una ruta absoluta/)
    expect(p(destino({}, { clientSecretFile: undefined }))).toThrow(/sin graph\.clientSecretFile/)
    expect(p(destino({}, { clientId: 'no-es-guid' }))).toThrow(/graph\.clientId inválido/)
    expect(p(destino({}, { tenantId: '' }))).toThrow(/graph\.tenantId inválido/)
    expect(p(destino({}, { tenantId: 'cliente.example/../x' }))).toThrow(/graph\.tenantId inválido/)
    expect(p(destino({ from: `${CASILLA}, otro@cliente.example` }))).toThrow(/aviso-graph' con from inválido/)
    expect(p(destino({ replyTo: 'a@cliente.example\r\nBcc: b@x' }))).toThrow(/replyTo inválido/)
    expect(p(destino({ uploaderMaxPerHour: 0 }))).toThrow(/uploaderMaxPerHour inválido/)
    expect(p(destino({ to: ['$uploader', `${OPS}, otro@cliente.example`] }))).toThrow(/aviso-graph' con to inválido/)
    expect(p(destino({ to: ['$uploader', `${OPS}\nBcc: otro@cliente.example`] }))).toThrow(/to inválido/)
    // Un literal con nombre falla al ARRANCAR, con la misma regla que el envío (y no en cada aviso).
    expect(p(destino({ to: ['$uploader', `Ops <${OPS}>`] }))).toThrow(/aviso-graph' con to inválido 'Ops <ops@cliente\.example>' \(cada entrada, una dirección desnuda/)
    // Los ids de la credencial no se citan en el error.
    expect(p(destino({}, { tenantId: 'raro tenant-valor' }))).toThrow(/^(?![\s\S]*raro tenant-valor)/)
    expect(p(destino({}, { clientId: 'cliente-valor-raro' }))).toThrow(/^(?![\s\S]*cliente-valor-raro)/)
    // Control positivo: un tenant por dominio también vale, y un to literal de una dirección.
    expect(() => parseNotifyConfig({ destinations: [destino({ to: ['$uploader', OPS] })] })).not.toThrow()
    expect(() => parseNotifyConfig({ destinations: [destino({}, { tenantId: 'cliente.example' })] })).not.toThrow()
  })

  it('las reglas cruzadas de $uploader valen igual que para email-smtp', () => {
    const p = (d: Record<string, unknown>) => () => parseNotifyConfig({ destinations: [d] })
    expect(p(destino({ to: [OPS] }))).toThrow(/se suscribe a 'cargas-usuario' pero su to no incluye \$uploader/)
    expect(p(destino({ events: ['alerts'] }))).toThrow(/declara \$uploader en su to pero no se suscribe a 'cargas-usuario'/)
    expect(p(destino({ events: ['alerts'], to: [OPS], uploaderMaxPerHour: 3 }))).toThrow(/uploaderMaxPerHour sin \$uploader/)
  })
})

describe('email-graph · el archivo del secreto', () => {
  it('ausente, vacío, de varias líneas o legible por otros TUMBA la creación del destino nombrando la ruta', () => {
    const crear = (ruta: string) => () => createSinks(parseNotifyConfig({ destinations: [destino({}, { clientSecretFile: ruta })] }), undefined, undefined, { graphFetch: graphSimulado().fetch })
    expect(crear(join(dir, 'no-existe'))).toThrow(/aviso-graph': no se pudo leer clientSecretFile '.*no-existe' \(ENOENT\)/)
    expect(crear(secreto('   \n'))).toThrow(/está vacío/)
    expect(crear(secreto('a\nb'))).toThrow(/más de una línea/)
    expect(crear(secreto(SECRETO, 0o644))).toThrow(/legible por otros \(modo 644\); debe ser 600 o 400/)
    expect(crear(secreto(SECRETO, 0o640))).toThrow(/legible por otros/)
    expect(crear(dir)).toThrow(/no es un archivo regular/)
    // Control positivo: 600 y 400 crean el destino.
    expect(crear(secreto(SECRETO, 0o600))).not.toThrow()
    expect(crear(secreto(SECRETO, 0o400))).not.toThrow()
  })

  it('ningún error del secreto lleva su contenido', () => {
    for (const ruta of [secreto(SECRETO, 0o644), secreto(`${SECRETO}\n${SECRETO}`)]) {
      let error: unknown = null
      try {
        leerSecretoDeArchivo(ruta)
      } catch (e) {
        error = e
      }
      expect(error).toBeInstanceOf(GraphMailError)
      expect(String((error as Error).message)).not.toContain(SECRETO)
    }
  })

  it('el secreto se lee del archivo en cada pedido de token: rotarlo no exige reiniciar', async () => {
    const ruta = secreto('primero')
    const sim = graphSimulado()
    const reloj = { t: T0 }
    const cliente = createGraphMailClient({ tenantId: TENANT, clientId: CLIENT, clientSecretFile: ruta, from: CASILLA }, { fetch: sim.fetch, now: () => reloj.t })
    await cliente.send({ from: CASILLA, to: [UPLOADER], subject: 's', text: 't' })
    writeFileSync(ruta, 'segundo')
    reloj.t += 3600_000
    await cliente.send({ from: CASILLA, to: [UPLOADER], subject: 's', text: 't' })
    const secretos = sim.aToken().map((l) => new URLSearchParams(l.init.body).get('client_secret'))
    expect(secretos).toEqual(['primero', 'segundo'])
  })
})

describe('email-graph · token y transporte contra un Graph simulado', () => {
  let sim: ReturnType<typeof graphSimulado>
  beforeEach(() => {
    sim = graphSimulado()
  })

  it('pide el token por client credentials y manda el MIME en base64 a /users/{casilla}/sendMail', async () => {
    await sinkCon(sim).send(aviso('warning'))
    const [tok] = sim.aToken()
    expect(tok!.init.method).toBe('POST')
    expect(tok!.init.headers['content-type']).toBe('application/x-www-form-urlencoded')
    const form = new URLSearchParams(tok!.init.body)
    expect(Object.fromEntries(form.entries())).toEqual({ grant_type: 'client_credentials', client_id: CLIENT, client_secret: SECRETO, scope: 'https://graph.microsoft.com/.default' })
    const [env] = sim.aSend()
    expect(env!.init.headers).toEqual({ authorization: 'Bearer tok-1', 'content-type': 'text/plain' })
    const { h } = mimeDe(env!)
    expect(h['from']).toBe(`Cargas <${CASILLA}>`)
    expect(h['reply-to']).toBe(CASILLA)
    expect(h['auto-submitted']).toBe('auto-generated')
    expect(h['x-auto-response-suppress']).toBe('All')
    // Ninguna petición sigue una redirección.
    expect(sim.llamadas.every((l) => l.init.redirect === 'manual')).toBe(true)
  })

  it('solo un 202 es éxito: un 200 de sendMail es un error reportado', async () => {
    const s200 = graphSimulado({ send: [{ status: 200 }] })
    await expect(sinkCon(s200).send(aviso('warning'))).rejects.toMatchObject({ phase: 'envio', status: 200 })
    // Control: el 202 del simulador por omisión resuelve.
    await expect(sinkCon(sim).send(aviso('warning'))).resolves.toBeUndefined()
  })

  it('un destinatario que no es una dirección desnuda se rechaza en fase mime, sin tocar Graph', async () => {
    const cliente = createGraphMailClient({ tenantId: TENANT, clientId: CLIENT, clientSecretFile: secreto(), from: CASILLA }, { fetch: sim.fetch, now: () => T0 })
    for (const malo of [`Ops <${OPS}>`, `${OPS},otro@x.example`, `${OPS} `, 'sin-arroba', `${OPS}\r\nBcc: x@x.example`])
      await expect(cliente.send({ from: CASILLA, to: [UPLOADER, malo], subject: 's', text: 't' })).rejects.toMatchObject({ phase: 'mime' })
    await expect(cliente.send({ from: CASILLA, to: [], subject: 's', text: 't' })).rejects.toMatchObject({ phase: 'mime' })
    expect(sim.llamadas).toEqual([])
    // Control positivo: direcciones desnudas pasan.
    await cliente.send({ from: CASILLA, to: [UPLOADER, OPS], subject: 's', text: 't' })
    expect(sim.aSend()).toHaveLength(1)
  })

  it('el diagnóstico del token lleva los error_codes numéricos de AAD, no el cuerpo', async () => {
    const eco = JSON.stringify({ error: 'invalid_client', error_description: `AADSTS7000215: ${SECRETO}`, error_codes: [7000215] })
    const s = graphSimulado({ token: [{ status: 401, body: eco }] })
    const e = await sinkCon(s).send(aviso('warning')).catch((x: Error) => x)
    expect(String(e)).toContain('token de Graph rechazado (401) (invalid_client · AADSTS 7000215)')
    expect(String(e)).not.toContain(SECRETO)
  })

  it('la lectura del cuerpo del token que se corta es un error con fase token', async () => {
    const roto: GraphFetchLike = async (url) =>
      url === TOKEN_URL
        ? {
            status: 200,
            text: async () => {
              throw new TypeError('terminated')
            },
          }
        : { status: 202, text: async () => '' }
    const s = createSinks(parseNotifyConfig({ destinations: [destino()] }), undefined, undefined, { graphFetch: roto })[0]!
    await expect(s.send(aviso('warning'))).rejects.toMatchObject({ phase: 'token' })
    await expect(s.send(aviso('warning'))).rejects.toThrow(/al leer la respuesta \(TypeError\)/)
  })

  it('un 401 tardío no anula un token más nuevo que otro envío ya renovó', async () => {
    // A y B salen en paralelo con tok-1. A recibe 401, renueva (tok-2) y reintenta; B recibe su 401
    // DESPUÉS de esa renovación: debe reintentar con tok-2 de la caché, sin pedir un tercer token.
    let tokens = 0
    let conTok1 = 0
    const auths: string[] = []
    let liberar: () => void = () => {}
    const barrera = new Promise<void>((res) => (liberar = res))
    const f: GraphFetchLike = async (url, init) => {
      if (url === TOKEN_URL) return { status: 200, text: async () => JSON.stringify({ access_token: `tok-${++tokens}`, expires_in: 3600 }) }
      const auth = init.headers['authorization']!
      auths.push(auth)
      if (auth === 'Bearer tok-1') {
        const k = ++conTok1
        if (k === 2) return { status: 401, text: async () => '' } // A
        if (k === 3) {
          await barrera // B: su 401 llega cuando A ya renovó
          return { status: 401, text: async () => '' }
        }
      }
      return { status: 202, text: async () => '' }
    }
    const cliente = createGraphMailClient({ tenantId: TENANT, clientId: CLIENT, clientSecretFile: secreto(), from: CASILLA }, { fetch: f, now: () => T0 })
    const m = { from: CASILLA, to: [UPLOADER], subject: 's', text: 't' }
    await cliente.send(m) // calienta la caché con tok-1
    const a = cliente.send(m)
    const b = cliente.send(m)
    await a
    liberar()
    await b
    // Con la anulación incondicional, el 401 tardío de B tiraría tok-2 y pediría tok-3.
    expect(tokens).toBe(2)
    expect(auths).toEqual(['Bearer tok-1', 'Bearer tok-1', 'Bearer tok-1', 'Bearer tok-2', 'Bearer tok-2'])
  })

  it('el token se reusa hasta su vencimiento (menos el margen) y después se renueva', async () => {
    const reloj = { t: T0 }
    const s = sinkCon(sim, destino(), reloj)
    await s.send(aviso('warning'))
    reloj.t += 60_000
    await s.send(aviso('warning'))
    expect(sim.aToken()).toHaveLength(1)
    reloj.t = T0 + 3600_000 - 60_000 // dentro del margen de dos minutos: ya no se reusa
    await s.send(aviso('warning'))
    expect(sim.aToken()).toHaveLength(2)
    expect(sim.aSend().map((l) => l.init.headers['authorization'])).toEqual(['Bearer tok-1', 'Bearer tok-1', 'Bearer tok-2'])
  })

  it('un 401 del envío renueva el token UNA vez y reintenta', async () => {
    sim = graphSimulado({ send: [{ status: 401 }, { status: 202 }] })
    await sinkCon(sim).send(aviso('warning'))
    expect(sim.aToken()).toHaveLength(2)
    expect(sim.aSend().map((l) => l.init.headers['authorization'])).toEqual(['Bearer tok-1', 'Bearer tok-2'])
  })

  it('control negativo: dos 401 seguidos son un error reportado, sin un tercer intento', async () => {
    sim = graphSimulado({ send: [{ status: 401 }] })
    await expect(sinkCon(sim).send(aviso('warning'))).rejects.toThrow(/Graph sendMail → 401/)
    expect(sim.aSend()).toHaveLength(2)
    expect(sim.aToken()).toHaveLength(2)
  })

  it('un 302 no se sigue: ni en el envío ni en el token, y nada va a la Location', async () => {
    sim = graphSimulado({ send: [{ status: 302 }] })
    await expect(sinkCon(sim).send(aviso('warning'))).rejects.toThrow(/sendMail respondió una redirección \(302\); no se sigue/)
    expect(sim.llamadas.map((l) => l.url)).toEqual([TOKEN_URL, SEND_URL])
    const sim2 = graphSimulado({ token: [{ status: 302 }] })
    await expect(sinkCon(sim2).send(aviso('warning'))).rejects.toThrow(/pedido de token respondió una redirección \(302\)/)
    expect(sim2.llamadas.map((l) => l.url)).toEqual([TOKEN_URL])
  })

  it('429 y 5xx son errores reportados con su status, nunca éxito silencioso; el fan-out los loguea', async () => {
    for (const status of [429, 500, 503]) {
      const s = graphSimulado({ send: [{ status, body: JSON.stringify({ error: { code: 'ErrorThrottled', message: 'eco' } }) }] })
      await expect(sinkCon(s).send(aviso('warning'))).rejects.toMatchObject({ phase: 'envio', status })
      expect(s.aSend()).toHaveLength(1) // sin reintento: at-most-once, como por SMTP
      const logs: string[] = []
      await fanout([sinkCon(graphSimulado({ send: [{ status }] }))], aviso('warning'), (l) => void logs.push(l))
      expect(logs).toEqual([`notify[aviso-graph]: Graph sendMail → ${status}.`])
    }
  })

  it('una red caída es un error con la fase, no un cuelgue ni un éxito', async () => {
    const caido: GraphFetchLike = async () => {
      throw new TypeError('fetch failed')
    }
    const s = createSinks(parseNotifyConfig({ destinations: [destino()] }), undefined, undefined, { graphFetch: caido })[0]!
    await expect(s.send(aviso('warning'))).rejects.toThrow(/Graph inalcanzable en la fase token \(TypeError\)/)
  })

  it('ni el secreto ni el token aparecen en un error, aunque Graph los devuelva en el cuerpo', async () => {
    const eco = JSON.stringify({ error: 'invalid_client', error_description: `secret ${SECRETO} tok-1` })
    const s1 = graphSimulado({ token: [{ status: 400, body: eco }] })
    const e1 = await sinkCon(s1).send(aviso('warning')).catch((e: Error) => e)
    expect(String(e1)).toContain('token de Graph rechazado (400) (invalid_client)')
    expect(String(e1)).not.toContain(SECRETO)
    const s2 = graphSimulado({ send: [{ status: 403, body: JSON.stringify({ error: { code: 'ErrorAccessDenied', message: `Bearer tok-1 ${SECRETO}` } }) }] })
    const e2 = await sinkCon(s2).send(aviso('warning')).catch((e: Error) => e)
    expect(String(e2)).toContain('Graph sendMail → 403 (ErrorAccessDenied)')
    expect(String(e2)).not.toContain('tok-1')
    expect(String(e2)).not.toContain(SECRETO)
  })

  it('un envío que Graph rechaza no gasta cupo del tope', async () => {
    const reloj = { t: T0 }
    const tope = crearTopePorHora(() => reloj.t)
    const cfg = parseNotifyConfig({ destinations: [destino({ uploaderMaxPerHour: 1 })] })
    const malo = createSinks(cfg, undefined, undefined, { graphFetch: graphSimulado({ send: [{ status: 503 }] }).fetch, now: () => reloj.t, tope })[0]!
    await expect(malo.send(aviso('ok'))).rejects.toThrow(/503/)
    const bueno = createSinks(cfg, undefined, undefined, { graphFetch: sim.fetch, now: () => reloj.t, tope })[0]!
    await bueno.send(aviso('ok'))
    await expect(bueno.send(aviso('ok'))).rejects.toThrow(/tope de 1 avisos de éxito por hora/)
    expect(sim.aSend()).toHaveLength(1)
  })
})

describe('email-graph · destinatarios y el hilo del correo', () => {
  const MID = '<e.cb921bb5e7b5e86a5355521657347738@relay.cliente.example>'

  it('el éxito va solo a quien cargó; la falla suelta, también a las copias', async () => {
    const sim = graphSimulado()
    const s = sinkCon(sim)
    await s.send(aviso('ok'))
    await s.send(aviso('warning'))
    expect(sim.aSend().map((l) => mimeDe(l).h['to'])).toEqual([UPLOADER, `${UPLOADER}, ${OPS}`])
  })

  it('en el hilo de su correo, el aviso responde a quien mandó, con In-Reply-To y References', async () => {
    const sim = graphSimulado()
    await sinkCon(sim).send(aviso('warning', MID))
    const { h } = mimeDe(sim.aSend()[0]!)
    expect(h['to']).toBe(UPLOADER)
    expect(h['in-reply-to']).toBe(MID)
    expect(h['references']).toBe(MID)
  })

  it('un id largo va SIN plegar: cada cabecera del hilo en una sola línea', async () => {
    const largo = `<${'a'.repeat(400)}.${'b'.repeat(300)}@relay.cliente.example>`
    const sim = graphSimulado()
    await sinkCon(sim).send(aviso('ok', largo))
    const { lineas, h } = mimeDe(sim.aSend()[0]!)
    expect(lineas).toContain(`In-Reply-To: ${largo}`)
    expect(lineas).toContain(`References: ${largo}`)
    expect(lineas.some((l) => /^\s/.test(l))).toBe(false)
    expect(h['references']).not.toMatch(/=\?utf-8\?/i)
    // Control negativo: el MIME del relay SMTP sí pliega References (una línea por id).
    expect(buildMime({ from: CASILLA, to: [UPLOADER], subject: 's', text: 't', inReplyTo: '<b@x>', references: ['<a@x>', '<b@x>'] }, T0)).toContain('References: <a@x>\r\n <b@x>\r\n')
  })

  it('un id que no cabe sin plegar no entra al hilo: el aviso sale suelto, y sigue siendo solo de quien cargó', async () => {
    const enorme = `<${'a'.repeat(MAX_MESSAGE_ID_SIN_PLEGAR)}@x.example>`
    const sim = graphSimulado()
    await sinkCon(sim).send(aviso('ok', enorme))
    const { h } = mimeDe(sim.aSend()[0]!)
    expect(h['in-reply-to']).toBeUndefined()
    expect(h['references']).toBeUndefined()
    expect(h['to']).toBe(UPLOADER)
  })

  it('sin plegar, References se acota descartando ids enteros desde el más viejo', () => {
    const viejos = Array.from({ length: 30 }, (_, i) => `<${'v'.repeat(40)}${i}@x.example>`)
    const irt = `<respondido@x.example>`
    const mime = buildMime({ from: CASILLA, to: [UPLOADER], subject: 's', text: 't', inReplyTo: irt, references: [...viejos, irt] }, T0, { plegarHilo: false })
    const linea = mime.split('\r\n').find((l) => l.startsWith('References: '))!
    expect(linea.length).toBeLessThanOrEqual(998)
    const ids = linea.slice('References: '.length).split(' ')
    expect(ids[ids.length - 1]).toBe(irt)
    expect(ids.every((i) => viejos.includes(i) || i === irt)).toBe(true)
    expect(ids).toEqual([...viejos.slice(viejos.length - (ids.length - 1)), irt])
    expect(ids.length).toBeLessThan(viejos.length + 1)
  })

  it('un uploadedBy con coma o salto de línea no recibe nada y no toca Graph', async () => {
    const sim = graphSimulado()
    const s = sinkCon(sim)
    for (const malo of [`${UPLOADER},otro@x.example`, `${UPLOADER}\r\nBcc: otro@x.example`]) await expect(s.send(aviso('ok', undefined, malo))).rejects.toThrow(/no trae uploadedBy con forma de dirección/)
    expect(sim.llamadas).toEqual([])
  })
})
