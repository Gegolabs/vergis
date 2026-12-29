import { describe, it, expect } from 'vitest'
import { SqliteGovernanceStore, runLogFileName, type IntakeSlot, type OneLakeEntry, type OneLakeListing, type RunRecord } from '@vergis/capabilities'
import { createIntakeLoop, messageIdDeActo, type IntakeLoopDeps } from '../server/intake-loop'
import { composeCargaUserNotice, createSinks, crearTopePorHora, DEFAULT_UPLOADER_MAX_PER_HOUR, esDestinatarioValido, fanout, parseNotifyConfig, uploaderFailureMaxPerHour, type Notification } from '../server/notify'
import { buildMime, type MailMessage } from '../server/smtp'

/**
 * Carga por correo · P4 (work/462 del lab): el aviso de desenlace.
 *
 *  - `procesada` avisa «cargado», también a quien cargó por la pantalla (work/417 §2 A);
 *  - una carga que llegó por correo recibe el aviso EN EL HILO de su correo: el Message-ID sale del
 *    `acto_ref` de su fila (P1) y entra en `In-Reply-To`/`References`, solo para quien la mandó;
 *  - el correo lleva el `Reply-To` que declara la instancia (el buzón de cargas), no uno fijo;
 *  - un tope de avisos por persona y por hora frena un bucle.
 *
 * Cada mecanismo con su control negativo. El store es el real (SQLite en memoria); el `acto_ref` se
 * inyecta en la lectura porque la columna la agrega P1, y este hito tiene que funcionar con o sin ella.
 */
const T0 = Date.parse('2026-12-29T12:00:00.000Z')
const iso = (min: number): string => new Date(T0 + min * 60_000).toISOString()
const LANDING = 'Files/intake/ventas'
const PROC = 'Files/intake/_processed/ventas'
const UPLOADER = 'ana@ejemplo.cl'
const MID = '<e.cb921bb5e7b5e86a5355521657347738@soveria.ai>'

async function arnes(opts: { slot?: Partial<IntakeSlot>; archivados?: OneLakeEntry[] } = {}) {
  const store = await SqliteGovernanceStore.open(null, {})
  const slot: IntakeSlot = { id: 'ventas', label: 'Ventas', domain: 'd', target: { workspaceId: 'W', lakehouseId: 'L', path: LANDING }, trigger: { processRef: 'P' }, ...opts.slot }
  const runs: RunRecord[] = []
  const logs: Record<string, string> = {}
  const landing: OneLakeEntry[] = []
  const avisos: Notification[] = []
  const logLines: string[] = []
  /** `acto_ref` por id de carga: lo que P1 guardará en la fila. */
  const actos: Record<number, string> = {}
  const orig = store.listUploadsNoFinales.bind(store)
  store.listUploadsNoFinales = async (slotId, limit) => (await orig(slotId, limit)).map((r) => (actos[r.id] != null ? { ...r, actoRef: actos[r.id] } : r))
  const deps: IntakeLoopDeps = {
    slots: () => [slot],
    landing: async (): Promise<OneLakeListing> => ({ kind: 'ok', entries: [...landing] }),
    runs: async () => [...runs],
    retiros: async () => [],
    store,
    runLogs: {
      list: async () => Object.keys(logs).map((s) => ({ path: `Files/code/_logs/${runLogFileName(s)}`, isDirectory: false, size: 1, lastModified: s })),
      read: async (_s, path) => Object.entries(logs).find(([s]) => path.endsWith(runLogFileName(s)))?.[1] ?? null,
    },
    notifyUploader: async (n) => void avisos.push(n),
    domains: [{ id: 'd', label: 'Dominio' }],
    log: (l) => void logLines.push(l),
    now: () => T0 + 30 * 60_000,
  }
  if (opts.archivados) {
    const a = opts.archivados
    deps.archivados = async () => a
  }
  const loop = createIntakeLoop(deps, { publicUrl: 'https://mira.ejemplo.cl', pollMs: 600_000 })
  const subir = (filename: string, min: number, origen: 'upload' | 'correo' = 'upload') =>
    store.recordUpload({ slotId: 'ventas', filename, sha256: 'a'.repeat(64), bytes: 10, uploadedBy: UPLOADER, uploadedAt: iso(min), ok: true, triggered: true, origen })
  /** Una corrida terminada que declara `texto` en su log. */
  const corrida = (inicio: number, texto: string | null, status: RunRecord['status'] = 'Completed') => {
    runs.push({ startedAt: iso(inicio), endedAt: iso(inicio + 1), status })
    if (texto != null) logs[iso(inicio)] = texto
  }
  return { store, avisos, logLines, actos, loop, subir, corrida, landing }
}

describe('P4 · procesada avisa «cargado»', () => {
  it('una carga por pantalla que el job declara ✔ recibe el aviso de éxito, sin hilo', async () => {
    const a = await arnes()
    await a.subir('x.xlsx', 0)
    a.corrida(5, '[intake] ✔ procesado: x.xlsx\n')
    await a.loop.tick()
    expect(a.avisos).toHaveLength(1)
    const n = a.avisos[0]!
    expect(n).toMatchObject({ severity: 'ok', title: 'Tu archivo «x.xlsx» quedó cargado' })
    expect(n.lines).toContain('La conversión lo procesó y declaró este archivo como cargado.')
    expect(n.lines.join('\n')).not.toMatch(/Motivo|Qué hacer|corrijas/)
    expect(n.inReplyTo).toBeUndefined()
    expect(n.data).toMatchObject({ desenlace: 'procesada', uploadedBy: UPLOADER, inReplyTo: null })
  })

  it('la falla sigue avisando con su texto («falló: motivo»), distinto del éxito', async () => {
    const a = await arnes()
    await a.subir('x.xlsx', 0)
    a.corrida(5, '[intake] ✖ fallido: x.xlsx — falta la columna fecha\n', 'Failed')
    a.landing.push({ path: `${LANDING}/x.xlsx`, isDirectory: false, size: 10, lastModified: iso(0) })
    await a.loop.tick()
    expect(a.avisos.map((n) => [n.severity, n.title])).toEqual([['warning', 'Tu archivo «x.xlsx» no pudo procesarse']])
    expect(a.avisos[0]!.lines).toContain('Motivo: falta la columna fecha')
  })

  it('control negativo: `⚠ saltado` sigue sin correo', async () => {
    const a = await arnes()
    await a.subir('x.xlsx', 0)
    a.corrida(5, '[intake] ⚠ saltado: x.xlsx — ya estaba cargado\n')
    await a.loop.tick()
    expect(a.avisos).toHaveLength(0)
  })

  it('el «cargado» del puente histórico NO avisa: es una inferencia sobre una carga anterior al contrato', async () => {
    const contrato = { contratoDesde: iso(24 * 60), target: { workspaceId: 'W', lakehouseId: 'L', path: LANDING, processed: PROC } }
    const a = await arnes({ slot: contrato, archivados: [{ path: `${PROC}/x.xlsx`, isDirectory: false, size: 10, lastModified: iso(2) }] })
    const id = await a.subir('x.xlsx', 0)
    a.corrida(1, null) // sin log: nadie declaró nada; el puente infiere por la copia archivada
    await a.loop.tick()
    expect((await a.store.listUploads('ventas', 10)).find((r) => r.id === id)?.desenlace).toBe('procesada')
    expect(a.avisos).toHaveLength(0)
  })

  it('control del anterior: la MISMA carga, declarada ✔ por el job, sí avisa (lo que calla es el puente, no la fecha)', async () => {
    const contrato = { contratoDesde: iso(24 * 60), target: { workspaceId: 'W', lakehouseId: 'L', path: LANDING, processed: PROC } }
    const a = await arnes({ slot: contrato, archivados: [{ path: `${PROC}/x.xlsx`, isDirectory: false, size: 10, lastModified: iso(2) }] })
    await a.subir('x.xlsx', 0)
    a.corrida(1, '[intake] ✔ procesado: x.xlsx\n')
    await a.loop.tick()
    expect(a.avisos.map((n) => n.title)).toEqual(['Tu archivo «x.xlsx» quedó cargado'])
  })
})

describe('P4 · el aviso de una carga por correo va en el hilo de su correo', () => {
  it('con el Message-ID en el acto, el aviso lo lleva en `inReplyTo`', async () => {
    const a = await arnes()
    const id = await a.subir('x.xlsx', 0, 'correo')
    a.actos[id] = MID
    a.corrida(5, '[intake] ✔ procesado: x.xlsx\n')
    await a.loop.tick()
    expect(a.avisos).toHaveLength(1)
    expect(a.avisos[0]!.inReplyTo).toBe(MID)
    expect(a.avisos[0]!.data['inReplyTo']).toBe(MID)
  })

  it('una falla por correo también va en el hilo', async () => {
    const a = await arnes()
    const id = await a.subir('x.xlsx', 0, 'correo')
    a.actos[id] = JSON.stringify({ messageId: MID, from: UPLOADER })
    a.corrida(5, '[intake] ✖ fallido: x.xlsx — falta la columna fecha\n', 'Failed')
    a.landing.push({ path: `${LANDING}/x.xlsx`, isDirectory: false, size: 10, lastModified: iso(0) })
    await a.loop.tick()
    expect(a.avisos[0]).toMatchObject({ severity: 'warning', inReplyTo: MID })
  })

  it('tolerante: una carga por correo SIN acto legible avisa igual, fuera del hilo, y lo dice en el log', async () => {
    const a = await arnes()
    await a.subir('x.xlsx', 0, 'correo') // la fila no trae acto_ref (P1 todavía no la escribe)
    a.corrida(5, '[intake] ✔ procesado: x.xlsx\n')
    await a.loop.tick()
    expect(a.avisos).toHaveLength(1)
    expect(a.avisos[0]!.inReplyTo).toBeUndefined()
    expect(a.logLines.some((l) => l.includes('sin Message-ID legible') && l.includes('fuera del hilo'))).toBe(true)
  })

  it('control negativo: una carga por PANTALLA no se cuelga de ningún hilo aunque su fila traiga un acto', async () => {
    const a = await arnes()
    const id = await a.subir('x.xlsx', 0, 'upload')
    a.actos[id] = MID
    a.corrida(5, '[intake] ✔ procesado: x.xlsx\n')
    await a.loop.tick()
    expect(a.avisos[0]!.inReplyTo).toBeUndefined()
  })
})

describe('P4 · m1 · el lazo no avisa a un uploadedBy que no es una dirección única', () => {
  for (const [caso, malo] of [['CR/LF', 'ana@ejemplo.cl\r\nBcc: otro@x.cl'], ['coma', 'ana@ejemplo.cl,otro@x.cl']] as const) {
    it(`con ${caso}: sin aviso y queda en el log`, async () => {
      const a = await arnes()
      await a.store.recordUpload({ slotId: 'ventas', filename: 'x.xlsx', sha256: 'a'.repeat(64), bytes: 10, uploadedBy: malo, uploadedAt: iso(0), ok: true, triggered: true, origen: 'correo' })
      a.corrida(5, '[intake] ✔ procesado: x.xlsx\n')
      await a.loop.tick()
      expect(a.avisos).toHaveLength(0)
      expect(a.logLines.some((l) => l.includes('sin aviso') && l.includes('no es una dirección'))).toBe(true)
    })
  }

  it('control: la misma carga con la dirección limpia sí avisa', async () => {
    const a = await arnes()
    await a.subir('x.xlsx', 0, 'correo')
    a.corrida(5, '[intake] ✔ procesado: x.xlsx\n')
    await a.loop.tick()
    expect(a.avisos).toHaveLength(1)
  })
})

describe('P4 · messageIdDeActo (el punto de unión con P1)', () => {
  it('lee el Message-ID solo, el JSON con messageId y el texto con «Message-ID:»', () => {
    expect(messageIdDeActo(MID)).toBe(MID)
    expect(messageIdDeActo(`  ${MID}  `)).toBe(MID)
    expect(messageIdDeActo(JSON.stringify({ messageId: MID }))).toBe(MID)
    expect(messageIdDeActo(JSON.stringify({ message_id: MID }))).toBe(MID)
    expect(messageIdDeActo(`Message-ID: ${MID}; from=<${UPLOADER}>`)).toBe(MID)
    expect(messageIdDeActo(`from=<${UPLOADER}>; message-id=${MID}`)).toBe(MID)
  })

  it('controles negativos: nada que no sea un Message-ID con forma, y nunca «el primer <…>»', () => {
    for (const v of [undefined, null, '', '   ', 'no-es', '{roto', JSON.stringify({ messageId: 'sin-angulos@x' }), JSON.stringify({ otro: MID }), `<a@x>\r\nBcc: b@x`, `Message-ID: <a b@x>`])
      expect(messageIdDeActo(v)).toBeUndefined()
    // La dirección del remitente también va entre ángulos: sin la etiqueta, no se adivina.
    expect(messageIdDeActo(`from <${UPLOADER}> acto ${MID}`)).toBeUndefined()
  })
})

describe('P4 · el destino email: Reply-To de la instancia, hilo solo a quien mandó, y tope por hora', () => {
  const destino = {
    id: 'aviso-usuario',
    type: 'email-smtp',
    events: ['cargas-usuario'],
    smtp: { host: 'smtp.relay.cl', port: 587 },
    from: 'Mira <mira@x.cl>',
    to: ['$uploader', 'ops@x.cl'],
    replyTo: 'cargas-mira@cliente.cl',
  }
  const aviso = (over: Partial<Notification> = {}, quien = UPLOADER): Notification => ({ severity: 'ok', title: 'Tu archivo «x.xlsx» quedó cargado', lines: [], links: [], data: { uploadedBy: quien }, ...over })
  const capturar = (cfgDoc: unknown, tope = crearTopePorHora(() => T0)) => {
    const mails: MailMessage[] = []
    const sinks = createSinks(parseNotifyConfig(cfgDoc), undefined, async (_c, m) => void mails.push(m), { tope })
    return { sinks, mails }
  }

  it('el Reply-To es el que declara la instancia; sin declararlo, no hay Reply-To', async () => {
    const con = capturar({ destinations: [destino] })
    await con.sinks[0]!.send(aviso())
    expect(con.mails[0]!.replyTo).toBe('cargas-mira@cliente.cl')
    const { replyTo: _r, ...sinReply } = destino
    const sin = capturar({ destinations: [sinReply] })
    await sin.sinks[0]!.send(aviso())
    expect(sin.mails[0]!.replyTo).toBeUndefined()
  })

  it('en el hilo, el aviso va SOLO a quien mandó el correo, con In-Reply-To; una falla suelta conserva las copias', async () => {
    const { sinks, mails } = capturar({ destinations: [destino] })
    await sinks[0]!.send(aviso({ severity: 'warning', inReplyTo: MID }))
    await sinks[0]!.send(aviso({ severity: 'warning' }))
    expect(mails[0]).toMatchObject({ to: [UPLOADER], inReplyTo: MID })
    expect(mails[1]!.to).toEqual([UPLOADER, 'ops@x.cl'])
    expect(mails[1]!.inReplyTo).toBeUndefined()
    // Y el MIME que sale por el relay lleva el hilo y el Reply-To.
    const mime = buildMime(mails[0]!, T0)
    expect(mime).toContain(`In-Reply-To: ${MID}\r\n`)
    expect(mime).toContain(`References: ${MID}\r\n`)
    expect(mime).toContain('Reply-To: cargas-mira@cliente.cl\r\n')
  })

  it('un inReplyTo sin forma de Message-ID no entra al correo: sale suelto y completo', async () => {
    const { sinks, mails } = capturar({ destinations: [destino] })
    await sinks[0]!.send(aviso({ severity: 'warning', inReplyTo: '<a@x>\r\nBcc: b@x' }))
    expect(mails[0]!.inReplyTo).toBeUndefined()
    expect(mails[0]!.to).toEqual([UPLOADER, 'ops@x.cl'])
  })

  it('el tope corta al pasar N por hora a la MISMA persona; otra persona no se ve afectada; pasada la hora, vuelve', async () => {
    const reloj = { ms: T0 }
    const { sinks, mails } = capturar({ destinations: [{ ...destino, uploaderMaxPerHour: 2 }] }, crearTopePorHora(() => reloj.ms))
    await sinks[0]!.send(aviso())
    await sinks[0]!.send(aviso({}, 'ANA@ejemplo.cl')) // misma persona, otra caja
    await expect(sinks[0]!.send(aviso())).rejects.toThrow(/tope de 2 avisos de éxito por hora a ana@ejemplo.cl alcanzado/)
    await sinks[0]!.send(aviso({}, 'beto@ejemplo.cl'))
    reloj.ms = T0 + 3_600_000
    await sinks[0]!.send(aviso())
    expect(mails.map((m) => m.to[0])).toEqual([UPLOADER, 'ANA@ejemplo.cl', 'beto@ejemplo.cl', UPLOADER])
  })

  it('sin declararlo rige el tope por omisión, y el fan-out loguea el corte sin tumbar a los demás destinos', async () => {
    const { sinks, mails } = capturar({ destinations: [destino] })
    for (let i = 0; i < DEFAULT_UPLOADER_MAX_PER_HOUR; i++) await sinks[0]!.send(aviso())
    const logs: string[] = []
    await fanout(sinks, aviso(), (l) => void logs.push(l))
    expect(mails).toHaveLength(DEFAULT_UPLOADER_MAX_PER_HOUR)
    expect(logs[0]).toMatch(/notify\[aviso-usuario\]: .*tope de 20 avisos de éxito por hora/)
  })

  it('M1 · los éxitos no gastan el cupo de las fallas: 25 «cargado» en la hora no callan la falla 26', async () => {
    const { sinks, mails } = capturar({ destinations: [destino] })
    const logs: string[] = []
    for (let i = 0; i < 25; i++) await fanout(sinks, aviso(), (l) => void logs.push(l))
    expect(mails).toHaveLength(DEFAULT_UPLOADER_MAX_PER_HOUR) // los éxitos sí se toparon
    await sinks[0]!.send(aviso({ severity: 'warning', title: 'Tu archivo «x.xlsx» no pudo procesarse' }))
    expect(mails).toHaveLength(DEFAULT_UPLOADER_MAX_PER_HOUR + 1)
    expect(mails.at(-1)!.subject).toContain('no pudo procesarse')
  })

  it('M1 · las fallas tienen su propio tope, mucho más alto (contra el bucle desbocado)', async () => {
    const { sinks, mails } = capturar({ destinations: [{ ...destino, uploaderMaxPerHour: 2 }] })
    const max = uploaderFailureMaxPerHour(2)
    expect(max).toBe(100)
    for (let i = 0; i < max; i++) await sinks[0]!.send(aviso({ severity: 'warning' }))
    await expect(sinks[0]!.send(aviso({ severity: 'warning' }))).rejects.toThrow(/tope de 100 avisos de falla por hora/)
    expect(mails).toHaveLength(max)
    expect(uploaderFailureMaxPerHour(40)).toBe(200)
  })

  it('M1 · un envío SMTP que falla no gasta cupo', async () => {
    const tope = crearTopePorHora(() => T0)
    let caido = true
    const mails: MailMessage[] = []
    const sinks = createSinks(parseNotifyConfig({ destinations: [{ ...destino, uploaderMaxPerHour: 1 }] }), undefined, async (_c, m) => {
      if (caido) throw new Error('relay caído')
      mails.push(m)
    }, { tope })
    await expect(sinks[0]!.send(aviso())).rejects.toThrow(/relay caído/)
    await expect(sinks[0]!.send(aviso())).rejects.toThrow(/relay caído/)
    caido = false
    await sinks[0]!.send(aviso()) // el cupo de 1 sigue entero
    expect(mails).toHaveLength(1)
    await expect(sinks[0]!.send(aviso())).rejects.toThrow(/tope de 1/) // control: el envío exitoso sí lo gastó
  })

  it('M2 · un éxito va SOLO a quien cargó, haya hilo o no; una falla sigue yendo también a las copias', async () => {
    const { sinks, mails } = capturar({ destinations: [destino] })
    await sinks[0]!.send(aviso()) // éxito por pantalla, sin hilo
    await sinks[0]!.send(aviso({ severity: 'warning' })) // control negativo: la falla conserva la copia
    expect(mails.map((m) => m.to)).toEqual([[UPLOADER], [UPLOADER, 'ops@x.cl']])
    expect(mails[0]!.inReplyTo).toBeUndefined()
  })

  it('m1 · un uploadedBy con CR/LF, coma o espacios no se usa como destinatario: no sale nada', async () => {
    const { sinks, mails } = capturar({ destinations: [destino] })
    for (const malo of ['ana@x.cl\r\nBcc: b@x.cl', 'ana@x.cl,b@x.cl', 'ana@x.cl b@x.cl', 'Ana <ana@x.cl>'])
      await expect(sinks[0]!.send(aviso({ severity: 'warning' }, malo))).rejects.toThrow(/no trae uploadedBy con forma de dirección/)
    expect(mails).toHaveLength(0)
    expect(esDestinatarioValido(UPLOADER)).toBe(true) // control: la dirección desnuda pasa
  })

  it('el tope sobrevive a la recarga de la config (los sinks se recrean, el contador no)', async () => {
    const tope = crearTopePorHora(() => T0)
    const cfg = { destinations: [{ ...destino, uploaderMaxPerHour: 1 }] }
    await capturar(cfg, tope).sinks[0]!.send(aviso())
    await expect(capturar(cfg, tope).sinks[0]!.send(aviso())).rejects.toThrow(/tope de 1/)
  })

  it('la config se valida en el arranque: Reply-To y tope mal declarados rompen con el nombre del destino', () => {
    expect(() => parseNotifyConfig({ destinations: [{ ...destino, replyTo: 'a@x.cl\r\nBcc: b@x.cl' }] })).toThrow(/destino 'aviso-usuario' con replyTo inválido/)
    expect(() => parseNotifyConfig({ destinations: [{ ...destino, replyTo: 'a@x.cl, b@x.cl' }] })).toThrow(/replyTo inválido/)
    for (const malo of [0, -1, 1.5, 'diez']) expect(() => parseNotifyConfig({ destinations: [{ ...destino, uploaderMaxPerHour: malo }] })).toThrow(/uploaderMaxPerHour inválido/)
    expect(() =>
      parseNotifyConfig({ destinations: [{ id: 'ops', type: 'email-smtp', events: ['alerts'], smtp: { host: 'h', port: 25, tls: 'none' }, from: 'm@x.cl', to: ['ops@x.cl'], uploaderMaxPerHour: 5 }] }),
    ).toThrow(/declara uploaderMaxPerHour sin \$uploader/)
  })
})

describe('P4 · composeCargaUserNotice', () => {
  const base = { filename: 'x.xlsx', uploadedBy: UPLOADER, uploadedAt: iso(0), slotId: 'ventas', slotLabel: 'Ventas', domainId: 'd', baseUrl: 'https://mira.ejemplo.cl' }

  it('procesada: severidad ok, sin motivo aunque venga uno, con el enlace al archivo', () => {
    const n = composeCargaUserNotice({ ...base, desenlace: 'procesada', motivo: 'no debería salir' })
    expect(n.severity).toBe('ok')
    expect(n.lines.join('\n')).not.toContain('no debería salir')
    expect(n.links).toEqual([{ label: 'Ver cómo va este archivo', url: 'https://mira.ejemplo.cl/cargar/ventas' }])
  })

  it('el inReplyTo del contexto viaja al aviso; sin él, el aviso no trae la clave', () => {
    expect(composeCargaUserNotice({ ...base, desenlace: 'fallida', inReplyTo: MID }).inReplyTo).toBe(MID)
    expect('inReplyTo' in composeCargaUserNotice({ ...base, desenlace: 'fallida' })).toBe(false)
  })
})
