/**
 * IDENTIDADES DE SERVICIO en el servidor (diseño `work/022-acceso-de-agentes` §3.2): cómo un token
 * `Bearer vgs_…` se vuelve un sujeto de Mira, qué queda registrado de lo que ese sujeto lee, y el
 * instrumento G3 que cuenta las cabeceras de agente que llegan por el camino del proxy.
 *
 * Tres piezas, todas puras e inyectables (el router y el resolver de identidad las reciben por deps):
 *
 *   · `ServiceProjection` — la PROYECCIÓN EN MEMORIA de las identidades y sus tokens. El store es
 *     asíncrono y `identityFor` es SÍNCRONO (lo consume el request listener), igual que el mapa de
 *     identidad (`./identity`): se refresca fuera del camino del request y verificar es un lookup.
 *   · `createServiceAccessLog` — el registro de accesos, encadenado con el formato de `AppendOnlyLog`,
 *     un archivo por anillo, que RETOMA la cadena del archivo al abrir.
 *   · `createAgentHeaderWatch` — G3 (§6.3): cuántas requests llegaron por el gate con un email de
 *     agente. Mide lo que LLEGÓ al nodo, incluido un script que no pasa por ningún repositorio.
 *
 * **El secreto no sale de acá.** Ni al registro, ni a un mensaje de error, ni a una respuesta: lo único
 * que se nombra de un token es su `tokenId`, que no es secreto.
 */
import { appendFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { createHash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { canonical } from '@vergis/botler'
import { esBearerDeServicio, parseServiceBearer, hashSecreto, type RenewalResult, type ServiceIdentity, type ServiceMode, type ServiceToken } from '@vergis/capabilities'
import { constantTimeEqual } from './http-util'

/** El sujeto que resulta de un token válido. Es lo que el router usa para autorizar. */
export interface ServicePrincipal {
  /** `servicio:<nombre>`. */
  id: string
  tokenId: string
  tarea?: string
  /** `lectura` lee (GET/HEAD); `escritura` es un canal de carga: solo `POST /cargar/servicio`. */
  modo: ServiceMode
  pis: string[]
  superficies: string[]
  claims: Record<string, string[]>
}

/** Por qué se rechazó un token. Vocabulario cerrado: es lo que dice el 401 y lo que guarda el registro. */
export type MotivoRechazo =
  | 'apagada' // el nodo no tiene la capacidad encendida (`VERGIS_SERVICE_IDENTITIES` sin definir)
  | 'no-disponible' // la proyección todavía no cargó (store no abierto): fail-closed
  | 'malformada'
  | 'ambigua' // más de una cabecera `Authorization`: el borde y el nodo podrían leer valores distintos
  | 'otra-instancia'
  | 'desconocida'
  | 'vencida'
  | 'revocada'

export type ServiceVerification = { ok: true; principal: ServicePrincipal } | { ok: false; motivo: MotivoRechazo; tokenId?: string }

/** Lo mínimo del store que la proyección necesita (un doble de test lo cumple en tres líneas). */
export interface ServiceIdentitySource {
  listServiceIdentities(): Promise<ServiceIdentity[]>
  listServiceTokens(): Promise<ServiceToken[]>
}

export interface ServiceProjectionState {
  cargada: boolean
  identidades: number
  tokensVigentes: number
  error: string | null
  cargadaEn: string | null
}

/**
 * Proyección en memoria. **Validate-before-swap**: se construye completa y recién entonces reemplaza
 * la viva; una recarga que falla conserva la vigente (y deja el motivo en `state.error`).
 *
 * La consecuencia que se declara (CHANGELOG): una revocación surte efecto en el nodo que la escribió
 * en el acto (la Administración refresca tras escribir), y en otro nodo que lea el mismo store a lo
 * más en el intervalo de refresco que le cablea el server.
 */
export class ServiceProjection {
  private tokens: Map<string, ServiceToken> | null = null
  private identidades = new Map<string, ServiceIdentity>()
  private lastError: string | null = null
  private loadedAt: string | null = null

  constructor(
    /** El nombre de instancia que va dentro de los tokens de este nodo. `null` = capacidad apagada. */
    readonly instancia: string | null,
  ) {}

  get state(): ServiceProjectionState {
    const ahora = Date.now()
    let vigentes = 0
    for (const t of this.tokens?.values() ?? []) {
      const ident = this.identidades.get(t.identityId)
      if (!t.revocadoEn && Date.parse(t.vence) > ahora && ident && !ident.revocadaEn && Date.parse(ident.vence) > ahora) vigentes += 1
    }
    return { cargada: this.tokens !== null, identidades: this.identidades.size, tokensVigentes: vigentes, error: this.lastError, cargadaEn: this.loadedAt }
  }

  swap(identidades: ServiceIdentity[], tokens: ServiceToken[]): void {
    const ids = new Map(identidades.map((i) => [i.id, i]))
    const toks = new Map(tokens.map((t) => [t.tokenId, t]))
    this.identidades = ids
    this.tokens = toks
    this.lastError = null
    this.loadedAt = new Date().toISOString()
  }

  /** Re-lee el store. NUNCA lanza: un fallo conserva la proyección vigente. */
  async refresh(source: ServiceIdentitySource): Promise<{ ok: boolean; error?: string }> {
    try {
      const [ids, toks] = await Promise.all([source.listServiceIdentities(), source.listServiceTokens()])
      this.swap(ids, toks)
      return { ok: true }
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e)
      return { ok: false, error: this.lastError }
    }
  }

  markFailed(error: string): void {
    this.lastError = error
  }

  /**
   * Verifica un valor de `Authorization` que YA calzó con el patrón del borde. Orden de los motivos:
   * forma → instancia → token conocido y secreto correcto → revocación → vencimiento. El secreto se
   * compara por su hash y en tiempo constante (el mismo `constantTimeEqual` del gate A10).
   */
  verify(authorization: string, ahora = Date.now()): ServiceVerification {
    if (!this.instancia) return { ok: false, motivo: 'apagada' }
    const partes = parseServiceBearer(authorization)
    if (!partes) return { ok: false, motivo: 'malformada' }
    if (partes.instancia !== this.instancia) return { ok: false, motivo: 'otra-instancia', tokenId: partes.tokenId }
    if (!this.tokens) return { ok: false, motivo: 'no-disponible', tokenId: partes.tokenId }
    const t = this.tokens.get(partes.tokenId)
    // Un tokenId inexistente y un secreto equivocado dan el MISMO motivo: distinguirlos le diría a quien
    // prueba cuáles tokenId existen.
    if (!t || !constantTimeEqual(hashSecreto(partes.secreto), t.secretSha256)) return { ok: false, motivo: 'desconocida', tokenId: partes.tokenId }
    const ident = this.identidades.get(t.identityId)
    if (!ident) return { ok: false, motivo: 'desconocida', tokenId: t.tokenId }
    if (t.revocadoEn || ident.revocadaEn) return { ok: false, motivo: 'revocada', tokenId: t.tokenId }
    if (Date.parse(t.vence) <= ahora || Date.parse(ident.vence) <= ahora) return { ok: false, motivo: 'vencida', tokenId: t.tokenId }
    return {
      ok: true,
      principal: {
        id: ident.id,
        tokenId: t.tokenId,
        ...(t.tarea ? { tarea: t.tarea } : {}),
        modo: ident.modo,
        pis: [...ident.pis],
        superficies: [...ident.superficies],
        claims: Object.fromEntries(Object.entries(ident.claims).map(([k, v]) => [k, [...v]])),
      },
    }
  }
}

/** ¿El principal puede abrir este PI? `*` abre todos; si no, el código tiene que estar en `pis`. */
export const principalPermitePi = (p: ServicePrincipal, code: string): boolean => p.pis.includes('*') || p.pis.includes(code)

/** ¿El principal tiene declarada esta superficie? */
export const principalTieneSuperficie = (p: ServicePrincipal, s: string): boolean => p.superficies.includes(s)

/**
 * El principal de servicio de ESTA request, puesto por el router al verificarla. Lo leen los handlers
 * que tienen su propia autorización (el contrato operativo) sin re-verificar el token. Un `WeakMap`
 * sobre la request: muere con ella y no se puede fijar desde fuera del proceso.
 */
const principales = new WeakMap<IncomingMessage, ServicePrincipal>()
export const marcarPrincipal = (req: IncomingMessage, p: ServicePrincipal): void => void principales.set(req, p)
export const principalDe = (req: IncomingMessage): ServicePrincipal | undefined => principales.get(req)

/** Mensaje del 401: distinguible de un 403 de alcance (CA-3), sin decir nada del secreto. */
export const mensajeRechazo = (m: MotivoRechazo): string =>
  m === 'apagada'
    ? 'credencial de servicio rechazada: este nodo no tiene habilitadas las identidades de servicio'
    : m === 'no-disponible'
      ? 'credencial de servicio rechazada: el registro de identidades de servicio todavía no cargó (reintenta)'
      : m === 'ambigua'
        ? 'credencial rechazada: la request trae más de una cabecera Authorization'
        : `credencial de servicio rechazada: ${m}`

/**
 * TODOS los valores de `Authorization` tal como llegaron por el cable (`req.rawHeaders`), en orden.
 *
 * `req.headers['authorization']` NO sirve para decidir el camino: Node descarta los duplicados de
 * `authorization` y se queda con el PRIMERO, mientras que el `header_regexp` del borde calza si
 * CUALQUIERA de los valores calza. Con `Authorization: Basic …` + `Authorization: Bearer vgs_…` el
 * borde desvía la request al camino de servicio (sin SSO) y el nodo, mirando solo el primero, la
 * trataría como una request del proxy: un bypass del SSO. Por eso el nodo lee todos los valores.
 */
export const valoresDeAuthorization = (req: Pick<IncomingMessage, 'headers'> & { rawHeaders?: readonly string[] }): string[] => {
  const raw = req.rawHeaders
  if (Array.isArray(raw)) {
    const vals: string[] = []
    for (let i = 0; i + 1 < raw.length; i += 2) {
      if (String(raw[i]).toLowerCase() === 'authorization') vals.push(String(raw[i + 1]))
    }
    return vals
  }
  // Sin `rawHeaders` (un `IncomingMessage` de `node:http` siempre lo trae; un doble de prueba puede
  // no traerlo): lo que haya en `headers`, todos los valores si llegó como arreglo.
  const h = req.headers?.['authorization'] as string | string[] | undefined
  return h === undefined ? [] : Array.isArray(h) ? h.map(String) : [String(h)]
}

/** Las cabeceras de identidad del proxy: el registro de un rechazo dice cuáles llegaron (nunca su valor). */
const CABECERA_IDENTIDAD_RE = /^x-forwarded-(email|user|groups|preferred-username|access-token)$|^x-gate-token$/

export const cabecerasDeIdentidad = (headers: IncomingMessage['headers']): string[] =>
  Object.keys(headers)
    .map((k) => k.toLowerCase())
    .filter((k) => CABECERA_IDENTIDAD_RE.test(k) || /^x-forwarded-(?!for$|proto$|host$|port$|prefix$|uri$|method$)/.test(k))
    .sort()

// ─── El registro de accesos ──────────────────────────────────────────────────────────────────────

export type ServiceAccessEvent =
  | {
      type: 'acceso-servicio'
      id: string
      tokenId: string
      tarea?: string
      method: string
      path: string
      status: number
      bytes: number
      ms: number
      ip: string
      completa: boolean
    }
  | { type: 'rechazo-servicio'; motivo: string; tokenId?: string; id?: string; method: string; path: string; ip: string; cabeceras: string[] }
  /** Una renovación con credencial (`POST /servicio/renovar`): nunca lleva el secreto, solo los ids. */
  | { type: 'renovacion-servicio'; id: string; tokenId: string; renovacionUsada: string; renovacionNueva: string; method: string; path: string; ip: string; status: number }
  | { type: 'cabecera-de-agente'; email: string; method: string; path: string; ip: string }

export interface ServiceAccessLog {
  record(e: ServiceAccessEvent): void
  /** Últimos N eventos del archivo, del más nuevo al más viejo (para la Administración). */
  recientes(n: number, filtro?: (e: Record<string, unknown>) => boolean): Record<string, unknown>[]
  readonly path: string
}

const GENESIS = '0'.repeat(64)

/**
 * Registro de accesos encadenado, con el MISMO formato de línea que `AppendOnlyLog` (`seq`, `ts`,
 * `prevHash`, `hash` sobre la serialización canónica), así que `verifyChainLines` lo verifica.
 *
 * Diferencia deliberada con `AppendOnlyLog`: al abrir RETOMA la cadena de la última línea válida del
 * archivo. Un log que reinicia en génesis en cada arranque deja el archivo con una cadena rota por
 * reinicio, y entonces una cadena rota de verdad no se distingue de un restart.
 *
 * Un archivo POR ANILLO (`servicio-accesos.<anillo>.log`): una cadena con dos escritores se corrompe,
 * y el anillo en espera también recibe lecturas (transporte `anillo`, §3.3).
 *
 * Nunca rompe el serving: un fallo de escritura va a la consola y la request sigue.
 */
export function createServiceAccessLog(path: string, clock: () => string = () => new Date().toISOString()): ServiceAccessLog {
  mkdirSync(dirname(path), { recursive: true })
  let seq = 0
  let prevHash = GENESIS
  if (existsSync(path)) {
    const lineas = readFileSync(path, 'utf8').split('\n')
    for (let i = lineas.length - 1; i >= 0; i--) {
      const l = lineas[i].trim()
      if (!l) continue
      try {
        const e = JSON.parse(l) as { seq?: unknown; hash?: unknown }
        if (typeof e.seq === 'number' && typeof e.hash === 'string') {
          seq = e.seq + 1
          prevHash = e.hash
          break
        }
      } catch {
        /* línea rota: se busca la anterior */
      }
    }
  }
  return {
    path,
    record(event) {
      try {
        const base = { ...event, seq, ts: clock(), prevHash }
        const hash = createHash('sha256').update(prevHash + canonical(base)).digest('hex')
        appendFileSync(path, JSON.stringify({ ...base, hash }) + '\n')
        prevHash = hash
        seq += 1
      } catch (e) {
        console.error(`[vergis-rls] registro de accesos de servicio (${path}): ${e instanceof Error ? e.message : String(e)}`)
      }
    },
    recientes(n, filtro) {
      let texto: string
      try {
        texto = readFileSync(path, 'utf8')
      } catch {
        return []
      }
      const out: Record<string, unknown>[] = []
      const lineas = texto.split('\n')
      for (let i = lineas.length - 1; i >= 0 && out.length < n; i--) {
        const l = lineas[i].trim()
        if (!l) continue
        try {
          const e = JSON.parse(l) as Record<string, unknown>
          if (!filtro || filtro(e)) out.push(e)
        } catch {
          /* se salta */
        }
      }
      return out
    },
  }
}

// ─── G3: las cabeceras de agente que llegan por el gate ──────────────────────────────────────────

export interface AgentHeaderState {
  /** Cuántos emails de agente vigila (la lista no se publica: son direcciones). */
  vigilados: number
  /** Requests con una cabecera de agente desde que arrancó el nodo. */
  conteo: number
  /** Cuándo se vio la última. */
  ultima: string | null
  desde: string
}

export interface AgentHeaderWatch {
  /** Mira una request que NO vino con token de servicio. Devuelve el email si es de agente. */
  observe(req: IncomingMessage): string | null
  estado(): AgentHeaderState
}

/**
 * G3 (§6.3): un email de la lista `VERGIS_AGENT_EMAILS` en `x-forwarded-email` es una cabecera que un
 * agente escribió a mano —esas direcciones no son usuarios del IdP de la instancia—, o sea la
 * suplantación por detrás del borde que la identidad de servicio vuelve innecesaria.
 *
 * Mide, no bloquea: el nodo sigue atendiendo la request como hoy. Bloquear cambiaría lo que el
 * instrumento observa (el agente vería el 403 y buscaría otra vía) y lo volvería un control de acceso
 * sin diseño. El supuesto que se declara (§6.3): si un email de la lista fuera también usuario o
 * invitado del tenant, una entrada legítima por el SSO contaría igual.
 */
export function createAgentHeaderWatch(emails: string[], log: ServiceAccessLog | null, clock: () => Date = () => new Date()): AgentHeaderWatch {
  const lista = new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))
  let conteo = 0
  let ultima: string | null = null
  const desde = clock().toISOString()
  return {
    observe(req) {
      if (!lista.size) return null
      const raw = req.headers['x-forwarded-email']
      const email = (Array.isArray(raw) ? raw.join(',') : (raw ?? '')).trim().toLowerCase()
      if (!email || !lista.has(email)) return null
      conteo += 1
      ultima = clock().toISOString()
      log?.record({
        type: 'cabecera-de-agente',
        email,
        method: (req.method ?? 'GET').toUpperCase(),
        path: (req.url ?? '/').split('?')[0],
        ip: ipDe(req),
      })
      console.warn(`[vergis-rls] G3 · cabecera de agente por el gate: ${email} → ${(req.url ?? '/').split('?')[0]}`)
      return email
    },
    estado: () => ({ vigilados: lista.size, conteo, ultima, desde }),
  }
}

/** La IP del cliente según el borde (`X-Forwarded-For` que pone Caddy); si no hay, la del socket. */
export function ipDe(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for']
  const v = (Array.isArray(xff) ? xff[0] : xff) ?? ''
  const primera = v.split(',')[0]?.trim()
  return primera || req.socket?.remoteAddress || ''
}

// ─── La renovación con credencial (carga por correo, P1 · J-6) ──────────────────────────────────

/** La única ruta donde vale una credencial de renovación. */
export const RUTA_RENOVAR = '/servicio/renovar'
/** La única ruta (con la de arriba) donde pasa un principal en modo `escritura`. Su segmento `servicio`
 *  está reservado como id de slot (`IDS_RESERVADOS_DE_LA_PUERTA`). La atiende `./cargar-servicio`. */
export const RUTA_CARGA_SERVICIO = '/cargar/servicio'

/** Lo que el renovador necesita: el store (que hace cumplir la rotación) y dos ganchos del nodo. */
export interface RenovadorDeps {
  store: { renewServiceToken(opts: { credencial: string; instancia: string }): Promise<RenewalResult> }
  instancia: string
  /** Reproyecta tras emitir: el token nuevo verifica en el request siguiente de este nodo. */
  refrescar: (reason: string) => Promise<void> | void
  /** Avisa al operador (reuso de una credencial). Nunca lanza hacia acá. */
  avisarOperador: (titulo: string, lineas: string[], data: Record<string, unknown>) => void
}

/**
 * La renovación del nodo: verifica y rota en el STORE (`renewServiceToken`), reproyecta si emitió, y
 * ante un reuso avisa al operador — la cadena ya quedó revocada en el store, así que el aviso informa,
 * no pide. El HTTP lo pone el router.
 */
export function createRenovador(deps: RenovadorDeps): (authorization: string) => Promise<RenewalResult> {
  return async (authorization) => {
    const r = await deps.store.renewServiceToken({ credencial: authorization, instancia: deps.instancia })
    if (r.ok) await deps.refrescar(`renovacion:${r.identityId}`)
    else if (r.motivo === 'reusada') {
      await deps.refrescar(`reuso:${r.identityId}`)
      const lineas = [
        `Se presentó otra vez una credencial de renovación ya usada (${r.renovacionId}) de ${r.identityId}.`,
        `Se revocaron ${r.tokensRevocados.length} token(s) y ${r.renovacionesRevocadas.length} credencial(es) de su cadena: el canal queda cortado.`,
        'Dos copias de la credencial andaban sueltas. Para reabrir el canal, emite un token nuevo desde Administración › Identidades de servicio y deja su credencial en el archivo del lector.',
      ]
      console.error(`[vergis-rls] identidades de servicio · REUSO de credencial de renovación: ${r.identityId} · ${r.renovacionId} · cadena ${r.cadena} revocada`)
      try {
        deps.avisarOperador(`Credencial de renovación reusada: ${r.identityId} revocado`, lineas, { type: 'servicio-renovacion-reusada', identidad: r.identityId, renovacionId: r.renovacionId, cadena: r.cadena, tokensRevocados: r.tokensRevocados, renovacionesRevocadas: r.renovacionesRevocadas })
      } catch (e) {
        console.error(`[vergis-rls] aviso de reuso al operador falló: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    return r
  }
}

/** Re-exportado para que el router no importe del paquete de capacidades. */
export { esBearerDeServicio }
