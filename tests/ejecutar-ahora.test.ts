/**
 * «Ejecutar ahora» (A1, diseño 463 del lab): la declaración `ejecutar:`, el registro y la reserva en
 * el store de gobierno, y el servicio (guarda viva, enfriamiento, reserva, disparo, cierre).
 *
 * Arnés: el store es un `SqliteGovernanceStore` REAL en memoria (la reserva es su índice único, no un
 * doble), y el motor es un doble que cuenta los disparos. Cada negativa lleva su corrida de control:
 * el mismo arnés con la condición quitada SÍ dispara, así un test que no puede fallar no pasa por verde.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mkdtempSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  SqliteGovernanceStore,
  SCHEMA_VERSION,
  openSqliteDb,
  selectAll,
  createEjecutarAhora,
  parseEjecutarDecl,
  parseSourcesConfig,
  type EjecutarDecl,
  type InstanciaViva,
  type EngineRef,
} from '@vergis/capabilities'

const ENGINE: EngineRef = { workspaceId: 'WS-1', itemId: 'ITEM-A', jobType: 'sparkjob' }
const ENGINE_B: EngineRef = { workspaceId: 'WS-1', itemId: 'ITEM-B', jobType: 'sparkjob' }
const SEED = {
  sources: [
    { id: 'sap', label: 'SAP', oferta: 'P7D', domain: 'finanzas' },
    { id: 'buk', label: 'Buk', oferta: 'P1D', domain: 'personas' },
  ],
  processes: [
    { id: 'saldos', label: 'Ingesta de saldos', sourceId: 'sap', engine: ENGINE },
    { id: 'otro', label: 'Otro de finanzas', sourceId: 'sap', engine: ENGINE_B },
    { id: 'sin_ejecutar', label: 'Sin botón', sourceId: 'sap', engine: { ...ENGINE, itemId: 'ITEM-C' } },
    { id: 'asistencia', label: 'Asistencia', sourceId: 'buk', engine: { ...ENGINE, itemId: 'ITEM-D' } },
  ],
}
const DECL: EjecutarDecl = { confirmar: 'Vuelve a cargar la semana.', minIntervaloSeg: 0, reservaMaxSeg: 90 * 60 }

interface Motor {
  disparos: { engine: EngineRef; argumentos?: string }[]
  instancias: Map<string, InstanciaViva[]>
  leerFalla?: string
  dispararFalla?: string
  /** Si está, `instancias()` espera esta promesa antes de responder (para cruzar dos pedidos). */
  compuerta?: Promise<void>
  siguienteId: number
}

async function arnes(opts: { decls?: Record<string, EjecutarDecl>; t0?: number } = {}) {
  const store = await SqliteGovernanceStore.open(null, SEED)
  const motor: Motor = { disparos: [], instancias: new Map(), siguienteId: 1 }
  const audit: Record<string, unknown>[] = []
  let reloj = opts.t0 ?? Date.parse('2027-01-05T14:00:00Z')
  const decls = opts.decls ?? { saldos: DECL, otro: DECL, asistencia: DECL }
  const svc = createEjecutarAhora({
    store,
    registro: async () => ({ procs: await store.listProcesses(), sources: await store.listSources() }),
    declaracion: (id) => decls[id],
    disparar: async (engine, argumentos) => {
      if (motor.dispararFalla) throw new Error(motor.dispararFalla)
      motor.disparos.push({ engine, ...(argumentos !== undefined ? { argumentos } : {}) })
      const id = `inst-${motor.siguienteId++}`
      const lista = motor.instancias.get(engine.itemId) ?? []
      motor.instancias.set(engine.itemId, [{ id, estado: 'NotStarted', startedAt: new Date(reloj).toISOString() }, ...lista])
      return { instanceId: id }
    },
    instancias: async (engine) => {
      if (motor.compuerta) await motor.compuerta
      if (motor.leerFalla) throw new Error(motor.leerFalla)
      return motor.instancias.get(engine.itemId) ?? []
    },
    audit: (e) => audit.push(e),
    zona: 'America/Santiago',
    ahora: () => reloj,
  })
  const terminar = (itemId: string, estado: string, endedAt: string, error?: string) => {
    const l = motor.instancias.get(itemId) ?? []
    l[0] = { ...l[0], estado, endedAt, ...(error ? { error } : {}) }
  }
  return { store, motor, audit, svc, decls, terminar, avanzar: (ms: number) => { reloj += ms }, ahora: () => reloj }
}

afterEach(() => { vi.restoreAllMocks() })

// ─── La declaración ────────────────────────────────────────────────────────────────────────────
describe('ejecutar · la declaración en sources.yaml', () => {
  it('acepta la forma del diseño (60m / 90m) y la ISO; argumentos opcional', () => {
    expect(parseEjecutarDecl({ confirmar: 'x', minIntervalo: '60m', reservaMax: '90m' }, 'p')).toEqual({ confirmar: 'x', minIntervaloSeg: 3600, reservaMaxSeg: 5400 })
    expect(parseEjecutarDecl({ confirmar: 'x', minIntervalo: 'PT1H30M', reservaMax: '2h', argumentos: 'intake' }, 'p')).toEqual({
      confirmar: 'x', minIntervaloSeg: 5400, reservaMaxSeg: 7200, argumentos: 'intake',
    })
    expect(parseEjecutarDecl({ confirmar: 'x', minIntervalo: '0m', reservaMax: '45s' }, 'p').minIntervaloSeg).toBe(0)
  })

  it.each([
    [{ minIntervalo: '60m', reservaMax: '90m' }, /'confirmar' es obligatorio/],
    [{ confirmar: '  ', minIntervalo: '60m', reservaMax: '90m' }, /'confirmar' es obligatorio/],
    [{ confirmar: 'x', reservaMax: '90m' }, /'minIntervalo' es obligatorio/],
    [{ confirmar: 'x', minIntervalo: '60m' }, /'reservaMax' es obligatorio/],
    [{ confirmar: 'x', minIntervalo: 60, reservaMax: '90m' }, /lleva unidad/],
    [{ confirmar: 'x', minIntervalo: '60 minutos', reservaMax: '90m' }, /duración inválida/],
    [{ confirmar: 'x', minIntervalo: '60m', reservaMax: '0m' }, /mayor que cero/],
    [{ confirmar: 'x', minIntervalo: '60m', reservaMax: '25h' }, /24h/],
    [{ confirmar: 'x', minIntervalo: '60m', reservaMax: '90m', argumentos: ['intake'] }, /'argumentos' debe ser un string/],
    [{ confirmar: 'x', minIntrevalo: '60m', minIntervalo: '60m', reservaMax: '90m' }, /clave desconocida.*minIntrevalo/],
    ['sí', /debe ser un mapa/],
  ])('rechaza %j con un error que nombra el campo', (raw, re) => {
    expect(() => parseEjecutarDecl(raw, 'sources: proceso #0')).toThrow(re)
  })

  it('parseSourcesConfig lleva `ejecutar` al proceso; sin `ejecutar`, el proceso no lo tiene (fail-closed)', () => {
    const cfg = parseSourcesConfig({
      sources: [{ id: 'sap', label: 'SAP', oferta: 'P7D', domain: 'finanzas' }],
      processes: [
        { id: 'saldos', label: 'S', sourceId: 'sap', engine: ENGINE, ejecutar: { confirmar: 'Ojo: <b>', minIntervalo: '60m', reservaMax: '90m', argumentos: 'intake' } },
        { id: 'otro', label: 'O', sourceId: 'sap', engine: ENGINE_B },
      ],
    })
    expect(cfg.processes?.[0].ejecutar).toEqual({ confirmar: 'Ojo: <b>', minIntervaloSeg: 3600, reservaMaxSeg: 5400, argumentos: 'intake' })
    expect(cfg.processes?.[1].ejecutar).toBeUndefined()
  })

  it('parseSourcesConfig rechaza `ejecutar` en un proceso sin `engine` (no habría qué lanzar)', () => {
    expect(() =>
      parseSourcesConfig({
        sources: [{ id: 'sap', label: 'SAP', oferta: 'P7D' }],
        processes: [{ id: 'saldos', label: 'S', sourceId: 'sap', ejecutar: { confirmar: 'x', minIntervalo: '1m', reservaMax: '5m' } }],
      }),
    ).toThrow(/sin `engine`/)
  })
})

// ─── La reserva: índice único ─────────────────────────────────────────────────────────────────
describe('ejecutar · la reserva es un índice único por item del motor', () => {
  it('el segundo INSERT sobre el mismo item (aun con otra grafía) choca; otro item no', async () => {
    const store = await SqliteGovernanceStore.open(null, SEED)
    const a = await store.crearPedidoEjecucion({ processId: 'saldos', domainId: 'finanzas', byUser: 'a@x', engine: ENGINE })
    const b = await store.crearPedidoEjecucion({ processId: 'saldos', domainId: 'finanzas', byUser: 'b@x', engine: ENGINE })
    expect(await store.tomarReservaEjecucion(ENGINE, a, '2027-01-05T15:30:00Z')).toBe(true)
    expect(await store.tomarReservaEjecucion({ workspaceId: 'ws-1', itemId: 'item-a' }, b, '2027-01-05T15:30:00Z')).toBe(false)
    // Control: otro item del motor sí se reserva — el rechazo es por el índice, no un portazo.
    expect(await store.tomarReservaEjecucion(ENGINE_B, b, '2027-01-05T15:30:00Z')).toBe(true)
    // Liberar solo suelta la reserva del pedido dueño.
    await store.liberarReservaEjecucion(ENGINE, b)
    expect((await store.reservaEjecucion(ENGINE))?.pedidoId).toBe(a)
    await store.liberarReservaEjecucion(ENGINE, a)
    expect(await store.reservaEjecucion(ENGINE)).toBeNull()
  })
})

// ─── Autorización del proceso (la parte que es del servicio) ──────────────────────────────────
describe('ejecutar · el proceso tiene que ser del dominio y declarar `ejecutar`', () => {
  it('proceso de otro dominio, sin `ejecutar`, desconocido o vacío: se niega sin registrar ni disparar', async () => {
    const h = await arnes()
    await expect(h.svc.ejecutar('finanzas', 'asistencia', 'a@x')).rejects.toThrow(/Proceso desconocido en el dominio: asistencia/)
    await expect(h.svc.ejecutar('finanzas', 'sin_ejecutar', 'a@x')).rejects.toThrow(/no declara `ejecutar`/)
    await expect(h.svc.ejecutar('finanzas', 'inexistente', 'a@x')).rejects.toThrow(/Proceso desconocido/)
    await expect(h.svc.ejecutar('finanzas', '', 'a@x')).rejects.toThrow(/Proceso desconocido/)
    await expect(h.svc.preparar('finanzas', 'asistencia')).rejects.toThrow(/Proceso desconocido/)
    expect(h.motor.disparos).toEqual([])
    expect(await h.store.pedidosEjecucionDeProceso('asistencia')).toEqual([])
    // Control: el mismo proceso, desde SU dominio, dispara.
    expect((await h.svc.ejecutar('personas', 'asistencia', 'a@x')).disparada).toBe(true)
    expect(h.motor.disparos).toHaveLength(1)
  })
})

// ─── La guarda viva ───────────────────────────────────────────────────────────────────────────
describe('ejecutar · guarda viva sobre jobs/instances', () => {
  it.each(['InProgress', 'NotStarted'])('una corrida %s ajena impide disparar y lo dice («no la lanzó Mira»)', async (estado) => {
    const h = await arnes()
    h.motor.instancias.set('ITEM-A', [{ id: 'ajena-1', estado, startedAt: '2027-01-05T13:40:00Z' }])
    const r = await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    expect(r.disparada).toBe(false)
    expect(r.mensaje).toBe('No se lanzó: ya hay una corrida en curso desde las 10:40 (no la lanzó Mira).')
    expect(h.motor.disparos).toEqual([])
    expect(await h.store.reservaEjecucion(ENGINE)).toBeNull() // la negativa suelta la reserva
  })

  it('una corrida en curso lanzada desde Mira se atribuye a quien la lanzó', async () => {
    const h = await arnes()
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'primera@x')).disparada).toBe(true)
    const r = await h.svc.ejecutar('finanzas', 'saldos', 'segunda@x')
    expect(r.disparada).toBe(false)
    expect(r.mensaje).toContain('lanzada por primera@x')
    expect(h.motor.disparos).toHaveLength(1)
  })

  it('si el store no responde la atribución, dice «no se pudo saber», no «no la lanzó Mira», y lo registra', async () => {
    const h = await arnes()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.motor.instancias.set('ITEM-A', [{ id: 'quien-sabe', estado: 'InProgress', startedAt: '2027-01-05T13:40:00Z' }])
    h.store.pedidoEjecucionDeInstancia = async () => { throw new Error('disco lleno') }
    const r = await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    expect(r.mensaje).toBe('No se lanzó: ya hay una corrida en curso desde las 10:40 (no se pudo saber quién la lanzó).')
    expect(err.mock.calls.flat().join(' ')).toContain('disco lleno')
    await expect(h.svc.lanzadaPor('quien-sabe')).rejects.toThrow('disco lleno')
    // Control: con el store sano, la misma corrida ajena dice «no la lanzó Mira» y lanzadaPor da null.
    h.store.pedidoEjecucionDeInstancia = SqliteGovernanceStore.prototype.pedidoEjecucionDeInstancia.bind(h.store)
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'a@x')).mensaje).toContain('(no la lanzó Mira)')
    expect(await h.svc.lanzadaPor('quien-sabe')).toBeNull()
  })

  it('si la lectura del motor falla, no dispara y lo dice', async () => {
    const h = await arnes()
    h.motor.leerFalla = 'fabric-job-status: listInstances falló (503)'
    const r = await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    expect(r).toMatchObject({ disparada: false })
    expect(r.mensaje).toContain('no se pudo leer el estado del motor (fabric-job-status: listInstances falló (503))')
    expect(h.motor.disparos).toEqual([])
    // Control: con el motor legible, el mismo pedido dispara.
    h.motor.leerFalla = undefined
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'a@x')).disparada).toBe(true)
  })

  it('un estado que no conocemos no dispara (no se lee como NotStarted ni como terminado)', async () => {
    const h = await arnes()
    h.motor.instancias.set('ITEM-A', [{ id: 'rara', estado: 'Pausing', startedAt: '2027-01-05T13:00:00Z' }])
    const r = await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    expect(r.disparada).toBe(false)
    expect(r.mensaje).toContain('«Pausing»')
    expect(h.motor.disparos).toEqual([])
    // Control: la misma instancia en un estado terminal conocido no bloquea.
    h.motor.instancias.set('ITEM-A', [{ id: 'rara', estado: 'Failed', startedAt: '2027-01-05T13:00:00Z', endedAt: '2027-01-05T13:05:00Z' }])
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'a@x')).disparada).toBe(true)
  })
})

// ─── Enfriamiento ─────────────────────────────────────────────────────────────────────────────
describe('ejecutar · enfriamiento desde la última corrida lanzada por Mira', () => {
  it('dentro de minIntervalo se niega con la hora en que se podrá; pasado, dispara', async () => {
    const h = await arnes({ decls: { saldos: { ...DECL, minIntervaloSeg: 3600 } } })
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'a@x')).disparada).toBe(true)
    h.avanzar(10 * 60_000)
    h.terminar('ITEM-A', 'Completed', '2027-01-05T14:10:00Z')
    h.avanzar(30 * 60_000) // 14:40Z: 30 min después del fin
    const r = await h.svc.ejecutar('finanzas', 'saldos', 'b@x')
    expect(r.disparada).toBe(false)
    expect(r.mensaje).toBe('No se lanzó: la última corrida lanzada desde Mira terminó a las 11:10; se puede volver a lanzar desde las 12:10.')
    h.avanzar(31 * 60_000) // 15:11Z: 61 min después del fin
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'b@x')).disparada).toBe(true)
    expect(h.motor.disparos).toHaveLength(2)
  })

  it('51 rechazos no sacan de vista la corrida previa: el enfriamiento sigue negando (sin ventana)', async () => {
    const h = await arnes({ decls: { saldos: { ...DECL, minIntervaloSeg: 3600 } } })
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'a@x')).disparada).toBe(true)
    h.terminar('ITEM-A', 'Completed', '2027-01-05T14:10:00Z')
    h.avanzar(20 * 60_000) // 14:20Z: dentro del enfriamiento
    // Cada rechazo es una fila: 51 bastan para empujar la corrida previa fuera de una ventana de 50.
    for (let i = 0; i < 51; i++) expect((await h.svc.ejecutar('finanzas', 'saldos', `r${i}@x`)).disparada).toBe(false)
    const r = await h.svc.ejecutar('finanzas', 'saldos', 'b@x')
    expect(r.mensaje).toContain('se puede volver a lanzar desde las 12:10')
    expect(h.motor.disparos).toHaveLength(1)
    // Control: pasado el plazo, el mismo pedido dispara.
    h.avanzar(51 * 60_000)
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'b@x')).disparada).toBe(true)
  })

  it('una corrida que no lanzó Mira no cuenta para el enfriamiento (control del anterior)', async () => {
    const h = await arnes({ decls: { saldos: { ...DECL, minIntervaloSeg: 3600 } } })
    h.motor.instancias.set('ITEM-A', [{ id: 'ajena', estado: 'Completed', startedAt: '2027-01-05T13:50:00Z', endedAt: '2027-01-05T13:59:00Z' }])
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'a@x')).disparada).toBe(true)
  })
})

// ─── La reserva en el servicio ────────────────────────────────────────────────────────────────
describe('ejecutar · reserva: uno solo dispara, y se libera al terminar, al fallar el POST o al vencer', () => {
  it('dos pedidos simultáneos sobre el mismo item: uno solo dispara', async () => {
    const h = await arnes()
    let abrir!: () => void
    h.motor.compuerta = new Promise<void>((r) => { abrir = r })
    const ambos = Promise.all([h.svc.ejecutar('finanzas', 'saldos', 'a@x'), h.svc.ejecutar('finanzas', 'saldos', 'b@x')])
    abrir()
    const rs = await ambos
    expect(rs.filter((r) => r.disparada)).toHaveLength(1)
    expect(rs.find((r) => !r.disparada)?.mensaje).toMatch(/ya hay un pedido en curso de (a|b)@x desde las 11:00/)
    expect(h.motor.disparos).toHaveLength(1)
  })

  it('control: dos pedidos simultáneos sobre items distintos disparan los dos', async () => {
    const h = await arnes()
    let abrir!: () => void
    h.motor.compuerta = new Promise<void>((r) => { abrir = r })
    const ambos = Promise.all([h.svc.ejecutar('finanzas', 'saldos', 'a@x'), h.svc.ejecutar('finanzas', 'otro', 'b@x')])
    abrir()
    expect((await ambos).every((r) => r.disparada)).toBe(true)
    expect(h.motor.disparos).toHaveLength(2)
  })

  it('se libera al ver la instancia terminada (vuelta del lazo); mientras corre, no', async () => {
    const h = await arnes()
    await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    h.motor.instancias.get('ITEM-A')![0].estado = 'InProgress'
    await h.svc.tick()
    expect(await h.store.reservaEjecucion(ENGINE)).not.toBeNull() // control: en curso, sigue tomada
    expect((await h.store.pedidosEjecucionAbiertos())).toHaveLength(1)
    h.terminar('ITEM-A', 'Completed', '2027-01-05T14:20:00Z')
    await h.svc.tick()
    expect(await h.store.reservaEjecucion(ENGINE)).toBeNull()
    const [p] = await h.store.pedidosEjecucionDeProceso('saldos')
    expect(p).toMatchObject({ resultado: 'ok', finAt: '2027-01-05T14:20:00Z', instanceId: 'inst-1' })
  })

  it('una falla de la corrida cierra «fallo» con el motivo del motor', async () => {
    const h = await arnes()
    await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    h.terminar('ITEM-A', 'Failed', '2027-01-05T14:05:00Z', 'SystemExit: casilla llena')
    await h.svc.tick()
    const [p] = await h.store.pedidosEjecucionDeProceso('saldos')
    expect(p).toMatchObject({ resultado: 'fallo', motivo: 'Failed: SystemExit: casilla llena' })
    expect(await h.store.reservaEjecucion(ENGINE)).toBeNull()
  })

  it('la vuelta del lazo con el motor ilegible no cierra nada y lo registra (no lo traga)', async () => {
    const h = await arnes()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    h.motor.leerFalla = 'listInstances falló (503)'
    await h.svc.tick()
    expect((await h.store.pedidosEjecucionAbiertos())).toHaveLength(1)
    expect(err.mock.calls.flat().join(' ')).toContain('listInstances falló (503)')
  })

  it('se libera si el POST falla, y el pedido queda «no-disparo» con su motivo', async () => {
    const h = await arnes()
    h.motor.dispararFalla = 'fabric-jobs: run-now falló (403) para item \'ITEM-A\': sin permiso'
    const r = await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    expect(r.disparada).toBe(false)
    expect(r.mensaje).toContain('No se pudo lanzar: fabric-jobs: run-now falló (403)')
    expect(await h.store.reservaEjecucion(ENGINE)).toBeNull()
    expect((await h.store.pedidosEjecucionDeProceso('saldos'))[0]).toMatchObject({ resultado: 'no-disparo' })
    // Control: con el POST sano, el siguiente pedido dispara (la reserva quedó libre de verdad).
    h.motor.dispararFalla = undefined
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'a@x')).disparada).toBe(true)
  })

  it('se libera al cumplirse reservaMax sin ver el fin; antes, no', async () => {
    const h = await arnes()
    await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    h.motor.instancias.get('ITEM-A')![0].estado = 'InProgress'
    h.avanzar(89 * 60_000)
    await h.svc.tick()
    expect(await h.store.reservaEjecucion(ENGINE)).not.toBeNull() // control: a los 89 min sigue
    h.avanzar(2 * 60_000)
    await h.svc.tick()
    expect(await h.store.reservaEjecucion(ENGINE)).toBeNull()
    const [p] = await h.store.pedidosEjecucionDeProceso('saldos')
    expect(p.resultado).toBe('sin-cierre')
    expect(p.motivo).toContain('sin ver el fin de la corrida inst-1')
    // La guarda viva sigue protegiendo: la corrida vive, así que no se lanza otra aunque la reserva venció.
    const r = await h.svc.ejecutar('finanzas', 'saldos', 'b@x')
    expect(r.disparada).toBe(false)
    expect(r.mensaje).toContain('lanzada por a@x')
  })

  it('un pedido nuevo concilia la reserva de una corrida ya terminada sin esperar la vuelta del lazo', async () => {
    const h = await arnes()
    await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    h.terminar('ITEM-A', 'Completed', '2027-01-05T14:03:00Z')
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'b@x')).disparada).toBe(true)
    const [nuevo, viejo] = await h.store.pedidosEjecucionDeProceso('saldos')
    expect(viejo).toMatchObject({ resultado: 'ok', byUser: 'a@x' })
    expect(nuevo).toMatchObject({ byUser: 'b@x', instanceId: 'inst-2' })
  })
})

// ─── Registro y argumentos ────────────────────────────────────────────────────────────────────
describe('ejecutar · registro del pedido y línea en el registro de actos', () => {
  it('fila por pedido (proceso, dominio, correo, instante, instancia, resultado) y actos de disparo y cierre', async () => {
    const h = await arnes()
    await h.svc.ejecutar('finanzas', 'saldos', 'quien@x')
    h.terminar('ITEM-A', 'Completed', '2027-01-05T14:20:00Z')
    await h.svc.tick()
    const [p] = await h.store.pedidosEjecucionDeProceso('saldos')
    expect(p).toMatchObject({
      processId: 'saldos', domainId: 'finanzas', byUser: 'quien@x', pedidoAt: '2027-01-05T14:00:00.000Z',
      disparadaAt: '2027-01-05T14:00:00.000Z', instanceId: 'inst-1', resultado: 'ok', engineItem: 'ITEM-A',
    })
    expect(h.audit.map((a) => [a['type'], a['resultado']])).toEqual([
      ['frescura-ejecutar', 'disparada'],
      ['frescura-ejecutar-cierre', 'ok'],
    ])
    expect(h.audit[0]).toMatchObject({ process: 'saldos', domain: 'finanzas', by: 'quien@x', instance: 'inst-1' })
  })

  it('un rechazo también deja fila y acto (es un pedido), pero no es el estado del proceso', async () => {
    const h = await arnes()
    h.motor.instancias.set('ITEM-A', [{ id: 'ajena', estado: 'InProgress', startedAt: '2027-01-05T13:40:00Z' }])
    await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    expect((await h.store.pedidosEjecucionDeProceso('saldos'))[0]).toMatchObject({ resultado: 'rechazado', byUser: 'a@x' })
    expect(h.audit[0]).toMatchObject({ type: 'frescura-ejecutar', resultado: 'rechazado' })
    const est = await h.svc.estado('finanzas')
    expect(est.find((e) => e.processId === 'saldos')?.ultimo).toBeUndefined()
  })

  it('`argumentos` declarados viajan al disparo; sin ellos, no viaja nada', async () => {
    const h = await arnes({ decls: { saldos: { ...DECL, argumentos: '--corte 2027-01-05' }, otro: DECL } })
    await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    await h.svc.ejecutar('finanzas', 'otro', 'a@x')
    expect(h.motor.disparos).toEqual([
      { engine: ENGINE, argumentos: '--corte 2027-01-05' },
      { engine: ENGINE_B },
    ])
  })

  it('estado(): 21 rechazos sobre una corrida en curso no le borran el «En curso» (sin ventana)', async () => {
    const h = await arnes()
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'a@x')).disparada).toBe(true)
    h.motor.instancias.get('ITEM-A')![0]!.estado = 'InProgress'
    for (let i = 0; i < 21; i++) expect((await h.svc.ejecutar('finanzas', 'saldos', `r${i}@x`)).disparada).toBe(false)
    const ultimo = (await h.svc.estado('finanzas')).find((e) => e.processId === 'saldos')?.ultimo
    expect(ultimo).toMatchObject({ byUser: 'a@x', instanceId: 'inst-1' })
    expect(ultimo?.cerradaAt).toBeUndefined()
  })

  it('estado(): un pedido que quedó abierto sin disparar no es «En curso»; el estado sigue en la última corrida', async () => {
    const h = await arnes()
    expect((await h.svc.ejecutar('finanzas', 'saldos', 'a@x')).disparada).toBe(true)
    h.terminar('ITEM-A', 'Completed', '2027-01-05T14:05:00Z')
    await h.svc.tick()
    // El pedido a medias: algo lanzó entre crearlo y cerrarlo (un store que falla, un nodo que cae).
    h.store.reservaEjecucion = async () => { throw new Error('store caído') }
    await expect(h.svc.ejecutar('finanzas', 'saldos', 'b@x')).rejects.toThrow('store caído')
    expect(await h.store.pedidosEjecucionAbiertos()).toMatchObject([{ byUser: 'b@x' }])
    const ultimo = (await h.svc.estado('finanzas')).find((e) => e.processId === 'saldos')?.ultimo
    expect(ultimo).toMatchObject({ byUser: 'a@x', resultado: 'ok' })
  })

  it('estado(): solo los procesos del dominio que declaran `ejecutar`, con su último pedido', async () => {
    const h = await arnes()
    await h.svc.ejecutar('finanzas', 'saldos', 'a@x')
    const est = await h.svc.estado('finanzas')
    expect(est.map((e) => e.processId).sort()).toEqual(['otro', 'saldos'])
    expect(est.find((e) => e.processId === 'saldos')?.ultimo).toMatchObject({ byUser: 'a@x', instanceId: 'inst-1' })
    expect((await h.svc.estado('personas')).map((e) => e.processId)).toEqual(['asistencia'])
  })
})

// ─── El esquema: aditivo, sin bump ────────────────────────────────────────────────────────────
// La vuelta atrás depende de que el anillo anterior (0.57.0, SCHEMA_VERSION 1) abra este archivo: el
// gate de `sqlite.ts` solo se niega si `user_version` del archivo es MAYOR que la soportada. Este test
// fija el lado de acá (las tablas nacen sin subir la versión ni dejar respaldo pre-migración); el lado
// del anillo anterior se midió con su propio código (ver el PR).
describe('ejecutar · el esquema del store es aditivo', () => {
  it('abrir un store existente crea tabla e índice únicos nuevos, y user_version sigue en 1 sin respaldo', async () => {
    expect(SCHEMA_VERSION).toBe(1)
    const dir = mkdtempSync(join(tmpdir(), 'ejecutar-esquema-'))
    const file = join(dir, 'governance.sqlite')
    // Un archivo «de antes»: el store completo menos las tablas nuevas.
    const previo = await SqliteGovernanceStore.open(file, SEED)
    await previo.close()
    const crudo = await openSqliteDb(file)
    crudo.run('DROP INDEX idx_proceso_ejecucion_reserva_item')
    crudo.run('DROP TABLE proceso_ejecucion_reserva')
    crudo.run('DROP TABLE proceso_ejecucion')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(file, Buffer.from(crudo.export()))
    crudo.close()

    const s = await SqliteGovernanceStore.open(file, SEED)
    await s.close()
    const db = await openSqliteDb(file)
    expect(selectAll(db, 'PRAGMA user_version')[0]?.['user_version']).toBe(1)
    const idx = selectAll(db, "SELECT sql FROM sqlite_master WHERE name = 'idx_proceso_ejecucion_reserva_item'")[0]?.['sql']
    expect(String(idx)).toMatch(/^CREATE UNIQUE INDEX/)
    db.close()
    expect(readdirSync(dir).filter((f) => f.includes('.bak'))).toEqual([])
  })
})
