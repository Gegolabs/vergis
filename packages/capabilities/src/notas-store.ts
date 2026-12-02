import { randomUUID, createHash } from 'node:crypto'
import { copyFileSync, existsSync } from 'node:fs'
import {
  openSqliteDb,
  persistSqliteDb,
  sqliteControlStatus,
  type SqlDb,
  type SqliteControlOptions,
  type SqliteControlStatus,
} from './sqlite'

/**
 * `NotasStore` — el store de COMENTARIOS Y ANOTACIONES (vergis#84): lo que una persona dice sobre lo
 * que ve. Dos verbos, dos instrumentos, que no se cruzan:
 *
 *  - **reporte** — el objeto congelado: lo que se vio, tal como se vio (filas + forma + recorte +
 *    procedencia + watermark + autoría). Nace SOLO de un «Crear reporte» deliberado. El almacén lo
 *    guarda en la tabla `impresion` (nombre interno; ver `docs/capa-de-notas.md` §«Almacén»).
 *  - **anotación** — nota anclada a un REPORTE (a una celda, fila, agregado, elemento o al reporte
 *    entero). Personal; se comparte como acto del dueño. Su autorización se resolvió al congelar.
 *  - **comentario** — nota anclada a un PI (`pi_slug`): la conversación de todos sobre ese PI, con
 *    respuestas. Lleva la vista (`page`) y la fecha del dato (`watermark`) del momento en que se
 *    escribió como CONTEXTO DE LECTURA, jamás como ancla: el PI pudo cambiar después.
 *
 * Los comentarios por REGISTRO de los esquemas anteriores (`entity_ref` + `llave_json`, sin PI) se
 * conservan marcados `legado=1`: no aparecen en ningún hilo y se listan para el operador. Ponerlos en
 * un PI sería inventar el lugar.
 *
 * Reglas que el modelo hace cumplir por construcción:
 *  - El motor JAMÁS lee una nota: nada de acá entra a una query, filtro, KPI o cruce.
 *  - La compartición es un acto gobernado, auditado y revocable — el registro ES la fuente de
 *    «compartidos conmigo» (control y funcionalidad en una sola pieza).
 *  - Una referencia que no resuelve se MARCA (`ref_rota`), jamás se borra.
 *  - La voz nace en el modelo (`contenido_tipo`, `audio_ref`) sin función: solo se escribe texto.
 *
 * Impl. embebida (SQLite vía WASM, sin binarios nativos) sobre `sqlite.ts`; la interfaz es el seam
 * para swappear a Postgres sin tocar el resto.
 */

// ── Modelo ─────────────────────────────────────────────────────────────────────────────────────
export type NotaEspecie = 'anotacion' | 'comentario'
export type NotaContenidoTipo = 'texto' | 'voz'
/** Objetivo de una anotación dentro del reporte. `impresion` = el reporte entero (valor interno). */
export type NotaObjetivoTipo = 'celda' | 'fila' | 'agregado' | 'elemento' | 'impresion'
/** Canal de entrega. v1/v2-enlace: nada viaja como contenido — solo el enlace (decisión A6). */
export type EntregaCanal = 'enlace'

export interface Impresion {
  id: string
  piSlug: string
  /** Email del emisor, en minúscula. */
  owner: string
  createdAt: string
  /** Se refresca con cada nota; es la base de la retención (A7). */
  lastActivity: string
  page?: string
  /** Parámetros de navegación, canónico (claves ordenadas). */
  ctxJson?: string
  /** Procedencia: `identity.version` del spec (si existe) + hash corto del spec. */
  specVersion?: string
  /** Frescura del dato al imprimir (ISO). */
  watermark?: string
  /** sha256(piSlug|page|ctxJson|watermark|specVersion) — procedencia del congelado. */
  substrateHash: string
  /** `true` en todo reporte creado con «Crear reporte»; `false` solo en los materializados por la
   *  anotación perezosa de los esquemas anteriores (se conservan tal cual). */
  explicita: boolean
  /** Congelado completo: árbol resuelto + título + tema + comentarios visibles. */
  frozenJson: string
  /**
   * Nombre propio que le puso su dueño (#80, desde 0.54.0). Ausente ⇒ rige el nombre de omisión. Es
   * lo único del reporte que cambia después de crearlo: el contenido sigue inmutable.
   */
  nombre?: string
}

export interface Nota {
  id: string
  especie: NotaEspecie
  autor: string
  createdAt: string
  editedAt?: string
  contenidoTipo: NotaContenidoTipo
  contenido: string
  /** NULL en v1 (la voz llega en v2; el modelo nace sabiendo). */
  audioRef?: string
  /** Hilo append: NULL = nota raíz. */
  parentId?: string
  /** Ancla de una ANOTACIÓN (requerido si `especie='anotacion'`). */
  impresionId?: string
  objetivoTipo?: NotaObjetivoTipo
  /** Referencia dentro del congelado (dataset+key+campo, id de elemento…). */
  objetivoJson?: string
  /** Ancla de un COMENTARIO: el PI (slug). Requerido si `especie='comentario'` y no es legado. */
  piSlug?: string
  /** Contexto de lectura de un comentario: la vista y la fecha del dato al escribirlo. NO es ancla. */
  page?: string
  watermark?: string
  /** Legado (esquemas anteriores): comentario por REGISTRO de una tabla gobernada `schema.tabla`. */
  entityRef?: string
  /** Legado: valores de la llave de negocio, canónico (claves ordenadas). */
  llaveJson?: string
  /** Legado: el campo comentado. */
  campo?: string
  /** Referencia no resuelta: se marca, jamás se borra. */
  refRota: boolean
  /** Comentario por registro de un esquema anterior: sin PI conocido, fuera de todo hilo. */
  legado: boolean
}

export interface Comparticion {
  id: string
  impresionId: string
  emisor: string
  receptor: string
  createdAt: string
  revocadaAt?: string
}

export interface Entrega {
  id: string
  impresionId: string
  destinatario: string
  canal: EntregaCanal
  enviadoAt?: string
  enviadoPor?: string
}

/** Datos de un reporte nuevo: su recorte, su procedencia y el congelado. */
export interface CrearReporteInput {
  piSlug: string
  owner: string
  page?: string
  /** Parámetros de navegación (se canonizan acá: claves ordenadas). */
  ctx?: Record<string, unknown>
  specVersion?: string
  watermark?: string
  /** El congelado: se serializa tal cual. */
  frozen: unknown
}

export interface CrearNotaInput {
  especie: NotaEspecie
  autor: string
  contenido: string
  contenidoTipo?: NotaContenidoTipo
  audioRef?: string
  parentId?: string
  impresionId?: string
  objetivoTipo?: NotaObjetivoTipo
  objetivo?: unknown
  /** Comentario: el PI. */
  piSlug?: string
  /** Comentario: contexto de lectura (vista y fecha del dato al escribir). */
  page?: string
  watermark?: string
}

export class NotasConflict extends Error {}

export interface NotasStore {
  /** Crea un reporte: SIEMPRE uno nuevo — «Crear reporte» es un acto deliberado, no una reutilización. */
  crearReporte(input: CrearReporteInput, opts?: { now?: number }): Promise<Impresion>
  getImpresion(id: string): Promise<Impresion | null>
  listImpresiones(owner: string): Promise<Impresion[]>
  /** Impresiones compartidas VIGENTES con este correo (una compartición revocada no aparece). */
  listCompartidasCon(email: string): Promise<{ impresion: Impresion; comparticion: Comparticion }[]>
  /** Borra la impresión en cascada (notas + comparticiones + entregas). */
  borrarImpresion(id: string): Promise<void>
  /**
   * Pone o cambia el nombre propio del reporte — SOLO su dueño (otro ⇒ NotasConflict). `null` o vacío
   * lo devuelve al nombre de omisión. No toca el congelado ni la actividad del reporte.
   */
  renombrarReporte(id: string, owner: string, nombre: string | null): Promise<Impresion>
  crearNota(input: CrearNotaInput): Promise<Nota>
  getNota(id: string): Promise<Nota | null>
  /** Notas de una impresión (raíces y respuestas, en orden de creación). */
  notasDe(impresionId: string): Promise<Nota[]>
  /** Edita el contenido — SOLO el autor (otro ⇒ NotasConflict). */
  editarNota(id: string, autor: string, contenido: string): Promise<Nota>
  /** Borra — SOLO el autor. Una nota CON respuestas se marca vacía (el hilo no se rompe). */
  borrarNota(id: string, autor: string): Promise<{ vaciada: boolean }>
  /** El hilo de una nota: su raíz + toda la descendencia, en orden de creación. */
  hiloDe(notaId: string): Promise<Nota[]>
  /** El hilo de un PI: sus comentarios (raíces y respuestas), en orden de creación. Sin legado. */
  comentariosDelPi(piSlug: string): Promise<Nota[]>
  /** Cuántos comentarios tiene el hilo de un PI (la insignia de «Comentar el PI»). */
  contarComentariosDelPi(piSlug: string): Promise<number>
  /** Los comentarios por registro de esquemas anteriores (`legado=1`), para que el operador decida. */
  comentariosLegado(): Promise<Nota[]>
  /** Marca una referencia como no resuelta. Jamás borra. */
  marcarRefRota(notaId: string): Promise<void>
  compartir(impresionId: string, emisor: string, receptor: string): Promise<Comparticion>
  revocar(impresionId: string, emisor: string, receptor: string): Promise<void>
  /** Comparticiones de una impresión (incluidas las revocadas: el registro es auditoría). */
  comparticionesDe(impresionId: string): Promise<Comparticion[]>
  /** ¿Este correo tiene compartición VIGENTE sobre la impresión? */
  tieneComparticionVigente(impresionId: string, email: string): Promise<boolean>
  /** Registro de entrega (estructura D13; sin escritores en v1). */
  registrarEntrega(impresionId: string, destinatario: string, canal: EntregaCanal, enviadoPor?: string): Promise<Entrega>
  entregasDe(impresionId: string): Promise<Entrega[]>
  /** Purga por retención: borra las impresiones con `last_activity` anterior al corte. Devuelve los ids. */
  purgarPorRetencion(cutoffIso: string): Promise<string[]>
  close(): Promise<void>
}

// ── Helpers puros ──────────────────────────────────────────────────────────────────────────────

const now = (): string => new Date().toISOString()
const normalizar = (email: string): string => email.trim().toLowerCase()

/** JSON canónico: claves ordenadas en todo nivel — dos objetos equivalentes producen el MISMO texto. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
}

/** Hash del SUSTRATO de un reporte: su procedencia (PI, vista, recorte, watermark, spec). */
export function substrateHash(parts: {
  piSlug: string
  page?: string
  ctxJson?: string
  watermark?: string
  specVersion?: string
}): string {
  const s = [parts.piSlug, parts.page ?? '', parts.ctxJson ?? '', parts.watermark ?? '', parts.specVersion ?? ''].join('|')
  return createHash('sha256').update(s).digest('hex')
}

// ── DDL ────────────────────────────────────────────────────────────────────────────────────────
const IMPRESION_DDL = `CREATE TABLE IF NOT EXISTS impresion (
  id TEXT PRIMARY KEY,
  pi_slug TEXT NOT NULL,
  owner TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_activity TEXT NOT NULL,
  page TEXT,
  ctx_json TEXT,
  spec_version TEXT,
  watermark TEXT,
  substrate_hash TEXT NOT NULL,
  explicita INTEGER NOT NULL DEFAULT 0,
  frozen_json TEXT NOT NULL
);`
const NOTA_DDL = `CREATE TABLE IF NOT EXISTS nota (
  id TEXT PRIMARY KEY,
  especie TEXT NOT NULL CHECK (especie IN ('anotacion','comentario')),
  autor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  edited_at TEXT,
  contenido_tipo TEXT NOT NULL CHECK (contenido_tipo IN ('texto','voz')),
  contenido TEXT NOT NULL,
  audio_ref TEXT,
  parent_id TEXT,
  impresion_id TEXT,
  objetivo_tipo TEXT CHECK (objetivo_tipo IN ('celda','fila','agregado','elemento','impresion')),
  objetivo_json TEXT,
  entity_ref TEXT,
  llave_json TEXT,
  campo TEXT,
  ref_rota INTEGER NOT NULL DEFAULT 0,
  pi_slug TEXT,
  page TEXT,
  watermark TEXT,
  legado INTEGER NOT NULL DEFAULT 0
);`
const NOTA_LLAVE_DDL = `CREATE TABLE IF NOT EXISTS nota_llave (
  nota_id TEXT NOT NULL, llave TEXT NOT NULL, valor TEXT NOT NULL,
  PRIMARY KEY (nota_id, llave)
);`
const COMPARTICION_DDL = `CREATE TABLE IF NOT EXISTS comparticion (
  id TEXT PRIMARY KEY, impresion_id TEXT NOT NULL,
  emisor TEXT NOT NULL, receptor TEXT NOT NULL,
  created_at TEXT NOT NULL, revocada_at TEXT
);`
const ENTREGA_DDL = `CREATE TABLE IF NOT EXISTS entrega (
  id TEXT PRIMARY KEY, impresion_id TEXT NOT NULL,
  destinatario TEXT NOT NULL, canal TEXT NOT NULL CHECK (canal IN ('enlace')),
  enviado_at TEXT, enviado_por TEXT
);`
/**
 * Columnas que el esquema 2 suma a `nota` (comentario del PI). Migración ADITIVA: un archivo del
 * esquema 1 las recibe por `ALTER TABLE … ADD COLUMN` al abrir; nada se borra ni se reescribe salvo
 * la marca `legado` de los comentarios por registro, que no tienen PI.
 */
const NOTA_COLUMNAS_V2: readonly [string, string][] = [
  ['pi_slug', 'pi_slug TEXT'],
  ['page', 'page TEXT'],
  ['watermark', 'watermark TEXT'],
  ['legado', 'legado INTEGER NOT NULL DEFAULT 0'],
]
// Índices de los accesos calientes: «mis reportes», anotaciones de un reporte, hilo de un PI.
const INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_impresion_owner ON impresion (owner, last_activity)`,
  `CREATE INDEX IF NOT EXISTS idx_nota_impresion ON nota (impresion_id)`,
  `CREATE INDEX IF NOT EXISTS idx_nota_pi ON nota (pi_slug, especie, legado)`,
  `CREATE INDEX IF NOT EXISTS idx_nota_parent ON nota (parent_id)`,
  `CREATE INDEX IF NOT EXISTS idx_comparticion_receptor ON comparticion (receptor)`,
]

/**
 * Columnas que 0.54.0 suma a `impresion`. Migración ADITIVA (nullable, sin default): la versión anterior
 * lee `impresion` con `SELECT *` y toma solo las columnas que conoce, e inserta con la lista de columnas
 * explícita, así que opera el archivo migrado sin saber que existe la columna.
 */
const IMPRESION_COLUMNAS_054: readonly [string, string][] = [['nombre', 'nombre TEXT']]

/**
 * Versión del esquema de este store, escrita como `PRAGMA user_version`. **Se sube cuando la versión
 * anterior del Producto ya no puede operar el archivo migrado** (leerlo y escribirlo sin corromperlo),
 * y en el MISMO commit que la migración; abrir un archivo con una versión mayor se niega
 * (`SqliteSchemaTooNewError`). Una migración aditiva que la versión anterior opera bien NO la sube —
 * subirla negaría el rollback por anillos y obligaría a restaurar el respaldo, perdiendo lo escrito
 * después. Así entró `impresion.nombre` en 0.54.0 sin subirla, con el rollback a 0.53 medido por
 * `scripts/arnes-notas-rollback-053.ts` (el código del tag `v0.53.0` operando el archivo migrado).
 */
export const NOTAS_SCHEMA_VERSION = 2

// ── Impl. SQLite ───────────────────────────────────────────────────────────────────────────────
export class SqliteNotasStore implements NotasStore {
  private constructor(
    private db: SqlDb,
    private file: string | null,
  ) {}

  /** `file` null → DB en memoria (tests). Si el archivo existe, se carga. */
  static async open(file: string | null, control: SqliteControlOptions = {}): Promise<SqliteNotasStore> {
    return new SqliteNotasStore(await SqliteNotasStore.openDb(file, control), file)
  }

  /**
   * Reabre el store DESDE DISCO con otras opciones de plano de control y recién entonces cambia el
   * handle vivo (validate-before-swap). Lo usa el nodo que toma o suelta el control: su snapshot en
   * memoria queda rancio en cuanto otro nodo escribe el archivo. Ver `SqliteGovernanceStore.reopen`.
   */
  async reopen(control: SqliteControlOptions = {}): Promise<void> {
    const fresh = await SqliteNotasStore.openDb(this.file, control)
    const previo = this.db
    this.db = fresh
    try {
      previo.close()
    } catch {
      /* cerrar el handle viejo es higiene, no parte del contrato del swap */
    }
  }

  private static async openDb(file: string | null, control: SqliteControlOptions): Promise<SqlDb> {
    const db = await openSqliteDb(file, { ...control, schemaVersion: NOTAS_SCHEMA_VERSION })
    db.run(IMPRESION_DDL)
    db.run(NOTA_DDL)
    db.run(NOTA_LLAVE_DDL)
    db.run(COMPARTICION_DDL)
    db.run(ENTREGA_DDL)
    migrarNotaV2(db)
    migrarImpresion054(db, file, control)
    for (const ix of INDEXES) db.run(ix)
    return db
  }

  private persist(): void {
    persistSqliteDb(this.db, this.file)
  }

  /** Estado del plano de escritura de este store (esquema, época, degradado). */
  controlStatus(): SqliteControlStatus | undefined {
    return sqliteControlStatus(this.db)
  }

  private rows(sql: string, params: unknown[] = []): Record<string, unknown>[] {
    const stmt = this.db.prepare(sql)
    stmt.bind(params)
    const out: Record<string, unknown>[] = []
    while (stmt.step()) out.push(stmt.getAsObject())
    stmt.free()
    return out
  }

  // ── Reportes ──
  async crearReporte(input: CrearReporteInput, opts: { now?: number } = {}): Promise<Impresion> {
    const owner = normalizar(input.owner)
    const ctxJson = input.ctx && Object.keys(input.ctx).length ? canonicalJson(input.ctx) : undefined
    const hash = substrateHash({ piSlug: input.piSlug, page: input.page, ctxJson, watermark: input.watermark, specVersion: input.specVersion })
    const ts = new Date(opts.now ?? Date.now()).toISOString()
    const imp: Impresion = {
      id: randomUUID(),
      piSlug: input.piSlug,
      owner,
      createdAt: ts,
      lastActivity: ts,
      page: input.page,
      ctxJson,
      specVersion: input.specVersion,
      watermark: input.watermark,
      substrateHash: hash,
      explicita: true,
      frozenJson: JSON.stringify(input.frozen ?? null),
    }
    this.db.run(
      `INSERT INTO impresion (id, pi_slug, owner, created_at, last_activity, page, ctx_json, spec_version, watermark, substrate_hash, explicita, frozen_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [imp.id, imp.piSlug, imp.owner, imp.createdAt, imp.lastActivity, imp.page ?? null, imp.ctxJson ?? null, imp.specVersion ?? null, imp.watermark ?? null, imp.substrateHash, 1, imp.frozenJson],
    )
    this.persist()
    return imp
  }

  async getImpresion(id: string): Promise<Impresion | null> {
    const r = this.rows(`SELECT * FROM impresion WHERE id = ?`, [id])[0]
    return r ? impresionRow(r) : null
  }

  async listImpresiones(owner: string): Promise<Impresion[]> {
    return this.rows(`SELECT * FROM impresion WHERE owner = ? ORDER BY last_activity DESC`, [normalizar(owner)]).map(impresionRow)
  }

  async listCompartidasCon(email: string): Promise<{ impresion: Impresion; comparticion: Comparticion }[]> {
    const rs = this.rows(
      `SELECT c.id AS c_id, c.impresion_id AS c_impresion_id, c.emisor AS c_emisor, c.receptor AS c_receptor,
              c.created_at AS c_created_at, c.revocada_at AS c_revocada_at, i.*
         FROM comparticion c JOIN impresion i ON i.id = c.impresion_id
        WHERE c.receptor = ? AND c.revocada_at IS NULL
        ORDER BY c.created_at DESC`,
      [normalizar(email)],
    )
    return rs.map((r) => ({
      impresion: impresionRow(r),
      comparticion: {
        id: String(r['c_id']),
        impresionId: String(r['c_impresion_id']),
        emisor: String(r['c_emisor']),
        receptor: String(r['c_receptor']),
        createdAt: String(r['c_created_at']),
        revocadaAt: r['c_revocada_at'] == null ? undefined : String(r['c_revocada_at']),
      },
    }))
  }

  async renombrarReporte(id: string, owner: string, nombre: string | null): Promise<Impresion> {
    const imp = await this.getImpresion(id)
    if (!imp) throw new NotasConflict('El reporte no existe.')
    if (imp.owner !== normalizar(owner)) throw new NotasConflict('Solo el dueño del reporte puede cambiarle el nombre.')
    const limpio = (nombre ?? '').trim()
    this.db.run(`UPDATE impresion SET nombre = ? WHERE id = ?`, [limpio || null, id])
    this.persist()
    return { ...imp, nombre: limpio || undefined }
  }

  async borrarImpresion(id: string): Promise<void> {
    // Cascada explícita (sql.js no aplica FKs por defecto): notas, sus llaves, comparticiones, entregas.
    this.db.run(`DELETE FROM nota_llave WHERE nota_id IN (SELECT id FROM nota WHERE impresion_id = ?)`, [id])
    this.db.run(`DELETE FROM nota WHERE impresion_id = ?`, [id])
    this.db.run(`DELETE FROM comparticion WHERE impresion_id = ?`, [id])
    this.db.run(`DELETE FROM entrega WHERE impresion_id = ?`, [id])
    this.db.run(`DELETE FROM impresion WHERE id = ?`, [id])
    this.persist()
  }

  // ── Notas ──
  async crearNota(input: CrearNotaInput): Promise<Nota> {
    const especie = input.especie
    // El verbo implica el instrumento: se ANOTA un reporte, se COMENTA un PI. Nunca al revés.
    if (especie === 'anotacion') {
      if (!input.impresionId) throw new NotasConflict('Una anotación vive en un reporte (impresionId).')
      if (input.piSlug) throw new NotasConflict('Una anotación vive en un reporte, no en un PI: en el PI se comenta.')
    }
    if (especie === 'comentario') {
      if (!input.piSlug) throw new NotasConflict('Un comentario vive en un PI (piSlug).')
      if (input.impresionId) throw new NotasConflict('Un comentario vive en un PI, no en un reporte: el reporte se anota.')
    }
    const contenidoTipo: NotaContenidoTipo = input.contenidoTipo ?? 'texto'
    if (input.parentId) {
      // Una respuesta vive en el MISMO instrumento que su raíz: el hilo no salta de un PI a otro ni de
      // un reporte a un PI.
      const padre = await this.getNota(input.parentId)
      if (!padre) throw new NotasConflict('El comentario o la anotación a la que respondes no existe.')
      const mismo = especie === 'comentario'
        ? padre.especie === 'comentario' && !padre.legado && padre.piSlug === input.piSlug
        : padre.especie === 'anotacion' && padre.impresionId === input.impresionId
      if (!mismo) throw new NotasConflict('La respuesta tiene que ir en el mismo hilo que la nota a la que responde.')
    }
    const nota: Nota = {
      id: randomUUID(),
      especie,
      autor: normalizar(input.autor),
      createdAt: now(),
      contenidoTipo,
      contenido: input.contenido,
      audioRef: input.audioRef,
      parentId: input.parentId,
      impresionId: especie === 'anotacion' ? input.impresionId : undefined,
      objetivoTipo: especie === 'anotacion' ? input.objetivoTipo : undefined,
      objetivoJson: especie === 'anotacion' && input.objetivo !== undefined ? canonicalJson(input.objetivo) : undefined,
      piSlug: especie === 'comentario' ? input.piSlug : undefined,
      page: especie === 'comentario' ? input.page : undefined,
      watermark: especie === 'comentario' ? input.watermark : undefined,
      refRota: false,
      legado: false,
    }
    this.db.run(
      `INSERT INTO nota (id, especie, autor, created_at, edited_at, contenido_tipo, contenido, audio_ref, parent_id,
                         impresion_id, objetivo_tipo, objetivo_json, entity_ref, llave_json, campo, ref_rota,
                         pi_slug, page, watermark, legado)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,NULL,0,?,?,?,0)`,
      [nota.id, nota.especie, nota.autor, nota.createdAt, null, nota.contenidoTipo, nota.contenido, nota.audioRef ?? null, nota.parentId ?? null,
       nota.impresionId ?? null, nota.objetivoTipo ?? null, nota.objetivoJson ?? null,
       nota.piSlug ?? null, nota.page ?? null, nota.watermark ?? null],
    )
    // Toda anotación refresca la actividad de su reporte: la retención cuenta desde el último uso.
    if (nota.impresionId) this.db.run(`UPDATE impresion SET last_activity = ? WHERE id = ?`, [nota.createdAt, nota.impresionId])
    this.persist()
    return nota
  }

  async getNota(id: string): Promise<Nota | null> {
    const r = this.rows(`SELECT * FROM nota WHERE id = ?`, [id])[0]
    return r ? notaRow(r) : null
  }

  async notasDe(impresionId: string): Promise<Nota[]> {
    return this.rows(`SELECT * FROM nota WHERE impresion_id = ? ORDER BY created_at ASC`, [impresionId]).map(notaRow)
  }

  async editarNota(id: string, autor: string, contenido: string): Promise<Nota> {
    const nota = await this.getNota(id)
    if (!nota) throw new NotasConflict('La nota no existe.')
    if (nota.autor !== normalizar(autor)) throw new NotasConflict('Solo el autor puede editar su nota.')
    const ts = now()
    this.db.run(`UPDATE nota SET contenido = ?, edited_at = ? WHERE id = ?`, [contenido, ts, id])
    if (nota.impresionId) this.db.run(`UPDATE impresion SET last_activity = ? WHERE id = ?`, [ts, nota.impresionId])
    this.persist()
    return { ...nota, contenido, editedAt: ts }
  }

  async borrarNota(id: string, autor: string): Promise<{ vaciada: boolean }> {
    const nota = await this.getNota(id)
    if (!nota) throw new NotasConflict('La nota no existe.')
    if (nota.autor !== normalizar(autor)) throw new NotasConflict('Solo el autor puede borrar su nota.')
    const hijas = this.rows(`SELECT id FROM nota WHERE parent_id = ?`, [id]).length
    if (hijas > 0) {
      // Con respuestas colgando: se VACÍA, no se borra — el hilo no se rompe (D14).
      this.db.run(`UPDATE nota SET contenido = '', edited_at = ? WHERE id = ?`, [now(), id])
      this.persist()
      return { vaciada: true }
    }
    this.db.run(`DELETE FROM nota_llave WHERE nota_id = ?`, [id])
    this.db.run(`DELETE FROM nota WHERE id = ?`, [id])
    this.persist()
    return { vaciada: false }
  }

  async hiloDe(notaId: string): Promise<Nota[]> {
    let root = await this.getNota(notaId)
    if (!root) return []
    // Subir hasta la raíz (el hilo es la conversación completa, se entre por donde se entre). El
    // guard del ASCENSO es propio: reusar el del descenso haría que el descenso saltara los nodos
    // por los que se subió (el hilo saldría con un solo elemento).
    const subiendo = new Set<string>([root.id])
    while (root.parentId) {
      const parent = await this.getNota(root.parentId)
      if (!parent || subiendo.has(parent.id)) break
      subiendo.add(parent.id)
      root = parent
    }
    const vistos = new Set<string>([root.id])
    const out: Nota[] = [root]
    let frontera = [root.id]
    while (frontera.length) {
      const hijos = frontera.flatMap((pid) => this.rows(`SELECT * FROM nota WHERE parent_id = ? ORDER BY created_at ASC`, [pid]).map(notaRow))
      const nuevos = hijos.filter((h) => !vistos.has(h.id))
      for (const h of nuevos) vistos.add(h.id)
      out.push(...nuevos)
      frontera = nuevos.map((h) => h.id)
    }
    return out.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
  }

  async comentariosDelPi(piSlug: string): Promise<Nota[]> {
    return this.rows(
      `SELECT * FROM nota WHERE especie = 'comentario' AND legado = 0 AND pi_slug = ? ORDER BY created_at ASC`,
      [piSlug],
    ).map(notaRow)
  }

  async contarComentariosDelPi(piSlug: string): Promise<number> {
    const r = this.rows(`SELECT COUNT(*) AS n FROM nota WHERE especie = 'comentario' AND legado = 0 AND pi_slug = ?`, [piSlug])[0]
    return Number(r?.['n'] ?? 0)
  }

  async comentariosLegado(): Promise<Nota[]> {
    return this.rows(`SELECT * FROM nota WHERE legado = 1 ORDER BY created_at ASC`).map(notaRow)
  }

  async marcarRefRota(notaId: string): Promise<void> {
    this.db.run(`UPDATE nota SET ref_rota = 1 WHERE id = ?`, [notaId])
    this.persist()
  }

  // ── Compartición ──
  async compartir(impresionId: string, emisor: string, receptor: string): Promise<Comparticion> {
    const imp = await this.getImpresion(impresionId)
    if (!imp) throw new NotasConflict('La impresión no existe.')
    const em = normalizar(emisor)
    const rc = normalizar(receptor)
    if (imp.owner !== em) throw new NotasConflict('Solo el dueño de la impresión puede compartirla.')
    if (!rc) throw new NotasConflict('Falta el receptor.')
    if (rc === em) throw new NotasConflict('La impresión ya es tuya: no hace falta compartirla contigo.')
    // Re-compartir tras revocar: se REACTIVA el registro vigente (el rastro de la revocación queda).
    const vig = this.rows(`SELECT * FROM comparticion WHERE impresion_id = ? AND receptor = ? AND revocada_at IS NULL`, [impresionId, rc])[0]
    if (vig) return comparticionRow(vig)
    const c: Comparticion = { id: randomUUID(), impresionId, emisor: em, receptor: rc, createdAt: now() }
    this.db.run(`INSERT INTO comparticion (id, impresion_id, emisor, receptor, created_at, revocada_at) VALUES (?,?,?,?,?,NULL)`, [c.id, c.impresionId, c.emisor, c.receptor, c.createdAt])
    this.persist()
    return c
  }

  async revocar(impresionId: string, emisor: string, receptor: string): Promise<void> {
    const imp = await this.getImpresion(impresionId)
    if (!imp) throw new NotasConflict('La impresión no existe.')
    if (imp.owner !== normalizar(emisor)) throw new NotasConflict('Solo el dueño de la impresión puede revocar.')
    // Revocación HACIA ADELANTE: el receptor pierde acceso; sus notas ya escritas persisten.
    this.db.run(`UPDATE comparticion SET revocada_at = ? WHERE impresion_id = ? AND receptor = ? AND revocada_at IS NULL`, [now(), impresionId, normalizar(receptor)])
    this.persist()
  }

  async comparticionesDe(impresionId: string): Promise<Comparticion[]> {
    return this.rows(`SELECT * FROM comparticion WHERE impresion_id = ? ORDER BY created_at ASC`, [impresionId]).map(comparticionRow)
  }

  async tieneComparticionVigente(impresionId: string, email: string): Promise<boolean> {
    return this.rows(`SELECT id FROM comparticion WHERE impresion_id = ? AND receptor = ? AND revocada_at IS NULL`, [impresionId, normalizar(email)]).length > 0
  }

  // ── Entrega (estructura D13; sin escritores en v1) ──
  async registrarEntrega(impresionId: string, destinatario: string, canal: EntregaCanal, enviadoPor?: string): Promise<Entrega> {
    const e: Entrega = { id: randomUUID(), impresionId, destinatario: normalizar(destinatario), canal, enviadoAt: now(), enviadoPor: enviadoPor ? normalizar(enviadoPor) : undefined }
    this.db.run(`INSERT INTO entrega (id, impresion_id, destinatario, canal, enviado_at, enviado_por) VALUES (?,?,?,?,?,?)`, [e.id, e.impresionId, e.destinatario, e.canal, e.enviadoAt ?? null, e.enviadoPor ?? null])
    this.persist()
    return e
  }

  async entregasDe(impresionId: string): Promise<Entrega[]> {
    return this.rows(`SELECT * FROM entrega WHERE impresion_id = ? ORDER BY enviado_at ASC`, [impresionId]).map((r) => ({
      id: String(r['id']),
      impresionId: String(r['impresion_id']),
      destinatario: String(r['destinatario']),
      canal: String(r['canal']) as EntregaCanal,
      enviadoAt: r['enviado_at'] == null ? undefined : String(r['enviado_at']),
      enviadoPor: r['enviado_por'] == null ? undefined : String(r['enviado_por']),
    }))
  }

  // ── Retención (A7) ──
  async purgarPorRetencion(cutoffIso: string): Promise<string[]> {
    const ids = this.rows(`SELECT id FROM impresion WHERE last_activity < ?`, [cutoffIso]).map((r) => String(r['id']))
    for (const id of ids) await this.borrarImpresion(id)
    return ids
  }

  async close(): Promise<void> {
    this.persist()
    this.db.close()
  }
}

function impresionRow(r: Record<string, unknown>): Impresion {
  return {
    id: String(r['id']),
    piSlug: String(r['pi_slug']),
    owner: String(r['owner']),
    createdAt: String(r['created_at']),
    lastActivity: String(r['last_activity']),
    page: r['page'] == null ? undefined : String(r['page']),
    ctxJson: r['ctx_json'] == null ? undefined : String(r['ctx_json']),
    specVersion: r['spec_version'] == null ? undefined : String(r['spec_version']),
    watermark: r['watermark'] == null ? undefined : String(r['watermark']),
    substrateHash: String(r['substrate_hash']),
    explicita: Number(r['explicita']) === 1,
    frozenJson: String(r['frozen_json']),
    ...(r['nombre'] == null || r['nombre'] === '' ? {} : { nombre: String(r['nombre']) }),
  }
}

function notaRow(r: Record<string, unknown>): Nota {
  return {
    id: String(r['id']),
    especie: String(r['especie']) as NotaEspecie,
    autor: String(r['autor']),
    createdAt: String(r['created_at']),
    editedAt: r['edited_at'] == null ? undefined : String(r['edited_at']),
    contenidoTipo: String(r['contenido_tipo']) as NotaContenidoTipo,
    contenido: String(r['contenido'] ?? ''),
    audioRef: r['audio_ref'] == null ? undefined : String(r['audio_ref']),
    parentId: r['parent_id'] == null ? undefined : String(r['parent_id']),
    impresionId: r['impresion_id'] == null ? undefined : String(r['impresion_id']),
    objetivoTipo: r['objetivo_tipo'] == null ? undefined : (String(r['objetivo_tipo']) as NotaObjetivoTipo),
    objetivoJson: r['objetivo_json'] == null ? undefined : String(r['objetivo_json']),
    piSlug: r['pi_slug'] == null ? undefined : String(r['pi_slug']),
    page: r['page'] == null ? undefined : String(r['page']),
    watermark: r['watermark'] == null ? undefined : String(r['watermark']),
    entityRef: r['entity_ref'] == null ? undefined : String(r['entity_ref']),
    llaveJson: r['llave_json'] == null ? undefined : String(r['llave_json']),
    campo: r['campo'] == null ? undefined : String(r['campo']),
    refRota: Number(r['ref_rota']) === 1,
    legado: Number(r['legado'] ?? 0) === 1,
  }
}

/**
 * Migración del esquema 1 al 2 (idempotente): suma las columnas del comentario del PI y marca
 * `legado=1` los comentarios por REGISTRO que no tienen PI. No borra ni reescribe nada más: los
 * reportes, sus anotaciones y sus comparticiones quedan byte a byte. El respaldo pre-migración lo deja
 * `sqlite.ts` (`<archivo>.pre-2.bak`) al abrir en escritura.
 */
function migrarNotaV2(db: SqlDb): void {
  const res = db.exec(`PRAGMA table_info(nota)`)
  const cols = new Set((res[0]?.values ?? []).map((v) => String(v[1])))
  for (const [nombre, def] of NOTA_COLUMNAS_V2) {
    if (!cols.has(nombre)) db.run(`ALTER TABLE nota ADD COLUMN ${def}`)
  }
  db.run(`UPDATE nota SET legado = 1 WHERE especie = 'comentario' AND pi_slug IS NULL AND legado = 0`)
  db.run(`DROP INDEX IF EXISTS idx_impresion_substrate`)
  db.run(`DROP INDEX IF EXISTS idx_nota_entidad`)
}

/**
 * Migración de 0.54.0 (idempotente): suma `impresion.nombre`. NO sube `NOTAS_SCHEMA_VERSION` (ver su
 * comentario). Como el cinturón de `sqlite.ts` solo respalda cuando el esquema sube, este paso deja su
 * propio respaldo, `<archivo>.pre-054.bak`, UNA vez y antes del `ALTER`: es el archivo exacto de antes
 * para el operador que lo quiera, no el camino de vuelta (volver a 0.53 no lo necesita). En memoria y
 * con un handle de lectura no hay respaldo: no hay archivo que adoptar.
 */
function migrarImpresion054(db: SqlDb, file: string | null, control: SqliteControlOptions): void {
  const res = db.exec(`PRAGMA table_info(impresion)`)
  const cols = new Set((res[0]?.values ?? []).map((v) => String(v[1])))
  const faltan = IMPRESION_COLUMNAS_054.filter(([nombre]) => !cols.has(nombre))
  if (!faltan.length) return
  if (file && (control.mode ?? 'write') === 'write' && (control.backupOnUpgrade ?? true) && existsSync(file)) {
    const bak = `${file}.pre-054.bak`
    if (!existsSync(bak)) copyFileSync(file, bak)
  }
  for (const [, def] of faltan) db.run(`ALTER TABLE impresion ADD COLUMN ${def}`)
}

function comparticionRow(r: Record<string, unknown>): Comparticion {
  return {
    id: String(r['id']),
    impresionId: String(r['impresion_id']),
    emisor: String(r['emisor']),
    receptor: String(r['receptor']),
    createdAt: String(r['created_at']),
    revocadaAt: r['revocada_at'] == null ? undefined : String(r['revocada_at']),
  }
}

/**
 * Selector del store por entorno (la costura del swap): `VERGIS_NOTES_DB` → archivo SQLite embebido;
 * sin él, `<baseDir>/notas.sqlite`.
 */
export async function openNotasStore(baseDir: string, control: SqliteControlOptions = {}): Promise<SqliteNotasStore> {
  const file = process.env['VERGIS_NOTES_DB'] ?? `${baseDir.replace(/\/$/, '')}/notas.sqlite`
  return SqliteNotasStore.open(file, control)
}
