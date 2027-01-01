import { selectAll, type SqlDb } from './sqlite'
import type { EngineRef } from './governance-store'

/**
 * «Ejecutar ahora» (A1 del diseño 463 del lab): lanzar a pedido el item del motor de UN proceso del
 * dominio, desde la vista de Frescura, junto a pausar y aplicar cadencia.
 *
 * Tres piezas, en este orden:
 *
 *   · **La declaración `ejecutar:`** de un proceso en `sources.yaml` (`parseEjecutarDecl`). Sin ella
 *     no hay botón ni se acepta el pedido: fail-closed. Lleva el texto de confirmación, el
 *     enfriamiento, el tope de la reserva y, opcional, los argumentos de la corrida.
 *   · **El registro y la reserva en el store de gobierno** (funciones puras sobre `SqlDb`, patrón de
 *     `job-publication.ts`): una fila por pedido —también los rechazados— y una reserva por ITEM del
 *     motor con índice único. La reserva es la que hace que dos pedidos simultáneos disparen uno solo:
 *     el segundo `INSERT` choca con el índice, no con una lectura previa que el primero todavía no
 *     escribió (por eso no es `WHERE NOT EXISTS`).
 *   · **El servicio** (`createEjecutarAhora`): valida, lee el motor EN VIVO, aplica la guarda y el
 *     enfriamiento, reserva, dispara y registra; y su vuelta (`tick`) cierra los pedidos cuya corrida
 *     terminó y libera las reservas vencidas. La vuelta la corre un lazo registrado, o sea solo el
 *     nodo que tiene el control.
 *
 * Las tablas son ADITIVAS (tabla nueva + índice nuevo, dentro de la ventana de `CONTRIBUTING.md`): el
 * código anterior abre el store sin mirarlas. No se sube `SCHEMA_VERSION`.
 */

// ─── La declaración ─────────────────────────────────────────────────────────────────────────────

/** Lo que un proceso declara bajo `ejecutar:` (ya validado). Duraciones en segundos. */
export interface EjecutarDecl {
  /** Texto de la página de confirmación. Texto plano: se escapa al mostrarse. */
  confirmar: string
  /** Enfriamiento: segundos desde el fin de la última corrida lanzada por Mira. 0 = sin enfriamiento. */
  minIntervaloSeg: number
  /** Tope de la reserva: pasado este tiempo sin ver el fin de la corrida, la reserva se libera. */
  reservaMaxSeg: number
  /** Argumentos de la corrida (`executionData.commandLineArguments`). Ausente = el POST va sin cuerpo. */
  argumentos?: string
}

const CLAVES_EJECUTAR = new Set(['confirmar', 'minIntervalo', 'reservaMax', 'argumentos'])
/** Tope sano de la reserva: un día. Más que eso no es una reserva, es un proceso tomado. */
const RESERVA_MAX_TOPE_SEG = 86_400

/**
 * Duración declarable: `<n>s`, `<n>m`, `<n>h` (la forma corta del diseño, `60m`) o ISO-8601 de
 * tiempo (`PT1H30M`). Devuelve segundos; lanza nombrando el campo si no es ninguna.
 */
export function duracionASegundos(v: unknown, where: string): number {
  if (typeof v === 'number') throw new Error(`${where}: la duración lleva unidad (\`60m\`, \`2h\`, \`PT90M\`), no un número suelto (${v}).`)
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${where}: debe ser una duración (\`60m\`, \`2h\`, \`PT90M\`).`)
  const s = v.trim()
  const corta = s.match(/^(\d+)\s*([smh])$/i)
  if (corta) {
    const n = Number(corta[1])
    const u = corta[2].toLowerCase()
    return u === 's' ? n : u === 'm' ? n * 60 : n * 3600
  }
  const iso = s.toUpperCase().match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/)
  if (iso && s.toUpperCase() !== 'PT') {
    const [, h, m, sec] = iso.map((x) => (x ? Number(x) : 0)) as unknown as number[]
    return h * 3600 + m * 60 + sec
  }
  throw new Error(`${where}: duración inválida '${s}' (esperado \`60m\`, \`2h\`, \`45s\` o ISO \`PT1H30M\`).`)
}

/**
 * Valida el bloque `ejecutar:` de un proceso. `where` nombra el proceso en el error. Las claves
 * desconocidas se rechazan: un `minIntervalo` mal escrito dejaría el botón sin enfriamiento en
 * silencio, que es justo lo que la clave existe para impedir.
 */
export function parseEjecutarDecl(raw: unknown, where: string): EjecutarDecl {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${where}: \`ejecutar\` debe ser un mapa (confirmar, minIntervalo, reservaMax, argumentos).`)
  const o = raw as Record<string, unknown>
  for (const k of Object.keys(o)) {
    if (!CLAVES_EJECUTAR.has(k)) throw new Error(`${where}: clave desconocida en \`ejecutar\`: '${k}' (se esperan confirmar, minIntervalo, reservaMax, argumentos).`)
  }
  const confirmar = o['confirmar']
  if (typeof confirmar !== 'string' || !confirmar.trim()) throw new Error(`${where}: 'confirmar' es obligatorio (el texto que se lee antes de lanzar).`)
  if (o['minIntervalo'] == null) throw new Error(`${where}: 'minIntervalo' es obligatorio (el enfriamiento entre corridas; \`0m\` si no hay).`)
  if (o['reservaMax'] == null) throw new Error(`${where}: 'reservaMax' es obligatorio (el tope de la reserva).`)
  const minIntervaloSeg = duracionASegundos(o['minIntervalo'], `${where}: 'minIntervalo'`)
  const reservaMaxSeg = duracionASegundos(o['reservaMax'], `${where}: 'reservaMax'`)
  if (reservaMaxSeg <= 0) throw new Error(`${where}: 'reservaMax' debe ser mayor que cero.`)
  if (reservaMaxSeg > RESERVA_MAX_TOPE_SEG) throw new Error(`${where}: 'reservaMax' no puede pasar de 24h.`)
  const out: EjecutarDecl = { confirmar: confirmar.trim(), minIntervaloSeg, reservaMaxSeg }
  if (o['argumentos'] != null) {
    if (typeof o['argumentos'] !== 'string') throw new Error(`${where}: 'argumentos' debe ser un string.`)
    if (o['argumentos'].trim()) out.argumentos = o['argumentos']
  }
  return out
}

// ─── El registro y la reserva (store de gobierno) ───────────────────────────────────────────────

/**
 * Desenlace de un pedido. `null` mientras está abierto.
 *  · `rechazado`  — no se disparó: guarda, enfriamiento, reserva ocupada o motor ilegible.
 *  · `no-disparo` — se intentó y el POST al motor falló.
 *  · `ok` / `fallo` — la corrida terminó (Completed / Failed, Cancelled, Deduped).
 *  · `sin-cierre` — venció la reserva sin ver el fin de la corrida.
 */
export type ResultadoEjecucion = 'rechazado' | 'no-disparo' | 'ok' | 'fallo' | 'sin-cierre'

export interface PedidoEjecucionRow {
  id: number
  processId: string
  domainId: string
  byUser: string
  /** ISO: cuándo se pidió. */
  pedidoAt: string
  engineWorkspace: string
  engineItem: string
  argumentos?: string
  /** ISO: cuándo aceptó el motor el POST. Ausente = no se disparó (todavía o nunca). */
  disparadaAt?: string
  /** Id de la instancia del motor (del `Location` del 202). */
  instanceId?: string
  /** ISO: hasta cuándo vale la reserva del pedido. */
  venceAt?: string
  resultado?: ResultadoEjecucion
  motivo?: string
  /** ISO: fin de la corrida (del motor), o el cierre si no se conoce. */
  finAt?: string
  cerradaAt?: string
}

export interface ReservaEjecucionRow {
  engineWorkspace: string
  engineItem: string
  pedidoId: number
  tomadaAt: string
  venceAt: string
}

export const PROCESO_EJECUCION_DDL = `CREATE TABLE IF NOT EXISTS proceso_ejecucion (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  process_id       TEXT NOT NULL,
  domain_id        TEXT NOT NULL,
  by_user          TEXT NOT NULL,
  pedido_at        TEXT NOT NULL,
  engine_workspace TEXT NOT NULL,
  engine_item      TEXT NOT NULL,
  argumentos       TEXT,
  disparada_at     TEXT,
  instance_id      TEXT,
  vence_at         TEXT,
  resultado        TEXT,
  motivo           TEXT,
  fin_at           TEXT,
  cerrada_at       TEXT
);`
const PROCESO_EJECUCION_IDX_PROC = `CREATE INDEX IF NOT EXISTS idx_proceso_ejecucion_proc ON proceso_ejecucion (process_id, id DESC);`
const PROCESO_EJECUCION_IDX_ABIERTOS = `CREATE INDEX IF NOT EXISTS idx_proceso_ejecucion_abiertos ON proceso_ejecucion (cerrada_at, id);`
/** La reserva: UNA por item del motor. El índice único es el árbitro entre pedidos simultáneos. */
export const PROCESO_EJECUCION_RESERVA_DDL = `CREATE TABLE IF NOT EXISTS proceso_ejecucion_reserva (
  engine_workspace TEXT NOT NULL,
  engine_item      TEXT NOT NULL,
  pedido_id        INTEGER NOT NULL,
  tomada_at        TEXT NOT NULL,
  vence_at         TEXT NOT NULL
);`
export const PROCESO_EJECUCION_RESERVA_IDX = `CREATE UNIQUE INDEX IF NOT EXISTS idx_proceso_ejecucion_reserva_item ON proceso_ejecucion_reserva (engine_workspace, engine_item);`

export function ensureProcesoEjecucionTables(db: SqlDb): void {
  db.run(PROCESO_EJECUCION_DDL)
  db.run(PROCESO_EJECUCION_IDX_PROC)
  db.run(PROCESO_EJECUCION_IDX_ABIERTOS)
  db.run(PROCESO_EJECUCION_RESERVA_DDL)
  db.run(PROCESO_EJECUCION_RESERVA_IDX)
}

/** Los ids de Fabric son GUID: se comparan sin mayúsculas, así la reserva no se duplica por la grafía. */
const llave = (s: string): string => s.trim().toLowerCase()
const now = (): string => new Date().toISOString()
const opt = (v: unknown): string | undefined => (v == null ? undefined : String(v))

function pedidoOf(r: Record<string, unknown>): PedidoEjecucionRow {
  const row: PedidoEjecucionRow = {
    id: Number(r['id']),
    processId: String(r['process_id']),
    domainId: String(r['domain_id']),
    byUser: String(r['by_user']),
    pedidoAt: String(r['pedido_at']),
    engineWorkspace: String(r['engine_workspace']),
    engineItem: String(r['engine_item']),
  }
  const campos: [keyof PedidoEjecucionRow, string][] = [
    ['argumentos', 'argumentos'], ['disparadaAt', 'disparada_at'], ['instanceId', 'instance_id'], ['venceAt', 'vence_at'],
    ['motivo', 'motivo'], ['finAt', 'fin_at'], ['cerradaAt', 'cerrada_at'],
  ]
  for (const [k, c] of campos) {
    const v = opt(r[c])
    if (v !== undefined) (row as unknown as Record<string, unknown>)[k] = v
  }
  const res = opt(r['resultado'])
  if (res !== undefined) row.resultado = res as ResultadoEjecucion
  return row
}

function query(db: SqlDb, sql: string, params: unknown[]): Record<string, unknown>[] {
  const stmt = db.prepare(sql)
  stmt.bind(params)
  const out: Record<string, unknown>[] = []
  while (stmt.step()) out.push(stmt.getAsObject())
  stmt.free()
  return out
}

/** Registra un pedido nuevo (abierto). Devuelve su id. */
export function crearPedido(
  db: SqlDb,
  p: { processId: string; domainId: string; byUser: string; engine: Pick<EngineRef, 'workspaceId' | 'itemId'>; argumentos?: string; pedidoAt?: string },
): number {
  db.run(
    `INSERT INTO proceso_ejecucion (process_id, domain_id, by_user, pedido_at, engine_workspace, engine_item, argumentos) VALUES (?,?,?,?,?,?,?)`,
    // El pedido guarda el item TAL COMO lo declara la instancia (es con lo que se vuelve a leer el motor);
    // solo la reserva normaliza, porque ahí la grafía decidiría si dos pedidos chocan.
    [p.processId, p.domainId, p.byUser, p.pedidoAt ?? now(), p.engine.workspaceId.trim(), p.engine.itemId.trim(), p.argumentos ?? null],
  )
  return Number(selectAll(db, 'SELECT last_insert_rowid() AS id')[0]?.['id'])
}

export function leerPedido(db: SqlDb, id: number): PedidoEjecucionRow | null {
  const r = query(db, `SELECT * FROM proceso_ejecucion WHERE id = ?`, [id])[0]
  return r ? pedidoOf(r) : null
}

/**
 * Toma la reserva del item para el pedido. `false` = otro pedido la tiene (el índice único rechazó el
 * INSERT). Cualquier otro error de SQL se propaga: no es «ocupada».
 */
export function tomarReserva(db: SqlDb, engine: Pick<EngineRef, 'workspaceId' | 'itemId'>, pedidoId: number, venceAt: string, tomadaAt: string = now()): boolean {
  try {
    db.run(`INSERT INTO proceso_ejecucion_reserva (engine_workspace, engine_item, pedido_id, tomada_at, vence_at) VALUES (?,?,?,?,?)`, [
      llave(engine.workspaceId), llave(engine.itemId), pedidoId, tomadaAt, venceAt,
    ])
  } catch (e) {
    if (/UNIQUE constraint failed/i.test(e instanceof Error ? e.message : String(e))) return false
    throw e
  }
  db.run(`UPDATE proceso_ejecucion SET vence_at = ? WHERE id = ?`, [venceAt, pedidoId])
  return true
}

export function leerReserva(db: SqlDb, engine: Pick<EngineRef, 'workspaceId' | 'itemId'>): ReservaEjecucionRow | null {
  const r = query(db, `SELECT * FROM proceso_ejecucion_reserva WHERE engine_workspace = ? AND engine_item = ?`, [llave(engine.workspaceId), llave(engine.itemId)])[0]
  return r
    ? { engineWorkspace: String(r['engine_workspace']), engineItem: String(r['engine_item']), pedidoId: Number(r['pedido_id']), tomadaAt: String(r['tomada_at']), venceAt: String(r['vence_at']) }
    : null
}

/** Libera la reserva del item SOLO si es del pedido nombrado: nunca suelta la de otro. */
export function liberarReserva(db: SqlDb, engine: Pick<EngineRef, 'workspaceId' | 'itemId'>, pedidoId: number): void {
  db.run(`DELETE FROM proceso_ejecucion_reserva WHERE engine_workspace = ? AND engine_item = ? AND pedido_id = ?`, [llave(engine.workspaceId), llave(engine.itemId), pedidoId])
}

/** Anota que el motor aceptó el POST (y la instancia, si el 202 la trajo). */
export function marcarDisparo(db: SqlDb, pedidoId: number, instanceId: string | undefined, at: string = now()): void {
  db.run(`UPDATE proceso_ejecucion SET disparada_at = ?, instance_id = ? WHERE id = ?`, [at, instanceId ?? null, pedidoId])
}

/** Cierra un pedido abierto con su desenlace. Sobre uno ya cerrado no hace nada (el primer cierre gana). */
export function cerrarPedido(db: SqlDb, pedidoId: number, resultado: ResultadoEjecucion, opts: { motivo?: string; finAt?: string; at?: string } = {}): boolean {
  const at = opts.at ?? now()
  db.run(`UPDATE proceso_ejecucion SET resultado = ?, motivo = ?, fin_at = ?, cerrada_at = ? WHERE id = ? AND cerrada_at IS NULL`, [
    resultado, opts.motivo ?? null, opts.finAt ?? null, at, pedidoId,
  ])
  return Number(selectAll(db, 'SELECT changes() AS n')[0]?.['n']) > 0
}

export function pedidosAbiertos(db: SqlDb): PedidoEjecucionRow[] {
  return query(db, `SELECT * FROM proceso_ejecucion WHERE cerrada_at IS NULL ORDER BY id`, []).map(pedidoOf)
}

/** Últimos pedidos de un proceso, recientes primero. */
export function pedidosDeProceso(db: SqlDb, processId: string, limit = 10): PedidoEjecucionRow[] {
  return query(db, `SELECT * FROM proceso_ejecucion WHERE process_id = ? ORDER BY id DESC LIMIT ?`, [processId, Math.max(1, limit)]).map(pedidoOf)
}

/**
 * El último pedido del proceso que disparó y ya cerró (la corrida previa del enfriamiento), sin
 * ventana: cada rechazo es una fila, así que «los últimos N» se vacía a fuerza de clics.
 */
export function ultimoPedidoTerminado(db: SqlDb, processId: string, excluirId?: number): PedidoEjecucionRow | null {
  const r = query(
    db,
    `SELECT * FROM proceso_ejecucion WHERE process_id = ? AND disparada_at IS NOT NULL AND cerrada_at IS NOT NULL AND id <> ? ORDER BY id DESC LIMIT 1`,
    [processId, excluirId ?? -1],
  )[0]
  return r ? pedidoOf(r) : null
}

/**
 * El último pedido del proceso que llegó a disparar, abierto o cerrado (el estado del proceso), sin
 * ventana. Un pedido abierto sin disparo no cuenta: no hay corrida que mostrar «En curso».
 */
export function ultimoPedidoDisparado(db: SqlDb, processId: string): PedidoEjecucionRow | null {
  const r = query(db, `SELECT * FROM proceso_ejecucion WHERE process_id = ? AND disparada_at IS NOT NULL ORDER BY id DESC LIMIT 1`, [processId])[0]
  return r ? pedidoOf(r) : null
}

/** El pedido que lanzó una instancia del motor, si fue nuestro. */
export function pedidoDeInstancia(db: SqlDb, instanceId: string): PedidoEjecucionRow | null {
  const r = query(db, `SELECT * FROM proceso_ejecucion WHERE instance_id = ? ORDER BY id DESC LIMIT 1`, [instanceId])[0]
  return r ? pedidoOf(r) : null
}

/** El store que el servicio necesita. Lo implementa `SqliteGovernanceStore` delegando en las funciones de arriba. */
export interface ProcesoEjecucionStore {
  crearPedidoEjecucion(p: Parameters<typeof crearPedido>[1]): Promise<number>
  pedidoEjecucion(id: number): Promise<PedidoEjecucionRow | null>
  tomarReservaEjecucion(engine: Pick<EngineRef, 'workspaceId' | 'itemId'>, pedidoId: number, venceAt: string, tomadaAt?: string): Promise<boolean>
  reservaEjecucion(engine: Pick<EngineRef, 'workspaceId' | 'itemId'>): Promise<ReservaEjecucionRow | null>
  liberarReservaEjecucion(engine: Pick<EngineRef, 'workspaceId' | 'itemId'>, pedidoId: number): Promise<void>
  marcarDisparoEjecucion(pedidoId: number, instanceId: string | undefined, at?: string): Promise<void>
  cerrarPedidoEjecucion(pedidoId: number, resultado: ResultadoEjecucion, opts?: { motivo?: string; finAt?: string; at?: string }): Promise<boolean>
  pedidosEjecucionAbiertos(): Promise<PedidoEjecucionRow[]>
  pedidosEjecucionDeProceso(processId: string, limit?: number): Promise<PedidoEjecucionRow[]>
  pedidoEjecucionDeInstancia(instanceId: string): Promise<PedidoEjecucionRow | null>
  ultimoPedidoEjecucionTerminado(processId: string, excluirId?: number): Promise<PedidoEjecucionRow | null>
  ultimoPedidoEjecucionDisparado(processId: string): Promise<PedidoEjecucionRow | null>
}

// ─── El servicio ────────────────────────────────────────────────────────────────────────────────

/** Una instancia del motor leída EN VIVO, con su estado CRUDO (sin pasar por `toRunStatus`). */
export interface InstanciaViva {
  id?: string
  /** El estado tal como lo dio el motor. Puede no ser uno conocido. */
  estado: string
  startedAt?: string
  endedAt?: string
  error?: string
}

/** Estados del motor que esta guarda sabe leer. Todo lo demás es «desconocido» y NO dispara. */
const ESTADOS_VIVOS: ReadonlySet<string> = new Set(['NotStarted', 'InProgress'])
const ESTADOS_TERMINALES: ReadonlySet<string> = new Set(['Completed', 'Failed', 'Cancelled', 'Deduped'])
/** Un pedido abierto que nunca tomó la reserva se da por interrumpido pasada esta espera. */
const PEDIDO_HUERFANO_MS = 60 * 60_000

/** Lo que el servicio necesita del proceso: su dominio, su item y su declaración. */
export interface ProcesoEjecutable {
  id: string
  label: string
  sourceId: string
  engine?: EngineRef
}

export interface EjecutarAhoraDeps {
  store: ProcesoEjecucionStore
  /** Registro VIVO de procesos y fuentes (para la pertenencia al dominio y el item del motor). */
  registro: () => Promise<{ procs: ProcesoEjecutable[]; sources: { id: string; domain?: string | null }[] }>
  /** Declaración `ejecutar:` vigente de un proceso (recargable). Ausente = no se ejecuta. */
  declaracion: (processId: string) => EjecutarDecl | undefined
  /** Dispara el item; devuelve la instancia si el motor la informó. */
  disparar: (engine: EngineRef, argumentos?: string) => Promise<{ instanceId?: string }>
  /** Lee EN VIVO las últimas instancias del item (más reciente primero). Puede lanzar. */
  instancias: (engine: Pick<EngineRef, 'workspaceId' | 'itemId'>) => Promise<InstanciaViva[]>
  /** Registro de actos (el mismo sumidero de auditoría que usa pausar). */
  audit: (e: { type: string } & Record<string, unknown>) => void
  /** Zona para el «HH:MM» de los mensajes. Default: la del proceso. */
  zona?: string
  /** Reloj (tests). */
  ahora?: () => number
}

/** El desenlace de un pedido, en palabras para la página. */
export interface DesenlacePedido {
  disparada: boolean
  mensaje: string
  pedidoId: number
}

/** Lo que la vista muestra de un proceso con `ejecutar`. */
export interface EstadoEjecucion {
  processId: string
  confirmar: string
  /**
   * El último pedido que llegó a disparar (abierto = «En curso»). Ausente = nunca se lanzó desde Mira.
   * Un pedido abierto que no disparó no aparece: «En curso» exige que el motor haya aceptado el POST.
   */
  ultimo?: PedidoEjecucionRow
}

export interface EjecutarAhoraOps {
  /** Procesos del dominio que declaran `ejecutar`, con su último pedido. */
  estado(domainId: string): Promise<EstadoEjecucion[]>
  /** Valida que el proceso se pueda ejecutar desde ese dominio y devuelve lo que la confirmación muestra. Lanza si no. */
  preparar(domainId: string, processId: string): Promise<{ processId: string; label: string; confirmar: string; argumentos?: string }>
  /** El pedido. NUNCA lanza por una negativa: la devuelve como desenlace. Lanza solo si el pedido no es válido. */
  ejecutar(domainId: string, processId: string, by: string): Promise<DesenlacePedido>
  /**
   * ¿Atribución de una instancia? El correo si fue nuestra, `null` si no la lanzó Mira. Lanza si el
   * store no responde: «no se pudo saber» no es «no la lanzó Mira».
   */
  lanzadaPor(instanceId: string | undefined): Promise<string | null>
}

export interface EjecutarAhora extends EjecutarAhoraOps {
  /** Una vuelta del lazo: cierra los pedidos cuya corrida terminó y libera las reservas vencidas. */
  tick(): Promise<void>
}

export function createEjecutarAhora(deps: EjecutarAhoraDeps): EjecutarAhora {
  const ahora = deps.ahora ?? Date.now
  const iso = (ms: number = ahora()): string => new Date(ms).toISOString()
  const hora = (isoOrMs: string | number): string => {
    const t = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs)
    if (Number.isNaN(t)) return '—'
    return new Intl.DateTimeFormat('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false, ...(deps.zona ? { timeZone: deps.zona } : {}) }).format(new Date(t))
  }

  /** El proceso, validado contra el dominio de la URL y su declaración. Fail-closed en cada paso. */
  async function resolver(domainId: string, processId: string): Promise<{ proc: ProcesoEjecutable & { engine: EngineRef }; decl: EjecutarDecl }> {
    const pid = (processId ?? '').trim().toLowerCase()
    const { procs, sources } = await deps.registro()
    const proc = pid ? procs.find((p) => p.id === pid) : undefined
    const dom = proc ? sources.find((s) => s.id === proc.sourceId)?.domain : undefined
    if (!domainId || !proc || dom == null || dom === '' || dom !== domainId) throw new Error(`Proceso desconocido en el dominio: ${processId}`)
    const decl = deps.declaracion(pid)
    if (!decl) throw new Error(`El proceso ${pid} no declara \`ejecutar\`: no se lanza desde Mira.`)
    if (!proc.engine) throw new Error(`El proceso ${pid} no tiene item del motor: no hay qué lanzar.`)
    return { proc: proc as ProcesoEjecutable & { engine: EngineRef }, decl }
  }

  /** El correo de quien la lanzó desde Mira, `null` si no fue Mira. Lanza si el store no responde. */
  async function atribucion(instanceId: string | undefined): Promise<string | null> {
    if (!instanceId) return null
    const p = await deps.store.pedidoEjecucionDeInstancia(instanceId)
    return p ? p.byUser : null
  }

  /** Cierra un pedido con lo que dice el motor de su instancia. `true` si quedó cerrado. */
  async function cerrarSegun(p: PedidoEjecucionRow, inst: InstanciaViva, engine: Pick<EngineRef, 'workspaceId' | 'itemId'>): Promise<boolean> {
    if (!ESTADOS_TERMINALES.has(inst.estado)) return false
    const ok = inst.estado === 'Completed'
    const motivo = ok ? undefined : inst.error ? `${inst.estado}: ${inst.error}` : inst.estado
    const finAt = inst.endedAt ?? iso()
    const cerrado = await deps.store.cerrarPedidoEjecucion(p.id, ok ? 'ok' : 'fallo', { ...(motivo ? { motivo } : {}), finAt, at: iso() })
    await deps.store.liberarReservaEjecucion(engine, p.id)
    if (cerrado) deps.audit({ type: 'frescura-ejecutar-cierre', process: p.processId, domain: p.domainId, by: p.byUser, pedido: p.id, instance: inst.id, resultado: ok ? 'ok' : 'fallo', ...(motivo ? { motivo } : {}) })
    return true
  }

  /** Vence la reserva (y cierra el pedido) si pasó su tope. */
  async function vencerSiCorresponde(p: PedidoEjecucionRow, engine: Pick<EngineRef, 'workspaceId' | 'itemId'>): Promise<boolean> {
    // Un pedido sin `vence_at` no llegó a tomar la reserva (el nodo cayó en el medio): se cierra a la hora.
    const vence = p.venceAt ? Date.parse(p.venceAt) : Date.parse(p.pedidoAt) + PEDIDO_HUERFANO_MS
    if (Number.isNaN(vence) || vence > ahora()) return false
    const motivo = !p.venceAt
      ? 'el pedido quedó a medias (sin reserva ni disparo registrados)'
      : p.instanceId
        ? `venció la reserva a las ${hora(vence)} sin ver el fin de la corrida ${p.instanceId}`
        : p.disparadaAt
          ? `venció la reserva a las ${hora(vence)}: el motor no informó la instancia, así que su fin no se pudo ver`
          : `venció la reserva a las ${hora(vence)} sin que el pedido llegara a disparar`
    const cerrado = await deps.store.cerrarPedidoEjecucion(p.id, 'sin-cierre', { motivo, at: iso() })
    await deps.store.liberarReservaEjecucion(engine, p.id)
    if (cerrado) deps.audit({ type: 'frescura-ejecutar-cierre', process: p.processId, domain: p.domainId, by: p.byUser, pedido: p.id, instance: p.instanceId, resultado: 'sin-cierre', motivo })
    return true
  }

  /** Concilia la reserva vigente del item con lo leído en vivo: la libera si su corrida terminó o venció. */
  async function conciliarReserva(engine: EngineRef, vivas: InstanciaViva[]): Promise<void> {
    const r = await deps.store.reservaEjecucion(engine)
    if (!r) return
    const p = await deps.store.pedidoEjecucion(r.pedidoId)
    if (!p || p.cerradaAt) {
      // Reserva huérfana de un pedido ya cerrado: se suelta (el cierre la tuvo que soltar y no llegó).
      await deps.store.liberarReservaEjecucion(engine, r.pedidoId)
      return
    }
    const inst = p.instanceId ? vivas.find((i) => i.id === p.instanceId) : undefined
    if (inst && (await cerrarSegun(p, inst, engine))) return
    await vencerSiCorresponde(p, engine)
  }

  async function rechazar(pedidoId: number, proc: ProcesoEjecutable, domainId: string, by: string, motivo: string): Promise<DesenlacePedido> {
    await deps.store.cerrarPedidoEjecucion(pedidoId, 'rechazado', { motivo, at: iso() })
    deps.audit({ type: 'frescura-ejecutar', process: proc.id, domain: domainId, by, pedido: pedidoId, resultado: 'rechazado', motivo })
    return { disparada: false, mensaje: `No se lanzó: ${motivo}`, pedidoId }
  }

  return {
    async estado(domainId) {
      const { procs, sources } = await deps.registro()
      const domOf = new Map(sources.map((s) => [s.id, s.domain]))
      const out: EstadoEjecucion[] = []
      for (const p of procs) {
        if (domOf.get(p.sourceId) !== domainId || !p.engine) continue
        const decl = deps.declaracion(p.id)
        if (!decl) continue
        // El último pedido que DISPARÓ: ni un rechazo ni un pedido a medias son el estado del proceso.
        const ultimo = (await deps.store.ultimoPedidoEjecucionDisparado(p.id)) ?? undefined
        out.push({ processId: p.id, confirmar: decl.confirmar, ...(ultimo ? { ultimo } : {}) })
      }
      return out
    },

    async preparar(domainId, processId) {
      const { proc, decl } = await resolver(domainId, processId)
      return { processId: proc.id, label: proc.label, confirmar: decl.confirmar, ...(decl.argumentos ? { argumentos: decl.argumentos } : {}) }
    },

    lanzadaPor: atribucion,

    async ejecutar(domainId, processId, by) {
      const { proc, decl } = await resolver(domainId, processId)
      const engine = proc.engine
      const pedidoId = await deps.store.crearPedidoEjecucion({ processId: proc.id, domainId, byUser: by, engine, ...(decl.argumentos ? { argumentos: decl.argumentos } : {}), pedidoAt: iso() })

      // 1 · Lectura VIVA del motor. Si falla, no se dispara: no saber si hay una corrida es razón de sobra.
      let vivas: InstanciaViva[]
      try {
        vivas = await deps.instancias(engine)
      } catch (e) {
        return rechazar(pedidoId, proc, domainId, by, `no se pudo leer el estado del motor (${e instanceof Error ? e.message : String(e)}).`)
      }

      // 2 · La reserva vigente del item se concilia con lo leído: su corrida pudo terminar o vencer.
      await conciliarReserva(engine, vivas)

      // 3 · Guarda viva: una corrida en curso, o un estado que no sabemos leer, impide disparar.
      const desconocida = vivas.find((i) => !ESTADOS_VIVOS.has(i.estado) && !ESTADOS_TERMINALES.has(i.estado))
      if (desconocida) {
        return rechazar(pedidoId, proc, domainId, by, `el motor informa una corrida en un estado que no conocemos («${desconocida.estado}»${desconocida.id ? `, instancia ${desconocida.id}` : ''}); no se lanza otra a ciegas.`)
      }
      const enCurso = vivas.find((i) => ESTADOS_VIVOS.has(i.estado))
      if (enCurso) {
        let quien: string
        try {
          const por = await atribucion(enCurso.id)
          quien = por ? `lanzada por ${por}` : 'no la lanzó Mira'
        } catch (e) {
          console.error(`[ejecutar-ahora] no se pudo leer quién lanzó la instancia ${enCurso.id}: ${e instanceof Error ? e.message : String(e)}`)
          quien = 'no se pudo saber quién la lanzó'
        }
        const desde = enCurso.startedAt ? ` desde las ${hora(enCurso.startedAt)}` : ''
        return rechazar(pedidoId, proc, domainId, by, `ya hay una corrida en curso${desde} (${quien}).`)
      }

      // 4 · Enfriamiento desde el fin de la última corrida lanzada por Mira.
      if (decl.minIntervaloSeg > 0) {
        const previa = await deps.store.ultimoPedidoEjecucionTerminado(proc.id, pedidoId)
        const fin = previa ? Date.parse(previa.finAt ?? previa.cerradaAt ?? '') : NaN
        if (!Number.isNaN(fin) && ahora() < fin + decl.minIntervaloSeg * 1000) {
          return rechazar(pedidoId, proc, domainId, by, `la última corrida lanzada desde Mira terminó a las ${hora(fin)}; se puede volver a lanzar desde las ${hora(fin + decl.minIntervaloSeg * 1000)}.`)
        }
      }

      // 5 · La reserva del item, con índice único: entre dos pedidos que pasaron la guarda a la vez (o
      // con una corrida recién lanzada que el motor todavía no lista), el segundo INSERT choca acá.
      const venceAt = iso(ahora() + decl.reservaMaxSeg * 1000)
      if (!(await deps.store.tomarReservaEjecucion(engine, pedidoId, venceAt, iso()))) {
        const r = await deps.store.reservaEjecucion(engine)
        const otro = r ? await deps.store.pedidoEjecucion(r.pedidoId) : null
        const quien = otro ? ` de ${otro.byUser} desde las ${hora(otro.pedidoAt)}` : ''
        return rechazar(pedidoId, proc, domainId, by, `ya hay un pedido en curso${quien} sobre el mismo item del motor.`)
      }
      const soltar = (): Promise<void> => deps.store.liberarReservaEjecucion(engine, pedidoId)

      // 6 · El disparo. Un POST fallido suelta la reserva y queda registrado como tal.
      let instanceId: string | undefined
      try {
        instanceId = (await deps.disparar(engine, decl.argumentos)).instanceId
      } catch (e) {
        const motivo = e instanceof Error ? e.message : String(e)
        await soltar()
        await deps.store.cerrarPedidoEjecucion(pedidoId, 'no-disparo', { motivo, at: iso() })
        deps.audit({ type: 'frescura-ejecutar', process: proc.id, domain: domainId, by, pedido: pedidoId, resultado: 'no-disparo', motivo })
        return { disparada: false, mensaje: `No se pudo lanzar: ${motivo}`, pedidoId }
      }
      await deps.store.marcarDisparoEjecucion(pedidoId, instanceId, iso())
      deps.audit({ type: 'frescura-ejecutar', process: proc.id, domain: domainId, by, pedido: pedidoId, resultado: 'disparada', ...(instanceId ? { instance: instanceId } : {}), ...(decl.argumentos ? { argumentos: decl.argumentos } : {}) })
      return {
        disparada: true,
        mensaje: instanceId
          ? `Lanzado: ${proc.label} está en curso desde las ${hora(ahora())}.`
          : `Lanzado: ${proc.label}. El motor no informó la instancia, así que su fin no se podrá seguir desde acá.`,
        pedidoId,
      }
    },

    async tick() {
      const abiertos = await deps.store.pedidosEjecucionAbiertos()
      if (!abiertos.length) return
      // Una lectura del motor por ITEM y por vuelta, no por pedido: la vuelta tiene que ser corta,
      // porque soltar el control espera la vuelta en vuelo. Un item que no respondió no se reintenta
      // en la misma vuelta.
      const leidas = new Map<string, InstanciaViva[] | null>()
      for (const p of abiertos) {
        const engine = { workspaceId: p.engineWorkspace, itemId: p.engineItem }
        if (p.instanceId) {
          const k = `${llave(engine.workspaceId)}\u0000${llave(engine.itemId)}`
          if (!leidas.has(k)) {
            leidas.set(k, await deps.instancias(engine).catch((e: unknown) => {
              console.error(`[ejecutar-ahora] vuelta: no se pudo leer el motor del item ${engine.itemId} (pedido ${p.id}): ${e instanceof Error ? e.message : String(e)}`)
              return null
            }))
          }
          const inst = leidas.get(k)?.find((i) => i.id === p.instanceId)
          // Sin lectura (el motor no respondió) se espera a la vuelta siguiente; la reserva vence sola.
          if (inst && (await cerrarSegun(p, inst, engine))) continue
        }
        await vencerSiCorresponde(p, engine)
      }
    },
  }
}
