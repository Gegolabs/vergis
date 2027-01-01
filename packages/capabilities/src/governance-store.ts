import {
  openSqliteDb,
  persistSqliteDb,
  selectAll,
  sqliteControlStatus,
  type SqlDb,
  type SqliteControlOptions,
  type SqliteControlStatus,
} from './sqlite'
import {
  adminAdd,
  adminIsAdmin,
  adminList,
  adminRemove,
  ensureAdminTable,
  normEmail,
  type AdminEntry,
  type AdminStore,
} from './admin-roles'
import {
  effectiveRole,
  type PiGrant,
  type PiRole,
  type PiVisibility,
  type PrincipalType,
} from './pi-authz'
import { durationToSeconds, validateOferta } from './freshness'
import { PI_PINNED_FILTERS_MAX, PIN_REF_RE } from './pinned-filters'
import {
  ensureJobPublicationTable,
  lastOkPublication,
  listPublications,
  pendingUnknownPublications,
  recordPublication,
  resolveUnknownPublication,
  type PublicationInput,
  type PublicationRow,
  type PublishOutcome,
} from './job-publication'
import {
  ensureServiceIdentityTables,
  issueServiceToken,
  listServiceIdentities,
  listServiceRenewals,
  listServiceTokens,
  renewServiceToken,
  revokeServiceIdentity,
  revokeServiceToken,
  upsertServiceIdentity,
  type IssuedToken,
  type RenewalResult,
  type ServiceIdentity,
  type ServiceIdentityInput,
  type ServiceRenewal,
  type ServiceToken,
} from './service-identity'
import {
  cerrarPedido,
  crearPedido,
  ensureProcesoEjecucionTables,
  leerPedido,
  leerReserva,
  liberarReserva,
  marcarDisparo,
  pedidoDeInstancia,
  pedidosAbiertos,
  pedidosDeProceso,
  ultimoPedidoTerminado,
  ultimoPedidoDisparado,
  tomarReserva,
  type PedidoEjecucionRow,
  type ProcesoEjecucionStore,
  type ReservaEjecucionRow,
  type ResultadoEjecucion,
} from './ejecutar-ahora'
import type { RunRecord, RunStatus } from './ingestion-observability'
import type { ClaveAccion } from './intake-revert'
import type { OneLakeEntry } from './intake-onelake'
import { DEFAULT_MAX_RUN_MINUTES, type SlotObservation } from './intake-observability'
import {
  canTransition,
  isMirandaState,
  type MirandaSessionState,
  type MirandaMessageRole,
  type MirandaArtifactKind,
} from './miranda-session'

/**
 * `GovernanceStore` — el store ÚNICO del estado de gobierno del runtime (modelo de tres estados):
 * NO es dato de negocio (eso va a Fabric), NO es la definición del PI (eso son los specs authz-blind).
 * Es el "quién / cuándo / cuánto": admins, grupos gestionados por Mira, ACL/ownership de PI, demanda,
 * registro de fuentes y observabilidad de ingestión. Agnóstico del motor; vive embebido (SQLite) en
 * un VOLUMEN persistente; seam para swappear a Postgres sin tocar el resto.
 *
 * Consolida en UN db lo que antes serían stores sueltos. G0: admins (ya construidos) + grupos de Mira.
 * Las siguientes fases agregan tablas (pi_grant, pi_governance, pi_demanda, source…, ingestion_run)
 * a este mismo store y seam.
 */

/**
 * Versión del esquema del store de gobierno, escrita como `PRAGMA user_version` en cada apertura de
 * escritura. **Toda migración que altere el esquema la incrementa en el mismo commit**, y el CHANGELOG
 * declara si rompe la compatibilidad hacia atrás: abrir un archivo con una versión MAYOR que esta se
 * niega (ver cabecera de `sqlite.ts`). Un archivo con `user_version = 0` es de antes de este esquema
 * declarado y se ADOPTA — se respalda una vez y se estampa la versión 1.
 *
 * Regla de migraciones: dentro de la ventana de versiones que un operador puede tener instaladas, las
 * migraciones son ADITIVAS y compatibles hacia atrás (`ensureColumns`); una incompatible exige bump de
 * esta constante para que ninguna herramienta pueda instalar hacia atrás sin darse cuenta.
 */
export const SCHEMA_VERSION = 1

const SLUG_RE = /^[a-z][a-z0-9_-]*$/
const now = (): string => new Date().toISOString()

export interface MiraGroup {
  id: string
  label: string
  /** Grupo semilla (de config de instancia, p.ej. «Analistas ROBLE»). */
  seed: boolean
}
export interface GroupMember {
  email: string
  addedBy?: string
  addedAt?: string
}
export interface GroupSeed {
  id: string
  label: string
  members?: string[]
}

/** Grupos gestionados por Mira (NO grupos AAD): el dueño comparte un PI con grupos-de-Mira o correos. */
export interface GroupStore {
  listGroups(): Promise<MiraGroup[]>
  createGroup(id: string, label: string): Promise<void>
  deleteGroup(id: string): Promise<void>
  listMembers(groupId: string): Promise<GroupMember[]>
  isMember(groupId: string, email: string | undefined): Promise<boolean>
  addMember(groupId: string, email: string, addedBy?: string): Promise<boolean>
  removeMember(groupId: string, email: string): Promise<void>
  /** Los grupos de Mira a los que pertenece un correo (para chequeos de ACL). */
  groupsOf(email: string | undefined): Promise<string[]>
}

export interface PiGovernance {
  piCode: string
  visibility: PiVisibility
  createdBy?: string
  createdAt?: string
}
/** #207 · Override del nombre visible de un PI, con su rastro de quién y cuándo. */
export interface PiDisplayName {
  piCode: string
  displayName: string
  updatedBy?: string
  updatedAt?: string
}
export interface PiDemanda {
  piCode: string
  /** Frescura exigida, ISO-8601 duration (p.ej. `PT1H`, `P1D`, `P1W`). */
  maxAge: string
  updatedBy?: string
  updatedAt?: string
}

/** Gobierno de un PI: visibilidad + ACL (owner/collaborator/viewer) + demanda. Editable in-app. */
export interface PiGovStore {
  /** Crea el registro de gobierno si no existe: visibilidad privada, dueño inicial + colaboradores-default. Idempotente. */
  bootstrapPi(piCode: string, ownerEmail: string, defaultCollaboratorGroups?: string[]): Promise<void>
  getPiGovernance(piCode: string): Promise<PiGovernance | null>
  setVisibility(piCode: string, visibility: PiVisibility): Promise<void>
  listGrants(piCode: string): Promise<PiGrant[]>
  setGrant(piCode: string, principalType: PrincipalType, principal: string, role: PiRole, grantedBy?: string): Promise<void>
  removeGrant(piCode: string, principalType: PrincipalType, principal: string): Promise<void>
  /** Rol efectivo de una identidad sobre un PI (compone visibilidad + grants user/grupo). null = sin acceso. */
  roleFor(piCode: string, email: string | undefined): Promise<PiRole | null>
  getDemanda(piCode: string): Promise<PiDemanda | null>
  setDemanda(piCode: string, maxAge: string, updatedBy?: string): Promise<void>
  /** #207 · Nombre visible sobrescrito, o null si el PI usa el de su spec. */
  getDisplayName(piCode: string): Promise<PiDisplayName | null>
  /** Sobrescribe el nombre visible; `null` RESTAURA el del spec (borra el override). */
  setDisplayName(piCode: string, displayName: string | null, updatedBy?: string): Promise<void>
  /** Todos los overrides vigentes, por código de PI. Lo consume el mapa vivo del serving. */
  listDisplayNames(): Promise<Record<string, string>>
  /** CAP-234 · Filtros fijados en la cabecera del PI (`flt:<id>`), en el orden de la barra. */
  getPinnedFilters(piCode: string): Promise<string[]>
  /** Reemplaza la lista completa. Valida el tope ({@link PI_PINNED_FILTERS_MAX}), la forma de cada
   *  referencia y los duplicados; si algo falla, no guarda nada. `[]` desfija todo. */
  setPinnedFilters(piCode: string, refs: string[], updatedBy?: string): Promise<void>
  /** Todos los fijados vigentes, por código de PI. Lo consume el mapa vivo del serving. */
  listPinnedFilters(): Promise<Record<string, string[]>>
}

export interface SourceRow {
  id: string
  label: string
  /** Oferta: cada cuánto se actualiza (duración ISO-8601). */
  oferta: string
  /** Dominio al que pertenece la fuente (tag) — define el dominio de las entidades que produce. */
  domain?: string
  connectedBy?: string
  /** true = fila gestionada in-app (la semilla `VERGIS_SOURCES` no la pisa). */
  managed?: boolean
}
/** Referencia al item del motor que ejecuta un proceso — habilita leer run-history y empujar schedule. */
export interface EngineRef {
  /** Workspace del motor (Fabric). */
  workspaceId: string
  /** Item que ejecuta el proceso (pipeline / SJD / notebook). */
  itemId: string
  /** Tipo de job del motor (Fabric: 'Pipeline' | 'sparkjob' | 'RunNotebook'…). */
  jobType: string
}
/** Dónde escribe un proceso sus logs POR CORRIDA (issue #99). El workspace default es el del engine. */
export interface ProcessLogsRef {
  lakehouseId: string
  workspaceId?: string
  /** Default `Files/code/_logs` (RUN_LOG_DIR_DEFAULT). */
  dir?: string
}
export interface ProcessRow {
  id: string
  label: string
  /** Fuente que ingesta este proceso. */
  sourceId: string
  /** Item del motor que lo corre. Ausente = aún no observable (sin run-history ni schedule). */
  engine?: EngineRef
  /** Ubicación de sus logs por corrida. Ausente = el proceso no declara logs (issue #99). */
  logs?: ProcessLogsRef
  /** true = fila gestionada in-app (la semilla `VERGIS_SOURCES` no la pisa). */
  managed?: boolean
  /** Pausa explícita (#107): el lazo no alerta ni reconcilia; el schedule del motor está deshabilitado. */
  pausedAt?: string
  pausedBy?: string
}

/**
 * Registro de fuentes y procesos de ingestión (frente B): oferta + mapeos tabla↔fuente, proceso↔tablas.
 *
 * PRECEDENCIA runtime-sobre-semilla (#107, mismo patrón que los grupos de Mira): una escritura in-app
 * (`managed: true`) marca la fila y el re-sembrado de arranque NO la pisa; una baja deja tombstone y el
 * re-sembrado no resucita el id; un alta in-app posterior del mismo id limpia el tombstone.
 */
export interface SourceRegistryStore {
  /** `managed: true` = escritura in-app: marca `managed_at` y limpia el tombstone. La semilla no lo pasa. */
  upsertSource(id: string, label: string, oferta: string, opts?: { domain?: string; connectedBy?: string; managed?: boolean }): Promise<void>
  listSources(): Promise<SourceRow[]>
  /** Deja tombstone: el re-sembrado no resucita el id. */
  deleteSource(id: string): Promise<void>
  setTableSource(tableRef: string, sourceId: string): Promise<void>
  /** Borra el mapeo tabla→fuente (in-app). */
  deleteTableSource(tableRef: string): Promise<void>
  listTableSources(): Promise<{ tableRef: string; sourceId: string }[]>
  /** Ofertas de las fuentes que producen estas tablas (para el techo de demanda de un PI). */
  ofertasForTables(tableRefs: string[]): Promise<string[]>
  upsertProcess(id: string, label: string, sourceId: string, engine?: EngineRef, logs?: ProcessLogsRef, opts?: { managed?: boolean }): Promise<void>
  listProcesses(): Promise<ProcessRow[]>
  /** Cascadea sus salidas y deja tombstone. */
  deleteProcess(id: string): Promise<void>
  /** Marca/limpia la pausa de un proceso (#107). Sobre un id inexistente: lanza. */
  setProcessPaused(processId: string, paused: boolean, by?: string): Promise<void>
  setProcessOutput(processId: string, tableRef: string): Promise<void>
  removeProcessOutput(processId: string, tableRef: string): Promise<void>
  listProcessOutputs(): Promise<{ processId: string; tableRef: string }[]>
}

/** Settings de plataforma (clave→valor): branding del catálogo, etc. Editables in-app. */
export interface PlatformSettingStore {
  getSetting(key: string): Promise<string | null>
  setSetting(key: string, value: string, updatedBy?: string): Promise<void>
}

/** Sesión de Miranda (el agente que autora specs conversando, cluster 077). */
export interface MirandaSession {
  id: string
  title: string
  state: MirandaSessionState
  createdBy?: string
  /** Código PI-NNN asignado al publicar (null hasta entonces). */
  piCode?: string
  createdAt?: string
  updatedAt?: string
}
/** Un turno de la conversación (o resultado de tool). `content` es JSON serializado. */
export interface MirandaMessage {
  seq: number
  role: MirandaMessageRole
  content: string
  tokens: number
  createdAt?: string
}
/** Artefacto de sesión APPEND-ONLY con versión (procedencia del PI): draft vN nunca pisa vN-1. */
export interface MirandaArtifact {
  kind: MirandaArtifactKind
  version: number
  content: string
  createdAt?: string
}

/**
 * Store de las sesiones de Miranda: sesiones + mensajes + artefactos versionados + la secuencia de
 * códigos PI (semilla 101). ES el ledger/procedencia de los PIs nacidos por chat. Los artefactos son
 * append-only con versión (versionado no destructivo). La máquina de estados se hace cumplir acá:
 * una transición ilegal se rechaza (GovernanceConflict).
 */
export interface MirandaStore {
  createSession(id: string, title: string, createdBy?: string): Promise<MirandaSession>
  getMirandaSession(id: string): Promise<MirandaSession | null>
  listMirandaSessions(createdBy?: string): Promise<MirandaSession[]>
  /** Cambia el estado; rechaza transiciones ilegales (ver miranda-session). */
  setMirandaState(id: string, state: MirandaSessionState): Promise<void>
  setMirandaTitle(id: string, title: string): Promise<void>
  setMirandaPiCode(id: string, piCode: string): Promise<void>
  appendMirandaMessage(sessionId: string, role: MirandaMessageRole, content: string, tokens?: number): Promise<number>
  listMirandaMessages(sessionId: string): Promise<MirandaMessage[]>
  /** Tokens acumulados de la sesión (para el presupuesto). */
  mirandaSessionTokens(sessionId: string): Promise<number>
  /** Añade un artefacto (versión auto-incremental por kind). Devuelve la versión asignada. */
  appendMirandaArtifact(sessionId: string, kind: MirandaArtifactKind, content: string): Promise<number>
  latestMirandaArtifact(sessionId: string, kind: MirandaArtifactKind): Promise<MirandaArtifact | null>
  listMirandaArtifacts(sessionId: string, kind?: MirandaArtifactKind): Promise<MirandaArtifact[]>
  /** Asigna el próximo código PI (secuencia semilla 101) e incrementa. Atómico bajo el lock del db. */
  nextMirandaPiCode(): Promise<number>
}

/**
 * Por dónde llegó una carga. `upload` (la pantalla) y `correo` (la carga por correo) son cargas
 * VIVIDAS: una persona las mandó, tienen desenlace, salen en la historia y avisan. `retro` es lo
 * único que no lo es: el indexado retroactivo de `_processed/` la dedujo, y solo cuenta para el dedup.
 */
export type IntakeOrigen = 'upload' | 'correo' | 'retro'

/** ¿Es una carga vivida (todo origen salvo `retro`)? El único predicado para filtrar historia, desenlace y conteos. */
export const esCargaVivida = (origen: string): boolean => origen !== 'retro'

/** Los orígenes que el registro admite al ESCRIBIR. */
export const INTAKE_ORIGENES: readonly IntakeOrigen[] = ['upload', 'correo', 'retro']

/** El origen de una fila tal como se guardó, al LEER: un valor desconocido (o ausente) se lee como `upload`.
 *  El escritor no es tolerante: `recordUpload` rechaza un origen fuera de `IntakeOrigen`. */
export const normalizarOrigen = (v: unknown): IntakeOrigen => (v === 'retro' || v === 'correo' ? v : 'upload')

/**
 * Una CARGA registrada del intake (issue #62). El registro de cargas es estado de gobierno
 * («quién / cuándo / qué entró»), no evidencia encadenada: el audit log sigue recibiendo su evento,
 * pero la consulta —y el dedup por contenido— viven acá, indexados.
 */
export interface IntakeUploadRow {
  id: number
  slotId: string
  filename: string
  /** SHA-256 hex (64, minúsculas) de los bytes: identidad del contenido. El NOMBRE no participa. */
  sha256: string
  bytes: number
  uploadedBy?: string
  uploadedAt: string
  /** false = subida rechazada (validación/metadata): el timeline la muestra igual. */
  ok: boolean
  error?: string
  triggered: boolean
  /** Por dónde llegó la carga: `upload` = la pantalla `/cargar`; `correo` = la carga por correo;
   *  `retro` = fila derivada del indexado retroactivo de `_processed/` (no es un evento vivido). */
  origen: IntakeOrigen
  /** Id de la carga ORIGINAL cuando el contenido es idéntico a una previa del slot. */
  dupOfId?: number
  /** Desenlace resuelto por el vigilante (#162). Ausente = todavía pendiente. */
  desenlace?: CargaDesenlace
  /** Motivo TEXTUAL declarado por el job (gramática `_logs/`). Ausente = el job no lo declaró — la
   *  plataforma jamás fabrica una causa que nadie escribió (requisito duro 4 del diseño). */
  desenlaceMotivo?: string
  /** `startedAt` de la corrida que cubrió la carga (ancla al enlace profundo de la corrida, #99). */
  desenlaceRunStartedAt?: string
  /** ISO del instante en que el resolver escribió el desenlace. */
  desenlaceAt?: string
  /** #346 · código estable que el job declaró en el sufijo `⟦…⟧` de su línea de desenlace. Ausente =
   *  no declaró (o el sufijo no calzó). Se persiste el HECHO; la guía se resuelve al mostrar. */
  desenlaceCodigo?: string
  /** #346 · datos del caso que acompañan al código. */
  desenlaceParams?: DesenlaceParams
  /** #269·D1 · el estado es FINAL (cargada, retirada, reemplazada, deshecha): no vuelve a evaluarse.
   *  `false` = no final. AUSENTE = el valor lo escribió la versión anterior, que no conocía la marca:
   *  se reevalúa entero, y la primera vez que cambia queda guardado como intento `registro-v1`. */
  desenlaceFinal?: boolean
  /** #269·D1 · cursor del resolvedor: `startedAt` de la última corrida TERMINADA que ya consideró. */
  evaluadoHasta?: string
  /** #269·V12 · cuándo se avisó al operador por esta carga (flujo `cargas-operador`). Dedup por carga. */
  operadorAvisadoAt?: string
  /** #269·§4.2 · instante del ACTO que cerró la carga (el retiro, la re-subida, el deshacer). */
  actoAt?: string
  /** Carga por correo (P1) · el acto que la trajo: el Message-ID del correo. Las filas de un mismo
   *  correo lo comparten; `(acto_ref, filename)` es único. Ausente = no vino por un canal con acto. */
  actoRef?: string
}

/** Datos del caso de un desenlace con código (#346): escalar, o lista si el job la declaró así. */
export type DesenlaceParams = Record<string, string | string[]>

/**
 * Desenlace de UNA carga (#162·§3.4). Lo escribe SOLO el resolver del lazo de vigilancia, y una vez
 * escrito no se recalcula: es un hecho observado, no un campo editable (corrección manual fuera de
 * alcance por §9 del diseño — un resolver que se equivoca es un bug, no un dato a editar).
 *
 * La distinción entre `'fallida'` y `'sin-informe'` es el corazón de la honestidad del modelo:
 * `'fallida'` TIENE motivo declarado por el job; `'sin-informe'` NO lo tiene y lo dice.
 */
export type CargaDesenlace =
  | 'procesada'   // FINAL · gramática `_logs/`: ✔ procesado; o el puente histórico (#269·§3.1)
  | 'saltada'     // gramática `_logs/`: ⚠ saltado — con motivo
  | 'fallida'     // gramática `_logs/`: ✖ fallido — con motivo; o corrida Failed con log sin gramática
  | 'sin-informe' // corrida Failed sin log; o el archivo salió del landing sin declaración ni acto
  | 'varada'      // LEGADO (< 0.35.0): la edad dejó de ser un estado (#269·§3.1); solo se lee
  | 'retirada'    // FINAL · el archivo salió a `_retirado/` (o se revirtió) antes de cargarse
  | 'reemplazada' // FINAL · una subida posterior con el mismo nombre lo reemplazó antes de cargarse
  | 'deshecha'    // FINAL · «Deshacer esta carga» sobre una carga cargada

/**
 * Los estados FINALES (#269·D1): el estado avanza hasta uno de estos y ahí se queda. Los demás son
 * intermedios — un archivo que falló y sigue en el landing se reintenta solo y puede terminar cargado,
 * y la plataforma tiene que poder decirlo.
 */
export const CARGA_ESTADOS_FINALES: readonly CargaDesenlace[] = ['procesada', 'retirada', 'reemplazada', 'deshecha']

/** Un INTENTO observado de una carga (#269·D1): lo que una corrida declaró de ella, o el valor que la
 *  versión anterior había escrito (`origen: 'registro-v1'`). Solo se agregan filas. */
export interface IntakeIntentoRow {
  id: number
  uploadId: number
  /** `startedAt` de la corrida que lo declaró. Ausente en `registro-v1` sin corrida. */
  runStartedAt?: string
  resultado: CargaDesenlace
  motivo?: string
  codigo?: string
  params?: DesenlaceParams
  /** ISO del instante en que la plataforma lo observó. */
  observadoAt: string
  origen: 'declaracion' | 'registro-v1'
}

/** Lo que el resolvedor aporta como intento: una declaración de una corrida. */
export type IntakeIntentoInput = Omit<IntakeIntentoRow, 'id' | 'uploadId' | 'observadoAt' | 'origen'> & { observadoAt?: string }

/** El avance de estado de UNA carga (#269·D1) — lo que escribe `avanzarEstado`. */
export interface CargaEstadoInput {
  /** `null` = sin estado todavía (el archivo sigue en el landing sin declaración). Solo para una carga
   *  no final: sirve para retirar un valor que la versión anterior infirió sin evidencia (`varada`). */
  estado: CargaDesenlace | null
  final: boolean
  motivo?: string
  codigo?: string
  params?: DesenlaceParams
  runStartedAt?: string
  /** Cursor: la última corrida terminada que el resolvedor consideró. */
  evaluadoHasta?: string
  /** Instante del acto que produjo el estado (retirada, reemplazada, deshecha). */
  actoAt?: string
  /** Declaraciones observadas en esta evaluación (idempotentes por corrida y resultado). */
  intentos?: IntakeIntentoInput[]
  at?: string
}

/** Lo que el resolver escribe por carga. `at` default = ahora. */
export interface CargaDesenlaceInput {
  desenlace: CargaDesenlace
  motivo?: string
  /** #346 · código del sufijo `⟦…⟧`, tal como lo parseó `parseRunFileOutcomes`. */
  codigo?: string
  params?: DesenlaceParams
  runStartedAt?: string
  at?: string
}

/** Registro consultable de las cargas del intake + la marca del indexado retroactivo por slot. */
export interface IntakeUploadStore {
  /** Registra una carga (o su rechazo). Devuelve el id asignado. */
  recordUpload(row: Omit<IntakeUploadRow, 'id'>): Promise<number>
  /** La carga ORIGINAL (ok=1) con ese contenido en el slot: la fila más antigua con ese sha. */
  findUploadBySha(slotId: string, sha256: string): Promise<IntakeUploadRow | null>
  /** #269·V4 · la carga MÁS RECIENTE (ok=1) con ese contenido en el slot: la que dice si subirlo de
   *  nuevo cambia algo (la original puede haberse pisado, retirado o no haberse cargado nunca). */
  findLatestUploadBySha?(slotId: string, sha256: string): Promise<IntakeUploadRow | null>
  /** #269·§4.1 · la carga aceptada más reciente con ESE nombre exacto, en cualquier slot: el mensaje
   *  de un nombre que ya se recibió y hoy no calza con ningún tipo (la carga 27). */
  findAcceptedUploadByFilename?(filename: string): Promise<IntakeUploadRow | null>
  /** Carga por correo (P1) · las filas que dejó un acto (aceptadas y rechazadas), en orden de id.
   *  Vacío = el acto no se procesó. Es la llave de idempotencia del canal. */
  findUploadsByActo?(actoRef: string): Promise<IntakeUploadRow[]>
  /** Carga por correo (P1) · marca `triggered` en esas filas, DESPUÉS de que su corrida se pidió. Con
   *  acto, la fila nace `triggered = 0`: así un reintento del acto sabe qué tipos falta disparar. */
  marcarDisparadas?(ids: number[]): Promise<void>
  /** Cargas del slot, recientes primero. */
  listUploads(slotId: string, limit: number): Promise<IntakeUploadRow[]>
  /** ¿El indexado retroactivo de `_processed/` del slot ya corrió? */
  intakeBackfillDone(slotId: string): Promise<boolean>
  markIntakeBackfillDone(slotId: string, files: number, errores: number): Promise<void>
}

/**
 * El lado ESCRITOR del desenlace por carga (#162·§3.4). Interfaz aparte de `IntakeUploadStore`
 * porque sus consumidores son distintos: la consola de cargas y la reversión (#63) solo leen el
 * registro, y no deberían tener que implementar el resolver para seguir compilando.
 */
export interface IntakeDesenlaceStore {
  /**
   * Cargas del slot que todavía NO están en un estado final (#269·D1), MÁS ANTIGUAS PRIMERO. Incluye
   * las que nunca se resolvieron y las que la versión anterior resolvió (su valor no es final hasta
   * que el resolvedor vigente lo confirme). `limit` acota el lote de una vuelta; no es una política.
   *
   * Quedan FUERA las rechazadas (`ok = 0`: nunca aterrizaron) y las del indexado retroactivo
   * (`origen = 'retro'`: no son un evento vivido). Entran todas las vividas: pantalla y correo.
   */
  listUploadsNoFinales(slotId: string, limit?: number): Promise<IntakeUploadRow[]>
  /**
   * Avanza el estado de UNA carga (#269·D1). Reglas, todas del diseño:
   *  · Un estado FINAL no cambia: si la carga ya está en uno y el nuevo es distinto, lanza
   *    `GovernanceConflict`. Única excepción, porque es un ACTO sobre lo cargado: `procesada` →
   *    `deshecha`. Repetir el mismo estado final es un no-op.
   *  · Un estado no final cambia solo con su fila en `intake_intento`: la primera vez que se pisa un
   *    valor que escribió la versión anterior, ese valor se guarda como intento `registro-v1`.
   *  · Los intentos son idempotentes por (carga, corrida, resultado).
   * Lanza `Error` si el id no existe.
   */
  avanzarEstado(id: number, input: CargaEstadoInput): Promise<void>
  /** Registra lo que una vuelta vio (intentos + cursor) SIN cambiar el estado. No toca una carga final. */
  registrarEvaluacion(id: number, evaluadoHasta: string | undefined, intentos?: IntakeIntentoInput[]): Promise<void>
  /** Los intentos de una carga, en orden de observación. */
  listIntentos(uploadId: number): Promise<IntakeIntentoRow[]>
  /** #269·V6 · las declaraciones de las corridas sobre cargas de ESTE slot desde `desdeIso`: con ellas
   *  la consola dice qué tomó cada corrida de un proceso compartido, sin leer logs en el request path. */
  listIntentosDeSlot(slotId: string, desdeIso: string): Promise<(IntakeIntentoRow & { filename: string })[]>
  /** #269·V12 · marca que el operador ya fue avisado por esta carga (dedup del flujo). */
  marcarOperadorAvisado(id: number, at?: string): Promise<void>
}

/** Un conteo de desenlaces DECLARADOS por el job (`fallida`/`saltada`) de un slot, por código (#346).
 *  `codigo: null` = el job no declaró código. */
export interface DesenlaceCodigoConteo {
  codigo: string | null
  n: number
}

/**
 * Lectura agregada de los códigos de desenlace de un slot (#346): alimenta el orden de «Errores
 * frecuentes» y la señal de cobertura del operador. Interfaz aparte —y opcional para el wiring— por la
 * misma razón que `IntakeDesenlaceStore`: quien solo lee el registro no tiene por qué implementarla.
 *
 * Cuenta solo `fallida` y `saltada`: son los desenlaces que el JOB declara por archivo, los únicos que
 * pueden traer código. `sin-informe` y `varada` no tienen declaración del job; `procesada` no tiene
 * nada que guiar. Contarlos como «sin código» acusaría al job de algo que el contrato no le pide.
 */
export interface IntakeGuiaStatsStore {
  /** Conteo por código de las cargas del slot subidas desde `desdeIso` (inclusive). */
  contarDesenlaceCodigos(slotId: string, desdeIso: string): Promise<DesenlaceCodigoConteo[]>
}

/**
 * Una REVERSIÓN ejecutada (issue #63). Es un hecho de Vergis —quién revirtió qué, cuándo y con qué
 * resultado por clave—, no del convertidor: el mapeo carga→claves sigue viviendo en `_processed/`.
 * Es la fuente consultable que el timeline muestra; el audit log sigue siendo la evidencia.
 */
export interface IntakeRevertRow {
  id: number
  slotId: string
  /** Ancla a `intake_upload.id` (#62). Ausente si la carga no está en el registro (pre-#62). */
  uploadId?: number
  filename: string
  byUser: string
  /** ISO-8601. */
  at: string
  /** El plan EJECUTADO, con lo reportado-sin-tocar incluido (pisada / no-compensable / sin-clave). */
  resumen: ClaveAccion[]
  landingRetirado: boolean
}

/** Registro consultable de las reversiones de un slot (issue #63). */
export interface IntakeRevertStore {
  /** Registra una reversión COMPLETADA. Devuelve el id asignado. */
  recordRevert(row: Omit<IntakeRevertRow, 'id'>): Promise<number>
  /** Reversiones del slot, recientes primero. */
  listReverts(slotId: string, limit: number): Promise<IntakeRevertRow[]>
}

/** Retención de la proyección de corridas (filas por proceso). Poda el propio store al escribir. */
export const INGESTION_RUN_RETENTION = 60

/** Observación de UN proceso en una vuelta del lazo (#105). Atómica: o trae runs+schedule, o trae error. */
export interface ProcessObservation {
  processId: string
  /** ISO del instante de la observación. */
  observedAt: string
  /** Corridas leídas del motor (con `startedAt` no vacío; las vacías se ignoran al escribir). */
  runs?: RunRecord[]
  /** Schedule leído (segundos; null = el item no tiene). Presente si la observación fue exitosa. */
  scheduleSeconds?: number | null
  /** La observación falló: se registra el error y NO se tocan runs/schedule proyectados. */
  error?: string
}

/** Lo último conocido de un proceso (#105) — el contrato de lectura de Frescura y de la vista transversal. */
export interface IngestionRunSnapshot {
  processId: string
  /** Corridas conocidas, más reciente primero (hasta `runsPerProcess`). */
  runs: RunRecord[]
  /** Schedule observado (null = sin schedule). Solo significativo con observedAt != null. */
  scheduleSeconds: number | null
  /** Última observación exitosa (ISO). null = proyección fría (nunca se observó). */
  observedAt: string | null
  /** Error del intento MÁS RECIENTE si falló; null si el último intento fue exitoso. */
  lastError: string | null
  lastErrorAt: string | null
}

/**
 * Proyección local del historial de corridas + schedule por proceso (issue #105). Es la MEMORIA del
 * producto sobre el motor: el render de Frescura lee de acá y jamás pega al motor en el request path.
 */
export interface IngestionRunStore {
  /** Escritura POR LOTE (un persist). Éxito: upsert de runs por (process_id, started_at) + poda a
   *  INGESTION_RUN_RETENTION + estado (schedule, observed_at, last_error=null). Error: solo
   *  last_error/last_error_at (lo último conocido queda intacto). */
  recordObservations(obs: ProcessObservation[]): Promise<void>
  /** Snapshots de TODOS los procesos con estado o corridas proyectadas. runsPerProcess default 10. */
  listRunSnapshots(opts?: { runsPerProcess?: number }): Promise<IngestionRunSnapshot[]>
}

/**
 * Lo último conocido de UN slot vigilado (#161·§3.5) — el contrato de lectura del lazo de intake y
 * de la consola de Cargas. Mismas convenciones de `IngestionRunSnapshot`: `null` es «no hay dato»,
 * y `observedAt` es la última observación EXITOSA (una fallida no lo mueve).
 */
export interface SlotWatchSnapshot {
  slotId: string
  /** Listado proyectado del landing, tal como lo dejó la última observación exitosa. */
  landing: OneLakeEntry[]
  /** Corridas conocidas del trigger, más reciente primero (hasta `runsPerSlot`). */
  runs: RunRecord[]
  /** ISO de la última observación EXITOSA. null = proyección fría (jamás se midió bien). */
  observedAt: string | null
  /** ISO del PRIMER intento sobre el slot (exitoso o no): baseline de `sin-medida` cuando nunca
   *  hubo medida buena — sin él, un slot ciego desde el día uno no cruzaría jamás el umbral. */
  firstAttemptAt: string | null
  /** Error del intento MÁS RECIENTE si falló; null si el último intento salió bien. */
  lastError: string | null
  lastErrorAt: string | null
  /**
   * #162·§5 · último conteo de corridas terminadas consecutivas sin log correlacionable que el lazo
   * midió para este slot. La consola lo lee de acá — medirlo en el request path exigiría listar
   * `_logs/`, que es justo lo que la proyección existe para evitar.
   *
   * La clave va AUSENTE cuando la columna es NULL («no medido» / «no aplica a este slot»), en vez de
   * viajar como `null`: `undefined` es el valor con el que el consumidor ya no muestra el aviso, y
   * emitir la clave siempre cambiaría la forma del snapshot para todos los lectores existentes.
   * [Discrepancia declarada con §2.3.c del diseño 009, que la pide como `number | null`.]
   */
  corridasSinLog?: number
}

/** Retención de corridas proyectadas POR SLOT. Mismo número que la de procesos (#105): la razón es
 *  la misma —el historial sirve para diagnosticar, no para archivar— y divergir sin motivo obligaría
 *  a explicar la diferencia. */
export const INTAKE_WATCH_RUN_RETENTION = 60

/**
 * Proyección de la vigilancia del intake por slot (#161·§3.5). Espejo de `IngestionRunStore`: el
 * render JAMÁS lista OneLake en el request path — lee de acá.
 */
export interface IntakeWatchStore {
  /**
   * Escritura POR LOTE (un persist) de las observaciones de una vuelta del lazo.
   *
   * Éxito: reemplaza el landing proyectado del slot por el listado observado (el listado ES la
   * verdad del landing en ese instante: un archivo que drenó tiene que DESAPARECER de la
   * proyección, o seguiría alertando como varado para siempre), hace upsert de las corridas con
   * poda a `INTAKE_WATCH_RUN_RETENTION`, y sella `observed_at` con `last_error` en NULL.
   *
   * Error: SOLO se escriben `last_error`/`last_error_at`. El snapshot previo queda intacto — un
   * almacenamiento caído no puede fabricar «landing vacío» (invariante 1 de la vigilancia).
   *
   * En una observación exitosa, `landing`/`runs` AUSENTES no vacían nada: «no medí las corridas»
   * (slot land-only) no es «no hay corridas». Vaciar exige un listado presente y vacío.
   *
   * `corridasSinLog` sigue la MISMA disciplina con un valor extra: número escribe, `null` limpia (el
   * conteo no aplica a ese slot) y ausente no toca lo persistido. En una observación con ERROR no se
   * toca nunca, igual que el resto del snapshot.
   */
  recordSlotObservations(obs: SlotObservation[]): Promise<void>
  /** Snapshots de TODOS los slots con estado o proyección. `runsPerSlot` default 10. */
  listSlotSnapshots(opts?: { runsPerSlot?: number }): Promise<SlotWatchSnapshot[]>
}

/**
 * Ledger APPEND-ONLY de publicaciones de jobs (#107 fase 2, D6). Las ops son PURAS y viven en
 * `job-publication.ts`; el store las expone porque es el dueño del `SqlDb` de gobierno —y de su
 * `persist()`: una escritura del ledger que no se vuelca al archivo se perdería en el próximo
 * arranque, y este ledger es la única memoria de lo que Vergis publicó.
 */
export interface JobPublicationStore {
  /** Registra UN intento (cualquiera de los cuatro desenlaces). Devuelve el id asignado. */
  recordPublication(row: PublicationInput): Promise<number>
  /** Última publicación `ok` del destino (por proceso, o por item del motor). */
  lastOkPublication(sel: { processId: string } | { workspaceId: string; itemId: string }): Promise<PublicationRow | null>
  /** Historial para la UI, recientes primero. */
  listPublications(opts?: { processId?: string; limit?: number }): Promise<PublicationRow[]>
  /** Las `desconocida` que siguen esperando el «Re-verificar» de D7. */
  pendingUnknownPublications(opts?: { processId?: string }): Promise<PublicationRow[]>
  /** Resuelve una `desconocida` con el desenlace MEDIDO: fila NUEVA, la original jamás se muta. */
  resolveUnknownPublication(
    id: number,
    resolution: { outcome: Exclude<PublishOutcome, 'desconocida'>; detail?: string; itemId?: string; byUser?: string; at?: string },
  ): Promise<number>
}

/**
 * PROCEDENCIA de una entrada del mapa identidad→claims (issue #159·§5 del diseño 010). Es lo que
 * hace revisable todo lo demás: sin distinguir «vino de la fuente» de «lo inscribió un humano», la
 * primera reconciliación borra los overrides — que es literalmente el defecto que el issue reporta
 * (la cuenta de operación que se cae del mapa cada vez que se regenera).
 *
 * `autoritativa-ambigua` NO es un error: es el estado de la identidad que la fuente SÍ trajo pero que
 * no resolvió a un valor único (la persona con dos fichas activas legítimas, #165·§4). Existe para
 * que «ninguna» deje de ser un hueco indistinguible de «nadie la reconcilió»: una entrada ambigua
 * está presente y se ve como tal; una identidad ausente del mapa es otra cosa. Desempatar sigue
 * prohibido — el mapa muestra el empate, no lo resuelve.
 */
export type IdentityOrigin = 'autoritativa' | 'override' | 'autoritativa-ambigua'

/** Una entrada del mapa: identidad (email, SIEMPRE minúscula) → claims, con procedencia y auditoría. */
export interface IdentityClaimEntry {
  /** Clave. Normalizada a minúscula en escritura y lectura (el resolver hace `user.toLowerCase()`). */
  email: string
  /** El claim es un CONJUNTO, posiblemente unitario (#165): siempre lista, aunque traiga un valor. */
  claims: Record<string, string[]>
  origin: IdentityOrigin
  updatedBy?: string
  updatedAt?: string
}

/** Lo que se escribe de una entrada. `claims` acepta `string | string[]` (el formato del archivo). */
export interface IdentityClaimInput {
  claims: Record<string, string | string[]>
  origin: IdentityOrigin
  updatedBy?: string
}

/** Lo que la fuente autoritativa aporta por identidad en una reconciliación. Sin `override`: una
 *  fuente no puede declarar overrides — el override es, por definición, lo que un humano inscribió. */
export interface IdentityReconcileEntry {
  email: string
  claims: Record<string, string | string[]>
  /** Default `autoritativa`. La fuente declara `autoritativa-ambigua` cuando no resolvió a un único valor. */
  origin?: Exclude<IdentityOrigin, 'override'>
}

/** Qué hizo una reconciliación. `conservadas` es la cuenta que prueba que los overrides sobrevivieron. */
export interface IdentityReconcileResult {
  /** Entradas de la fuente efectivamente escritas. */
  escritas: number
  /** Entradas autoritativas previas que la fuente ya no trae: se retiran (la fuente es el espejo). */
  retiradas: number
  /** Entradas de la fuente que NO se escribieron porque hay un override humano sobre ese email. */
  conservadas: number
}

/**
 * El mapa identidad→claims como estado de gobierno (issue #159), y no como archivo desplegado.
 *
 * Es el TRUST-BASE sobre el que se aplica toda política de datos: lo que acá se escribe decide qué
 * filas ve una persona. Dos invariantes duras, que ninguna conveniencia de UI relaja:
 *
 * 1. **Jamás se infiere una identidad.** Un email que no tiene entrada queda SIN claims del
 *    directorio y la política decide fail-closed. Ninguna heurística por parecido de nombre o
 *    correo, ni «la ficha más reciente». No hay en esta API ningún camino que adivine.
 * 2. **El email es la clave y va normalizado a minúscula** en escritura y en lectura: el resolver
 *    busca por `identity.user.toLowerCase()`, y una entrada guardada con mayúsculas sería invisible
 *    para él — un claim escrito que nunca aplica es peor que un claim ausente.
 */
export interface IdentityClaimStore {
  /** Todas las entradas del mapa con su procedencia, por email ascendente. Es la vista de «ver el mapa». */
  listIdentityClaims(): Promise<IdentityClaimEntry[]>
  /** La entrada de un email, o null si NO hay entrada — que es un estado distinto de «entrada sin claims». */
  getIdentityClaims(email: string): Promise<IdentityClaimEntry | null>
  /** Alta o corrección de UNA entrada (la escritura de la superficie de Administración). */
  upsertIdentityClaims(email: string, input: IdentityClaimInput): Promise<void>
  /** Baja de una entrada. Sin tombstone: la reconciliación es un espejo de la fuente, no un piso. */
  deleteIdentityClaims(email: string): Promise<void>
  /**
   * Aplica EL CONJUNTO autoritativo completo, PRESERVANDO los overrides humanos: reemplaza las
   * entradas `autoritativa`/`autoritativa-ambigua` por las que la fuente trae, retira las que la
   * fuente ya no trae, y NO toca ninguna fila `override` — ni siquiera cuando la fuente trae ese
   * mismo email (el override es la excepción declarada; si la fuente ganara, la regeneración lo
   * borraría en silencio y estaríamos en el defecto original).
   *
   * Validate-before-write: una entrada inválida lanza SIN haber escrito una sola fila.
   */
  reconcileIdentityClaims(entries: IdentityReconcileEntry[], opts?: { updatedBy?: string }): Promise<IdentityReconcileResult>
  /**
   * De un conjunto de identidades OBSERVADAS (las que el gate autenticó), cuáles no resuelven a
   * ninguna entrada — la capacidad 1 del issue («cuántas identidades autenticadas no resuelven»).
   *
   * El conjunto lo aporta el llamador porque el store NO lo tiene: acá vive el mapa, no el registro
   * de quién se autenticó. Devolver un conteo propio exigiría inventarse ese registro, y un número
   * fabricado sobre un universo que nadie midió sería peor que no darlo.
   */
  unresolvedIdentities(emails: string[]): Promise<string[]>
}

export interface GovernanceStore
  extends AdminStore,
    GroupStore,
    PiGovStore,
    SourceRegistryStore,
    PlatformSettingStore,
    MirandaStore,
    IntakeUploadStore,
    IntakeDesenlaceStore,
    IntakeGuiaStatsStore,
    IntakeRevertStore,
    IngestionRunStore,
    IntakeWatchStore,
    IdentityClaimStore,
    JobPublicationStore,
    ProcesoEjecucionStore {
  close(): Promise<void>
}

export class GovernanceConflict extends Error {}

const GROUP_DDL = `CREATE TABLE IF NOT EXISTS mira_group (
  group_id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  seed INTEGER NOT NULL DEFAULT 0
);`
const MEMBER_DDL = `CREATE TABLE IF NOT EXISTS mira_group_member (
  group_id TEXT NOT NULL,
  email TEXT NOT NULL,
  added_by TEXT,
  added_at TEXT,
  PRIMARY KEY (group_id, email)
);`
// Tombstone de miembros SEMILLA removidos en runtime. Sin esto, `open()` re-siembra en cada restart
// (el INSERT ... ON CONFLICT DO NOTHING re-inserta la fila borrada) → un miembro que un admin quitó
// reaparece. PRECEDENCIA: el runtime gana sobre la config — un `removeMember` deja tombstone y el
// re-sembrado lo salta; un `addMember` posterior lo limpia (readmitir = revocar el tombstone).
const SEED_REMOVED_DDL = `CREATE TABLE IF NOT EXISTS mira_group_seed_removed (
  group_id TEXT NOT NULL,
  email TEXT NOT NULL,
  PRIMARY KEY (group_id, email)
);`
const PI_GOV_DDL = `CREATE TABLE IF NOT EXISTS pi_governance (
  pi_code TEXT PRIMARY KEY,
  visibility TEXT NOT NULL DEFAULT 'privado',
  created_by TEXT,
  created_at TEXT
);`
const PI_GRANT_DDL = `CREATE TABLE IF NOT EXISTS pi_grant (
  pi_code TEXT NOT NULL,
  principal_type TEXT NOT NULL,
  principal TEXT NOT NULL,
  role TEXT NOT NULL,
  granted_by TEXT,
  granted_at TEXT,
  PRIMARY KEY (pi_code, principal_type, principal)
);`
const PI_DEMANDA_DDL = `CREATE TABLE IF NOT EXISTS pi_demanda (
  pi_code TEXT PRIMARY KEY,
  max_age TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT
);`
/** #207 · Nombre visible sobrescrito de un PI. Tabla propia y no columna de `pi_governance`: el
 *  gobierno lo bootstrapea el sistema al descubrir un PI, y un override es un acto DELIBERADO de una
 *  persona — mezclarlos haría indistinguible «nunca se renombró» de «se renombró al mismo nombre». */
/** Tope del nombre visible: cabe en el header y en un tab del navegador sin cortarse a la mitad. */
export const PI_DISPLAY_NAME_MAX = 120

const PI_DISPLAY_NAME_DDL = `CREATE TABLE IF NOT EXISTS pi_display_name (
  pi_code TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT
);`
/** CAP-234 · Filtros fijados de un PI. Tabla propia, como el nombre visible: es un acto deliberado del
 *  dueño, no algo que el sistema bootstrapea. Un fijado cuyo filtro ya no está en la spec NO se borra
 *  solo: si la spec vuelve a declararlo, reaparece. */
const PI_PINNED_FILTER_DDL = `CREATE TABLE IF NOT EXISTS pi_pinned_filter (
  pi_code TEXT NOT NULL,
  filter_ref TEXT NOT NULL,
  position INTEGER NOT NULL,
  updated_by TEXT,
  updated_at TEXT,
  PRIMARY KEY (pi_code, filter_ref)
);`
const SETTING_DDL = `CREATE TABLE IF NOT EXISTS platform_setting (
  skey TEXT PRIMARY KEY, svalue TEXT, updated_by TEXT, updated_at TEXT
);`
const SOURCE_DDL = `CREATE TABLE IF NOT EXISTS source (
  source_id TEXT PRIMARY KEY, label TEXT NOT NULL, oferta TEXT NOT NULL, domain TEXT, connected_by TEXT
);`
const TABLE_SOURCE_DDL = `CREATE TABLE IF NOT EXISTS table_source (
  table_ref TEXT PRIMARY KEY, source_id TEXT NOT NULL
);`
// Tombstone del registro de fuentes/procesos (#107). Precedencia runtime-sobre-semilla: una baja in-app
// deja la marca y el re-sembrado de `open()` NO resucita el id; un alta in-app posterior la limpia.
// Tabla PROPIA (no se generaliza la de grupos): dos registros distintos, dos ciclos de vida distintos.
const SOURCE_REMOVED_DDL = `CREATE TABLE IF NOT EXISTS source_registry_removed (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  PRIMARY KEY (kind, id)
);`
const PROCESS_DDL = `CREATE TABLE IF NOT EXISTS ingestion_process (
  process_id TEXT PRIMARY KEY, label TEXT NOT NULL, source_id TEXT NOT NULL,
  engine_workspace TEXT, engine_item TEXT, engine_job_type TEXT,
  logs_workspace TEXT, logs_lakehouse TEXT, logs_dir TEXT
);`

/** Columnas del `logs:` de un proceso (issue #99), validadas. Lanza si el ref viene sin lakehouse. */
function logsCols(logs: ProcessLogsRef | undefined, processId: string): [string | null, string | null, string | null] {
  if (!logs) return [null, null, null]
  const lh = logs.lakehouseId?.trim() ?? ''
  if (!lh) throw new Error(`logs del proceso '${processId}' requiere lakehouseId.`)
  return [logs.workspaceId?.trim() || null, lh, logs.dir?.trim().replace(/\/+$/, '') || null]
}

/** Agrega columnas faltantes a una tabla existente (migración idempotente para DBs ya creadas). */
function ensureColumns(db: SqlDb, table: string, cols: string[]): void {
  const existing = new Set(selectAll(db, `PRAGMA table_info(${table})`).map((r) => String(r['name'])))
  for (const c of cols) {
    const name = c.split(/\s+/)[0]
    if (!existing.has(name)) db.run(`ALTER TABLE ${table} ADD COLUMN ${c}`)
  }
}
const PROCESS_OUTPUT_DDL = `CREATE TABLE IF NOT EXISTS process_output (
  process_id TEXT NOT NULL, table_ref TEXT NOT NULL, PRIMARY KEY (process_id, table_ref)
);`
// ── Miranda (cluster 077): sesiones + mensajes + artefactos versionados + secuencia de códigos PI ──
const MIRANDA_SESSION_DDL = `CREATE TABLE IF NOT EXISTS miranda_session (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'explorando',
  created_by TEXT,
  pi_code TEXT,
  created_at TEXT,
  updated_at TEXT
);`
const MIRANDA_MESSAGE_DDL = `CREATE TABLE IF NOT EXISTS miranda_message (
  session_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT,
  PRIMARY KEY (session_id, seq)
);`
const MIRANDA_ARTIFACT_DDL = `CREATE TABLE IF NOT EXISTS miranda_artifact (
  session_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT,
  PRIMARY KEY (session_id, kind, version)
);`
// Secuencia de códigos PI de Miranda: una sola fila. `next_code` = el próximo código a asignar
// (semilla 101 — decisión de César 2026-07-14; serie separada de los códigos Jira, sin colisión).
const MIRANDA_SEQ_DDL = `CREATE TABLE IF NOT EXISTS miranda_seq (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_code INTEGER NOT NULL
);`
const MIRANDA_SEQ_SEED = 101
// ── Intake (issue #62): el registro de cargas como tabla de primera clase ──
// `sha256` es la identidad del contenido (el nombre NO participa: las copias llegan «… (1) (1).xlsx»).
// `id` es el ancla estable que el ledger carga→claves de #63 referenciará.
const INTAKE_UPLOAD_DDL = `CREATE TABLE IF NOT EXISTS intake_upload (
  id INTEGER PRIMARY KEY,
  slot_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  uploaded_by TEXT,
  uploaded_at TEXT NOT NULL,
  ok INTEGER NOT NULL DEFAULT 1,
  error TEXT,
  triggered INTEGER NOT NULL DEFAULT 0,
  origen TEXT NOT NULL DEFAULT 'upload',
  dup_of INTEGER
);`
// #162 · el DESENLACE de cada carga. Columnas y no tabla aparte: es un atributo de la carga (1:1,
// escrito una sola vez), y una tabla anexa obligaría a un join en la consulta más caliente del
// timeline. Nacen NULL —«pendiente»— y las llena SOLO el resolver del lazo.
const INTAKE_UPLOAD_DESENLACE_COLS = ['desenlace TEXT', 'desenlace_motivo TEXT', 'desenlace_run_started_at TEXT', 'desenlace_at TEXT']
// #346 · el CÓDIGO del desenlace y los datos del caso (JSON). Aditivas y anulables: una versión
// anterior las ignora al leer y no las escribe — el rollback dentro de la ventana sigue procediendo.
// Se persiste el hecho (código + datos), nunca la redacción de la guía: la guía se resuelve al mostrar.
const INTAKE_UPLOAD_CODIGO_COLS = ['desenlace_codigo TEXT', 'desenlace_params TEXT']
// #269·D1 · estado que avanza: la marca de final, el cursor del resolvedor y el dedup del aviso al
// operador. Aditivas y anulables (CONTRIBUTING «Migraciones»): la versión anterior no las lee y sigue
// escribiendo sus columnas de siempre; NULL en `desenlace_final` = «no final», que es exactamente lo
// que hay que decir de todo valor escrito por ella.
const INTAKE_UPLOAD_ESTADO_COLS = ['desenlace_final INTEGER', 'evaluado_hasta TEXT', 'operador_avisado_at TEXT', 'acto_at TEXT']
// Carga por correo (P1) · el acto (Message-ID) que trajo la carga. Aditiva y anulable: una versión
// anterior no la escribe, y su fila queda NULL, fuera del índice único parcial.
const INTAKE_UPLOAD_ACTO_COLS = ['acto_ref TEXT']
// Idempotencia del canal: el mismo acto no deja dos filas del mismo archivo. Parcial: las cargas de la
// pantalla (acto_ref NULL) no participan.
const INTAKE_UPLOAD_IDX_ACTO = `CREATE UNIQUE INDEX IF NOT EXISTS idx_intake_upload_acto ON intake_upload (acto_ref, filename) WHERE acto_ref IS NOT NULL;`
/** #269·D1 · la historia de intentos de cada carga. Solo se agregan filas. */
const INTAKE_INTENTO_DDL = `CREATE TABLE IF NOT EXISTS intake_intento (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  upload_id INTEGER NOT NULL,
  run_started_at TEXT,
  resultado TEXT NOT NULL,
  motivo TEXT,
  codigo TEXT,
  params TEXT,
  observado_at TEXT NOT NULL,
  origen TEXT NOT NULL DEFAULT 'declaracion'
);`
// Idempotencia por (carga, corrida, resultado). COALESCE porque SQLite trata dos NULL como distintos
// en un índice único: sin él, el intento `registro-v1` sin corrida se duplicaría en cada reintento.
const INTAKE_INTENTO_IDX = `CREATE UNIQUE INDEX IF NOT EXISTS idx_intake_intento_uniq ON intake_intento (upload_id, COALESCE(run_started_at, ''), resultado);`
// Índice de la consulta del resolver: por slot, las pendientes, más antiguas primero.
const INTAKE_UPLOAD_IDX_DESENLACE = `CREATE INDEX IF NOT EXISTS idx_intake_upload_sin_desenlace ON intake_upload (slot_id, desenlace, uploaded_at);`
const INTAKE_UPLOAD_IDX_SHA = `CREATE INDEX IF NOT EXISTS idx_intake_upload_sha ON intake_upload (slot_id, sha256);`
const INTAKE_UPLOAD_IDX_TS = `CREATE INDEX IF NOT EXISTS idx_intake_upload_slot_ts ON intake_upload (slot_id, uploaded_at DESC);`
// #63 · el registro de REVERSIONES. `by_user` (y no `by`) porque BY es palabra reservada del SQL.
// `resumen` guarda el plan ejecutado como JSON: lo que se compensó Y lo que se reportó sin tocar.
const INTAKE_REVERT_DDL = `CREATE TABLE IF NOT EXISTS intake_revert (
  id INTEGER PRIMARY KEY,
  slot_id TEXT NOT NULL,
  upload_id INTEGER,
  filename TEXT NOT NULL,
  by_user TEXT NOT NULL,
  at TEXT NOT NULL,
  resumen TEXT NOT NULL,
  landing_retirado INTEGER NOT NULL DEFAULT 0
);`
const INTAKE_REVERT_IDX = `CREATE INDEX IF NOT EXISTS idx_intake_revert_slot ON intake_revert (slot_id, at DESC);`
const INTAKE_BACKFILL_DDL = `CREATE TABLE IF NOT EXISTS intake_backfill (
  slot_id TEXT PRIMARY KEY, done_at TEXT NOT NULL, files INTEGER NOT NULL, errores INTEGER NOT NULL
);`
// ── Proyección de ingestión (issue #105): lo último conocido del motor, servible sin tocarlo ──
// `started_at` se guarda TAL CUAL lo entrega el motor (misma cadena ISO que usa el enlace al log de #99).
// La PK compuesta ES el índice de la consulta canónica (igualdad por proceso + orden por started_at).
// La IDENTIDAD de la corrida es `(process_id, instance_id)` desde #362, con el mismo diseño y la misma
// razón que `intake_watch_run` (#361, ver abajo): Fabric le cambia el `startTimeUtc` a la corrida al
// sacarla de la cola, y con el instante como clave la vista en cola quedaba `NotStarted` para siempre.
const INGESTION_RUN_DDL = `CREATE TABLE IF NOT EXISTS ingestion_run (
  process_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL,
  error TEXT,
  PRIMARY KEY (process_id, started_at)
);`
/** Las columnas e índice de identidad por id de #362: aditivos, como los de `intake_watch_run`. */
const INGESTION_RUN_COLS = ['instance_id TEXT', 'superseded_by TEXT']
const INGESTION_RUN_IDX_INSTANCE = `CREATE UNIQUE INDEX IF NOT EXISTS idx_ingestion_run_instance
  ON ingestion_run (process_id, instance_id) WHERE instance_id IS NOT NULL;`
const INGESTION_PROCESS_STATE_DDL = `CREATE TABLE IF NOT EXISTS ingestion_process_state (
  process_id TEXT PRIMARY KEY,
  schedule_seconds INTEGER,
  observed_at TEXT,
  last_error TEXT,
  last_error_at TEXT
);`

// ── Vigilancia del intake (issue #161): la proyección por slot, servible sin tocar OneLake ──
// Tres tablas por la misma razón que la proyección de ingestión son dos: el ESTADO de la medida
// (que sobrevive a un error) se escribe en cada vuelta, y los datos observados solo cuando hubo
// medida. `intake_watch_landing` es un SET por slot: su PK es el path, porque en el landing el
// nombre ES la identidad (una re-subida pisa el archivo anterior).
const INTAKE_WATCH_STATE_DDL = `CREATE TABLE IF NOT EXISTS intake_watch_state (
  slot_id TEXT PRIMARY KEY,
  observed_at TEXT,
  first_attempt_at TEXT,
  last_error TEXT,
  last_error_at TEXT,
  corridas_sin_log INTEGER
);`
/** Columnas del estado agregadas DESPUÉS de #161: una DB creada por la versión anterior ya tiene la
 *  tabla, así que el CREATE de arriba no la toca — el ALTER las agrega sin pérdida (SQLite rellena
 *  con NULL, que ES el estado «no medido»). */
const INTAKE_WATCH_STATE_COLS = ['corridas_sin_log INTEGER']
const INTAKE_WATCH_LANDING_DDL = `CREATE TABLE IF NOT EXISTS intake_watch_landing (
  slot_id TEXT NOT NULL,
  path TEXT NOT NULL,
  is_directory INTEGER NOT NULL DEFAULT 0,
  size INTEGER NOT NULL DEFAULT 0,
  last_modified TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (slot_id, path)
);`
// La IDENTIDAD de una corrida es `(slot_id, instance_id)`: el id de la instancia en el motor. El
// `started_at` es un atributo que se actualiza —Fabric informa un instante mientras la corrida espera
// en cola y otro desde que arranca— y se guarda TAL CUAL para que el enlace al log de #99 calce.
//
// La PK sigue siendo `(slot_id, started_at)` a propósito: la migración es ADITIVA (columnas + índice
// único parcial), así que una versión anterior que abra este archivo en un rollback sigue escribiendo
// con su `ON CONFLICT(slot_id, started_at)` sin tropezar (sus filas llevan `instance_id` NULL, que el
// índice parcial no mira). El costo: dos instancias DISTINTAS con el mismo `startTimeUtc` al 1e-7 s no
// caben — ver `upsertCorrida`.
const INTAKE_WATCH_RUN_DDL = `CREATE TABLE IF NOT EXISTS intake_watch_run (
  slot_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL,
  error TEXT,
  PRIMARY KEY (slot_id, started_at)
);`
/** `instance_id`: identidad de la corrida (NULL = fila legada o motor sin id). `superseded_by`: la fila
 *  legada `NotStarted` quedó SUSTITUIDA por la corrida (su `started_at`) que es ella misma ya arrancada
 *  — ver `cerrarSustituidas`. No se borra: se deja de proyectar. */
const INTAKE_WATCH_RUN_COLS = ['instance_id TEXT', 'superseded_by TEXT']
const INTAKE_WATCH_RUN_IDX_INSTANCE = `CREATE UNIQUE INDEX IF NOT EXISTS idx_intake_watch_run_instance
  ON intake_watch_run (slot_id, instance_id) WHERE instance_id IS NOT NULL;`

/** Ventana para reconocer una fila legada sustituida: la corrida que la sustituye arrancó DESPUÉS y a
 *  lo más este tiempo más tarde. Es el umbral de corrida colgada del resolvedor: una `NotStarted` más
 *  vieja que eso ya no bloquea ningún veredicto, así que no se gana nada con emparejarla más lejos.
 *  Medido en la proyección de producción (2026-09-24): las 6 fantasma conocidas arrancaron entre 4,3 s
 *  y 486 s (8,1 min) después de su instante de cola. */
const SUSTITUCION_VENTANA_MS = DEFAULT_MAX_RUN_MINUTES * 60_000
/** Estados de una corrida que YA arrancó: solo una de estas puede sustituir a una fila en cola. */
const ARRANCADA: ReadonlySet<string> = new Set(['InProgress', 'Completed', 'Failed'])

/** Las dos proyecciones de corridas que identifican la corrida por su id de instancia: la del intake
 *  por slot (#361) y la de procesos (#362). Los nombres son constantes del código, nunca entrada: por
 *  eso se interpolan en el SQL. */
interface TablaDeCorridas { readonly tabla: 'intake_watch_run' | 'ingestion_run'; readonly llave: 'slot_id' | 'process_id' }
const CORRIDAS_INTAKE: TablaDeCorridas = { tabla: 'intake_watch_run', llave: 'slot_id' }
const CORRIDAS_INGESTION: TablaDeCorridas = { tabla: 'ingestion_run', llave: 'process_id' }

const instanteDe = (s: string): number => Date.parse(/(?:[Zz]|[+-]\d\d:?\d\d)$/.test(s) ? s : `${s}Z`)

export interface FilaDeCorridaProyectada {
  startedAt: string
  status: string
  /** NULL/ausente = fila legada (o motor sin id). */
  instanceId?: string | null
  supersededBy?: string | null
}

/** El emparejamiento PURO de `cerrarSustituidas`: `started_at` de la huérfana → `started_at` de su
 *  sustituta, solo para las que se cierran AHORA (las ya cerradas no aparecen). */
export function emparejarSustituidas(filas: FilaDeCorridaProyectada[], ventanaMs: number = SUSTITUCION_VENTANA_MS): Map<string, string> {
  const conT = filas.map((f) => ({ ...f, t: instanteDe(f.startedAt) })).filter((f) => Number.isFinite(f.t))
  const tomadas = new Set(conT.filter((f) => f.supersededBy != null).map((f) => f.supersededBy as string))
  const huerfanas = conT.filter((f) => f.instanceId == null && f.status === 'NotStarted' && f.supersededBy == null).sort((x, y) => x.t - y.t)
  const candidatas = conT.filter((f) => ARRANCADA.has(f.status) && f.supersededBy == null).sort((x, y) => x.t - y.t)
  const out = new Map<string, string>()
  for (const h of huerfanas) {
    const s = candidatas.find((c) => !tomadas.has(c.startedAt) && c.t > h.t && c.t - h.t <= ventanaMs)
    if (!s) continue
    tomadas.add(s.startedAt)
    out.set(h.startedAt, s.startedAt)
  }
  return out
}

/**
 * Cierra como SUSTITUIDAS las filas legadas (sin `instance_id`) que quedaron `NotStarted` porque la
 * versión anterior identificaba la corrida por su `started_at` y el motor se lo cambió al sacarla de la
 * cola: la corrida sí arrancó, con otra clave, y la fila vieja quedó huérfana para siempre.
 *
 * Criterio (conservador, y por eso cada condición):
 *  1. Solo filas con `instance_id` NULL y `status = 'NotStarted'`: con la identidad por id, una fila
 *     nueva no puede quedar huérfana; solo el legado. Una `NotStarted` con id jamás se toca.
 *  2. La sustituta es una corrida del MISMO slot que ya arrancó (`InProgress`/`Completed`/`Failed`),
 *     cuyo `started_at` es POSTERIOR y a lo más `SUSTITUCION_VENTANA_MS` más tarde.
 *  3. Emparejamiento UNO A UNO en orden de cola: las huérfanas se recorren de la más vieja a la más
 *     nueva y cada una toma la primera sustituta todavía no tomada. Una corrida es UNA corrida: no
 *     puede sustituir a dos filas (medido el 24-09: dos en cola, 15:30:54 y 15:31:09, arrancaron a las
 *     15:36:23 y 15:39:15 — sin el uno a uno, la primera arrancada se comería a las dos).
 *  4. Se llama DESPUÉS de escribir las corridas del tick: una fila legada cuya instancia el motor sigue
 *     listando en el mismo instante ya fue ADOPTADA (recibió su id) y no entra al criterio 1. Y si una
 *     fila se cerrara por error y su instancia reapareciera con ese instante, la adopción la reabre.
 *
 * Nunca borra: marca `superseded_by` y la fila deja de proyectarse. La poda por retención la retira.
 */
function cerrarSustituidas(db: SqlDb, clave: string, { tabla, llave }: TablaDeCorridas = CORRIDAS_INTAKE): number {
  const stmt = db.prepare(`SELECT started_at, status, instance_id, superseded_by FROM ${tabla} WHERE ${llave} = ?`)
  stmt.bind([clave])
  const filas: FilaDeCorridaProyectada[] = []
  while (stmt.step()) {
    const r = stmt.getAsObject() as { started_at: string; status: string; instance_id: string | null; superseded_by: string | null }
    filas.push({ startedAt: String(r.started_at), status: String(r.status), instanceId: r.instance_id, supersededBy: r.superseded_by })
  }
  stmt.free()
  const pares = emparejarSustituidas(filas)
  for (const [huerfana, sustituta] of pares)
    db.run(`UPDATE ${tabla} SET superseded_by = ? WHERE ${llave} = ? AND started_at = ? AND instance_id IS NULL`, [sustituta, clave, huerfana])
  return pares.size
}

/** La colisión inobservada de `upsertCorrida`: dos instancias DISTINTAS con el mismo `started_at` en
 *  el mismo slot. La PK `(slot_id, started_at)` no admite las dos; no se destruye nada, pero tampoco se
 *  calla. Mismo canal que los avisos del plano de escritura (`[store]` en stderr). */
function avisarColision(tabla: string, clave: string, startedAt: string, id: string, otroId: string, efecto: string): void {
  console.warn(
    `[store] ${tabla}: dos instancias con el mismo started_at en '${clave}' (${startedAt}: '${id}' y '${otroId}') — ${efecto}.`,
  )
}

/**
 * Upsert de UNA corrida observada, en la proyección del intake (`clave` = slot, #361) o en la de
 * procesos (`clave` = proceso, #362). Con `instanceId`, la identidad es el id: la corrida que el motor
 * reporta con otro `started_at` actualiza SU fila en vez de nacer de nuevo (la fantasma no puede nacer).
 * Sin `instanceId` (motor sin id), la identidad sigue siendo el instante, como antes.
 */
function upsertCorrida(db: SqlDb, clave: string, r: RunRecord, { tabla, llave }: TablaDeCorridas = CORRIDAS_INTAKE): void {
  const uno = (sql: string, params: (string | null)[]): Record<string, unknown> | null => {
    const st = db.prepare(sql)
    st.bind(params)
    const row = st.step() ? (st.getAsObject() as Record<string, unknown>) : null
    st.free()
    return row
  }
  const ended = r.endedAt ?? null
  const error = r.error ?? null
  const id = r.instanceId?.trim() || null
  if (id == null) {
    db.run(
      `INSERT INTO ${tabla} (${llave}, started_at, ended_at, status, error) VALUES (?,?,?,?,?)
       ON CONFLICT(${llave}, started_at) DO UPDATE SET ended_at=excluded.ended_at, status=excluded.status, error=excluded.error`,
      [clave, r.startedAt, ended, r.status, error],
    )
    return
  }
  const propia = uno(`SELECT started_at FROM ${tabla} WHERE ${llave} = ? AND instance_id = ?`, [clave, id])
  const ocupante = uno(`SELECT started_at, instance_id FROM ${tabla} WHERE ${llave} = ? AND started_at = ?`, [clave, r.startedAt])
  const ocupanteId = ocupante?.['instance_id'] == null ? null : String(ocupante['instance_id'])
  if (propia) {
    let startedAt = r.startedAt
    if (String(propia['started_at']) !== r.startedAt && ocupante) {
      // El instante nuevo ya lo ocupa otra fila. Sin id, es ESTA corrida vista por la versión anterior
      // (su clave era justo ese instante): se absorbe. Con otro id serían dos instancias con el mismo
      // `startTimeUtc` al 1e-7 s —no observado nunca—; no se destruye nada y se conserva el instante previo.
      if (ocupanteId == null) db.run(`DELETE FROM ${tabla} WHERE ${llave} = ? AND started_at = ? AND instance_id IS NULL`, [clave, r.startedAt])
      else {
        startedAt = String(propia['started_at'])
        avisarColision(tabla, clave, r.startedAt, id, ocupanteId, 'la corrida conserva su instante previo')
      }
    }
    db.run(
      `UPDATE ${tabla} SET started_at = ?, ended_at = ?, status = ?, error = ?, superseded_by = NULL WHERE ${llave} = ? AND instance_id = ?`,
      [startedAt, ended, r.status, error, clave, id],
    )
    return
  }
  if (ocupante) {
    // La fila del mismo instante sin id es esta corrida vista antes de guardar ids: se ADOPTA (y si se
    // había cerrado como sustituida, se reabre: el motor acaba de decir que sigue ahí con ese instante).
    if (ocupanteId == null)
      db.run(
        `UPDATE ${tabla} SET instance_id = ?, ended_at = ?, status = ?, error = ?, superseded_by = NULL WHERE ${llave} = ? AND started_at = ?`,
        [id, ended, r.status, error, clave, r.startedAt],
      )
    // Con otro id: mismo caso inobservado de arriba. No se pisa la otra corrida, y esta queda SIN
    // proyectar mientras dure la colisión — por eso se avisa: el síntoma sería una corrida que el motor
    // lista y la proyección no.
    else avisarColision(tabla, clave, r.startedAt, id, ocupanteId, 'la corrida NO se proyecta')
    return
  }
  db.run(`INSERT INTO ${tabla} (${llave}, started_at, ended_at, status, error, instance_id) VALUES (?,?,?,?,?,?)`, [clave, r.startedAt, ended, r.status, error, id])
}

// ── Mapa identidad→claims (issue #159): el trust-base deja de ser un archivo del host ──
// `email` es la PK y va SIEMPRE en minúscula (el resolver busca por `user.toLowerCase()`).
// `claims` viaja como JSON `{claim: string[]}` — el claim es un CONJUNTO (#165) y una tabla anexa
// por valor obligaría a un join en la lectura más caliente del arranque sin comprarnos nada: nadie
// consulta «quién tiene el valor V» desde el store, se consulta la entrada de un email.
// `origin` es lo que hace la reconciliación no-destructiva; sin él, regenerar borra los overrides.
const IDENTITY_CLAIM_DDL = `CREATE TABLE IF NOT EXISTS identity_claim (
  email TEXT PRIMARY KEY,
  claims TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'autoritativa',
  updated_by TEXT,
  updated_at TEXT
);`
// La consulta de la reconciliación y la de la vista de auditoría son la misma: «las de esta procedencia».
const IDENTITY_CLAIM_IDX = `CREATE INDEX IF NOT EXISTS idx_identity_claim_origin ON identity_claim (origin);`

const IDENTITY_ORIGINS: readonly IdentityOrigin[] = ['autoritativa', 'override', 'autoritativa-ambigua']

/**
 * Normaliza los claims de UNA entrada: cada claim a lista de strings no vacías y sin repetidos (es
 * un CONJUNTO), preservando el orden de llegada. Un claim sin nombre o sin ningún valor se descarta
 * —guardarlo produciría un claim vacío que la política leería como «tiene el claim»—, pero una
 * entrada que queda con CERO claims se conserva igual: «se reconcilió y no resolvió» es un estado.
 */
function normalizeClaims(claims: Record<string, string | string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [rawKey, rawVal] of Object.entries(claims ?? {})) {
    const key = rawKey.trim()
    if (!key) continue
    const vals = (Array.isArray(rawVal) ? rawVal : [rawVal]).map((v) => String(v).trim()).filter(Boolean)
    if (!vals.length) continue
    out[key] = [...new Set(vals)]
  }
  return out
}

/** Email de una entrada del mapa, validado y normalizado. Lanza: una clave vacía haría una fila muda. */
function identityKey(email: string): string {
  const e = normEmail(email)
  if (!e) throw new Error('La entrada del mapa de identidad necesita un email.')
  return e
}

export interface GovernanceSeed {
  admins?: string[]
  groups?: GroupSeed[]
  /** Registro de fuentes de la instancia (frente B): fuentes, mapeos tabla→fuente, procesos. */
  sources?: { id: string; label: string; oferta: string; domain?: string; connectedBy?: string }[]
  tableSources?: { tableRef: string; sourceId: string }[]
  processes?: { id: string; label: string; sourceId: string; engine?: EngineRef; logs?: ProcessLogsRef }[]
  processOutputs?: { processId: string; tableRef: string }[]
}

/** Lo que la proyección semilla → store sabe sembrar. `admins` NO entra: su siembra es de arranque. */
export type ReseedSeed = Pick<GovernanceSeed, 'groups' | 'sources' | 'tableSources' | 'processes' | 'processOutputs'>

/**
 * Valida TODA la semilla ANTES de tocar la DB (validate-before-write). En el arranque daba igual —un
 * throw mata el proceso—, pero la MISMA proyección corre en caliente (`reseed`, issue #138·2): una
 * semilla con la fila N inválida no puede dejar escritas las filas 1..N−1. Lanza con el mismo mensaje
 * que lanzaba la validación inline.
 */
function validateSeed(seed: ReseedSeed): void {
  for (const g of seed.groups ?? []) {
    if (!SLUG_RE.test(g.id.trim().toLowerCase())) throw new Error(`governance: id de grupo semilla inválido '${g.id}'.`)
  }
  for (const s of seed.sources ?? []) validateOferta(s.oferta) // duración ISO o `evento`
}

/**
 * La proyección semilla → store: LA MISMA función que corre `open()` al arranque y `reseed()` en
 * caliente. Compartirla es lo que hace imposible que boot y recarga driften (issue #138·2).
 *
 * PRECEDENCIA (#101/#105/#107), heredada sin cambios: el re-sembrado SALTA los ids que una baja
 * in-app dejó tombstoneados, NO pisa las filas gestionadas in-app (`managed_at IS NOT NULL`) y jamás
 * toca `managed_at`; los miembros de grupo entran con `DO NOTHING`. La semilla nunca REMUEVE: el yaml
 * es piso declarativo, no espejo.
 */
function applySeed(db: SqlDb, seed: ReseedSeed): void {
  validateSeed(seed) // TODO validado antes del primer write
  for (const g of seed.groups ?? []) {
    const id = g.id.trim().toLowerCase()
    db.run(`INSERT INTO mira_group (group_id, label, seed) VALUES (?,?,1) ON CONFLICT(group_id) DO UPDATE SET seed=1, label=excluded.label`, [id, g.label])
    for (const m of g.members ?? []) {
      const email = normEmail(m)
      if (!email) continue
      // Salta los que un admin removió en runtime (tombstone): el re-sembrado NO los resucita.
      db.run(
        `INSERT INTO mira_group_member (group_id, email, added_by, added_at)
         SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM mira_group_seed_removed WHERE group_id = ? AND email = ?)
         ON CONFLICT(group_id, email) DO NOTHING`,
        [id, email, 'config:VERGIS_GROUPS', now(), id, email],
      )
    }
  }
  for (const s of seed.sources ?? [])
    db.run(
      `INSERT INTO source (source_id, label, oferta, domain, connected_by)
       SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM source_registry_removed WHERE kind = 'source' AND id = ?)
       ON CONFLICT(source_id) DO UPDATE SET label=excluded.label, oferta=excluded.oferta,
         domain=COALESCE(excluded.domain, source.domain), connected_by=excluded.connected_by
       WHERE source.managed_at IS NULL`,
      [s.id.trim().toLowerCase(), s.label, s.oferta.trim().toUpperCase(), s.domain?.trim().toLowerCase() ?? null, s.connectedBy ?? 'config:VERGIS_SOURCES', s.id.trim().toLowerCase()],
    )
  for (const ts of seed.tableSources ?? [])
    db.run(`INSERT INTO table_source (table_ref, source_id) VALUES (?,?) ON CONFLICT(table_ref) DO UPDATE SET source_id=excluded.source_id`, [ts.tableRef.trim(), ts.sourceId.trim().toLowerCase()])
  for (const p of seed.processes ?? [])
    db.run(
      `INSERT INTO ingestion_process (process_id, label, source_id, engine_workspace, engine_item, engine_job_type, logs_workspace, logs_lakehouse, logs_dir)
       SELECT ?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM source_registry_removed WHERE kind = 'process' AND id = ?)
       ON CONFLICT(process_id) DO UPDATE SET label=excluded.label, source_id=excluded.source_id,
         engine_workspace=COALESCE(excluded.engine_workspace, ingestion_process.engine_workspace),
         engine_item=COALESCE(excluded.engine_item, ingestion_process.engine_item),
         engine_job_type=COALESCE(excluded.engine_job_type, ingestion_process.engine_job_type),
         logs_workspace=COALESCE(excluded.logs_workspace, ingestion_process.logs_workspace),
         logs_lakehouse=COALESCE(excluded.logs_lakehouse, ingestion_process.logs_lakehouse),
         logs_dir=COALESCE(excluded.logs_dir, ingestion_process.logs_dir)
       WHERE ingestion_process.managed_at IS NULL`,
      [p.id.trim().toLowerCase(), p.label, p.sourceId.trim().toLowerCase(), p.engine?.workspaceId ?? null, p.engine?.itemId ?? null, p.engine?.jobType ?? null, ...logsCols(p.logs, p.id), p.id.trim().toLowerCase()],
    )
  for (const po of seed.processOutputs ?? [])
    db.run(`INSERT INTO process_output (process_id, table_ref) VALUES (?,?) ON CONFLICT(process_id, table_ref) DO NOTHING`, [po.processId.trim().toLowerCase(), po.tableRef.trim()])
}

export class SqliteGovernanceStore implements GovernanceStore {
  private constructor(
    private db: SqlDb,
    private file: string | null,
    /** Semilla con la que se abrió: la re-aplica `reopen()` (es idempotente por construcción). */
    private seed: GovernanceSeed = {},
  ) {}

  static async open(
    file: string | null,
    seed: GovernanceSeed = {},
    control: SqliteControlOptions = {},
  ): Promise<SqliteGovernanceStore> {
    const db = await SqliteGovernanceStore.openDb(file, seed, control)
    return new SqliteGovernanceStore(db, file, seed)
  }

  /**
   * Reabre el store DESDE DISCO con otras opciones de plano de control, y recién entonces cambia el
   * handle vivo (validate-before-swap: si la apertura se niega —esquema más nuevo, época posterior— el
   * handle anterior sigue en pie y el llamador decide qué hacer).
   *
   * Es lo que necesita un nodo que **acaba de tomar el control**: su snapshot de standby está rancio
   * por definición (otro nodo escribió el archivo mientras él solo leía), así que seguir volcando desde
   * memoria borraría lo que el otro dejó. También es el camino inverso —soltar el control y volver a
   * modo lectura—, y por eso el modo va en `control`, no en un booleano propio.
   */
  async reopen(control: SqliteControlOptions = {}): Promise<void> {
    const fresh = await SqliteGovernanceStore.openDb(this.file, this.seed, control)
    const previo = this.db
    this.db = fresh
    try {
      previo.close()
    } catch {
      /* cerrar el handle viejo es higiene, no parte del contrato del swap */
    }
  }

  /** Apertura + DDL + semilla: el mismo camino para `open()` y para `reopen()`. */
  private static async openDb(file: string | null, seed: GovernanceSeed, control: SqliteControlOptions): Promise<SqlDb> {
    const db = await openSqliteDb(file, { ...control, schemaVersion: SCHEMA_VERSION })
    ensureAdminTable(db, seed.admins ?? [])
    db.run(GROUP_DDL)
    db.run(MEMBER_DDL)
    db.run(SEED_REMOVED_DDL)
    db.run(PI_GOV_DDL)
    db.run(PI_GRANT_DDL)
    db.run(PI_DEMANDA_DDL)
    db.run(PI_DISPLAY_NAME_DDL)
    db.run(PI_PINNED_FILTER_DDL)
    db.run(SETTING_DDL)
    db.run(SOURCE_DDL)
    ensureColumns(db, 'source', ['domain TEXT'])
    ensureColumns(db, 'source', ['managed_at TEXT'])
    db.run(TABLE_SOURCE_DDL)
    db.run(SOURCE_REMOVED_DDL)
    db.run(PROCESS_DDL)
    ensureColumns(db, 'ingestion_process', ['engine_workspace TEXT', 'engine_item TEXT', 'engine_job_type TEXT'])
    ensureColumns(db, 'ingestion_process', ['logs_workspace TEXT', 'logs_lakehouse TEXT', 'logs_dir TEXT'])
    ensureColumns(db, 'ingestion_process', ['managed_at TEXT', 'paused_at TEXT', 'paused_by TEXT'])
    db.run(PROCESS_OUTPUT_DDL)
    db.run(MIRANDA_SESSION_DDL)
    db.run(MIRANDA_MESSAGE_DDL)
    db.run(MIRANDA_ARTIFACT_DDL)
    db.run(MIRANDA_SEQ_DDL)
    db.run(INTAKE_UPLOAD_DDL)
    // Migración idempotente de las columnas de desenlace (#162): una db anterior a #161 ya tiene la
    // tabla creada, así que el CREATE de arriba no la toca — el ALTER las agrega sin pérdida (SQLite
    // rellena con NULL, que ES el estado «pendiente»).
    ensureColumns(db, 'intake_upload', INTAKE_UPLOAD_DESENLACE_COLS)
    ensureColumns(db, 'intake_upload', INTAKE_UPLOAD_CODIGO_COLS)
    ensureColumns(db, 'intake_upload', INTAKE_UPLOAD_ESTADO_COLS)
    ensureColumns(db, 'intake_upload', INTAKE_UPLOAD_ACTO_COLS)
    db.run(INTAKE_UPLOAD_IDX_ACTO)
    db.run(INTAKE_INTENTO_DDL)
    db.run(INTAKE_INTENTO_IDX)
    db.run(INTAKE_UPLOAD_IDX_SHA)
    db.run(INTAKE_UPLOAD_IDX_TS)
    db.run(INTAKE_UPLOAD_IDX_DESENLACE)
    db.run(INTAKE_REVERT_DDL)
    db.run(INTAKE_REVERT_IDX)
    db.run(INTAKE_BACKFILL_DDL)
    db.run(INGESTION_RUN_DDL)
    // #362 · identidad por id de instancia, como intake_watch_run: aditivo, compatible con un rollback.
    ensureColumns(db, 'ingestion_run', INGESTION_RUN_COLS)
    db.run(INGESTION_RUN_IDX_INSTANCE)
    db.run(INGESTION_PROCESS_STATE_DDL)
    db.run(INTAKE_WATCH_STATE_DDL)
    ensureColumns(db, 'intake_watch_state', INTAKE_WATCH_STATE_COLS)
    db.run(INTAKE_WATCH_LANDING_DDL)
    db.run(INTAKE_WATCH_RUN_DDL)
    // Identidad por id de instancia (corrida fantasma): aditivo, compatible con un rollback.
    ensureColumns(db, 'intake_watch_run', INTAKE_WATCH_RUN_COLS)
    db.run(INTAKE_WATCH_RUN_IDX_INSTANCE)
    db.run(IDENTITY_CLAIM_DDL)
    db.run(IDENTITY_CLAIM_IDX)
    // #107 fase 2: ledger append-only de publicaciones de jobs. Sus ops viven en `job-publication.ts`
    // (puras sobre SqlDb, patrón admin-roles); acá solo nace la tabla, en el mismo db de gobierno.
    ensureJobPublicationTable(db)
    // Identidades de servicio (diseño 022 §3.1): tablas propias y aditivas; sus ops viven en
    // `service-identity.ts` (puras sobre SqlDb, el mismo patrón que el ledger de arriba).
    ensureServiceIdentityTables(db)
    // «Ejecutar ahora» (A1, diseño 463 del lab): registro de pedidos y reserva por item del motor. Tabla
    // nueva + índice nuevo, aditivos: el anillo anterior abre este archivo sin mirarlas (no sube SCHEMA_VERSION).
    ensureProcesoEjecucionTables(db)
    // Semilla de la secuencia de códigos PI (idempotente: OR IGNORE no re-siembra si ya existe).
    db.run(`INSERT OR IGNORE INTO miranda_seq (id, next_code) VALUES (1, ?)`, [MIRANDA_SEQ_SEED])
    applySeed(db, seed)
    // Un handle de LECTURA (el de un nodo en standby) no vuelca: pedírselo sería que el propio store
    // avise «volcado ignorado» por un camino que sabemos que no escribe. El DDL vive en su memoria.
    if ((control.mode ?? 'write') === 'write') persistSqliteDb(db, file)
    return db
  }

  private persist(): void {
    persistSqliteDb(this.db, this.file)
  }

  /**
   * Estado del plano de escritura de este store: versión de esquema soportada y la del archivo, época
   * del plano de control, y si el handle quedó degradado por haber detectado otro escritor. Es la
   * fuente de la que un reporte de salud o el contrato operativo derivan su condición — acá se expone,
   * no se decide qué hace el server con ella.
   */
  controlStatus(): SqliteControlStatus | undefined {
    return sqliteControlStatus(this.db)
  }

  /**
   * Re-corre la proyección semilla → store EN CALIENTE (issue #138·2): exactamente la misma función
   * que `open()` ejecuta al arranque, con las mismas guardas (`managed_at`, tombstones, `DO NOTHING`
   * de miembros). Idempotente — cambia el CUÁNDO llega la siembra, no el QUÉ siembra.
   *
   * Validate-before-write: una semilla inválida lanza SIN haber escrito una sola fila, para que una
   * recarga rechazada jamás deje el store a medio sembrar.
   */
  async reseed(seed: ReseedSeed): Promise<void> {
    applySeed(this.db, seed)
    this.persist()
  }

  // ── AdminStore (rol admin de plataforma) ──
  async isAdmin(email: string | undefined): Promise<boolean> {
    return adminIsAdmin(this.db, email)
  }
  async list(): Promise<AdminEntry[]> {
    return adminList(this.db)
  }
  async add(email: string, addedBy?: string): Promise<boolean> {
    const added = adminAdd(this.db, email, addedBy)
    if (added) this.persist()
    return added
  }
  async remove(email: string): Promise<void> {
    adminRemove(this.db, email)
    this.persist()
  }

  // ── GroupStore (grupos gestionados por Mira) ──
  async listGroups(): Promise<MiraGroup[]> {
    return selectAll(this.db, `SELECT group_id, label, seed FROM mira_group ORDER BY label ASC`).map((r) => ({
      id: String(r['group_id']),
      label: String(r['label']),
      seed: Boolean(r['seed']),
    }))
  }
  async createGroup(id: string, label: string): Promise<void> {
    const gid = id.trim().toLowerCase()
    if (!SLUG_RE.test(gid)) throw new Error(`Id de grupo inválido '${id}' (esperado [a-z][a-z0-9_-]*).`)
    if (!label.trim()) throw new Error('El grupo necesita un nombre.')
    if (this.groupExists(gid)) throw new GovernanceConflict(`Ya existe un grupo '${gid}'.`)
    this.db.run(`INSERT INTO mira_group (group_id, label, seed) VALUES (?,?,0)`, [gid, label.trim()])
    this.persist()
  }
  async deleteGroup(id: string): Promise<void> {
    const gid = id.trim().toLowerCase()
    this.db.run(`DELETE FROM mira_group_member WHERE group_id = ?`, [gid])
    // Limpiar los grants del grupo: si no, quedan latentes y un grupo recreado con el mismo id
    // haría que sus nuevos miembros hereden silenciosamente los accesos del grupo anterior.
    this.db.run(`DELETE FROM pi_grant WHERE principal_type = 'group' AND principal = ?`, [gid])
    // Limpia los tombstones: un grupo recreado (por semilla o a mano) parte de cero, sin exclusiones viejas.
    this.db.run(`DELETE FROM mira_group_seed_removed WHERE group_id = ?`, [gid])
    this.db.run(`DELETE FROM mira_group WHERE group_id = ?`, [gid])
    this.persist()
  }
  async listMembers(groupId: string): Promise<GroupMember[]> {
    const gid = groupId.trim().toLowerCase()
    const stmt = this.db.prepare(`SELECT email, added_by, added_at FROM mira_group_member WHERE group_id = ? ORDER BY email ASC`)
    stmt.bind([gid])
    const out: GroupMember[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject() as { email: string; added_by?: string; added_at?: string }
      out.push({ email: String(r.email), addedBy: r.added_by ?? undefined, addedAt: r.added_at ?? undefined })
    }
    stmt.free()
    return out
  }
  async isMember(groupId: string, email: string | undefined): Promise<boolean> {
    const e = normEmail(email)
    if (!e) return false
    const stmt = this.db.prepare(`SELECT 1 FROM mira_group_member WHERE group_id = ? AND email = ?`)
    stmt.bind([groupId.trim().toLowerCase(), e])
    const found = stmt.step()
    stmt.free()
    return found
  }
  async addMember(groupId: string, email: string, addedBy?: string): Promise<boolean> {
    const gid = groupId.trim().toLowerCase()
    if (!this.groupExists(gid)) throw new Error(`No existe el grupo '${groupId}'.`)
    const e = normEmail(email)
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error(`Correo inválido: '${email}'.`)
    if (await this.isMember(gid, e)) return false
    this.db.run(`INSERT INTO mira_group_member (group_id, email, added_by, added_at) VALUES (?,?,?,?)`, [gid, e, normEmail(addedBy) || null, now()])
    // Readmitir limpia el tombstone: si vuelve a estar en la config semilla, el re-sembrado ya no lo salta.
    this.db.run(`DELETE FROM mira_group_seed_removed WHERE group_id = ? AND email = ?`, [gid, e])
    this.persist()
    return true
  }
  async removeMember(groupId: string, email: string): Promise<void> {
    const gid = groupId.trim().toLowerCase()
    const e = normEmail(email)
    this.db.run(`DELETE FROM mira_group_member WHERE group_id = ? AND email = ?`, [gid, e])
    // Tombstone: el re-sembrado en `open()` NO debe resucitar a un miembro semilla removido a mano.
    this.db.run(`INSERT INTO mira_group_seed_removed (group_id, email) VALUES (?,?) ON CONFLICT(group_id, email) DO NOTHING`, [gid, e])
    this.persist()
  }
  async groupsOf(email: string | undefined): Promise<string[]> {
    const e = normEmail(email)
    if (!e) return []
    const stmt = this.db.prepare(`SELECT group_id FROM mira_group_member WHERE email = ? ORDER BY group_id ASC`)
    stmt.bind([e])
    const out: string[] = []
    while (stmt.step()) out.push(String((stmt.getAsObject() as { group_id: string }).group_id))
    stmt.free()
    return out
  }

  private groupExists(gid: string): boolean {
    const stmt = this.db.prepare(`SELECT 1 FROM mira_group WHERE group_id = ?`)
    stmt.bind([gid])
    const found = stmt.step()
    stmt.free()
    return found
  }

  // ── PiGovStore (gobierno de cada PI: visibilidad + ACL + demanda) ──
  async bootstrapPi(piCode: string, ownerEmail: string, defaultCollaboratorGroups: string[] = []): Promise<void> {
    const pi = piCode.trim()
    if (!pi) throw new Error('bootstrapPi: pi_code vacío.')
    if (await this.getPiGovernance(pi)) return // idempotente
    const owner = normEmail(ownerEmail)
    // OR IGNORE: idempotente aún si dos requests concurrentes pasan el check-then-act de arriba
    // (el INSERT del segundo no viola la PK ni rompe la idempotencia prometida).
    this.db.run(`INSERT OR IGNORE INTO pi_governance (pi_code, visibility, created_by, created_at) VALUES (?,?,?,?)`, [pi, 'privado', owner || null, now()])
    if (owner) this.writeGrant(pi, 'user', owner, 'owner', 'bootstrap')
    for (const g of defaultCollaboratorGroups) {
      const gid = g.trim().toLowerCase()
      if (gid) this.writeGrant(pi, 'group', gid, 'collaborator', 'bootstrap')
    }
    this.persist()
  }

  async getPiGovernance(piCode: string): Promise<PiGovernance | null> {
    const stmt = this.db.prepare(`SELECT pi_code, visibility, created_by, created_at FROM pi_governance WHERE pi_code = ?`)
    stmt.bind([piCode.trim()])
    if (!stmt.step()) {
      stmt.free()
      return null
    }
    const r = stmt.getAsObject() as { pi_code: string; visibility: string; created_by?: string; created_at?: string }
    stmt.free()
    return { piCode: String(r.pi_code), visibility: r.visibility as PiVisibility, createdBy: r.created_by ?? undefined, createdAt: r.created_at ?? undefined }
  }

  async setVisibility(piCode: string, visibility: PiVisibility): Promise<void> {
    if (visibility !== 'publico' && visibility !== 'privado') throw new Error(`Visibilidad inválida: '${visibility}'.`)
    this.db.run(`UPDATE pi_governance SET visibility = ? WHERE pi_code = ?`, [visibility, piCode.trim()])
    this.persist()
  }

  async listGrants(piCode: string): Promise<PiGrant[]> {
    const stmt = this.db.prepare(`SELECT principal_type, principal, role, granted_by, granted_at FROM pi_grant WHERE pi_code = ? ORDER BY role DESC, principal ASC`)
    stmt.bind([piCode.trim()])
    const out: PiGrant[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject() as { principal_type: string; principal: string; role: string; granted_by?: string; granted_at?: string }
      out.push({ principalType: r.principal_type as PrincipalType, principal: String(r.principal), role: r.role as PiRole, grantedBy: r.granted_by ?? undefined, grantedAt: r.granted_at ?? undefined })
    }
    stmt.free()
    return out
  }

  private writeGrant(piCode: string, principalType: PrincipalType, principal: string, role: PiRole, grantedBy?: string): void {
    this.db.run(
      `INSERT INTO pi_grant (pi_code, principal_type, principal, role, granted_by, granted_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(pi_code, principal_type, principal) DO UPDATE SET role=excluded.role, granted_by=excluded.granted_by, granted_at=excluded.granted_at`,
      [piCode.trim(), principalType, principal, role, normEmail(grantedBy) || grantedBy || null, now()],
    )
  }

  async setGrant(piCode: string, principalType: PrincipalType, principal: string, role: PiRole, grantedBy?: string): Promise<void> {
    if (principalType !== 'user' && principalType !== 'group') throw new Error(`principal_type inválido: '${principalType}'.`)
    if (role !== 'owner' && role !== 'collaborator' && role !== 'viewer') throw new Error(`rol inválido: '${role}'.`)
    const p = principalType === 'user' ? normEmail(principal) : principal.trim().toLowerCase()
    if (!p) throw new Error('Principal vacío.')
    if (principalType === 'user' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p)) throw new Error(`Correo inválido: '${principal}'.`)
    // Grant a grupo inexistente = grant inerte y, combinado con la recreación de un grupo con el mismo
    // id, herencia silenciosa de accesos. Fail-loud.
    if (principalType === 'group' && !this.groupExists(p)) throw new Error(`No existe el grupo '${principal}'.`)
    // Anti-lockout, por la otra puerta: degradar al último dueño a un rol menor lo dejaría sin
    // dueño (mismo caso que `removeGrant` ya impide). Solo aplica si el nuevo rol NO es owner.
    if (role !== 'owner') {
      const grants = await this.listGrants(piCode)
      const current = grants.find((g) => g.principalType === principalType && g.principal === p)
      if (current?.role === 'owner' && grants.filter((g) => g.role === 'owner').length <= 1) {
        throw new GovernanceConflict('No se puede degradar al último dueño del PI.')
      }
    }
    this.writeGrant(piCode, principalType, p, role, grantedBy)
    this.persist()
  }

  async removeGrant(piCode: string, principalType: PrincipalType, principal: string): Promise<void> {
    const p = principalType === 'user' ? normEmail(principal) : principal.trim().toLowerCase()
    // Anti-lockout: no quitar al último dueño de un PI.
    const grants = await this.listGrants(piCode)
    const target = grants.find((g) => g.principalType === principalType && g.principal === p)
    if (target?.role === 'owner' && grants.filter((g) => g.role === 'owner').length <= 1) {
      throw new GovernanceConflict('No se puede quitar al último dueño del PI.')
    }
    this.db.run(`DELETE FROM pi_grant WHERE pi_code = ? AND principal_type = ? AND principal = ?`, [piCode.trim(), principalType, p])
    this.persist()
  }

  async roleFor(piCode: string, email: string | undefined): Promise<PiRole | null> {
    const gov = await this.getPiGovernance(piCode)
    if (!gov) return null // PI no bootstrapeado → default-deny (solo admins lo gestionan, override en el server)
    const grants = await this.listGrants(piCode)
    const groups = await this.groupsOf(email)
    return effectiveRole({ visibility: gov.visibility, grants, email, groups })
  }

  async getDemanda(piCode: string): Promise<PiDemanda | null> {
    const stmt = this.db.prepare(`SELECT pi_code, max_age, updated_by, updated_at FROM pi_demanda WHERE pi_code = ?`)
    stmt.bind([piCode.trim()])
    if (!stmt.step()) {
      stmt.free()
      return null
    }
    const r = stmt.getAsObject() as { pi_code: string; max_age: string; updated_by?: string; updated_at?: string }
    stmt.free()
    return { piCode: String(r.pi_code), maxAge: String(r.max_age), updatedBy: r.updated_by ?? undefined, updatedAt: r.updated_at ?? undefined }
  }

  async setDemanda(piCode: string, maxAge: string, updatedBy?: string): Promise<void> {
    const age = maxAge.trim().toUpperCase()
    // Validar con el MISMO parser que consume la demanda (`durationToSeconds`), no un regex propio:
    // el regex aceptaba 'PT' (que luego revienta durationToSeconds) y 'P0D', y rechazaba 'P1W1D'.
    // El `> 0` cubre tanto el throw como un resultado no positivo (P0D, NaN).
    let seconds: number
    try {
      seconds = durationToSeconds(age)
    } catch {
      throw new Error(`Demanda inválida: '${maxAge}' (use duración ISO-8601, p.ej. PT1H, P1D, P1W).`)
    }
    if (!(seconds > 0)) {
      throw new Error(`Demanda inválida: '${maxAge}' debe ser una duración mayor a cero (p.ej. PT1H, P1D, P1W).`)
    }
    this.db.run(
      `INSERT INTO pi_demanda (pi_code, max_age, updated_by, updated_at) VALUES (?,?,?,?)
       ON CONFLICT(pi_code) DO UPDATE SET max_age=excluded.max_age, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
      [piCode.trim(), age, normEmail(updatedBy) || null, now()],
    )
    this.persist()
  }

  async getDisplayName(piCode: string): Promise<PiDisplayName | null> {
    const stmt = this.db.prepare(`SELECT pi_code, display_name, updated_by, updated_at FROM pi_display_name WHERE pi_code = ?`)
    stmt.bind([piCode.trim()])
    if (!stmt.step()) {
      stmt.free()
      return null
    }
    const r = stmt.getAsObject() as { pi_code: string; display_name: string; updated_by?: string; updated_at?: string }
    stmt.free()
    return {
      piCode: String(r.pi_code),
      displayName: String(r.display_name),
      updatedBy: r.updated_by ?? undefined,
      updatedAt: r.updated_at ?? undefined,
    }
  }

  async setDisplayName(piCode: string, displayName: string | null, updatedBy?: string): Promise<void> {
    const code = piCode.trim()
    // `null` restaura el del spec BORRANDO la fila, no guardando el nombre del YAML: guardarlo
    // congelaría el nombre de hoy y una edición posterior del spec no se vería nunca más.
    if (displayName === null) {
      this.db.run(`DELETE FROM pi_display_name WHERE pi_code = ?`, [code])
      this.persist()
      return
    }
    const name = displayName.trim()
    if (!name) throw new Error('El nombre visible no puede quedar vacío. Para volver al del spec, use «restaurar».')
    if (name.length > PI_DISPLAY_NAME_MAX) {
      throw new Error(`El nombre visible no puede pasar de ${PI_DISPLAY_NAME_MAX} caracteres (recibió ${name.length}).`)
    }
    this.db.run(
      `INSERT INTO pi_display_name (pi_code, display_name, updated_by, updated_at) VALUES (?,?,?,?)
       ON CONFLICT(pi_code) DO UPDATE SET display_name=excluded.display_name, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
      [code, name, normEmail(updatedBy) || null, now()],
    )
    this.persist()
  }

  async listDisplayNames(): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    const stmt = this.db.prepare(`SELECT pi_code, display_name FROM pi_display_name`)
    while (stmt.step()) {
      const r = stmt.getAsObject() as { pi_code: string; display_name: string }
      out[String(r.pi_code)] = String(r.display_name)
    }
    stmt.free()
    return out
  }

  async getPinnedFilters(piCode: string): Promise<string[]> {
    const out: string[] = []
    const stmt = this.db.prepare(`SELECT filter_ref FROM pi_pinned_filter WHERE pi_code = ? ORDER BY position, filter_ref`)
    stmt.bind([piCode.trim()])
    while (stmt.step()) out.push(String((stmt.getAsObject() as { filter_ref: string }).filter_ref))
    stmt.free()
    return out
  }

  async setPinnedFilters(piCode: string, refs: string[], updatedBy?: string): Promise<void> {
    const code = piCode.trim()
    const clean = refs.map((r) => String(r).trim())
    if (clean.length > PI_PINNED_FILTERS_MAX) {
      throw new Error(`Ya hay ${PI_PINNED_FILTERS_MAX} filtros fijados; quita uno para fijar otro.`)
    }
    for (const r of clean) {
      if (!PIN_REF_RE.test(r)) throw new Error(`Referencia de filtro inválida: '${r}' (se espera flt:<id>).`)
    }
    if (new Set(clean).size !== clean.length) throw new Error('Un filtro no puede fijarse dos veces.')
    // Reemplazo completo dentro de una transacción: o queda la lista nueva entera, o la anterior.
    this.db.run('BEGIN')
    try {
      this.db.run(`DELETE FROM pi_pinned_filter WHERE pi_code = ?`, [code])
      const by = normEmail(updatedBy) || null
      const at = now()
      clean.forEach((r, i) => {
        this.db.run(`INSERT INTO pi_pinned_filter (pi_code, filter_ref, position, updated_by, updated_at) VALUES (?,?,?,?,?)`, [code, r, i, by, at])
      })
      this.db.run('COMMIT')
    } catch (e) {
      this.db.run('ROLLBACK')
      throw e
    }
    this.persist()
  }

  async listPinnedFilters(): Promise<Record<string, string[]>> {
    const out: Record<string, string[]> = {}
    const stmt = this.db.prepare(`SELECT pi_code, filter_ref FROM pi_pinned_filter ORDER BY pi_code, position, filter_ref`)
    while (stmt.step()) {
      const r = stmt.getAsObject() as { pi_code: string; filter_ref: string }
      ;(out[String(r.pi_code)] ??= []).push(String(r.filter_ref))
    }
    stmt.free()
    return out
  }

  // ── SourceRegistryStore (oferta + mapeos, frente B) ──
  async upsertSource(id: string, label: string, oferta: string, opts: { domain?: string; connectedBy?: string; managed?: boolean } = {}): Promise<void> {
    const sid = id.trim().toLowerCase()
    if (!SLUG_RE.test(sid)) throw new Error(`Id de fuente inválido '${id}'.`)
    validateOferta(oferta) // valida la oferta (duración ISO o `evento` para fuentes event-driven)
    // COALESCE en domain: un upsert sin domain no borra el tag ya registrado.
    // `managed_at`: se sella en la escritura in-app y NUNCA se limpia acá (la semilla no llama con managed).
    this.db.run(
      `INSERT INTO source (source_id, label, oferta, domain, connected_by, managed_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(source_id) DO UPDATE SET label=excluded.label, oferta=excluded.oferta,
         domain=COALESCE(excluded.domain, source.domain), connected_by=excluded.connected_by,
         managed_at=COALESCE(excluded.managed_at, source.managed_at)`,
      [sid, label.trim() || sid, oferta.trim().toUpperCase(), opts.domain?.trim().toLowerCase() || null, normEmail(opts.connectedBy) || null, opts.managed ? now() : null],
    )
    // Alta in-app de un id tombstoneado: revoca el tombstone (la fila vuelve a ser semillable/gestionable).
    if (opts.managed) this.db.run(`DELETE FROM source_registry_removed WHERE kind = 'source' AND id = ?`, [sid])
    this.persist()
  }
  async listSources(): Promise<SourceRow[]> {
    return selectAll(this.db, `SELECT source_id, label, oferta, domain, connected_by, managed_at FROM source ORDER BY source_id ASC`).map((r) => ({
      id: String(r['source_id']),
      label: String(r['label']),
      oferta: String(r['oferta']),
      domain: r['domain'] == null ? undefined : String(r['domain']),
      connectedBy: r['connected_by'] == null ? undefined : String(r['connected_by']),
      managed: r['managed_at'] != null,
    }))
  }
  async deleteSource(id: string): Promise<void> {
    const sid = id.trim().toLowerCase()
    this.db.run(`DELETE FROM source WHERE source_id = ?`, [sid])
    // Tombstone: el re-sembrado de `open()` NO resucita una fuente que un admin dio de baja in-app.
    this.db.run(`INSERT OR IGNORE INTO source_registry_removed (kind, id) VALUES ('source', ?)`, [sid])
    this.persist()
  }
  async setTableSource(tableRef: string, sourceId: string): Promise<void> {
    this.db.run(
      `INSERT INTO table_source (table_ref, source_id) VALUES (?,?) ON CONFLICT(table_ref) DO UPDATE SET source_id=excluded.source_id`,
      [tableRef.trim(), sourceId.trim().toLowerCase()],
    )
    this.persist()
  }
  async deleteTableSource(tableRef: string): Promise<void> {
    this.db.run(`DELETE FROM table_source WHERE table_ref = ?`, [tableRef.trim()])
    this.persist()
  }
  async listTableSources(): Promise<{ tableRef: string; sourceId: string }[]> {
    return selectAll(this.db, `SELECT table_ref, source_id FROM table_source ORDER BY table_ref ASC`).map((r) => ({
      tableRef: String(r['table_ref']),
      sourceId: String(r['source_id']),
    }))
  }
  async ofertasForTables(tableRefs: string[]): Promise<string[]> {
    const out: string[] = []
    for (const t of tableRefs) {
      const stmt = this.db.prepare(`SELECT s.oferta FROM table_source ts JOIN source s ON s.source_id = ts.source_id WHERE ts.table_ref = ?`)
      stmt.bind([t.trim()])
      if (stmt.step()) out.push(String((stmt.getAsObject() as { oferta: string }).oferta))
      stmt.free()
    }
    return out
  }
  async upsertProcess(id: string, label: string, sourceId: string, engine?: EngineRef, logs?: ProcessLogsRef, opts: { managed?: boolean } = {}): Promise<void> {
    const pid = id.trim().toLowerCase()
    if (!SLUG_RE.test(pid)) throw new Error(`Id de proceso inválido '${id}'.`)
    if (engine && (!engine.workspaceId?.trim() || !engine.itemId?.trim())) {
      throw new Error(`engine_ref del proceso '${id}' requiere workspaceId e itemId.`)
    }
    // COALESCE: un upsert sin engine (o sin logs) NO borra el ref ya registrado. `paused_at`/`paused_by`
    // NO participan del upsert: editar un proceso pausado no lo des-pausa.
    this.db.run(
      `INSERT INTO ingestion_process (process_id, label, source_id, engine_workspace, engine_item, engine_job_type, logs_workspace, logs_lakehouse, logs_dir, managed_at) VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(process_id) DO UPDATE SET label=excluded.label, source_id=excluded.source_id,
         managed_at=COALESCE(excluded.managed_at, ingestion_process.managed_at),
         engine_workspace=COALESCE(excluded.engine_workspace, ingestion_process.engine_workspace),
         engine_item=COALESCE(excluded.engine_item, ingestion_process.engine_item),
         engine_job_type=COALESCE(excluded.engine_job_type, ingestion_process.engine_job_type),
         logs_workspace=COALESCE(excluded.logs_workspace, ingestion_process.logs_workspace),
         logs_lakehouse=COALESCE(excluded.logs_lakehouse, ingestion_process.logs_lakehouse),
         logs_dir=COALESCE(excluded.logs_dir, ingestion_process.logs_dir)`,
      [pid, label.trim() || pid, sourceId.trim().toLowerCase(), engine?.workspaceId?.trim() ?? null, engine?.itemId?.trim() ?? null, engine?.jobType?.trim() || (engine ? 'Pipeline' : null), ...logsCols(logs, id), opts.managed ? now() : null],
    )
    if (opts.managed) this.db.run(`DELETE FROM source_registry_removed WHERE kind = 'process' AND id = ?`, [pid])
    this.persist()
  }
  async listProcesses(): Promise<ProcessRow[]> {
    return selectAll(this.db, `SELECT process_id, label, source_id, engine_workspace, engine_item, engine_job_type, logs_workspace, logs_lakehouse, logs_dir, managed_at, paused_at, paused_by FROM ingestion_process ORDER BY process_id ASC`).map((r) => {
      const row: ProcessRow = { id: String(r['process_id']), label: String(r['label']), sourceId: String(r['source_id']) }
      if (r['engine_workspace'] != null && r['engine_item'] != null) {
        row.engine = {
          workspaceId: String(r['engine_workspace']),
          itemId: String(r['engine_item']),
          jobType: r['engine_job_type'] != null ? String(r['engine_job_type']) : 'Pipeline',
        }
      }
      if (r['logs_lakehouse'] != null) {
        // Los defaults (workspace del engine, dir de convención) los resuelve el consumidor, no el store.
        const logsRef: ProcessLogsRef = { lakehouseId: String(r['logs_lakehouse']) }
        if (r['logs_workspace'] != null) logsRef.workspaceId = String(r['logs_workspace'])
        if (r['logs_dir'] != null) logsRef.dir = String(r['logs_dir'])
        row.logs = logsRef
      }
      if (r['managed_at'] != null) row.managed = true
      if (r['paused_at'] != null) {
        row.pausedAt = String(r['paused_at'])
        if (r['paused_by'] != null) row.pausedBy = String(r['paused_by'])
      }
      return row
    })
  }
  async deleteProcess(id: string): Promise<void> {
    const pid = id.trim().toLowerCase()
    this.db.run(`DELETE FROM process_output WHERE process_id = ?`, [pid])
    this.db.run(`DELETE FROM ingestion_process WHERE process_id = ?`, [pid])
    this.db.run(`INSERT OR IGNORE INTO source_registry_removed (kind, id) VALUES ('process', ?)`, [pid])
    this.persist()
  }
  /** Pausa/reanuda un proceso (#107). La VERDAD de la pausa vive acá; el motor la refleja (D5). */
  async setProcessPaused(processId: string, paused: boolean, by?: string): Promise<void> {
    const pid = processId.trim().toLowerCase()
    const stmt = this.db.prepare(`SELECT 1 FROM ingestion_process WHERE process_id = ?`)
    stmt.bind([pid])
    const existe = stmt.step()
    stmt.free()
    if (!existe) throw new Error(`Proceso desconocido: '${processId}'.`)
    this.db.run(`UPDATE ingestion_process SET paused_at = ?, paused_by = ? WHERE process_id = ?`, [
      paused ? now() : null,
      paused ? normEmail(by) || null : null,
      pid,
    ])
    this.persist()
  }
  async setProcessOutput(processId: string, tableRef: string): Promise<void> {
    this.db.run(`INSERT INTO process_output (process_id, table_ref) VALUES (?,?) ON CONFLICT(process_id, table_ref) DO NOTHING`, [processId.trim().toLowerCase(), tableRef.trim()])
    this.persist()
  }
  async removeProcessOutput(processId: string, tableRef: string): Promise<void> {
    this.db.run(`DELETE FROM process_output WHERE process_id = ? AND table_ref = ?`, [processId.trim().toLowerCase(), tableRef.trim()])
    this.persist()
  }
  async listProcessOutputs(): Promise<{ processId: string; tableRef: string }[]> {
    return selectAll(this.db, `SELECT process_id, table_ref FROM process_output ORDER BY process_id ASC`).map((r) => ({
      processId: String(r['process_id']),
      tableRef: String(r['table_ref']),
    }))
  }

  // ── PlatformSettingStore ──
  async getSetting(key: string): Promise<string | null> {
    const stmt = this.db.prepare(`SELECT svalue FROM platform_setting WHERE skey = ?`)
    stmt.bind([key])
    const v = stmt.step() ? String((stmt.getAsObject() as { svalue: string }).svalue) : null
    stmt.free()
    return v
  }
  async setSetting(key: string, value: string, updatedBy?: string): Promise<void> {
    this.db.run(
      `INSERT INTO platform_setting (skey, svalue, updated_by, updated_at) VALUES (?,?,?,?)
       ON CONFLICT(skey) DO UPDATE SET svalue=excluded.svalue, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
      [key, value, normEmail(updatedBy) || null, now()],
    )
    this.persist()
  }

  // ── MirandaStore (sesiones del agente que autora specs, cluster 077) ──
  private mirandaSessionRow(r: Record<string, unknown>): MirandaSession {
    return {
      id: String(r['id']),
      title: String(r['title']),
      state: String(r['state']) as MirandaSessionState,
      createdBy: r['created_by'] == null ? undefined : String(r['created_by']),
      piCode: r['pi_code'] == null ? undefined : String(r['pi_code']),
      createdAt: r['created_at'] == null ? undefined : String(r['created_at']),
      updatedAt: r['updated_at'] == null ? undefined : String(r['updated_at']),
    }
  }

  async createSession(id: string, title: string, createdBy?: string): Promise<MirandaSession> {
    const sid = id.trim()
    if (!sid) throw new Error('createSession: id vacío.')
    if (await this.getMirandaSession(sid)) throw new GovernanceConflict(`Ya existe una sesión de Miranda '${sid}'.`)
    const ts = now()
    this.db.run(`INSERT INTO miranda_session (id, title, state, created_by, pi_code, created_at, updated_at) VALUES (?,?,?,?,NULL,?,?)`, [
      sid,
      title.trim() || 'Sesión sin título',
      'explorando',
      normEmail(createdBy) || null,
      ts,
      ts,
    ])
    this.persist()
    return { id: sid, title: title.trim() || 'Sesión sin título', state: 'explorando', createdBy: normEmail(createdBy) || undefined, createdAt: ts, updatedAt: ts }
  }

  async getMirandaSession(id: string): Promise<MirandaSession | null> {
    const stmt = this.db.prepare(`SELECT id, title, state, created_by, pi_code, created_at, updated_at FROM miranda_session WHERE id = ?`)
    stmt.bind([id.trim()])
    if (!stmt.step()) {
      stmt.free()
      return null
    }
    const r = stmt.getAsObject()
    stmt.free()
    return this.mirandaSessionRow(r)
  }

  async listMirandaSessions(createdBy?: string): Promise<MirandaSession[]> {
    const by = normEmail(createdBy)
    const rows = by
      ? (() => {
          const stmt = this.db.prepare(`SELECT id, title, state, created_by, pi_code, created_at, updated_at FROM miranda_session WHERE created_by = ? ORDER BY updated_at DESC`)
          stmt.bind([by])
          const out: Record<string, unknown>[] = []
          while (stmt.step()) out.push(stmt.getAsObject())
          stmt.free()
          return out
        })()
      : selectAll(this.db, `SELECT id, title, state, created_by, pi_code, created_at, updated_at FROM miranda_session ORDER BY updated_at DESC`)
    return rows.map((r) => this.mirandaSessionRow(r))
  }

  async setMirandaState(id: string, state: MirandaSessionState): Promise<void> {
    if (!isMirandaState(state)) throw new Error(`Estado de Miranda inválido: '${state}'.`)
    const s = await this.getMirandaSession(id)
    if (!s) throw new Error(`No existe la sesión de Miranda '${id}'.`)
    if (s.state === state) return // no-op (self-loop trivial)
    if (!canTransition(s.state, state)) {
      throw new GovernanceConflict(`Transición ilegal de sesión Miranda: ${s.state} → ${state}.`)
    }
    this.db.run(`UPDATE miranda_session SET state = ?, updated_at = ? WHERE id = ?`, [state, now(), id.trim()])
    this.persist()
  }

  async setMirandaTitle(id: string, title: string): Promise<void> {
    this.db.run(`UPDATE miranda_session SET title = ?, updated_at = ? WHERE id = ?`, [title.trim() || 'Sesión sin título', now(), id.trim()])
    this.persist()
  }

  async setMirandaPiCode(id: string, piCode: string): Promise<void> {
    this.db.run(`UPDATE miranda_session SET pi_code = ?, updated_at = ? WHERE id = ?`, [piCode.trim(), now(), id.trim()])
    this.persist()
  }

  async appendMirandaMessage(sessionId: string, role: MirandaMessageRole, content: string, tokens = 0): Promise<number> {
    const sid = sessionId.trim()
    const seq = this.nextSeq(`SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM miranda_message WHERE session_id = ?`, sid)
    this.db.run(`INSERT INTO miranda_message (session_id, seq, role, content, tokens, created_at) VALUES (?,?,?,?,?,?)`, [sid, seq, role, content, Math.max(0, Math.trunc(tokens)), now()])
    this.db.run(`UPDATE miranda_session SET updated_at = ? WHERE id = ?`, [now(), sid])
    this.persist()
    return seq
  }

  async listMirandaMessages(sessionId: string): Promise<MirandaMessage[]> {
    const stmt = this.db.prepare(`SELECT seq, role, content, tokens, created_at FROM miranda_message WHERE session_id = ? ORDER BY seq ASC`)
    stmt.bind([sessionId.trim()])
    const out: MirandaMessage[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject()
      out.push({ seq: Number(r['seq']), role: String(r['role']) as MirandaMessageRole, content: String(r['content']), tokens: Number(r['tokens'] ?? 0), createdAt: r['created_at'] == null ? undefined : String(r['created_at']) })
    }
    stmt.free()
    return out
  }

  async mirandaSessionTokens(sessionId: string): Promise<number> {
    const stmt = this.db.prepare(`SELECT COALESCE(SUM(tokens), 0) AS n FROM miranda_message WHERE session_id = ?`)
    stmt.bind([sessionId.trim()])
    stmt.step()
    const n = Number((stmt.getAsObject() as { n: number }).n ?? 0)
    stmt.free()
    return n
  }

  async appendMirandaArtifact(sessionId: string, kind: MirandaArtifactKind, content: string): Promise<number> {
    const sid = sessionId.trim()
    const stmt = this.db.prepare(`SELECT COALESCE(MAX(version), 0) + 1 AS n FROM miranda_artifact WHERE session_id = ? AND kind = ?`)
    stmt.bind([sid, kind])
    stmt.step()
    const version = Number((stmt.getAsObject() as { n: number }).n)
    stmt.free()
    this.db.run(`INSERT INTO miranda_artifact (session_id, kind, version, content, created_at) VALUES (?,?,?,?,?)`, [sid, kind, version, content, now()])
    this.db.run(`UPDATE miranda_session SET updated_at = ? WHERE id = ?`, [now(), sid])
    this.persist()
    return version
  }

  async latestMirandaArtifact(sessionId: string, kind: MirandaArtifactKind): Promise<MirandaArtifact | null> {
    const stmt = this.db.prepare(`SELECT kind, version, content, created_at FROM miranda_artifact WHERE session_id = ? AND kind = ? ORDER BY version DESC LIMIT 1`)
    stmt.bind([sessionId.trim(), kind])
    if (!stmt.step()) {
      stmt.free()
      return null
    }
    const r = stmt.getAsObject()
    stmt.free()
    return { kind: String(r['kind']) as MirandaArtifactKind, version: Number(r['version']), content: String(r['content']), createdAt: r['created_at'] == null ? undefined : String(r['created_at']) }
  }

  async listMirandaArtifacts(sessionId: string, kind?: MirandaArtifactKind): Promise<MirandaArtifact[]> {
    const stmt = kind
      ? this.db.prepare(`SELECT kind, version, content, created_at FROM miranda_artifact WHERE session_id = ? AND kind = ? ORDER BY kind ASC, version ASC`)
      : this.db.prepare(`SELECT kind, version, content, created_at FROM miranda_artifact WHERE session_id = ? ORDER BY kind ASC, version ASC`)
    stmt.bind(kind ? [sessionId.trim(), kind] : [sessionId.trim()])
    const out: MirandaArtifact[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject()
      out.push({ kind: String(r['kind']) as MirandaArtifactKind, version: Number(r['version']), content: String(r['content']), createdAt: r['created_at'] == null ? undefined : String(r['created_at']) })
    }
    stmt.free()
    return out
  }

  async nextMirandaPiCode(): Promise<number> {
    const stmt = this.db.prepare(`SELECT next_code FROM miranda_seq WHERE id = 1`)
    stmt.step()
    const assigned = Number((stmt.getAsObject() as { next_code: number }).next_code)
    stmt.free()
    this.db.run(`UPDATE miranda_seq SET next_code = next_code + 1 WHERE id = 1`)
    this.persist()
    return assigned
  }

  // ── IntakeUploadStore (registro de cargas + dedup por contenido, issue #62) ──
  private intakeUploadRow(r: Record<string, unknown>): IntakeUploadRow {
    const row: IntakeUploadRow = {
      id: Number(r['id']),
      slotId: String(r['slot_id']),
      filename: String(r['filename']),
      sha256: String(r['sha256']),
      bytes: Number(r['bytes']),
      uploadedAt: String(r['uploaded_at']),
      ok: Number(r['ok']) !== 0,
      triggered: Number(r['triggered']) !== 0,
      origen: normalizarOrigen(String(r['origen'])),
    }
    if (r['uploaded_by'] != null) row.uploadedBy = String(r['uploaded_by'])
    if (r['error'] != null) row.error = String(r['error'])
    if (r['dup_of'] != null) row.dupOfId = Number(r['dup_of'])
    // El desenlace se lee tal cual está en la fila: solo el resolver lo escribe, y un valor que no
    // pertenezca al enum sería un dato corrupto — mentir sobre él sería peor que mostrarlo.
    if (r['desenlace'] != null) row.desenlace = String(r['desenlace']) as CargaDesenlace
    if (r['desenlace_motivo'] != null) row.desenlaceMotivo = String(r['desenlace_motivo'])
    if (r['desenlace_run_started_at'] != null) row.desenlaceRunStartedAt = String(r['desenlace_run_started_at'])
    if (r['desenlace_at'] != null) row.desenlaceAt = String(r['desenlace_at'])
    if (r['desenlace_codigo'] != null) row.desenlaceCodigo = String(r['desenlace_codigo'])
    if (r['desenlace_params'] != null) {
      // JSON que escribió este mismo store; si no parsea es un dato corrupto: se omite (los datos del
      // caso son complemento de la guía — la guía muestra «dato no informado» antes que romper la fila).
      try {
        const p = JSON.parse(String(r['desenlace_params'])) as unknown
        if (p && typeof p === 'object' && !Array.isArray(p)) row.desenlaceParams = p as DesenlaceParams
      } catch { /* omitido a propósito: ver arriba */ }
    }
    // NULL ≠ 0: NULL = el valor lo escribió la versión anterior (< 0.35.0), que no conoce la columna.
    if (r['desenlace_final'] != null) row.desenlaceFinal = Number(r['desenlace_final']) !== 0
    if (r['evaluado_hasta'] != null) row.evaluadoHasta = String(r['evaluado_hasta'])
    if (r['operador_avisado_at'] != null) row.operadorAvisadoAt = String(r['operador_avisado_at'])
    if (r['acto_at'] != null) row.actoAt = String(r['acto_at'])
    if (r['acto_ref'] != null) row.actoRef = String(r['acto_ref'])
    return row
  }

  private static readonly INTAKE_COLS = `id, slot_id, filename, sha256, bytes, uploaded_by, uploaded_at, ok, error, triggered, origen, dup_of, desenlace, desenlace_motivo, desenlace_run_started_at, desenlace_at, desenlace_codigo, desenlace_params, desenlace_final, evaluado_hasta, operador_avisado_at, acto_at, acto_ref`

  async recordUpload(row: Omit<IntakeUploadRow, 'id'>): Promise<number> {
    if (!INTAKE_ORIGENES.includes(row.origen)) throw new Error(`intake_upload: origen desconocido ${JSON.stringify(row.origen)} (se admiten: ${INTAKE_ORIGENES.join(', ')})`)
    this.db.run(
      `INSERT INTO intake_upload (slot_id, filename, sha256, bytes, uploaded_by, uploaded_at, ok, error, triggered, origen, dup_of, acto_ref)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        row.slotId.trim(),
        row.filename,
        row.sha256.trim().toLowerCase(),
        Math.max(0, Math.trunc(row.bytes)),
        row.uploadedBy ?? null,
        row.uploadedAt || now(),
        row.ok ? 1 : 0,
        row.error ?? null,
        row.triggered ? 1 : 0,
        row.origen,
        row.dupOfId ?? null,
        row.actoRef ?? null,
      ],
    )
    const stmt = this.db.prepare(`SELECT MAX(id) AS n FROM intake_upload`)
    stmt.step()
    const id = Number((stmt.getAsObject() as { n: number }).n)
    stmt.free()
    this.persist()
    return id
  }

  async findUploadBySha(slotId: string, sha256: string): Promise<IntakeUploadRow | null> {
    // La ORIGINAL = la más antigua ok=1 con ese contenido: es la que el aviso cita («idéntico a X»).
    const stmt = this.db.prepare(
      `SELECT ${SqliteGovernanceStore.INTAKE_COLS} FROM intake_upload
       WHERE slot_id = ? AND sha256 = ? AND ok = 1 ORDER BY uploaded_at ASC, id ASC LIMIT 1`,
    )
    stmt.bind([slotId.trim(), sha256.trim().toLowerCase()])
    if (!stmt.step()) {
      stmt.free()
      return null
    }
    const r = stmt.getAsObject()
    stmt.free()
    return this.intakeUploadRow(r)
  }

  async findUploadsByActo(actoRef: string): Promise<IntakeUploadRow[]> {
    const stmt = this.db.prepare(`SELECT ${SqliteGovernanceStore.INTAKE_COLS} FROM intake_upload WHERE acto_ref = ? ORDER BY id ASC`)
    stmt.bind([actoRef])
    const out: IntakeUploadRow[] = []
    while (stmt.step()) out.push(this.intakeUploadRow(stmt.getAsObject()))
    stmt.free()
    return out
  }

  async marcarDisparadas(ids: number[]): Promise<void> {
    const limpios = ids.filter((x) => Number.isInteger(x) && x > 0)
    if (!limpios.length) return
    this.db.run(`UPDATE intake_upload SET triggered = 1 WHERE id IN (${limpios.map(() => '?').join(',')})`, limpios)
    this.persist()
  }

  async findLatestUploadBySha(slotId: string, sha256: string): Promise<IntakeUploadRow | null> {
    const stmt = this.db.prepare(
      `SELECT ${SqliteGovernanceStore.INTAKE_COLS} FROM intake_upload
       WHERE slot_id = ? AND sha256 = ? AND ok = 1 ORDER BY uploaded_at DESC, id DESC LIMIT 1`,
    )
    stmt.bind([slotId.trim(), sha256.trim().toLowerCase()])
    if (!stmt.step()) {
      stmt.free()
      return null
    }
    const r = stmt.getAsObject()
    stmt.free()
    return this.intakeUploadRow(r)
  }

  async findAcceptedUploadByFilename(filename: string): Promise<IntakeUploadRow | null> {
    const stmt = this.db.prepare(
      `SELECT ${SqliteGovernanceStore.INTAKE_COLS} FROM intake_upload
       WHERE filename = ? AND ok = 1 AND origen <> 'retro' ORDER BY uploaded_at DESC, id DESC LIMIT 1`,
    )
    stmt.bind([String(filename ?? '')])
    if (!stmt.step()) {
      stmt.free()
      return null
    }
    const r = stmt.getAsObject()
    stmt.free()
    return this.intakeUploadRow(r)
  }

  async listUploads(slotId: string, limit: number): Promise<IntakeUploadRow[]> {
    const stmt = this.db.prepare(
      `SELECT ${SqliteGovernanceStore.INTAKE_COLS} FROM intake_upload
       WHERE slot_id = ? ORDER BY uploaded_at DESC, id DESC LIMIT ?`,
    )
    stmt.bind([slotId.trim(), Math.max(0, Math.trunc(limit))])
    const out: IntakeUploadRow[] = []
    while (stmt.step()) out.push(this.intakeUploadRow(stmt.getAsObject()))
    stmt.free()
    return out
  }

  async intakeBackfillDone(slotId: string): Promise<boolean> {
    const stmt = this.db.prepare(`SELECT 1 FROM intake_backfill WHERE slot_id = ?`)
    stmt.bind([slotId.trim()])
    const found = stmt.step()
    stmt.free()
    return found
  }

  async markIntakeBackfillDone(slotId: string, files: number, errores: number): Promise<void> {
    this.db.run(
      `INSERT INTO intake_backfill (slot_id, done_at, files, errores) VALUES (?,?,?,?)
       ON CONFLICT(slot_id) DO UPDATE SET done_at=excluded.done_at, files=excluded.files, errores=excluded.errores`,
      [slotId.trim(), now(), Math.max(0, Math.trunc(files)), Math.max(0, Math.trunc(errores))],
    )
    this.persist()
  }

  // ── IntakeDesenlaceStore (el estado de cada carga: #162, y el que avanza: #269·D1) ──
  async listUploadsNoFinales(slotId: string, limit = 500): Promise<IntakeUploadRow[]> {
    const stmt = this.db.prepare(
      `SELECT ${SqliteGovernanceStore.INTAKE_COLS} FROM intake_upload
       WHERE slot_id = ? AND ok = 1 AND origen <> 'retro' AND COALESCE(desenlace_final, 0) = 0
       ORDER BY uploaded_at ASC, id ASC LIMIT ?`,
    )
    stmt.bind([slotId.trim(), Math.max(0, Math.trunc(limit))])
    const out: IntakeUploadRow[] = []
    while (stmt.step()) out.push(this.intakeUploadRow(stmt.getAsObject()))
    stmt.free()
    return out
  }

  async avanzarEstado(id: number, d: CargaEstadoInput): Promise<void> {
    const stmt = this.db.prepare(
      `SELECT desenlace, desenlace_motivo, desenlace_run_started_at, desenlace_at, desenlace_codigo, desenlace_params, desenlace_final FROM intake_upload WHERE id = ?`,
    )
    stmt.bind([id])
    const existe = stmt.step()
    const previo = existe ? (stmt.getAsObject() as Record<string, unknown>) : null
    stmt.free()
    if (!existe || !previo) throw new Error(`No existe la carga ${id} en el registro.`)
    const valorPrevio = previo['desenlace'] == null ? null : String(previo['desenlace'])
    const eraFinal = previo['desenlace_final'] != null && Number(previo['desenlace_final']) !== 0
    const at = d.at || now()
    // Lectura + escritura sin transacción: el db es de un solo proceso y el único escritor de estas
    // columnas es el resolvedor del lazo (serializado bajo su guard anti-solape) y el acto «Deshacer».
    if (d.final && d.estado == null) throw new Error(`La carga ${id}: un estado final necesita valor.`)
    if (eraFinal) {
      if (valorPrevio === d.estado) return // repetir el mismo estado final no es un cambio
      if (!(valorPrevio === 'procesada' && d.estado === 'deshecha'))
        throw new GovernanceConflict(`La carga ${id} ya está en el estado final '${String(valorPrevio)}'; un estado final no cambia.`)
    }
    const insertar = (i: { runStartedAt?: string | null; resultado: string; motivo?: string | null; codigo?: string | null; params?: DesenlaceParams | null; observadoAt: string; origen: string }): void => {
      this.db.run(
        `INSERT OR IGNORE INTO intake_intento (upload_id, run_started_at, resultado, motivo, codigo, params, observado_at, origen) VALUES (?,?,?,?,?,?,?,?)`,
        [id, i.runStartedAt ?? null, i.resultado, i.motivo ?? null, i.codigo ?? null, i.params && Object.keys(i.params).length ? JSON.stringify(i.params) : null, i.observadoAt, i.origen],
      )
    }
    // El valor que escribió la versión anterior no se pisa en silencio: la PRIMERA vez que cambia se
    // guarda como intento `registro-v1` (el diseño lo exige para poder restaurar por id). Se reconoce
    // por `desenlace_final` NULL: esta versión SIEMPRE escribe 0 o 1, la anterior no conoce la columna.
    if (valorPrevio != null && valorPrevio !== d.estado && previo['desenlace_final'] == null) {
      const ya = this.db.prepare(`SELECT 1 FROM intake_intento WHERE upload_id = ? AND origen = 'registro-v1' LIMIT 1`)
      ya.bind([id])
      const hay = ya.step()
      ya.free()
      if (!hay) {
        let params: DesenlaceParams | null = null
        try {
          params = previo['desenlace_params'] != null ? (JSON.parse(String(previo['desenlace_params'])) as DesenlaceParams) : null
        } catch { /* un JSON corrupto no impide guardar el resto del valor anterior */ }
        insertar({
          runStartedAt: previo['desenlace_run_started_at'] == null ? null : String(previo['desenlace_run_started_at']),
          resultado: valorPrevio,
          motivo: previo['desenlace_motivo'] == null ? null : String(previo['desenlace_motivo']),
          codigo: previo['desenlace_codigo'] == null ? null : String(previo['desenlace_codigo']),
          params,
          observadoAt: previo['desenlace_at'] == null ? at : String(previo['desenlace_at']),
          origen: 'registro-v1',
        })
      }
    }
    for (const i of d.intentos ?? []) insertar({ ...i, observadoAt: i.observadoAt ?? at, origen: 'declaracion' })
    this.db.run(
      `UPDATE intake_upload SET desenlace = ?, desenlace_motivo = ?, desenlace_run_started_at = ?, desenlace_at = ?, desenlace_codigo = ?, desenlace_params = ?, desenlace_final = ?, evaluado_hasta = COALESCE(?, evaluado_hasta), acto_at = ? WHERE id = ?`,
      [
        d.estado,
        d.motivo ?? null,
        d.runStartedAt ?? null,
        at,
        d.codigo ?? null,
        d.params && Object.keys(d.params).length ? JSON.stringify(d.params) : null,
        d.final ? 1 : 0,
        d.evaluadoHasta ?? null,
        d.actoAt ?? null,
        id,
      ],
    )
    this.persist()
  }

  /** Solo el cursor y los intentos, sin cambiar el estado (#269·D1): la vuelta que no vio nada nuevo
   *  que cambie el estado igual deja registrado lo que vio y hasta dónde miró. */
  async registrarEvaluacion(id: number, evaluadoHasta: string | undefined, intentos: IntakeIntentoInput[] = []): Promise<void> {
    const at = now()
    for (const i of intentos)
      this.db.run(
        `INSERT OR IGNORE INTO intake_intento (upload_id, run_started_at, resultado, motivo, codigo, params, observado_at, origen) VALUES (?,?,?,?,?,?,?,'declaracion')`,
        [id, i.runStartedAt ?? null, i.resultado, i.motivo ?? null, i.codigo ?? null, i.params && Object.keys(i.params).length ? JSON.stringify(i.params) : null, i.observadoAt ?? at],
      )
    if (evaluadoHasta) this.db.run(`UPDATE intake_upload SET evaluado_hasta = ? WHERE id = ? AND COALESCE(desenlace_final, 0) = 0`, [evaluadoHasta, id])
    this.persist()
  }

  async listIntentos(uploadId: number): Promise<IntakeIntentoRow[]> {
    const out: IntakeIntentoRow[] = []
    for (const r of selectAll(this.db, `SELECT id, upload_id, run_started_at, resultado, motivo, codigo, params, observado_at, origen FROM intake_intento WHERE upload_id = ${Math.trunc(Number(uploadId)) || 0} ORDER BY id ASC`)) {
      const row: IntakeIntentoRow = {
        id: Number(r['id']),
        uploadId: Number(r['upload_id']),
        resultado: String(r['resultado']) as CargaDesenlace,
        observadoAt: String(r['observado_at']),
        origen: String(r['origen']) === 'registro-v1' ? 'registro-v1' : 'declaracion',
      }
      if (r['run_started_at'] != null) row.runStartedAt = String(r['run_started_at'])
      if (r['motivo'] != null) row.motivo = String(r['motivo'])
      if (r['codigo'] != null) row.codigo = String(r['codigo'])
      if (r['params'] != null) {
        try {
          const p = JSON.parse(String(r['params'])) as unknown
          if (p && typeof p === 'object' && !Array.isArray(p)) row.params = p as DesenlaceParams
        } catch { /* dato corrupto: se omite, igual que en la fila de la carga */ }
      }
      out.push(row)
    }
    return out
  }

  async listIntentosDeSlot(slotId: string, desdeIso: string): Promise<(IntakeIntentoRow & { filename: string })[]> {
    const stmt = this.db.prepare(
      `SELECT i.id, i.upload_id, i.run_started_at, i.resultado, i.motivo, i.codigo, i.observado_at, i.origen, u.filename
       FROM intake_intento i JOIN intake_upload u ON u.id = i.upload_id
       WHERE u.slot_id = ? AND i.origen = 'declaracion' AND i.run_started_at IS NOT NULL AND i.run_started_at >= ?
       ORDER BY i.run_started_at DESC, i.id ASC`,
    )
    stmt.bind([slotId.trim(), desdeIso])
    const out: (IntakeIntentoRow & { filename: string })[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject() as Record<string, unknown>
      const row: IntakeIntentoRow & { filename: string } = {
        id: Number(r['id']),
        uploadId: Number(r['upload_id']),
        runStartedAt: String(r['run_started_at']),
        resultado: String(r['resultado']) as CargaDesenlace,
        observadoAt: String(r['observado_at']),
        origen: 'declaracion',
        filename: String(r['filename']),
      }
      if (r['motivo'] != null) row.motivo = String(r['motivo'])
      if (r['codigo'] != null) row.codigo = String(r['codigo'])
      out.push(row)
    }
    stmt.free()
    return out
  }

  async marcarOperadorAvisado(id: number, at?: string): Promise<void> {
    this.db.run(`UPDATE intake_upload SET operador_avisado_at = ? WHERE id = ?`, [at || now(), id])
    this.persist()
  }

  // ── IntakeGuiaStatsStore (códigos de desenlace por slot, issue #346) ──
  async contarDesenlaceCodigos(slotId: string, desdeIso: string): Promise<DesenlaceCodigoConteo[]> {
    const stmt = this.db.prepare(
      `SELECT desenlace_codigo AS codigo, COUNT(*) AS n FROM intake_upload
       WHERE slot_id = ? AND origen <> 'retro' AND desenlace IN ('fallida','saltada') AND uploaded_at >= ?
       GROUP BY desenlace_codigo ORDER BY n DESC, desenlace_codigo ASC`,
    )
    stmt.bind([slotId.trim(), desdeIso])
    const out: DesenlaceCodigoConteo[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject() as { codigo?: string | null; n: number }
      out.push({ codigo: r.codigo == null ? null : String(r.codigo), n: Number(r.n) })
    }
    stmt.free()
    return out
  }

  // ── IntakeRevertStore (registro de reversiones, issue #63) ──
  async recordRevert(row: Omit<IntakeRevertRow, 'id'>): Promise<number> {
    this.db.run(
      `INSERT INTO intake_revert (slot_id, upload_id, filename, by_user, at, resumen, landing_retirado)
       VALUES (?,?,?,?,?,?,?)`,
      [
        row.slotId.trim(),
        row.uploadId ?? null,
        row.filename,
        row.byUser,
        row.at || now(),
        JSON.stringify(row.resumen ?? []),
        row.landingRetirado ? 1 : 0,
      ],
    )
    const stmt = this.db.prepare(`SELECT MAX(id) AS n FROM intake_revert`)
    stmt.step()
    const id = Number((stmt.getAsObject() as { n: number }).n)
    stmt.free()
    this.persist()
    return id
  }

  async listReverts(slotId: string, limit: number): Promise<IntakeRevertRow[]> {
    const stmt = this.db.prepare(
      `SELECT id, slot_id, upload_id, filename, by_user, at, resumen, landing_retirado FROM intake_revert
       WHERE slot_id = ? ORDER BY at DESC, id DESC LIMIT ?`,
    )
    stmt.bind([slotId.trim(), Math.max(0, Math.trunc(limit))])
    const out: IntakeRevertRow[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject()
      // Un `resumen` ilegible no puede tumbar la consulta: la fila vale igual por su quién/cuándo.
      let resumen: ClaveAccion[] = []
      try { resumen = JSON.parse(String(r['resumen'])) as ClaveAccion[] } catch { resumen = [] }
      const row: IntakeRevertRow = {
        id: Number(r['id']),
        slotId: String(r['slot_id']),
        filename: String(r['filename']),
        byUser: String(r['by_user']),
        at: String(r['at']),
        resumen: Array.isArray(resumen) ? resumen : [],
        landingRetirado: Number(r['landing_retirado']) !== 0,
      }
      if (r['upload_id'] != null) row.uploadId = Number(r['upload_id'])
      out.push(row)
    }
    stmt.free()
    return out
  }

  // ── JobPublicationStore (ledger de publicaciones de jobs, #107 fase 2) ──
  // Las ops son las puras de `job-publication.ts` sobre ESTE db; acá se les agrega lo único que no
  // pueden saber: cuándo volcar el archivo. Las lecturas no persisten (no escriben).
  // ── Identidades de servicio (diseño 022 §3.1) ──
  // Los invariantes viven en `service-identity.ts`; acá solo se persiste lo que pasó por ellos.
  async listServiceIdentities(): Promise<ServiceIdentity[]> {
    return listServiceIdentities(this.db)
  }
  async listServiceTokens(identityId?: string): Promise<ServiceToken[]> {
    return listServiceTokens(this.db, identityId)
  }
  async upsertServiceIdentity(input: ServiceIdentityInput, by: string): Promise<ServiceIdentity> {
    const out = upsertServiceIdentity(this.db, input, by)
    this.persist()
    return out
  }
  async revokeServiceIdentity(id: string, by: string): Promise<boolean> {
    const changed = revokeServiceIdentity(this.db, id, by)
    if (changed) this.persist()
    return changed
  }
  async issueServiceToken(opts: { identityId: string; by: string; instancia: string; tarea?: string; vence?: string }): Promise<IssuedToken> {
    const out = issueServiceToken(this.db, opts)
    this.persist()
    return out
  }
  async revokeServiceToken(tokenId: string, by: string): Promise<boolean> {
    const changed = revokeServiceToken(this.db, tokenId, by)
    if (changed) this.persist()
    return changed
  }
  async listServiceRenewals(identityId?: string): Promise<ServiceRenewal[]> {
    return listServiceRenewals(this.db, identityId)
  }
  /** Renovación con credencial (carga por correo, P1). Persiste también el reuso: la revocación de la
   *  cadena tiene que sobrevivir a un reinicio. */
  async renewServiceToken(opts: { credencial: string; instancia: string }): Promise<RenewalResult> {
    const out = renewServiceToken(this.db, opts)
    if (out.ok || out.motivo === 'reusada') this.persist()
    return out
  }

  async recordPublication(row: PublicationInput): Promise<number> {
    const id = recordPublication(this.db, row)
    this.persist()
    return id
  }

  async lastOkPublication(sel: { processId: string } | { workspaceId: string; itemId: string }): Promise<PublicationRow | null> {
    return lastOkPublication(this.db, sel)
  }

  async listPublications(opts: { processId?: string; limit?: number } = {}): Promise<PublicationRow[]> {
    return listPublications(this.db, opts)
  }

  async pendingUnknownPublications(opts: { processId?: string } = {}): Promise<PublicationRow[]> {
    return pendingUnknownPublications(this.db, opts)
  }

  async resolveUnknownPublication(
    id: number,
    resolution: { outcome: Exclude<PublishOutcome, 'desconocida'>; detail?: string; itemId?: string; byUser?: string; at?: string },
  ): Promise<number> {
    const nuevo = resolveUnknownPublication(this.db, id, resolution)
    this.persist()
    return nuevo
  }

  // ── ProcesoEjecucionStore («Ejecutar ahora», A1): funciones puras de `ejecutar-ahora.ts` + persist ──
  async crearPedidoEjecucion(p: Parameters<typeof crearPedido>[1]): Promise<number> {
    const id = crearPedido(this.db, p)
    this.persist()
    return id
  }
  async pedidoEjecucion(id: number): Promise<PedidoEjecucionRow | null> {
    return leerPedido(this.db, id)
  }
  async tomarReservaEjecucion(engine: Pick<EngineRef, 'workspaceId' | 'itemId'>, pedidoId: number, venceAt: string, tomadaAt?: string): Promise<boolean> {
    const ok = tomarReserva(this.db, engine, pedidoId, venceAt, tomadaAt)
    if (ok) this.persist()
    return ok
  }
  async reservaEjecucion(engine: Pick<EngineRef, 'workspaceId' | 'itemId'>): Promise<ReservaEjecucionRow | null> {
    return leerReserva(this.db, engine)
  }
  async liberarReservaEjecucion(engine: Pick<EngineRef, 'workspaceId' | 'itemId'>, pedidoId: number): Promise<void> {
    liberarReserva(this.db, engine, pedidoId)
    this.persist()
  }
  async marcarDisparoEjecucion(pedidoId: number, instanceId: string | undefined, at?: string): Promise<void> {
    marcarDisparo(this.db, pedidoId, instanceId, at)
    this.persist()
  }
  async cerrarPedidoEjecucion(pedidoId: number, resultado: ResultadoEjecucion, opts: { motivo?: string; finAt?: string; at?: string } = {}): Promise<boolean> {
    const cerrado = cerrarPedido(this.db, pedidoId, resultado, opts)
    if (cerrado) this.persist()
    return cerrado
  }
  async pedidosEjecucionAbiertos(): Promise<PedidoEjecucionRow[]> {
    return pedidosAbiertos(this.db)
  }
  async pedidosEjecucionDeProceso(processId: string, limit?: number): Promise<PedidoEjecucionRow[]> {
    return pedidosDeProceso(this.db, processId, limit)
  }
  async pedidoEjecucionDeInstancia(instanceId: string): Promise<PedidoEjecucionRow | null> {
    return pedidoDeInstancia(this.db, instanceId)
  }
  async ultimoPedidoEjecucionTerminado(processId: string, excluirId?: number): Promise<PedidoEjecucionRow | null> {
    return ultimoPedidoTerminado(this.db, processId, excluirId)
  }
  async ultimoPedidoEjecucionDisparado(processId: string): Promise<PedidoEjecucionRow | null> {
    return ultimoPedidoDisparado(this.db, processId)
  }

  // ── IngestionRunStore (proyección de corridas + schedule observado, issue #105) ──
  /** Poda las corridas del proceso a las `INGESTION_RUN_RETENTION` más nuevas. `started_at` es único
   *  por proceso (es parte de la PK), así que el corte por el N-ésimo no puede llevarse empates. */
  private pruneRuns(processId: string): void {
    const stmt = this.db.prepare(
      `SELECT started_at FROM ingestion_run WHERE process_id = ? ORDER BY started_at DESC LIMIT 1 OFFSET ?`,
    )
    stmt.bind([processId, INGESTION_RUN_RETENTION - 1])
    const cutoff = stmt.step() ? String((stmt.getAsObject() as { started_at: string }).started_at) : null
    stmt.free()
    if (cutoff != null) this.db.run(`DELETE FROM ingestion_run WHERE process_id = ? AND started_at < ?`, [processId, cutoff])
  }

  async recordObservations(obs: ProcessObservation[]): Promise<void> {
    if (!obs.length) return
    for (const o of obs) {
      const pid = o.processId.trim()
      if (!pid) continue
      if (o.error != null) {
        // Falló: SOLO se marca el error. Runs y schedule proyectados quedan intactos — la proyección
        // sirve lo último conocido, nunca fabrica un vacío por un motor que no respondió.
        this.db.run(
          `INSERT INTO ingestion_process_state (process_id, schedule_seconds, observed_at, last_error, last_error_at)
           VALUES (?, NULL, NULL, ?, ?)
           ON CONFLICT(process_id) DO UPDATE SET last_error=excluded.last_error, last_error_at=excluded.last_error_at`,
          [pid, o.error, o.observedAt],
        )
        continue
      }
      let escritas = 0
      for (const r of o.runs ?? []) {
        if (!r.startedAt) continue // sin clave posible: el motor no siempre entrega startTimeUtc
        upsertCorrida(this.db, pid, r, CORRIDAS_INGESTION)
        escritas++
      }
      if (escritas) {
        // DESPUÉS del upsert (criterio 4 de `cerrarSustituidas`): lo que el motor sigue listando ya se adoptó.
        cerrarSustituidas(this.db, pid, CORRIDAS_INGESTION)
        this.pruneRuns(pid)
      }
      this.db.run(
        `INSERT INTO ingestion_process_state (process_id, schedule_seconds, observed_at, last_error, last_error_at)
         VALUES (?,?,?,NULL,NULL)
         ON CONFLICT(process_id) DO UPDATE SET schedule_seconds=excluded.schedule_seconds,
           observed_at=excluded.observed_at, last_error=NULL, last_error_at=NULL`,
        [pid, o.scheduleSeconds ?? null, o.observedAt],
      )
    }
    // UN persist por lote: el store vuelca el ARCHIVO COMPLETO en cada persist (sqlite.ts) — persistir
    // por proceso multiplicaría el costo de la vuelta del lazo por la cantidad de procesos.
    this.persist()
  }

  async listRunSnapshots(opts?: { runsPerProcess?: number }): Promise<IngestionRunSnapshot[]> {
    const top = Math.max(0, Math.trunc(opts?.runsPerProcess ?? 10))
    const state = new Map<string, { scheduleSeconds: number | null; observedAt: string | null; lastError: string | null; lastErrorAt: string | null }>()
    for (const r of selectAll(this.db, `SELECT process_id, schedule_seconds, observed_at, last_error, last_error_at FROM ingestion_process_state`)) {
      state.set(String(r['process_id']), {
        scheduleSeconds: r['schedule_seconds'] == null ? null : Number(r['schedule_seconds']),
        observedAt: r['observed_at'] == null ? null : String(r['observed_at']),
        lastError: r['last_error'] == null ? null : String(r['last_error']),
        lastErrorAt: r['last_error_at'] == null ? null : String(r['last_error_at']),
      })
    }
    // Fail-safe: un proceso con corridas pero sin fila de estado no debería existir; si existe, sale
    // como proyección fría en vez de desaparecer del listado.
    const ids = new Set(state.keys())
    for (const r of selectAll(this.db, `SELECT DISTINCT process_id FROM ingestion_run`)) ids.add(String(r['process_id']))
    const out: IngestionRunSnapshot[] = []
    for (const pid of [...ids].sort()) {
      const runs: RunRecord[] = []
      if (top > 0) {
        const stmt = this.db.prepare(
          `SELECT started_at, ended_at, status, error, instance_id FROM ingestion_run WHERE process_id = ? AND superseded_by IS NULL ORDER BY started_at DESC LIMIT ?`,
        )
        stmt.bind([pid, top])
        while (stmt.step()) {
          const r = stmt.getAsObject() as { started_at: string; ended_at?: string | null; status: string; error?: string | null; instance_id?: string | null }
          const run: RunRecord = { startedAt: String(r.started_at), status: String(r.status) as RunStatus }
          if (r.ended_at != null) run.endedAt = String(r.ended_at)
          if (r.error != null) run.error = String(r.error)
          if (r.instance_id != null) run.instanceId = String(r.instance_id)
          runs.push(run)
        }
        stmt.free()
      }
      const s = state.get(pid)
      out.push({
        processId: pid,
        runs,
        scheduleSeconds: s?.scheduleSeconds ?? null,
        observedAt: s?.observedAt ?? null,
        lastError: s?.lastError ?? null,
        lastErrorAt: s?.lastErrorAt ?? null,
      })
    }
    return out
  }

  // ── IntakeWatchStore (proyección de la vigilancia del intake por slot, issue #161) ──
  /** Poda las corridas del slot a las `INTAKE_WATCH_RUN_RETENTION` más nuevas. Calca `pruneRuns`:
   *  `started_at` es único por slot (parte de la PK), así que el corte no se lleva empates. */
  private pruneSlotRuns(slotId: string): void {
    const stmt = this.db.prepare(
      `SELECT started_at FROM intake_watch_run WHERE slot_id = ? ORDER BY started_at DESC LIMIT 1 OFFSET ?`,
    )
    stmt.bind([slotId, INTAKE_WATCH_RUN_RETENTION - 1])
    const cutoff = stmt.step() ? String((stmt.getAsObject() as { started_at: string }).started_at) : null
    stmt.free()
    if (cutoff != null) this.db.run(`DELETE FROM intake_watch_run WHERE slot_id = ? AND started_at < ?`, [slotId, cutoff])
  }

  async recordSlotObservations(obs: SlotObservation[]): Promise<void> {
    if (!obs.length) return
    for (const o of obs) {
      const sid = o.slotId?.trim()
      if (!sid) continue
      if (o.error != null) {
        // Falló: SOLO se marca el error. Landing, corridas y `observed_at` quedan intactos — la
        // proyección sirve lo último conocido y jamás fabrica un vacío por un almacenamiento que no
        // respondió. `first_attempt_at` sí se siembra: un slot ciego desde el primer tick necesita
        // baseline para que `sin-medida` pueda cruzar su umbral alguna vez.
        this.db.run(
          `INSERT INTO intake_watch_state (slot_id, observed_at, first_attempt_at, last_error, last_error_at)
           VALUES (?, NULL, ?, ?, ?)
           ON CONFLICT(slot_id) DO UPDATE SET last_error=excluded.last_error, last_error_at=excluded.last_error_at,
             first_attempt_at=COALESCE(intake_watch_state.first_attempt_at, excluded.first_attempt_at)`,
          [sid, o.observedAt, o.error, o.observedAt],
        )
        continue
      }
      if (o.landing != null) {
        // Reemplazo del SET: lo que el listado no trae, drenó. Un upsert sin borrado dejaría
        // fantasmas alertando como varados para siempre. Sin tope de filas: recortar el landing
        // proyectado escondería justo los archivos que la vigilancia existe para encontrar.
        const vistos = new Set<string>()
        for (const e of o.landing) {
          if (!e?.path) continue
          vistos.add(e.path)
          this.db.run(
            `INSERT INTO intake_watch_landing (slot_id, path, is_directory, size, last_modified) VALUES (?,?,?,?,?)
             ON CONFLICT(slot_id, path) DO UPDATE SET is_directory=excluded.is_directory, size=excluded.size,
               last_modified=excluded.last_modified`,
            [sid, e.path, e.isDirectory ? 1 : 0, Math.max(0, Math.trunc(e.size ?? 0)), e.lastModified ?? ''],
          )
        }
        const prev = this.db.prepare(`SELECT path FROM intake_watch_landing WHERE slot_id = ?`)
        prev.bind([sid])
        const proyectados: string[] = []
        while (prev.step()) proyectados.push(String((prev.getAsObject() as { path: string }).path))
        prev.free()
        for (const p of proyectados) {
          if (!vistos.has(p)) this.db.run(`DELETE FROM intake_watch_landing WHERE slot_id = ? AND path = ?`, [sid, p])
        }
      }
      let escritas = 0
      for (const r of o.runs ?? []) {
        if (!r.startedAt) continue // sin clave posible: el motor no siempre entrega startTimeUtc
        upsertCorrida(this.db, sid, r)
        escritas++
      }
      if (escritas) {
        // DESPUÉS del upsert (criterio 4 de `cerrarSustituidas`): lo que el motor sigue listando ya se adoptó.
        cerrarSustituidas(this.db, sid)
        this.pruneSlotRuns(sid)
      }
      this.db.run(
        `INSERT INTO intake_watch_state (slot_id, observed_at, first_attempt_at, last_error, last_error_at)
         VALUES (?,?,?,NULL,NULL)
         ON CONFLICT(slot_id) DO UPDATE SET observed_at=excluded.observed_at, last_error=NULL, last_error_at=NULL,
           first_attempt_at=COALESCE(intake_watch_state.first_attempt_at, excluded.first_attempt_at)`,
        [sid, o.observedAt, o.observedAt],
      )
      // El conteo del contrato `_logs/` (#162·§5) se escribe APARTE del upsert de estado porque su
      // regla es distinta: `undefined` significa «este tick no lo midió» y no debe pisar lo último
      // conocido, mientras que el upsert de arriba sí sella observed_at en cada medida buena.
      if (o.corridasSinLog !== undefined) {
        const n = o.corridasSinLog == null ? null : Math.max(0, Math.trunc(o.corridasSinLog))
        this.db.run(`UPDATE intake_watch_state SET corridas_sin_log = ? WHERE slot_id = ?`, [n, sid])
      }
    }
    // UN persist por lote, como la proyección de ingestión: cada persist vuelca el ARCHIVO COMPLETO.
    this.persist()
  }

  async listSlotSnapshots(opts?: { runsPerSlot?: number }): Promise<SlotWatchSnapshot[]> {
    const top = Math.max(0, Math.trunc(opts?.runsPerSlot ?? 10))
    const state = new Map<string, { observedAt: string | null; firstAttemptAt: string | null; lastError: string | null; lastErrorAt: string | null; corridasSinLog: number | null }>()
    for (const r of selectAll(this.db, `SELECT slot_id, observed_at, first_attempt_at, last_error, last_error_at, corridas_sin_log FROM intake_watch_state`)) {
      state.set(String(r['slot_id']), {
        observedAt: r['observed_at'] == null ? null : String(r['observed_at']),
        firstAttemptAt: r['first_attempt_at'] == null ? null : String(r['first_attempt_at']),
        lastError: r['last_error'] == null ? null : String(r['last_error']),
        lastErrorAt: r['last_error_at'] == null ? null : String(r['last_error_at']),
        corridasSinLog: r['corridas_sin_log'] == null ? null : Number(r['corridas_sin_log']),
      })
    }
    // Fail-safe (calcado de `listRunSnapshots`): un slot con datos proyectados pero sin fila de
    // estado sale como proyección fría en vez de desaparecer del listado.
    const ids = new Set(state.keys())
    for (const r of selectAll(this.db, `SELECT DISTINCT slot_id FROM intake_watch_landing`)) ids.add(String(r['slot_id']))
    for (const r of selectAll(this.db, `SELECT DISTINCT slot_id FROM intake_watch_run`)) ids.add(String(r['slot_id']))
    const out: SlotWatchSnapshot[] = []
    for (const sid of [...ids].sort()) {
      const landing: OneLakeEntry[] = []
      const ls = this.db.prepare(`SELECT path, is_directory, size, last_modified FROM intake_watch_landing WHERE slot_id = ? ORDER BY path ASC`)
      ls.bind([sid])
      while (ls.step()) {
        const r = ls.getAsObject() as { path: string; is_directory: number; size: number; last_modified: string }
        landing.push({ path: String(r.path), isDirectory: Number(r.is_directory) !== 0, size: Number(r.size), lastModified: String(r.last_modified) })
      }
      ls.free()
      const runs: RunRecord[] = []
      if (top > 0) {
        // Las sustituidas NO se proyectan: son una corrida que ya está en la proyección con su clave buena.
        const rs = this.db.prepare(
          `SELECT started_at, ended_at, status, error, instance_id FROM intake_watch_run WHERE slot_id = ? AND superseded_by IS NULL ORDER BY started_at DESC LIMIT ?`,
        )
        rs.bind([sid, top])
        while (rs.step()) {
          const r = rs.getAsObject() as { started_at: string; ended_at?: string | null; status: string; error?: string | null; instance_id?: string | null }
          const run: RunRecord = { startedAt: String(r.started_at), status: String(r.status) as RunStatus }
          if (r.ended_at != null) run.endedAt = String(r.ended_at)
          if (r.error != null) run.error = String(r.error)
          if (r.instance_id != null) run.instanceId = String(r.instance_id)
          runs.push(run)
        }
        rs.free()
      }
      const s = state.get(sid)
      const snap: SlotWatchSnapshot = {
        slotId: sid,
        landing,
        runs,
        observedAt: s?.observedAt ?? null,
        firstAttemptAt: s?.firstAttemptAt ?? null,
        lastError: s?.lastError ?? null,
        lastErrorAt: s?.lastErrorAt ?? null,
      }
      // NULL en la columna = no medido / no aplica: la clave no viaja (ver `SlotWatchSnapshot`).
      if (s?.corridasSinLog != null) snap.corridasSinLog = s.corridasSinLog
      out.push(snap)
    }
    return out
  }

  // ── IdentityClaimStore (el mapa identidad→claims como estado de gobierno, issue #159) ──
  private identityRow(r: Record<string, unknown>): IdentityClaimEntry {
    // Los claims se leen tal cual se guardaron; un JSON ilegible NO tumba la consulta pero tampoco
    // se inventa: la entrada queda sin claims, que es exactamente lo que la política ve (fail-closed),
    // y su procedencia sigue visible para que un humano pueda corregirla.
    let claims: Record<string, string[]> = {}
    try {
      const parsed = JSON.parse(String(r['claims'])) as Record<string, string[]>
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) claims = parsed
    } catch { claims = {} }
    const row: IdentityClaimEntry = {
      email: String(r['email']),
      claims,
      // Se lee tal cual está en la fila: un valor fuera del enum sería dato corrupto, y mentir sobre
      // la procedencia de una entrada del trust-base es peor que mostrarla como está.
      origin: String(r['origin']) as IdentityOrigin,
    }
    if (r['updated_by'] != null) row.updatedBy = String(r['updated_by'])
    if (r['updated_at'] != null) row.updatedAt = String(r['updated_at'])
    return row
  }

  async listIdentityClaims(): Promise<IdentityClaimEntry[]> {
    return selectAll(this.db, `SELECT email, claims, origin, updated_by, updated_at FROM identity_claim ORDER BY email ASC`).map((r) => this.identityRow(r))
  }

  async getIdentityClaims(email: string): Promise<IdentityClaimEntry | null> {
    const stmt = this.db.prepare(`SELECT email, claims, origin, updated_by, updated_at FROM identity_claim WHERE email = ?`)
    stmt.bind([normEmail(email)]) // lectura por la MISMA clave normalizada con que se escribió
    if (!stmt.step()) {
      stmt.free()
      return null // sin entrada: la identidad no se adivina — queda sin claims y la política decide
    }
    const r = stmt.getAsObject()
    stmt.free()
    return this.identityRow(r)
  }

  async upsertIdentityClaims(email: string, input: IdentityClaimInput): Promise<void> {
    const key = identityKey(email)
    if (!IDENTITY_ORIGINS.includes(input.origin)) throw new Error(`Procedencia inválida '${input.origin}' para '${key}'.`)
    this.db.run(
      `INSERT INTO identity_claim (email, claims, origin, updated_by, updated_at) VALUES (?,?,?,?,?)
       ON CONFLICT(email) DO UPDATE SET claims=excluded.claims, origin=excluded.origin,
         updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
      [key, JSON.stringify(normalizeClaims(input.claims)), input.origin, normEmail(input.updatedBy) || null, now()],
    )
    this.persist()
  }

  async deleteIdentityClaims(email: string): Promise<void> {
    this.db.run(`DELETE FROM identity_claim WHERE email = ?`, [normEmail(email)])
    this.persist()
  }

  async reconcileIdentityClaims(entries: IdentityReconcileEntry[], opts: { updatedBy?: string } = {}): Promise<IdentityReconcileResult> {
    // Validate-before-write (mismo criterio que `applySeed`): una fuente con la entrada N inválida no
    // puede dejar el mapa a medio reemplazar — un trust-base a medias autoriza mal, no falla ruidoso.
    const rows = entries.map((e) => {
      const origin: IdentityOrigin = e.origin ?? 'autoritativa'
      if (origin !== 'autoritativa' && origin !== 'autoritativa-ambigua') {
        throw new Error(`Una reconciliación no puede declarar procedencia '${origin}' (el override lo inscribe un humano).`)
      }
      return { email: identityKey(e.email), claims: JSON.stringify(normalizeClaims(e.claims)), origin }
    })
    // La última escritura por email gana: si la fuente repite una identidad, no se duplica ni se
    // «mezclan» sus claims — mezclar sería fabricar un sujeto que la fuente no declaró.
    const porEmail = new Map(rows.map((r) => [r.email, r]))

    const overrides = new Set(selectAll(this.db, `SELECT email FROM identity_claim WHERE origin = 'override'`).map((r) => String(r['email'])))
    const previas = new Set(selectAll(this.db, `SELECT email FROM identity_claim WHERE origin <> 'override'`).map((r) => String(r['email'])))

    // Los overrides NO entran en el barrido: son la excepción declarada que sobrevive a la
    // regeneración. Sin esta cláusula, cada reconciliación borraría la cuenta de operación — el
    // defecto exacto que el issue #159 reporta.
    this.db.run(`DELETE FROM identity_claim WHERE origin <> 'override'`)
    const at = now()
    const by = normEmail(opts.updatedBy) || null
    let escritas = 0
    let conservadas = 0
    for (const r of porEmail.values()) {
      if (overrides.has(r.email)) { conservadas++; continue } // el humano manda sobre la fuente
      this.db.run(`INSERT INTO identity_claim (email, claims, origin, updated_by, updated_at) VALUES (?,?,?,?,?)`, [r.email, r.claims, r.origin, by, at])
      escritas++
    }
    this.persist()
    let retiradas = 0
    for (const e of previas) if (!porEmail.has(e)) retiradas++
    return { escritas, retiradas, conservadas }
  }

  async unresolvedIdentities(emails: string[]): Promise<string[]> {
    const out: string[] = []
    const vistos = new Set<string>()
    const stmt = this.db.prepare(`SELECT 1 FROM identity_claim WHERE email = ?`)
    for (const raw of emails) {
      const e = normEmail(raw)
      if (!e || vistos.has(e)) continue
      vistos.add(e)
      stmt.bind([e])
      // «No resuelve» es EXACTAMENTE «no hay fila»: una entrada ambigua, o una con cero claims, SÍ
      // resolvió —la fuente la trajo— y se ve como el estado que es. Confundirlas escondería la
      // diferencia entre «nadie la reconcilió» y «se reconcilió y no resolvió».
      if (!stmt.step()) out.push(e)
      stmt.reset()
    }
    stmt.free()
    return out
  }

  /** Próximo entero de una secuencia MAX+1 con parámetro (helper de appendMirandaMessage). */
  private nextSeq(sql: string, param: string): number {
    const stmt = this.db.prepare(sql)
    stmt.bind([param])
    stmt.step()
    const n = Number((stmt.getAsObject() as { n: number }).n)
    stmt.free()
    return n
  }

  async close(): Promise<void> {
    this.persist()
    this.db.close()
  }
}
