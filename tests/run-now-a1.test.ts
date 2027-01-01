/**
 * `runNow` con argumentos y retorno de la instancia («Ejecutar ahora», A1), y su NO-REGRESIÓN: la
 * carga por archivo (`server/serve-rls.ts`, adaptador `runner.runNow`), el reproceso (`cargas.rerun`)
 * y la reversión (`intake-revert.ts`) llaman `runNow(trigger, target)` con dos argumentos, y ese POST
 * tiene que seguir siendo exactamente el de antes: mismo URL, sin cuerpo, sin content-type, mismo
 * manejo del 202 y de los errores.
 *
 * Cada aserción de forma tiene su control: la misma aserción sobre el POST CON argumentos falla, así
 * que un cambio que le metiera cuerpo al POST de siempre no pasaría por verde.
 */
import { describe, it, expect } from 'vitest'
import { createFabricJobs, createFabricJobStatus, instanceIdDeLocation, type TokenSource } from '@vergis/capabilities'

const tokens: TokenSource = { getToken: async () => ({ token: 'BEARER123', expiresAt: Number.MAX_SAFE_INTEGER }) }

interface Llamada {
  url: string
  init: RequestInit
}
/** Fetch de prueba que guarda el `init` ENTERO (no un resumen) y responde con status/headers dados. */
function grabador(llamadas: Llamada[], status = 202, headers: Record<string, string> = {}, texto = '') {
  return (async (url: string, init: RequestInit) => {
    llamadas.push({ url: String(url), init })
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(headers),
      text: async () => texto,
    } as unknown as Response
  }) as unknown as typeof fetch
}

const TRIGGER = { processRef: 'SJD-1', workspaceId: 'WS-1', jobType: 'sparkjob' }
const TARGET = { workspaceId: 'WS-T', lakehouseId: 'LH', path: 'Files/intake/saldos' }
const URL_ESPERADO = 'https://api.fabric.microsoft.com/v1/workspaces/WS-1/items/SJD-1/jobs/instances?jobType=sparkjob'

/** La forma del POST de siempre: tres claves, solo el bearer, sin cuerpo. */
function esElPostDeSiempre(l: Llamada): void {
  expect(l.url).toBe(URL_ESPERADO)
  expect(Object.keys(l.init).sort()).toEqual(['headers', 'method', 'signal'])
  expect(l.init.method).toBe('POST')
  expect(l.init.headers).toEqual({ authorization: 'Bearer BEARER123' })
  expect(l.init.body).toBeUndefined()
}

describe('runNow · no-regresión del POST de la carga por archivo, el reproceso y la reversión', () => {
  it('dos argumentos (como lo llaman los tres): mismo URL, sin cuerpo, sin content-type', async () => {
    const ls: Llamada[] = []
    await createFabricJobs(tokens, { fetch: grabador(ls) }).runNow(TRIGGER, TARGET)
    expect(ls).toHaveLength(1)
    esElPostDeSiempre(ls[0])
  })

  it('opciones vacías o argumentos en blanco: tampoco hay cuerpo', async () => {
    const ls: Llamada[] = []
    const jobs = createFabricJobs(tokens, { fetch: grabador(ls) })
    await jobs.runNow(TRIGGER, TARGET, {})
    await jobs.runNow(TRIGGER, TARGET, { argumentos: '   ' })
    ls.forEach(esElPostDeSiempre)
  })

  it('control: con argumentos, la misma aserción de forma FALLA (la aserción discrimina)', async () => {
    const ls: Llamada[] = []
    await createFabricJobs(tokens, { fetch: grabador(ls) }).runNow(TRIGGER, undefined, { argumentos: 'intake' })
    expect(() => esElPostDeSiempre(ls[0])).toThrow()
  })

  it('workspace y jobType por defecto como antes: el del target y `Pipeline`', async () => {
    const ls: Llamada[] = []
    await createFabricJobs(tokens, { fetch: grabador(ls) }).runNow({ processRef: 'PL-9' }, TARGET)
    expect(ls[0].url).toBe('https://api.fabric.microsoft.com/v1/workspaces/WS-T/items/PL-9/jobs/instances?jobType=Pipeline')
    expect(ls[0].init.body).toBeUndefined()
  })

  it('202 y 200 son éxito; un 4xx lanza con el mismo mensaje de antes', async () => {
    await expect(createFabricJobs(tokens, { fetch: grabador([], 202) }).runNow(TRIGGER, TARGET)).resolves.toEqual({})
    await expect(createFabricJobs(tokens, { fetch: grabador([], 200) }).runNow(TRIGGER, TARGET)).resolves.toEqual({})
    await expect(createFabricJobs(tokens, { fetch: grabador([], 403, {}, 'sin permiso') }).runNow(TRIGGER, TARGET)).rejects.toThrow(
      "fabric-jobs: run-now falló (403) para item 'SJD-1': sin permiso",
    )
    await expect(createFabricJobs(tokens, { fetch: grabador([]) }).runNow({ processRef: 'X' })).rejects.toThrow(/workspaceId/)
  })

  it('una respuesta sin `headers` (los dobles de siempre) no rompe: retorno vacío', async () => {
    const f = (async () => ({ ok: true, status: 202, text: async () => '' })) as unknown as typeof fetch
    await expect(createFabricJobs(tokens, { fetch: f }).runNow(TRIGGER, TARGET)).resolves.toEqual({})
  })
})

describe('runNow · argumentos por corrida y la instancia del 202', () => {
  it('con argumentos: cuerpo `executionData.commandLineArguments` en JSON, mismo URL', async () => {
    const ls: Llamada[] = []
    await createFabricJobs(tokens, { fetch: grabador(ls) }).runNow(TRIGGER, undefined, { argumentos: "--corte 2027-01-05 'x'" })
    expect(ls[0].url).toBe(URL_ESPERADO)
    expect(ls[0].init.headers).toEqual({ authorization: 'Bearer BEARER123', 'content-type': 'application/json' })
    expect(JSON.parse(String(ls[0].init.body))).toEqual({ executionData: { commandLineArguments: "--corte 2027-01-05 'x'" } })
  })

  it('devuelve la instancia del `Location` del 202 (forma medida en Fabric el 30-12)', async () => {
    const loc = 'https://api.fabric.microsoft.com/v1/workspaces/WS-1/items/SJD-1/jobs/instances/cfcec2af-1111-4222-8333-444455556666'
    const r = await createFabricJobs(tokens, { fetch: grabador([], 202, { Location: loc }) }).runNow(TRIGGER, TARGET)
    expect(r).toEqual({ instanceId: 'cfcec2af-1111-4222-8333-444455556666', location: loc })
  })

  it('un `Location` con `%` mal formado no convierte el 202 en excepción', async () => {
    const loc = 'https://api.fabric.microsoft.com/v1/workspaces/WS-1/items/SJD-1/jobs/instances/ab%E0%A4%A'
    const r = await createFabricJobs(tokens, { fetch: grabador([], 202, { Location: loc }) }).runNow(TRIGGER, TARGET)
    expect(r).toEqual({ location: loc })
  })

  it('instanceIdDeLocation: solo la forma `…/jobs/instances/<id>`', () => {
    expect(instanceIdDeLocation('https://h/v1/workspaces/w/items/i/jobs/instances/abc-1?x=1')).toBe('abc-1')
    expect(instanceIdDeLocation('https://h/v1/operations/abc')).toBeUndefined()
    expect(instanceIdDeLocation(undefined)).toBeUndefined()
    // Un `%` mal formado no lanza URIError: no hay instancia legible, nada más.
    expect(instanceIdDeLocation('https://h/v1/workspaces/w/items/i/jobs/instances/ab%E0%A4%A')).toBeUndefined()
    // Control: el escape bien formado sí se decodifica.
    expect(instanceIdDeLocation('https://h/v1/workspaces/w/items/i/jobs/instances/ab%2Dc')).toBe('ab-c')
  })
})

describe('listInstancesVivas · el estado crudo para la guarda', () => {
  const jsonFetch = (value: unknown): typeof fetch =>
    (async () => ({ ok: true, status: 200, text: async () => JSON.stringify(value), json: async () => value })) as unknown as typeof fetch

  it('un estado desconocido llega tal cual (listInstances lo sigue leyendo como NotStarted)', async () => {
    const value = [{ id: 'a', status: 'Pausing', startTimeUtc: '2027-01-05T10:00:00' }, { id: 'b', startTimeUtc: '2027-01-05T09:00:00Z' }]
    const st = createFabricJobStatus(tokens, { fetch: jsonFetch({ value }) })
    expect(await st.listInstancesVivas('WS', 'SJD')).toEqual([
      { id: 'a', estado: 'Pausing', startedAt: '2027-01-05T10:00:00Z' },
      { id: 'b', estado: '', startedAt: '2027-01-05T09:00:00Z' },
    ])
    // Control: la lectura de siempre no cambió.
    expect((await st.listInstances('WS', 'SJD')).map((r) => r.status)).toEqual(['NotStarted', 'NotStarted'])
  })

  it('una instancia encolada sin inicio queda primera y no la saca el recorte', async () => {
    const value = [
      { id: 'vieja', status: 'Completed', startTimeUtc: '2027-01-01T10:00:00Z', endTimeUtc: '2027-01-01T10:05:00Z' },
      { id: 'encolada', status: 'NotStarted' },
      { id: 'nueva', status: 'Failed', startTimeUtc: '2027-01-05T10:00:00Z', endTimeUtc: '2027-01-05T10:01:00Z', failureReason: { message: 'boom' } },
    ]
    const vivas = await createFabricJobStatus(tokens, { fetch: jsonFetch({ value }) }).listInstancesVivas('WS', 'SJD', 2)
    expect(vivas.map((v) => v.id)).toEqual(['encolada', 'nueva'])
    expect(vivas[1]).toMatchObject({ estado: 'Failed', error: 'boom', endedAt: '2027-01-05T10:01:00Z' })
  })
})
