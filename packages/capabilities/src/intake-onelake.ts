/**
 * Write-path del intake a OneLake + disparo (run-now) del pipeline en Fabric.
 *
 * OneLake es ADLS Gen2: se escribe por el protocolo DFS (create → append → flush) contra
 * `https://onelake.dfs.fabric.microsoft.com/{workspaceId}/{lakehouseId}/{path}/{filename}`. El crudo
 * aterriza en `Files/...` (landing zone / staging) — NUNCA en `Tables/`; el pipeline existente lee de
 * ahí y produce Bronze→Silver (Mira intermedia, no reemplaza el transform).
 *
 * El run-now dispara el pipeline por Fabric REST. Ambos usan bearer del SP vía `TokenSource`.
 */
import { SCOPE_ONELAKE, SCOPE_FABRIC, type TokenSource } from './aad-token'
import { sidecarName, type IntakeTarget, type IntakeTrigger } from './intake'
import type { RunRecord, RunStatus } from './ingestion-observability'
import type { InstanciaViva } from './ejecutar-ahora'

type FetchLike = typeof fetch

const ONELAKE_HOST = 'https://onelake.dfs.fabric.microsoft.com'
const FABRIC_API = 'https://api.fabric.microsoft.com/v1'

/** Aterriza un archivo crudo en la landing zone OneLake de un Lakehouse. */
export interface OneLakeIntake {
  /**
   * Aterriza el archivo. Con `sidecar` (JSON de metadata, issue #76) lo escribe como
   * `<filename>.meta.json` en el mismo path y **ANTES** que el archivo, de modo que el SJD nunca vea un
   * archivo de datos sin su sidecar. El disparo del trigger ocurre después de todos los `put` (lo hace
   * el caller): así el orden es sidecar → archivo → trigger.
   */
  put(target: IntakeTarget, filename: string, bytes: Uint8Array, sidecar?: string): Promise<void>
}

/**
 * Ruta relativa DFS, codificada POR SEGMENTO con `encodeURIComponent`. `encodeURI` no escapa `?`/`#`,
 * lo que dejaba que un filename con esos caracteres cortara el path o inyectara query params en la
 * request autenticada. El filename se trata como hoja (un solo segmento) — nunca como sub-ruta.
 */
const encodedRelPath = (target: IntakeTarget, filename: string): string =>
  [...target.path.replace(/^\/+|\/+$/g, '').split('/'), filename].map(encodeURIComponent).join('/')

export function createOneLakeIntake(tokens: TokenSource, opts: { fetch?: FetchLike } = {}): OneLakeIntake {
  const doFetch = opts.fetch ?? fetch

  async function auth(): Promise<Record<string, string>> {
    const { token } = await tokens.getToken(SCOPE_ONELAKE)
    return { authorization: `Bearer ${token}` }
  }

  async function writeFile(target: IntakeTarget, filename: string, bytes: Uint8Array, headers: Record<string, string>): Promise<void> {
    const rel = encodedRelPath(target, filename)
    const base = `${ONELAKE_HOST}/${encodeURIComponent(target.workspaceId)}/${encodeURIComponent(target.lakehouseId)}/${rel}`
    const len = bytes.byteLength

    // 1) crear el archivo (vacío). Idempotente: overwrite del mismo nombre.
    const created = await doFetch(`${base}?resource=file`, { method: 'PUT', headers, signal: AbortSignal.timeout(30_000) })
    if (!created.ok) throw await dfsError('crear', created, base)

    // 2) append de los bytes desde la posición 0.
    const appended = await doFetch(`${base}?action=append&position=0`, {
      method: 'PATCH',
      headers: { ...headers, 'content-type': 'application/octet-stream' },
      body: bytes as unknown as RequestInit['body'],
      signal: AbortSignal.timeout(30_000),
    })
    if (!appended.ok) throw await dfsError('append', appended, base)

    // 3) flush (commit) hasta la longitud escrita.
    const flushed = await doFetch(`${base}?action=flush&position=${len}`, { method: 'PATCH', headers, signal: AbortSignal.timeout(30_000) })
    if (!flushed.ok) throw await dfsError('flush', flushed, base)
  }

  return {
    async put(target, filename, bytes, sidecar): Promise<void> {
      const headers = await auth()
      // Orden garantizado: el sidecar aterriza ANTES que el archivo. Si el sidecar falla, el archivo no
      // se escribe (el SJD no verá un archivo huérfano); si el archivo falla tras el sidecar, queda un
      // sidecar sin archivo — inocuo (el SJD procesa archivos, no sidecars sueltos).
      if (sidecar != null) await writeFile(target, sidecarName(filename), new TextEncoder().encode(sidecar), headers)
      await writeFile(target, filename, bytes, headers)
    },
  }
}

async function dfsError(stage: string, res: Response, url: string): Promise<Error> {
  const text = await res.text().catch(() => '')
  return new Error(`onelake-intake: ${stage} falló (${res.status}) en ${url.replace(/\?.*$/, '')}: ${text.slice(0, 300)}`)
}

/** Entrada de un listado del Lakehouse (relativa al lakehouse, p. ej. `Files/intake/oc/x.xlsx`). */
export interface OneLakeEntry {
  path: string
  isDirectory: boolean
  size: number
  /** ISO-8601 (del `Last-Modified` DFS). */
  lastModified: string
}

/**
 * Resultado de un listado que NO aplana la ausencia del directorio (#161·§3.3).
 *
 * `list()` mapea 404 → `[]`, así que un `[]` significa a la vez «el directorio está vacío» y «el
 * directorio no existe»: para la consola de cargas da igual (no hay nada que mostrar), pero para el
 * vigilante del intake NO — «el landing no existe» con cargas registradas es una CONTRADICCIÓN, no
 * un landing vacío. El error sigue lanzando en ambas variantes: fallar en medir ya es un estado
 * propio (`SlotObservation.error`), y aplanarlo acá lo borraría.
 */
export type OneLakeListing = { kind: 'ok'; entries: OneLakeEntry[] } | { kind: 'absent' }

/** Operaciones de ARCHIVOS del Lakehouse para la consola de cargas (#55/#57/#58): leer el log,
 * listar el landing, retirar/reactivar archivos (copy+remove — el rename DFS es quisquilloso). */
export interface OneLakeReader {
  /** Contenido del archivo, o null si no existe (404). Otros fallos lanzan. */
  read(target: Pick<IntakeTarget, 'workspaceId' | 'lakehouseId'>, path: string, opts?: { maxBytes?: number }): Promise<string | null>
  /** Bytes crudos del archivo, o null si no existe. */
  readBytes(target: Pick<IntakeTarget, 'workspaceId' | 'lakehouseId'>, path: string): Promise<Uint8Array | null>
  /** Entradas bajo `dir` (no recursivo salvo opts.recursive). `[]` si el dir no existe. */
  list(target: Pick<IntakeTarget, 'workspaceId' | 'lakehouseId'>, dir: string, opts?: { recursive?: boolean }): Promise<OneLakeEntry[]>
  /** Copia intra-lakehouse (read → create/append/flush). */
  copy(target: Pick<IntakeTarget, 'workspaceId' | 'lakehouseId'>, from: string, to: string): Promise<void>
  /** Borra un archivo. No-op silencioso si no existe. */
  remove(target: Pick<IntakeTarget, 'workspaceId' | 'lakehouseId'>, path: string): Promise<void>
}

/**
 * El listado que distingue la ausencia. Va en su PROPIA interfaz, no dentro de `OneLakeReader`:
 * agregarlo allá obligaría a re-implementarlo a todo fake existente de la consola de cargas, que no
 * lo necesita. `createOneLakeReader` devuelve las dos, y el vigilante del intake pide esta.
 */
export interface OneLakeListingReader {
  /** Igual que `list`, pero distingue «el directorio no existe» (`absent`) de «está vacío»
   *  (`{ kind: 'ok', entries: [] }`). Ver `OneLakeListing`. */
  listOrAbsent(target: Pick<IntakeTarget, 'workspaceId' | 'lakehouseId'>, dir: string, opts?: { recursive?: boolean }): Promise<OneLakeListing>
}

export function createOneLakeReader(tokens: TokenSource, opts: { fetch?: FetchLike } = {}): OneLakeReader & OneLakeListingReader {
  const doFetch = opts.fetch ?? fetch
  const auth = async (): Promise<Record<string, string>> => ({ authorization: `Bearer ${(await tokens.getToken(SCOPE_ONELAKE)).token}` })
  const enc = (p: string): string => p.replace(/^\/+|\/+$/g, '').split('/').map(encodeURIComponent).join('/')
  const base = (t: Pick<IntakeTarget, 'workspaceId' | 'lakehouseId'>): string =>
    `${ONELAKE_HOST}/${encodeURIComponent(t.workspaceId)}/${encodeURIComponent(t.lakehouseId)}`

  async function readBytes(target: Pick<IntakeTarget, 'workspaceId' | 'lakehouseId'>, path: string): Promise<Uint8Array | null> {
    const url = `${base(target)}/${enc(path)}`
    const res = await doFetch(url, { headers: await auth(), signal: AbortSignal.timeout(30_000) })
    if (res.status === 404) return null
    if (!res.ok) throw await dfsError('leer', res, url)
    return new Uint8Array(await res.arrayBuffer())
  }

  // Un solo camino de código para las dos variantes de listado: `list` es esta función con la
  // ausencia aplanada a `[]`. Así la forma existente no puede divergir de la que distingue.
  async function listOrAbsent(
    target: Pick<IntakeTarget, 'workspaceId' | 'lakehouseId'>,
    dir: string,
    o: { recursive?: boolean } = {},
  ): Promise<OneLakeListing> {
    // ADLS list: el FILESYSTEM es el workspace; `directory` lleva el lakehouse como primer segmento.
    const dirWithLh = `${target.lakehouseId}/${dir.replace(/^\/+|\/+$/g, '')}`
    const url = `${ONELAKE_HOST}/${encodeURIComponent(target.workspaceId)}?resource=filesystem&recursive=${o.recursive ? 'true' : 'false'}&directory=${encodeURIComponent(dirWithLh)}`
    const res = await doFetch(url, { headers: await auth(), signal: AbortSignal.timeout(30_000) })
    if (res.status === 404) return { kind: 'absent' }
    if (!res.ok) throw await dfsError('listar', res, url)
    const body = (await res.json().catch(() => ({}))) as { paths?: { name?: string; isDirectory?: string | boolean; contentLength?: string | number; lastModified?: string }[] }
    const lhPrefix = `${target.lakehouseId}/`
    const entries = (body.paths ?? []).map((p) => ({
      path: (p.name ?? '').startsWith(lhPrefix) ? (p.name ?? '').slice(lhPrefix.length) : p.name ?? '',
      isDirectory: p.isDirectory === true || p.isDirectory === 'true',
      size: Number(p.contentLength ?? 0),
      lastModified: p.lastModified ? new Date(p.lastModified).toISOString() : '',
    }))
    return { kind: 'ok', entries }
  }

  return {
    async read(target, path, o = {}): Promise<string | null> {
      const url = `${base(target)}/${enc(path)}`
      const res = await doFetch(url, { headers: await auth(), signal: AbortSignal.timeout(30_000) })
      if (res.status === 404) return null
      if (!res.ok) throw await dfsError('leer', res, url)
      const text = await res.text()
      // Cola del archivo (el diagnóstico vive al final): tope defensivo para logs largos.
      const max = o.maxBytes ?? 64 * 1024
      return text.length > max ? text.slice(-max) : text
    },
    readBytes,
    async list(target, dir, o = {}): Promise<OneLakeEntry[]> {
      const r = await listOrAbsent(target, dir, o)
      return r.kind === 'ok' ? r.entries : []
    },
    listOrAbsent,
    async copy(target, from, to): Promise<void> {
      const bytes = await readBytes(target, from)
      if (!bytes) throw new Error(`onelake-intake: copy — el origen '${from}' no existe.`)
      const dst = `${base(target)}/${enc(to)}`
      const headers = await auth()
      const created = await doFetch(`${dst}?resource=file`, { method: 'PUT', headers, signal: AbortSignal.timeout(30_000) })
      if (!created.ok) throw await dfsError('crear', created, dst)
      const appended = await doFetch(`${dst}?action=append&position=0`, {
        method: 'PATCH',
        headers: { ...headers, 'content-type': 'application/octet-stream' },
        body: bytes as unknown as RequestInit['body'],
        signal: AbortSignal.timeout(30_000),
      })
      if (!appended.ok) throw await dfsError('append', appended, dst)
      const flushed = await doFetch(`${dst}?action=flush&position=${bytes.byteLength}`, { method: 'PATCH', headers, signal: AbortSignal.timeout(30_000) })
      if (!flushed.ok) throw await dfsError('flush', flushed, dst)
    },
    async remove(target, path): Promise<void> {
      const url = `${base(target)}/${enc(path)}`
      const res = await doFetch(url, { method: 'DELETE', headers: await auth(), signal: AbortSignal.timeout(30_000) })
      if (res.status === 404) return
      if (!res.ok) throw await dfsError('borrar', res, url)
    },
  }
}

/** Opciones de UN disparo. Sin ellas, el POST es el de siempre: sin cuerpo. */
export interface RunNowOptions {
  /**
   * Argumentos de ESTA corrida: viajan como `executionData.commandLineArguments` y le ganan al de la
   * definición del item (medido sobre un SJD el 30-12, diseño 463 del lab). Ausente o vacío = sin cuerpo.
   */
  argumentos?: string
}

/** Lo que el motor informó al aceptar el disparo. Todo opcional: quien lo ignora no pierde nada. */
export interface RunNowStarted {
  /** Id de la instancia, leído del `Location` del 202 (`…/jobs/instances/<id>`). Ausente si no vino. */
  instanceId?: string
  /** El `Location` tal como llegó. */
  location?: string
}

/** Dispara pipelines de Fabric (run-now) — land-and-trigger del intake, y el «Ejecutar ahora» de Frescura. */
export interface FabricJobs {
  runNow(trigger: IntakeTrigger, target?: IntakeTarget, opts?: RunNowOptions): Promise<RunNowStarted>
}

/**
 * El id de instancia de un `Location` de `jobs/instances`, o undefined si no tiene esa forma o trae un
 * escape `%` mal formado. Nunca lanza: corre DESPUÉS del 202, con la corrida ya aceptada, y una
 * excepción acá haría pasar un disparo hecho por uno fallido.
 */
export function instanceIdDeLocation(location: string | null | undefined): string | undefined {
  const m = (location ?? '').match(/\/jobs\/instances\/([^/?#]+)/i)
  if (!m) return undefined
  try {
    return decodeURIComponent(m[1])
  } catch {
    return undefined
  }
}

export function createFabricJobs(tokens: TokenSource, opts: { fetch?: FetchLike } = {}): FabricJobs {
  const doFetch = opts.fetch ?? fetch
  return {
    async runNow(trigger, target, o = {}): Promise<RunNowStarted> {
      const ws = trigger.workspaceId ?? target?.workspaceId
      if (!ws) throw new Error('fabric-jobs: run-now sin workspaceId (ni en trigger ni en target).')
      const jobType = trigger.jobType ?? 'Pipeline'
      const { token } = await tokens.getToken(SCOPE_FABRIC)
      const url = `${FABRIC_API}/workspaces/${encodeURIComponent(ws)}/items/${encodeURIComponent(trigger.processRef)}/jobs/instances?jobType=${encodeURIComponent(jobType)}`
      // El cuerpo viaja SOLO con argumentos: la carga por archivo y el reproceso disparan sin `o`, y su
      // POST sigue siendo exactamente el de antes (mismo URL, sin cuerpo, sin content-type).
      const argumentos = o.argumentos != null && o.argumentos.trim() !== '' ? o.argumentos : undefined
      const init: RequestInit = argumentos === undefined
        ? { method: 'POST', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) }
        : {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ executionData: { commandLineArguments: argumentos } }),
            signal: AbortSignal.timeout(30_000),
          }
      const res = await doFetch(url, init)
      // 202 Accepted es el éxito esperado (job encolado).
      if (!res.ok && res.status !== 202) {
        const text = await res.text().catch(() => '')
        throw new Error(`fabric-jobs: run-now falló (${res.status}) para item '${trigger.processRef}': ${text.slice(0, 300)}`)
      }
      const location = res.headers?.get?.('location') ?? undefined
      const instanceId = instanceIdDeLocation(location)
      return { ...(instanceId ? { instanceId } : {}), ...(location ? { location } : {}) }
    },
  }
}

/**
 * Lado de LECTURA del mismo endpoint `jobs/instances` que `runNow` dispara: el historial de corridas
 * de un item Fabric (un SJD/pipeline). Mapea la respuesta nativa al `RunRecord` agnóstico de la
 * observabilidad, para que la UI muestre «Procesando → Listo/Falló» sin conocer la forma de Fabric.
 */
export interface FabricJobStatus {
  /** Últimas corridas del item (más reciente primero), recortadas a `top`. */
  listInstances(workspaceId: string, itemId: string, top?: number): Promise<RunRecord[]>
  /**
   * Las mismas corridas con el estado CRUDO del motor, sin pasar por `toRunStatus` (que lee un estado
   * desconocido como `NotStarted`). Es la lectura de la guarda de «Ejecutar ahora», donde un estado
   * desconocido es «no dispares», no «todavía no empezó». `listInstances` no cambia.
   */
  listInstancesVivas(workspaceId: string, itemId: string, top?: number): Promise<InstanciaViva[]>
}

/** Forma (parcial) de un *job instance* de Fabric — solo los campos que consumimos. */
interface FabricJobInstance {
  id?: string
  status?: string
  startTimeUtc?: string
  endTimeUtc?: string | null
  failureReason?: { message?: string; errorCode?: string } | null
}

/**
 * Fabric entrega `startTimeUtc`/`endTimeUtc` **sin designador de zona** (`2026-08-16T19:16:37.5960281`),
 * pese al nombre. Una cadena date-time sin offset la parsea ECMAScript como **hora LOCAL**, así que
 * `Date.parse` sobre el valor crudo desplaza la marca por el offset del host — y `resolveRunLog`,
 * que compara contra el timestamp del nombre del log (UTC por contrato), pierde la correlación:
 * medido sobre la MISMA corrida real, `TZ=UTC` da `match` y `TZ=America/Santiago` da `sin-log` (#195).
 *
 * Se normaliza **en la frontera**, que es donde vive el conocimiento del quirk: aguas abajo el
 * contrato es «ISO con zona» y nadie más tiene que saber de esto. Si el valor YA trae designador
 * (`Z` o `±HH:MM`) se respeta tal cual — el día que Fabric lo corrija, esto deja de hacer nada.
 */
export function asUtcIso(raw: string | null | undefined): string | undefined {
  const s = (raw ?? '').trim()
  if (!s) return undefined
  // ¿ya trae zona? `Z`/`z` al final, o un ±HH:MM / ±HHMM tras la parte de hora.
  if (/(?:[Zz]|[+-]\d{2}:?\d{2})$/.test(s)) return s
  // Sin designador ⇒ Fabric ya lo dio en UTC (lo dice el nombre del campo): se marca como tal.
  return `${s}Z`
}

const RUN_STATUSES: ReadonlySet<string> = new Set<RunStatus>([
  'Completed', 'Failed', 'InProgress', 'NotStarted', 'Cancelled', 'Deduped',
])
const toRunStatus = (s: string | undefined): RunStatus => (s && RUN_STATUSES.has(s) ? (s as RunStatus) : 'NotStarted')

export function createFabricJobStatus(tokens: TokenSource, opts: { fetch?: FetchLike } = {}): FabricJobStatus {
  const doFetch = opts.fetch ?? fetch
  async function leer(workspaceId: string, itemId: string): Promise<FabricJobInstance[]> {
    const { token } = await tokens.getToken(SCOPE_FABRIC)
    const url = `${FABRIC_API}/workspaces/${encodeURIComponent(workspaceId)}/items/${encodeURIComponent(itemId)}/jobs/instances`
    const res = await doFetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`fabric-job-status: listInstances falló (${res.status}) para item '${itemId}': ${text.slice(0, 300)}`)
    }
    const body = (await res.json().catch(() => ({}))) as { value?: FabricJobInstance[] }
    return body.value ?? []
  }
  return {
    async listInstancesVivas(workspaceId, itemId, top = 10): Promise<InstanciaViva[]> {
      const vivas: InstanciaViva[] = (await leer(workspaceId, itemId)).map((j) => {
        // Sin estado = estado vacío: tampoco es uno conocido, y la guarda no dispara sobre él.
        const v: InstanciaViva = { estado: typeof j.status === 'string' ? j.status : '' }
        if (typeof j.id === 'string' && j.id.trim()) v.id = j.id.trim()
        const startedAt = asUtcIso(j.startTimeUtc)
        if (startedAt) v.startedAt = startedAt
        const endedAt = asUtcIso(j.endTimeUtc)
        if (endedAt) v.endedAt = endedAt
        if (j.failureReason?.message) v.error = j.failureReason.message
        return v
      })
      // Más reciente primero; una instancia sin inicio (encolada) va ARRIBA: es la que la guarda no
      // puede dejar fuera del recorte.
      const t = (v: InstanciaViva): number => {
        const n = Date.parse(v.startedAt ?? '')
        return Number.isNaN(n) ? Number.POSITIVE_INFINITY : n
      }
      vivas.sort((a, b) => (t(a) === t(b) ? 0 : t(b) > t(a) ? 1 : -1))
      return vivas.slice(0, Math.max(0, top))
    },
    async listInstances(workspaceId, itemId, top = 5): Promise<RunRecord[]> {
      const runs: RunRecord[] = (await leer(workspaceId, itemId)).map((j) => {
        const rec: RunRecord = { startedAt: asUtcIso(j.startTimeUtc) ?? '', status: toRunStatus(j.status) }
        const endedAt = asUtcIso(j.endTimeUtc)
        if (endedAt) rec.endedAt = endedAt
        if (j.failureReason?.message) rec.error = j.failureReason.message
        // El id es la identidad de la corrida: su `startTimeUtc` cambia cuando sale de la cola (corrida fantasma).
        if (typeof j.id === 'string' && j.id.trim()) rec.instanceId = j.id.trim()
        return rec
      })
      // Orden defensivo (no asumimos el orden del backend): más reciente primero.
      runs.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      return runs.slice(0, Math.max(0, top))
    },
  }
}
