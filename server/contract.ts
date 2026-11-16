/**
 * CONTRATO OPERATIVO CONSULTABLE (issue #139) — el nodo responde por sí mismo «¿este cambio exige
 * reiniciar?» y «¿tomaste mi archivo?».
 *
 * Principio rector: DERIVADO, NO DECLARADO. Un dato entra al contrato solo si la MISMA llamada que lo
 * produce lo registra — `registry.watch()` instala el watch Y lo registra (imposible que driften),
 * `registry.env()` lee la variable Y la marca como consumida. No hay arreglo estático que alguien deba
 * mantener a mano. La única excepción son los `caveats`: limitaciones emergentes no derivables, que se
 * registran COLOCADAS en el sitio del código que las posee.
 *
 * Fail-safe absoluto: el contrato JAMÁS afecta el serving. Todo error interno del registro se traga con
 * `console.error` y nunca propaga a `reloadGovernance`, al watcher ni al boot.
 *
 * Nunca expone VALORES de env ni secretos: solo NOMBRES de variables, rutas de archivo y hashes sha256
 * (que no revelan contenido).
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { watchPaths } from './hot-reload'
import type { ContractJournal } from './contract-delta'
import type { StaticCollectionState } from './static-config'
import { VERGIS_VERSION } from '../packages/capabilities/src/version'
import { principalDe, type AgentHeaderState, type ServiceProjectionState } from './service-identity'

/** Un watch instalado: qué envs lo configuran, qué rutas vigila y qué recarga cuando dispara. */
export interface WatchEntry {
  envs: string[]
  paths: string[]
  reloads: string
}

/** Un manejador de señal instalado (registrado junto a su `process.on`). */
export interface SignalEntry {
  signal: string
  action: string
}

/** Un artefacto EFECTIVAMENTE cargado por el proceso, con el hash de lo que se cargó. */
export interface ArtifactState {
  source: string
  path: string
  sha256: string
  loadedAt: string
}

/** Una recarga (o el boot, `reason: 'boot'`): cuándo, qué la disparó, con qué resultado. */
export interface ReloadEvent {
  at: string
  reason: string
  ok: boolean
  error?: string
  policies?: number
  servableLets?: number
}

/**
 * El PLANO DE CONTROL tal como el nodo lo vive (issue #210 · I6) — la sección que un conmutador de
 * anillos consulta para decidir si puede promover a este nodo sin adivinar.
 *
 * Derivado, no declarado, igual que el resto del contrato: cada sub-bloque sale de la MISMA pieza que
 * lo produce —el lease del plano de control, el registro de lazos, el guard de cada store embebido—,
 * así que no hay arreglo que alguien deba mantener al día.
 */
export interface ControlContract {
  /** `lease` (default de la caja) o `single` (un solo nodo, sin lease). */
  mode: string
  lease: {
    /** Identidad de ESTE nodo como aspirante. */
    holder: string
    /** Época con la que controla (0 = nunca controló). */
    epoch: number
    /** Última renovación propia; `null` si nunca controló. */
    renewedAt: string | null
    /** `true` = este nodo tiene el control ahora mismo. */
    held: boolean
    /** Titular leído del archivo de lease (vacío = marca de release). */
    observedHolder?: string
    observedEpoch?: number
    /** Por qué no controla (vocabulario cerrado del lease), si aplica. */
    reason?: string
    reasonDetail?: string
    file: string
  }
  /** El ANILLO que este proceso ejecuta. `digest` queda `null` mientras la instalación no lo declare. */
  ring: { version: string | null; digest: string | null; name: string | null }
  /** Los lazos de fondo: declarados siempre, armados solo con el control. */
  loops: { armed: boolean; detail: { name: string; everyMs: number; armed: boolean; ticks: number; lastTickAt?: string; lastError?: string }[] }
  /**
   * Los stores embebidos y su plano de escritura. En PLURAL a propósito: un nodo tiene más de uno
   * (gobierno y notas en producción; data maestra en el camino local), y el pre-flight de una promoción
   * compara **el más nuevo** — un solo par de números escondería al store que sí bloquea el rollback.
   */
  store: {
    name: string
    file: string
    mode: string
    schemaSupported: number
    fileVersion: number
    epoch: number
    fileEpoch: number
    degraded: boolean
    degradedReason?: string
  }[]
}

/**
 * Estado de MIRANDA tal como el nodo lo vive (issue #266). Existe porque una superficie opcional ahora
 * puede quedar APAGADA sin tumbar el proceso: si el contrato no lo dijera, la degradación sería
 * silenciosa — exactamente lo que #266 no quiere. Derivado del estado vivo, no declarado.
 */
export interface MirandaContract {
  /** ¿Está sirviendo? */
  enabled: boolean
  /** ¿La instancia la pidió (`MIRANDA_ENABLED`)? `false` + `enabled:false` = nadie la pidió: sano. */
  requested: boolean
  /** Por qué está apagada PESE a haberla pedido. Ausente si nadie la pidió o si está viva. */
  disabledReason?: string
  /** Modelo configurado. */
  model?: string
  /** Destino de la API (host). No es secreto; la key jamás aparece acá ni en ningún log. */
  baseUrl?: string
}


/**
 * Estado de la CONSOLA SQL (#306) tal como el nodo lo vive. Derivado del estado vivo, jamás
 * declarado: `conectores` es el veredicto del gate de ofrecibilidad de este instante, con su motivo
 * — para que el operador de la instancia sepa qué arreglar sin adivinar ni leer logs.
 *
 * Apagada, la sección es SOLO `{enabled:false}`: superficie cero incluye el contrato.
 */
export interface ConsolaContract {
  enabled: boolean
  motor?: string
  scopeGroup?: string
  limites?: { timeoutMs: number; maxRows: number; maxConcurrentes: number }
  auditLog?: { path: string; exists: boolean }
  /** #405 · enlace «Abre el Datadoc» de la página: destino y origen (`env` | `nodo`); `null` = sin enlace. */
  datadoc?: { url: string; origen: 'env' | 'nodo' } | null
  conectores?: Record<string, { ofrecible: boolean; motivo?: string; verificadoEn?: string; medido?: unknown }>
}

export interface ContractSnapshot {
  /** Versión del producto (`VERGIS_VERSION`, build-time). `null` = ausencia honesta. */
  version: string | null
  engine: string
  startedAt: string
  hotReload: boolean
  watches: WatchEntry[]
  signals: SignalEntry[]
  reloads: { last: ReloadEvent | null; recent: ReloadEvent[] }
  /** Cada artefacto cargado + el sha256 del archivo EN DISCO AHORA: distintos ⇒ `pending`. */
  artifacts: (ArtifactState & { diskSha256: string | null; pending: boolean })[]
  env: {
    /** Consumidas y sin vía de recarga: cambiarlas exige restart. */
    bootOnly: string[]
    /** La RUTA es de arranque, el CONTENIDO se recarga (envs de los watches instalados). */
    reloadableContent: string[]
    /** Presentes en el entorno con prefijo VERGIS_/MIRANDA_ y JAMÁS consumidas (typos, deprecados). */
    unknown: string[]
  }
  caveats: string[]
  /** Plano de control del nodo (#210 · I6). `null`/ausente = el proceso no cableó uno (tests, utilitarios). */
  control?: ControlContract | null
  /** Miranda (#266 · #265). `null`/ausente = el proceso no cableó el proveedor (tests, utilitarios). */
  miranda?: MirandaContract | null
  /** Consola SQL (#306). `null`/ausente = el proceso no cableó el proveedor (tests, utilitarios). */
  consola?: ConsolaContract | null
  /** Familias de Lets (proto-Botlets) que este nodo sabe hospedar (#289). DERIVADO del registro vivo.
   *  `[]`/ausente = el proceso no cableó ninguna (tests, utilitarios). */
  protos?: string[]
  /**
   * COLECCIONES ESTÁTICAS que el nodo sirve por cuenta de la instancia (`VERGIS_STATIC`, CAP-195).
   * DERIVADO del estado vivo: cada entrada trae el veredicto de DISCO de este instante (`exists`,
   * `readable`) y si un Let le ganó el prefijo. Una colección declarada sobre un directorio que no
   * está NO impide arrancar; sin esta sección esa degradación sería silenciosa, que es justo lo que
   * el contrato existe para no permitir. `[]`/ausente = el proceso no cableó el proveedor.
   */
  static?: (StaticCollectionState & { shadowedByLet?: boolean })[]
  /**
   * EL DATADOC del nodo (`VERGIS_DATADOC`, CAP-197). DERIVADO del estado vivo: qué build se sirve,
   * desde cuándo, y el sello por conexión de este instante. Ausente = la capacidad no está encendida,
   * que es distinto de «encendida y sin generar» (eso sale con `current: null`).
   */
  datadoc?: DatadocContract | null
  /**
   * #269·V12 (juez P1 · m1) · Los FLUJOS DE AVISO del nodo y cuántos destinos tiene suscritos cada uno
   * AHORA (`alerts`, `reports`, `cargas-usuario`, `cargas-operador`) — sin direcciones: cuántos, no
   * quiénes. Es lo que decide, en vivo, si la página de carga puede decir «Le avisamos al equipo».
   * DERIVADO de los arreglos vivos de destinos (la recarga en caliente los repuebla). `[]`/ausente =
   * el proceso no cableó el proveedor.
   */
  avisos?: { flujo: string; destinos: number }[]
  /**
   * IDENTIDADES DE SERVICIO y G3 (diseño 022 §3, §6.3). DERIVADO del estado vivo: si la capacidad está
   * encendida, cuántas identidades y tokens vigentes ve la proyección, y el conteo de cabeceras de
   * agente que llegaron por el gate. Ausente = el proceso no cableó el proveedor (tests, utilitarios).
   */
  servicio?: ServicioContract | null
}

/** Lo que `/contrato` publica de las identidades de servicio. Conteos y rutas, nunca un token ni un email. */
export interface ServicioContract {
  /** `true` = `VERGIS_SERVICE_IDENTITIES` definido: el nodo acepta tokens de servicio. */
  activa: boolean
  /** El nombre de instancia que llevan los tokens de este nodo. */
  instancia: string | null
  proyeccion: ServiceProjectionState | null
  /** El archivo del registro de accesos de este nodo (uno por anillo). */
  registro: string | null
  /** G3: cabeceras de agente por el gate. `null` = `VERGIS_AGENT_EMAILS` sin definir (no se mide). */
  cabecerasDeAgente: AgentHeaderState | null
}

/** Lo que `/contrato` publica del Datadoc. Ni más ni menos que lo que un operador necesita mirar. */
export interface DatadocContract {
  enabled: true
  /** El build vigente, o `null` si todavía no se generó ninguna vez. */
  current: { build: string; generadoEn: string } | null
  conexiones: { ref: string; ok: boolean; medidoEn: string | null; error?: string }[]
  enCurso: boolean
  schedule: string
  conteos: 'abiertas' | 'off'
  /** El gobierno cambió desde la última medición: los conteos están retirados. */
  rancio: { razon: string; desde: string } | null
}

export interface ContractRegistry {
  /** ÚNICO camino para instalar un watch registrado: instala (watchPaths) Y registra, en una llamada.
   *  Devuelve el `unwatch()` de watchPaths. */
  watch(meta: { envs: string[]; reloads: string }, paths: string[], onChange: () => void): () => void
  /** Registra un manejador de señal (se coloca junto a su `process.on`). */
  signal(entry: SignalEntry): void
  /** Lectura de env QUE REGISTRA la clave como consumida-de-arranque. Mismo valor, misma semántica que
   *  `process.env['X']` — solo queda registrada. */
  env(key: string): string | undefined
  /** Declara claves consumidas por `configFromEnv` (ver `configEnvKeys` en ./config). */
  envKeys(keys: string[]): void
  /** Limitación emergente no derivable, colocada en el sitio que la posee. Idempotente. */
  caveat(text: string): void
  /** Registra una recarga (o el boot) + hashea los artefactos recién cargados. Los artefactos
   *  REEMPLAZAN a los previos de su mismo `source` (un reload de policies no borra el de specs). */
  record(event: Omit<ReloadEvent, 'at'>, artifacts?: { source: string; path: string }[]): void
  /** Snapshot para el endpoint (calcula `pending` leyendo disco). El reloj se inyecta al construir. */
  snapshot(): ContractSnapshot
  /**
   * Aviso de que el contrato GANÓ una declaración (`watch`/`signal`/`caveat`) — issue #139.
   *
   * Existe porque el orden del arranque no puede ser la garantía de que la proyección persistida esté
   * completa: **medido** que observar el journal antes de registrar los watches persiste
   * `watches: []` y, peor, clasifica las claves recargables como `bootOnly` — el contrato afirmando
   * «esto exige reiniciar» cuando ya no, que es el error de costo asimétrico que #139 existe para
   * matar (`tests/contract-boot-projection.test.ts`).
   *
   * Con este aviso, quien persiste vuelve a observar cuando algo se declara tarde, así que el orden
   * deja de importar. El registry NO conoce al journal: sigue siendo capa de composición.
   * Se instala UNA vez, después de la observación del arranque; el segundo llamado reemplaza.
   */
  onRegister(cb: () => void): void
}

/** Tamaño del ring de recargas recientes que el contrato conserva. */
export const RELOAD_RING_SIZE = 20

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** sha256 hex del CONTENIDO del archivo. `null` si no se puede leer (borrado, permisos). */
export function hashFile(path: string): string | null {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex')
  } catch {
    return null
  }
}

const UNKNOWN_PREFIX = /^(VERGIS_|MIRANDA_)/

export function createContractRegistry(opts: {
  engine: string
  hotReload: boolean
  envSource?: Record<string, string | undefined>
  now?: () => Date
  /**
   * Proveedor del bloque `control` (#210 · I6). Es un CLOSURE sobre las piezas vivas (lease, registro de
   * lazos, guards de los stores), no un arreglo copiado: se llama en cada `snapshot()`, así que no puede
   * driftear. Ausente ⇒ `control: null` — un proceso sin plano de control cableado lo dice, no lo finge.
   */
  control?: () => ControlContract
  /**
   * Proveedor del bloque `miranda` (#266). CLOSURE sobre el estado vivo del proceso —igual que
   * `control`—, para que «apagada por configuración» no pueda driftear de lo que el nodo realmente
   * montó. Ausente ⇒ `miranda: null`: un proceso que no la cableó lo dice, no lo finge.
   */
  miranda?: () => MirandaContract
  /** Proveedor del bloque `consola` (#306). CLOSURE sobre el estado vivo del gate por Conector: lo que
   *  el contrato dice ofrecer es lo que el nodo ofrecería ahora mismo, no lo que se decidió al arrancar. */
  consola?: () => ConsolaContract
  /** Proveedor de las familias registradas (#289). CLOSURE sobre el registro vivo, igual que `control`:
   *  lo que el contrato dice hospedar es lo que el proceso cableó, no una lista escrita a mano. */
  protos?: () => string[]
  /** Proveedor de las colecciones estáticas (CAP-195). CLOSURE sobre el estado vivo —config de
   *  instancia recargable + catálogo de Lets + disco—, igual que `control` y `miranda`: lo que el
   *  contrato dice servir es lo que el nodo serviría ahora mismo, no lo que se declaró al arrancar. */
  staticCollections?: () => (StaticCollectionState & { shadowedByLet?: boolean })[]
  /** Proveedor del estado del Datadoc (CAP-197). CLOSURE sobre el estado vivo, igual que los otros.
   *  SÍNCRONO como todo `snapshot()`: el sello es un JSON chico que se lee del disco en el acto, y
   *  las perillas del operador viajan en la caché que el propio generador refresca al usarlas. */
  datadoc?: () => DatadocContract | null
  /** Proveedor de los flujos de aviso y su conteo de destinos (#269·V12). CLOSURE sobre los arreglos
   *  vivos de destinos, igual que los otros: lo que el contrato dice es lo que el nodo haría ahora. */
  avisos?: () => { flujo: string; destinos: number }[]
  /** Proveedor del bloque `servicio` (diseño 022). CLOSURE sobre la proyección y el contador vivos. */
  servicio?: () => ServicioContract | null
}): ContractRegistry {
  const envSource = opts.envSource ?? process.env
  const clock = opts.now ?? ((): Date => new Date())
  const startedAt = clock().toISOString()
  const watches: WatchEntry[] = []
  const signals: SignalEntry[] = []
  const caveats: string[] = []
  const consumed = new Set<string>()
  const artifacts = new Map<string, ArtifactState>() // clave: `${source}\u0000${path}`
  const recent: ReloadEvent[] = []
  /** El bloque `control`, siempre por el proveedor vivo. Un fallo suyo NO rompe el contrato: esto es
   *  observabilidad, y quedarse sin la sección es infinitamente mejor que un 500 en `/contrato`. */
  const control = (): ControlContract | null => {
    if (!opts.control) return null
    try {
      return opts.control()
    } catch (e) {
      console.error(`[contrato] no se pudo derivar el plano de control: ${errMsg(e)}`)
      return null
    }
  }

  /** Igual que `control`: un fallo del proveedor cuesta la sección, jamás la consulta del contrato. */
  const consola = (): ConsolaContract | null => {
    if (!opts.consola) return null
    try {
      return opts.consola()
    } catch (e) {
      console.error(`[contrato] no se pudo derivar la Consola SQL: ${errMsg(e)}`)
      return null
    }
  }

  /** Igual que `control`: observabilidad, jamás un 500 en `/contrato`. Un `stat` que falla no puede
   *  costar la consulta entera del contrato. */
  const estaticos = (): (StaticCollectionState & { shadowedByLet?: boolean })[] => {
    if (!opts.staticCollections) return []
    try {
      return opts.staticCollections()
    } catch (e) {
      console.error(`[contrato] no se pudo derivar el estado de los estáticos de instancia: ${errMsg(e)}`)
      return []
    }
  }

  /** Igual que `control`: observabilidad, jamás un 500 en `/contrato`. Un sello ilegible cuesta la
   *  sección, no la consulta. */
  const datadoc = (): DatadocContract | null => {
    if (!opts.datadoc) return null
    try {
      return opts.datadoc()
    } catch (e) {
      console.error(`[contrato] no se pudo derivar el estado del Datadoc: ${errMsg(e)}`)
      return null
    }
  }

  /** Igual que `control`: observabilidad, jamás un 500 en `/contrato`. */
  const servicio = (): ServicioContract | null => {
    if (!opts.servicio) return null
    try {
      return opts.servicio()
    } catch (e) {
      console.error(`[contrato] no se pudo derivar el estado de las identidades de servicio: ${errMsg(e)}`)
      return null
    }
  }

  /** Igual que `control`: observabilidad, jamás un 500 en `/contrato`. */
  const avisos = (): { flujo: string; destinos: number }[] => {
    if (!opts.avisos) return []
    try {
      return opts.avisos()
    } catch (e) {
      console.error(`[contrato] no se pudo derivar los flujos de aviso: ${errMsg(e)}`)
      return []
    }
  }

  /** Igual que `control`: observabilidad, jamás un 500 en `/contrato`. */
  const miranda = (): MirandaContract | null => {
    if (!opts.miranda) return null
    try {
      return opts.miranda()
    } catch (e) {
      console.error(`[contrato] no se pudo derivar el estado de Miranda: ${errMsg(e)}`)
      return null
    }
  }

  const key = (source: string, path: string): string => `${source}\u0000${path}`

  // #139 · aviso de declaración TARDÍA. Nulo hasta que quien persiste lo instale (después de observar
  // el arranque), así que las N declaraciones del boot NO producen N escrituras del journal.
  let registered: (() => void) | null = null
  const notifyRegistered = (): void => {
    try {
      registered?.()
    } catch (e) {
      // El aviso jamás rompe la declaración que lo disparó: el contrato es observabilidad, no serving.
      console.error(`[contrato] fallo al re-observar tras una declaración tardía: ${errMsg(e)}`)
    }
  }

  return {
    onRegister(cb) {
      registered = cb
    },
    watch(meta, paths, onChange) {
      // Registrar ANTES de instalar: el contrato dice qué se pretendía vigilar aunque un path no sea
      // observable (watchPaths ya es tolerante: loguea y omite ese path).
      watches.push({ envs: [...meta.envs], paths: [...paths], reloads: meta.reloads })
      const un = watchPaths(paths, onChange)
      notifyRegistered()
      return un
    },
    signal(entry) {
      signals.push(entry)
      notifyRegistered()
    },
    env(k) {
      consumed.add(k)
      return envSource[k]
    },
    envKeys(keys) {
      for (const k of keys) consumed.add(k)
    },
    caveat(text) {
      if (caveats.includes(text)) return
      caveats.push(text)
      notifyRegistered()
    },
    record(event, arts) {
      try {
        const at = clock().toISOString()
        const full: ReloadEvent = { at, ...event }
        recent.unshift(full)
        if (recent.length > RELOAD_RING_SIZE) recent.length = RELOAD_RING_SIZE
        if (!arts || arts.length === 0) return
        // Reemplazo POR SOURCE: los sources tocados en esta recarga se limpian y se repueblan; los
        // demás sobreviven intactos (una recarga de policies no borra el registro de specs).
        const touched = new Set(arts.map((a) => a.source))
        for (const [k, a] of [...artifacts]) if (touched.has(a.source)) artifacts.delete(k)
        for (const a of arts) {
          const sha = hashFile(a.path)
          if (sha == null) {
            console.error(`[contrato] no se pudo hashear ${a.path} (${a.source}) — el artefacto queda sin registrar.`)
            continue
          }
          artifacts.set(key(a.source, a.path), { source: a.source, path: a.path, sha256: sha, loadedAt: at })
        }
      } catch (e) {
        // El contrato jamás rompe el serving ni la recarga que lo invocó.
        console.error(`[contrato] fallo al registrar la recarga: ${errMsg(e)}`)
      }
    },
    snapshot() {
      const reloadableContent = [...new Set(watches.flatMap((w) => w.envs))].sort()
      const reloadableSet = new Set(reloadableContent)
      const bootOnly = [...consumed].filter((k) => !reloadableSet.has(k)).sort()
      const known = new Set([...consumed, ...reloadableContent])
      const unknown = Object.keys(envSource)
        .filter((k) => UNKNOWN_PREFIX.test(k) && !known.has(k))
        .sort()
      return {
        version: VERGIS_VERSION,
        engine: opts.engine,
        startedAt,
        hotReload: opts.hotReload,
        watches: watches.map((w) => ({ ...w })),
        signals: signals.map((s) => ({ ...s })),
        reloads: { last: recent[0] ?? null, recent: [...recent] },
        artifacts: [...artifacts.values()].map((a) => {
          const diskSha256 = hashFile(a.path)
          return { ...a, diskSha256, pending: diskSha256 !== a.sha256 }
        }),
        env: { bootOnly, reloadableContent, unknown },
        caveats: [...caveats],
        control: control(),
        miranda: miranda(),
        consola: consola(),
        protos: opts.protos?.() ?? [],
        static: estaticos(),
        datadoc: datadoc(),
        avisos: avisos(),
        servicio: servicio(),
      }
    },
  }
}

/**
 * Handler de `GET /contrato` — SOLO ADMINS (D2): el contrato expone rutas del contenedor y nombres de
 * env, superficie de operación y no de consumo. Sin store de gobierno (`isAdmin: null`) responde 403
 * con mensaje claro. Devuelve `true` si atendió la request.
 *
 * Nivel 2 (delta entre versiones): la respuesta gana una sección `delta` y admite `?desde=<version>`.
 * El `observe` del journal va DESPUÉS del gate de rol — un 403 no escribe disco.
 */
export function createContractHandler(deps: {
  registry: ContractRegistry
  /** Journal del delta entre versiones (issue #139 N2). Capa de composición: el registry no cambia. */
  journal: ContractJournal
  isAdmin: ((email: string | undefined) => Promise<boolean>) | null
  /** Identidad de la request (el mismo `identityFor` del server; admin.ts usa este mismo patrón). */
  identityOf: (headers: IncomingMessage['headers']) => { user?: string }
}): (req: IncomingMessage, res: ServerResponse) => Promise<boolean> {
  const deny = (res: ServerResponse, code: number, msg: string): boolean => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ error: msg }))
    return true
  }
  return async (req, res) => {
    if ((req.method ?? 'GET') !== 'GET') {
      return deny(res, 405, 'El contrato operativo solo se consulta con GET.')
    }
    if (!deps.isAdmin) {
      return deny(res, 403, 'El contrato operativo requiere la Administración habilitada (no hay store de gobierno).')
    }
    const email = (deps.identityOf(req.headers).user ?? '').toLowerCase() || undefined
    let allowed = false
    // Una IDENTIDAD DE SERVICIO (diseño 022 §3.2) lee el contrato si declara la superficie `contrato`:
    // el router ya verificó su token y la dejó marcada en la request. No es admin y nunca lo será
    // (el store lo impide), así que sin esta vía el smoke tendría que firmar como un admin humano.
    const svc = principalDe(req)
    if (svc) {
      allowed = svc.superficies.includes('contrato')
    } else {
      try {
        allowed = await deps.isAdmin(email)
      } catch (e) {
        console.error(`[contrato] fallo al resolver el rol: ${errMsg(e)}`)
        allowed = false
      }
    }
    if (!allowed) {
      return deny(res, 403, 'El contrato operativo es superficie de administración: se requiere rol de administrador.')
    }
    // Del gate para acá se puede tocar disco: un 403 JAMÁS escribe el journal.
    const snap = deps.registry.snapshot()
    deps.journal.observe(snap)
    // El router pela el query del match de ruta, así que `?desde=` llega intacto acá (routes.ts).
    const desde = new URL(req.url ?? '/', 'http://contrato.local').searchParams.get('desde') ?? undefined
    const delta = deps.journal.delta(snap, desde)
    if (delta === null) {
      // Solo ocurre con `?desde=` de una versión que esta instancia nunca corrió.
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(
        JSON.stringify({
          error: `La versión '${desde}' no está en el registro de esta instancia.`,
          disponibles: deps.journal.versions(),
        }),
      )
      return true
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ ...snap, delta }))
    return true
  }
}
