import { describe, it, expect } from 'vitest'
import {
  RUN_LOG_DIR_DEFAULT,
  RUN_LOG_RETENTION,
  runLogFileName,
  parseRunLogTimestamp,
  resolveRunLog,
  contarCorridasSinLog,
  redactSecrets,
  parseRunFileOutcomes,
  type OneLakeEntry,
  type RunRecord,
} from '@vergis/capabilities'
import { diagnosticoDeFalla } from '../server/admin-cargas'

const entry = (path: string, size = 100): OneLakeEntry => ({ path, isDirectory: false, size, lastModified: '2026-08-06T10:00:00.000Z' })

describe('run-logs · convención de nombre', () => {
  it('roundtrip runLogFileName ↔ parseRunLogTimestamp', () => {
    const iso = '2026-08-06T13:45:07.000Z'
    const name = runLogFileName(iso)
    expect(name).toBe('run-20260806T134507Z.txt')
    expect(parseRunLogTimestamp(name)).toBe(Date.parse(iso))
  })

  it('acepta basename con path, extensión .log y mayúsculas', () => {
    expect(parseRunLogTimestamp('Files/code/_logs/run-20260806T134507Z.txt')).toBe(Date.parse('2026-08-06T13:45:07Z'))
    expect(parseRunLogTimestamp('run-20260806T134507Z.log')).toBe(Date.parse('2026-08-06T13:45:07Z'))
    expect(parseRunLogTimestamp('RUN-20260806t134507z.TXT')).toBe(Date.parse('2026-08-06T13:45:07Z'))
  })

  it('null para nombres fuera de la convención y fechas imposibles', () => {
    expect(parseRunLogTimestamp('_ingest_log.txt')).toBeNull()
    expect(parseRunLogTimestamp('run-2026-08-06T134507Z.txt')).toBeNull()
    expect(parseRunLogTimestamp('run-20261306T134507Z.txt')).toBeNull()
  })

  it('runLogFileName lanza con un ISO que no parsea', () => {
    expect(() => runLogFileName('ayer')).toThrow()
  })

  it('las constantes del contrato están declaradas', () => {
    expect(RUN_LOG_DIR_DEFAULT).toBe('Files/code/_logs')
    expect(RUN_LOG_RETENTION).toBe(60)
  })
})

describe('run-logs · correlación corrida ↔ archivo (D3)', () => {
  const run = (startedAt: string, endedAt?: string, status: RunRecord['status'] = 'Completed'): RunRecord =>
    endedAt ? { startedAt, endedAt, status } : { startedAt, status }

  it('match exacto', () => {
    const r = run('2026-08-06T10:00:00Z', '2026-08-06T10:10:00Z')
    const res = resolveRunLog(r, [entry('Files/code/_logs/run-20260806T100005Z.txt')])
    expect(res.kind).toBe('match')
    expect(res.kind === 'match' && res.entry.path).toContain('run-20260806T100005Z')
  })

  it('bordes de la ventana: −120 s dentro, −121 s fuera; +300 s tras el fin dentro, +301 s fuera', () => {
    const r = run('2026-08-06T10:00:00Z', '2026-08-06T10:10:00Z')
    // Un archivo viejo acompaña a cada caso para que el fuera-de-ventana no se lea como `purgado`.
    const viejo = entry('run-20260801T080000Z.txt')
    expect(resolveRunLog(r, [entry('run-20260806T095800Z.txt')]).kind).toBe('match')
    expect(resolveRunLog(r, [viejo, entry('run-20260806T095759Z.txt')]).kind).toBe('sin-log')
    expect(resolveRunLog(r, [entry('run-20260806T101500Z.txt')]).kind).toBe('match')
    expect(resolveRunLog(r, [viejo, entry('run-20260806T101501Z.txt')]).kind).toBe('sin-log')
  })

  it('sin endedAt la ventana se cierra a 24 h del arranque', () => {
    const r = run('2026-08-06T10:00:00Z', undefined, 'Failed')
    const viejo = entry('run-20260801T080000Z.txt')
    expect(resolveRunLog(r, [entry('run-20260807T095900Z.txt')]).kind).toBe('match')
    expect(resolveRunLog(r, [viejo, entry('run-20260807T100100Z.txt')]).kind).toBe('sin-log')
  })

  it('dos candidatos: gana el más cercano al arranque', () => {
    const r = run('2026-08-06T10:00:00Z', '2026-08-06T10:20:00Z')
    const res = resolveRunLog(r, [entry('run-20260806T101000Z.txt'), entry('run-20260806T100030Z.txt')])
    expect(res.kind === 'match' && res.entry.path).toBe('run-20260806T100030Z.txt')
  })

  it('dos corridas contiguas: cada una resuelve su propio archivo (la ambigüedad no cruza)', () => {
    const archivos = [entry('run-20260806T100005Z.txt'), entry('run-20260806T110005Z.txt')]
    const a = resolveRunLog(run('2026-08-06T10:00:00Z', '2026-08-06T10:30:00Z'), archivos)
    const b = resolveRunLog(run('2026-08-06T11:00:00Z', '2026-08-06T11:30:00Z'), archivos)
    expect(a.kind === 'match' && a.entry.path).toBe('run-20260806T100005Z.txt')
    expect(b.kind === 'match' && b.entry.path).toBe('run-20260806T110005Z.txt')
  })

  it('en-curso: corrida InProgress/NotStarted sin archivo aún', () => {
    expect(resolveRunLog(run('2026-08-06T10:00:00Z', undefined, 'InProgress'), []).kind).toBe('en-curso')
    expect(resolveRunLog(run('2026-08-06T10:00:00Z', undefined, 'NotStarted'), []).kind).toBe('en-curso')
  })

  it('en-curso NO gana sobre un match: si hay archivo se muestra', () => {
    const r = run('2026-08-06T10:00:00Z', undefined, 'InProgress')
    expect(resolveRunLog(r, [entry('run-20260806T100002Z.txt')]).kind).toBe('match')
  })

  it('purgado: la corrida es más vieja que el archivo más antiguo presente', () => {
    const r = run('2026-08-01T10:00:00Z', '2026-08-01T10:10:00Z', 'Failed')
    expect(resolveRunLog(r, [entry('run-20260806T100000Z.txt')]).kind).toBe('purgado')
  })

  it('sin-log: directorio vacío o archivos que no siguen la convención', () => {
    const r = run('2026-08-06T10:00:00Z', '2026-08-06T10:10:00Z', 'Failed')
    expect(resolveRunLog(r, []).kind).toBe('sin-log')
    expect(resolveRunLog(r, [entry('_ingest_log.txt')]).kind).toBe('sin-log')
  })

  it('ignora directorios', () => {
    const r = run('2026-08-06T10:00:00Z', '2026-08-06T10:10:00Z', 'Failed')
    const dir: OneLakeEntry = { path: 'run-20260806T100005Z.txt', isDirectory: true, size: 0, lastModified: '' }
    expect(resolveRunLog(r, [dir]).kind).toBe('sin-log')
  })
})

describe('run-logs · redactSecrets (D9)', () => {
  it('enmascara pares clave=valor de secreto', () => {
    const out = redactSecrets('conectando con client_secret=abc123XYZ al servicio')
    expect(out).not.toContain('abc123XYZ')
    expect(out).toContain('redactado')
  })

  it('enmascara `Password: …` (case-insensitive, con dos puntos)', () => {
    const out = redactSecrets('Password: sUpErS3creta')
    expect(out).not.toContain('sUpErS3creta')
  })

  it('enmascara un JWT eyJ…', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'
    const out = redactSecrets(`authorization: Bearer ${jwt}`)
    expect(out).not.toContain('dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U')
  })

  it('NO toca conteos ni texto normal del log', () => {
    const log = "DELETE fct_saldos WHERE semana='W28': 7580 filas\nINSERT: 7626 filas\n✖ ABORTADO: archivo sin filas de datos"
    expect(redactSecrets(log)).toBe(log)
  })
  // work/274 C3 · tokens sueltos, Bearer y cadenas de conexión. Los valores de prueba se arman en tiempo
  // de ejecución: así ningún escáner de secretos los confunde con uno real, y ninguno lo es.
  const cola = (n: number): string => 'Ab3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3hJ5kL7nP9'.slice(0, n)
  const TOKENS: [string, string][] = [
    ['sk- (OpenAI)', 'sk' + '-' + cola(40)],
    ['sk-ant- (Anthropic)', 'sk' + '-ant-api03-' + cola(40)],
    ['ghp_', 'gh' + 'p_' + cola(36)],
    ['gho_', 'gh' + 'o_' + cola(36)],
    ['github_pat_', 'github' + '_pat_' + cola(22) + '_' + cola(30)],
    ['xoxb-', 'xo' + 'xb-' + '1234567890-' + cola(24)],
    ['xoxp-', 'xo' + 'xp-' + '1234567890-' + cola(24)],
    ['xoxa-', 'xo' + 'xa-' + '2-' + cola(24)],
    ['AKIA', 'AKIA' + 'IOSFODNN7' + 'EXAMPLE'],
  ]
  for (const [nombre, token] of TOKENS) {
    it(`enmascara un token suelto ${nombre}, sin clave delante`, () => {
      const out = redactSecrets(`la conexión falló con ${token} en el host`)
      expect(out).toBe('la conexión falló con «…redactado…» en el host')
    })
  }

  it('enmascara `Bearer <token>` aunque el token no sea un JWT', () => {
    expect(redactSecrets('Authorization: Bearer ' + cola(32) + ' rechazado')).toBe('Authorization: Bearer «…redactado…» rechazado')
  })

  it('enmascara la contraseña de una cadena de conexión (`Password=`, `Pwd=`, y el valor entre llaves)', () => {
    const cadena = 'Driver={ODBC Driver 18};Server=tcp:x.datawarehouse.fabric.microsoft.com,1433;Uid=robletec;Password=' + cola(12) + ';Encrypt=yes'
    expect(redactSecrets(cadena)).toBe('Driver={ODBC Driver 18};Server=tcp:x.datawarehouse.fabric.microsoft.com,1433;Uid=robletec;Password=«…redactado…»;Encrypt=yes')
    expect(redactSecrets('Server=x;pwd=' + cola(10) + ';')).toBe('Server=x;pwd=«…redactado…»;')
    expect(redactSecrets('Server=x;PWD={a;b ' + cola(6) + '};Encrypt=yes')).toBe('Server=x;PWD=«…redactado…»;Encrypt=yes')
  })

  // work/274 C3-bis · las formas que el juez de C3 encontró sin tapar (C3-01, C3-04). Cada una se escapaba en
  // 0.36.0: la corrida discriminante es este mismo bloque contra el `run-logs.ts` del tag.
  const ESCAPABAN: [string, string, string][] = [
    ['`sas_token=` (clave pegada a `_`)', 'sas_token=' + cola(24), 'sas_token=«…redactado…»'],
    ['`access_token=` sin JWT', 'access_token=' + cola(24), 'access_token=«…redactado…»'],
    ['`AZURE_CLIENT_SECRET=`', 'AZURE_CLIENT_SECRET=' + cola(20), 'AZURE_CLIENT_SECRET=«…redactado…»'],
    ['`api_key=`', 'api_key=' + cola(20), 'api_key=«…redactado…»'],
    ['`apikey:`', 'apikey: ' + cola(20), 'apikey: «…redactado…»'],
    ['`x-api-key:`', 'x-api-key: ' + cola(20), 'x-api-key: «…redactado…»'],
    // El valor sin comillas llega hasta el primer espacio o `;`: se lleva también `&se=1`. Tapar de más es el
    // lado seguro; cortar en `&` dejaría a la vista el resto de una contraseña que lo trae.
    ['`?sig=` de un SAS', 'https://x.blob.core.windows.net/c/a.xlsx?sv=2022&sig=' + cola(30) + '&se=1', 'https://x.blob.core.windows.net/c/a.xlsx?sv=2022&sig=«…redactado…»'],
    ['`SharedAccessSignature=`', 'SharedAccessSignature=' + cola(30) + ';', 'SharedAccessSignature=«…redactado…»;'],
    ['`Authorization: Basic <base64>`', 'Authorization: Basic ' + 'dXNlcjpw' + 'YXNzd29yZA==', 'Authorization: Basic «…redactado…»'],
    ['secreto de un SP de Azure, suelto', 'secreto ' + 'Ab3' + '8Q~' + cola(34) + ' vencido', 'secreto «…redactado…» vencido'],
    ['`password="…"` con espacio adentro', 'password="abc ' + cola(8) + '"', 'password="«…redactado…»"'],
  ]
  for (const [nombre, entrada, esperado] of ESCAPABAN) {
    it(`enmascara ${nombre}`, () => {
      expect(redactSecrets(entrada)).toBe(esperado)
    })
  }

  it('control negativo de C3-bis: `Basic`, `sig` y `key` en texto normal pasan idénticos', () => {
    const textos = [
      'Basic information del archivo: 3 hojas',
      'la señal signal=5 no es una firma',
      'consig: 3 filas',
      'la columna «API Key» no existe',
      'Clave: 3 · valor: 7',
    ]
    for (const m of textos) expect(redactSecrets(m)).toBe(m)
  })

  it('control negativo: motivos con la forma de los reales (archivos, OC, RUT, locales, semanas) pasan idénticos', () => {
    const motivos = [
      "OC 17525983: locales del despacho AUSENTES del maestro dbo.dim_local: ['58', '88'] — ROLLBACK. Sin zona no se puede construir la vista por Local; subir el maestro de tiendas actualizado y reintentar.",
      'desplazado por «Tiendas por zona Ferretería Ejemplo (2).xlsx» (rige el maestro más reciente)',
      'esperando products-details de la OC 17400358',
      'RUTRECEPTOR trae 99000000-K y la subcarpeta declara 96000006-4',
      'la corrida se detuvo por otro archivo («oc-17502693-distributions-details-24-08-2026.xlsx»)',
      'SKUs repetidos en la OC 17400358: sk-17400358, SKU-A123 y B9',
      'desk-top-ejemplo-ask-2026.xlsx: falta la columna «Año entrega a cliente»',
      'hoja «compromisos venta 2025» no encontrada; hojas: Resumen, token, Bearer',
      'Antigüedad de saldos de clientes COZQ WK37.xlsx: 3 de 5 empresas bajan (piso 50 %)',
      'la versión 2 trae 0 filas y la vigente 1.240: snapshot-vacío (AKIA no es una llave)',
    ]
    for (const m of motivos) expect(redactSecrets(m)).toBe(m)
  })
})

// ─── Gramática por-archivo del contrato `_logs/` (issue #162) ──────────────
describe('run-logs · parseRunFileOutcomes (gramática por-archivo, #162)', () => {
  it('parsea las tres formas, con y sin prefijos de canal extra', () => {
    const log = [
      '[intake] ✔ procesado: cartera_2026W28.xlsx',
      '[ingest] [intake] ⚠ saltado: temporal.xlsx — hoja «Resumen» sin datos',
      '✖ fallido: ancho_malo.xlsx — ancho inesperado: 28 columnas (se esperaban 48)',
    ].join('\n')
    expect(parseRunFileOutcomes(log)).toEqual([
      { file: 'cartera_2026W28.xlsx', outcome: 'procesado' },
      { file: 'temporal.xlsx', outcome: 'saltado', motivo: 'hoja «Resumen» sin datos' },
      { file: 'ancho_malo.xlsx', outcome: 'fallido', motivo: 'ancho inesperado: 28 columnas (se esperaban 48)' },
    ])
  })

  it('línea que no calza la gramática NO existe: texto libre, par marcador↔palabra cruzado, case', () => {
    const log = [
      '[ingest] ▶ inicio',
      'procesando cartera.xlsx…',
      '[intake] ✔ fallido: cruzado.xlsx — el marcador no calza con la palabra',
      '[intake] ✖ FALLIDO: mayusculas.xlsx — la palabra va en minúsculas',
      '[intake] ✖ fallido:   — sin nombre de archivo',
      '[intake] ✖ ABORTADO: archivo sin filas de datos (1 filas)',
    ].join('\n')
    expect(parseRunFileOutcomes(log)).toEqual([])
  })

  it('el motivo puede traer más rayas: el corte es en la primera', () => {
    const log = '[intake] ✖ fallido: x.xlsx — ancho inesperado — 28 columnas — se esperaban 48'
    expect(parseRunFileOutcomes(log)).toEqual([
      { file: 'x.xlsx', outcome: 'fallido', motivo: 'ancho inesperado — 28 columnas — se esperaban 48' },
    ])
  })

  it('tolera el marcador en forma emoji, toma el basename si vino con path, y no exige motivo', () => {
    const log = [
      '[intake] ⚠️ saltado: Files/landing/cartera/viejo.xlsx — ya cargado en una corrida anterior',
      '[intake] ✖ fallido: mudo.xlsx',
    ].join('\n')
    expect(parseRunFileOutcomes(log)).toEqual([
      { file: 'viejo.xlsx', outcome: 'saltado', motivo: 'ya cargado en una corrida anterior' },
      { file: 'mudo.xlsx', outcome: 'fallido' },
    ])
  })

  it('dos líneas del mismo archivo: gana la última; el orden es el de la primera aparición', () => {
    const log = [
      '[intake] ✖ fallido: a.xlsx — timeout al abrir',
      '[intake] ✔ procesado: b.xlsx',
      '[intake] ✔ procesado: a.xlsx',
    ].join('\n')
    expect(parseRunFileOutcomes(log)).toEqual([
      { file: 'a.xlsx', outcome: 'procesado' },
      { file: 'b.xlsx', outcome: 'procesado' },
    ])
  })

  it('log vacío o sin gramática ⇒ [] (el producto degrada al desenlace por corrida)', () => {
    expect(parseRunFileOutcomes('')).toEqual([])
    expect(parseRunFileOutcomes('[ingest] ▶ inicio\n[ingest] ✔ DONE commit: 10 filas')).toEqual([])
  })
})

describe('run-logs · la gramática convive con el titular de la corrida (sin regresión de #85)', () => {
  /** El log del incidente de #162: líneas por archivo ANTES del cierre del aborto, como manda el contrato. */
  const LOG_INCIDENTE = [
    '[ingest] ▶ inicio',
    '[intake] ✔ procesado: cartera_2026W27.xlsx',
    '[intake] ✖ fallido: cartera_2026W28.xlsx — ancho inesperado: 28 columnas (se esperaban 48)',
    '[ingest] ✖ ABORTADO: archivo sin filas de datos (1 filas)',
  ].join('\n')

  it('los desenlaces por archivo salen completos', () => {
    expect(parseRunFileOutcomes(LOG_INCIDENTE)).toEqual([
      { file: 'cartera_2026W27.xlsx', outcome: 'procesado' },
      { file: 'cartera_2026W28.xlsx', outcome: 'fallido', motivo: 'ancho inesperado: 28 columnas (se esperaban 48)' },
    ])
  })

  it('diagnosticoDeFalla sigue devolviendo el titular DE LA CORRIDA, no el del último archivo', () => {
    expect(diagnosticoDeFalla(LOG_INCIDENTE)).toBe('✖ ABORTADO: archivo sin filas de datos (1 filas)')
  })
})

/**
 * `contarCorridasSinLog` (#162·§5, diseño 009·§2.3.a): el insumo del aviso de incumplimiento del
 * contrato `_logs/`. Lo que estos tests ponen en riesgo es la ACUSACIÓN: contar de más señala a un
 * job que sí escribe, y contar de menos deja el incumplimiento invisible, que es el bug que #162
 * existe para cerrar.
 */
describe('run-logs · conteo de corridas sin log (#162·§5)', () => {
  const T0 = Date.parse('2026-08-13T12:00:00.000Z')
  /** Una corrida que arrancó `minutosAtras` antes de T0 y duró un minuto. */
  const run = (minutosAtras: number, status: RunRecord['status'] = 'Failed'): RunRecord => {
    const startedAt = new Date(T0 - minutosAtras * 60_000).toISOString()
    return { startedAt, status, endedAt: new Date(T0 - (minutosAtras - 1) * 60_000).toISOString() }
  }
  /** El log que el contrato exige para esa corrida (lo que la vuelve `match`). */
  const logDe = (r: RunRecord): OneLakeEntry => ({
    path: `Files/code/_logs/${runLogFileName(r.startedAt)}`,
    isDirectory: false,
    size: 2048,
    lastModified: r.startedAt,
  })

  it('cuenta las consecutivas desde la más reciente y CORTA en el primer match', () => {
    // [sin-log, sin-log, match, sin-log] — recientes primero ⇒ 2, NO 3: la cuarta corrida también
    // quedó sin log, pero ya no es «reciente» — entre medio el job cumplió, y esa es la diferencia
    // entre acusar una conducta y sumar todo el historial.
    const runs = [run(10), run(20), run(30), run(40)]
    // El log viejísimo (T0−500 min) existe para que la corrida más antigua resuelva 'sin-log' y no
    // 'purgado': sin él, el corte lo daría la purga y este test no vigilaría el corte por 'match'.
    expect(contarCorridasSinLog(runs, [logDe(runs[2]!), logDe(run(500))])).toBe(2)
  })

  it('el orden lo impone la función: el mismo lote barajado da el mismo conteo', () => {
    const runs = [run(10), run(20), run(30), run(40)]
    const entries = [logDe(runs[2]!)]
    expect(contarCorridasSinLog([runs[3]!, runs[0]!, runs[2]!, runs[1]!], entries)).toBe(2)
  })

  it("'purgado' CORTA sin acusar: la ausencia de medida no es evidencia de falta", () => {
    // [sin-log, purgado, purgado] ⇒ 1. El único log retenido (T0−30 min) no calza la ventana de
    // ninguna corrida: para la más reciente es DEMASIADO VIEJO (no se puede alegar purga, así que es
    // incumplimiento), y para las dos anteriores es POSTERIOR a su ventana — de ellas no se puede
    // afirmar que no escribieron, y el conteo se corta ahí en vez de engordar.
    const runs = [run(10), run(60), run(120)]
    expect(contarCorridasSinLog(runs, [logDe(run(30))])).toBe(1)
  })

  it('Cancelled y Deduped no cuentan ni cortan: el contrato del escritor no las cubre', () => {
    const runs = [run(10, 'Cancelled'), run(20), run(30, 'Deduped'), run(40)]
    expect(contarCorridasSinLog(runs, [])).toBe(2)
  })

  it('sin corridas terminadas el conteo es 0 (no hay a quién acusar)', () => {
    expect(contarCorridasSinLog([], [])).toBe(0)
    expect(contarCorridasSinLog([run(5, 'InProgress'), run(15, 'NotStarted')], [])).toBe(0)
  })

  it('todas con su log ⇒ 0, aunque el directorio traiga ruido ajeno', () => {
    const runs = [run(10), run(20, 'Completed')]
    expect(contarCorridasSinLog(runs, [logDe(runs[0]!), logDe(runs[1]!), entry('Files/code/_logs/notas.txt')])).toBe(0)
  })
})

describe('run-logs · el separador ASCII ya no fabrica un archivo inexistente (#194)', () => {
  it('EL CASO DEL DEFECTO: el guion ASCII separaba a medias e inventaba el nombre', () => {
    const out = parseRunFileOutcomes('[intake] ✖ fallido: x.xlsx - no se pudo abrir')
    // Antes: { file: 'x.xlsx - no se pudo abrir' } — archivo inventado y causa perdida.
    expect(out).toEqual([{ file: 'x.xlsx', outcome: 'fallido', motivo: 'no se pudo abrir' }])
  })

  it('LA REGRESIÓN QUE MÁS IMPORTA: un guion sin espacios NO corta el nombre', () => {
    // Los nombres reales de esta familia vienen cargados de guiones. Cortar por el primero
    // destrozaría todos los archivos de intake.
    const out = parseRunFileOutcomes('[intake] ✔ procesado: oc-17473580-distributions-details-11-08-2026.xlsx')
    expect(out).toEqual([{ file: 'oc-17473580-distributions-details-11-08-2026.xlsx', outcome: 'procesado' }])
  })

  it('un nombre con guiones Y motivo por ASCII corta solo en el separador con espacios', () => {
    const out = parseRunFileOutcomes('[intake] ✖ fallido: oc-17473580-details-11-08-2026.xlsx - hoja ausente')
    expect(out).toEqual([
      { file: 'oc-17473580-details-11-08-2026.xlsx', outcome: 'fallido', motivo: 'hoja ausente' },
    ])
  })

  it('la RAYA manda: un motivo que contiene " - " no le gana el corte al separador canónico', () => {
    const out = parseRunFileOutcomes('[intake] ✖ fallido: x.xlsx — rango A1 - B2 vacío')
    expect(out).toEqual([{ file: 'x.xlsx', outcome: 'fallido', motivo: 'rango A1 - B2 vacío' }])
  })

  it('sin separador de ninguna clase, el desenlace sigue contando sin motivo', () => {
    const out = parseRunFileOutcomes('[intake] ⚠ saltado: y.xlsx')
    expect(out).toEqual([{ file: 'y.xlsx', outcome: 'saltado' }])
  })

  it('en `procesado` el motivo se ignora, también por la vía ASCII', () => {
    const out = parseRunFileOutcomes('[intake] ✔ procesado: z.xlsx - lo que sea')
    expect(out).toEqual([{ file: 'z.xlsx', outcome: 'procesado' }])
  })
})
