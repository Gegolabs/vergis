/**
 * CAP-230 · Las tres specs de prueba de los filtros fijados (work/021 §7), con datos genéricos.
 *
 * - **A · un PI con un período:** un control de alcance `single` (default `max`) y dos filtros de
 *   servidor `multi`, uno con `display`. Tiene además una vista de detalle alcanzada por drill (prueba k).
 * - **B · un PI con dos selectores y cascada:** dos controles de alcance (uno `single`, uno `multi`) y
 *   dos filtros `multi`, el segundo con `depends_on` sobre el primero.
 * - **C · un PI semanal:** un control de alcance semanal `single` y un filtro de umbral `multi`.
 *
 * Lo comparten la suite (`filtros-fijados.test.ts`) y el arnés de navegador
 * (`scripts/fijados-navegador.ts`), que mide el ancho de la barra en Chromium.
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runSpec } from '@vergis/cli'
import type { Capability } from '@vergis/botler'

export const SPEC_A = `
mira_version: "1.0"
identity: { id: pi-fijados-a, display_name: "Documento A", classification: internal }
controls:
  - { id: periodo, label: "Período", source: data.periodos.periodo, default: max, single: true }
filters:
  - { id: zona, label: "Zona", source: data.zonas.zona_cod, display: data.zonas.zona_nom, multi: true }
  - { id: local, label: "Local", source: data.locales.local, multi: true }
pages:
  - id: resumen
    title: "Resumen"
    piece:
      table:
        data: data.resumen
        columns: [{ field: cuenta, label: "Cuenta" }, { field: monto, label: "Monto" }]
        drillthrough:
          - { to: detalle, by: [cuenta], label: "Movimientos" }
  - id: detalle
    title: "Detalle"
    context:
      - { key: cuenta, label: "Cuenta" }
    piece:
      table:
        data: data.movs
        columns: [{ field: mov, label: "Movimiento" }, { field: local, label: "Local" }]
data:
  periodos: { capability: mock-sql, params: { sql: "SELECT periodo FROM dbo.periodos" } }
  zonas: { capability: mock-sql, params: { sql: "SELECT DISTINCT zona_cod, zona_nom FROM dbo.zonas" } }
  locales: { capability: mock-sql, params: { sql: "SELECT DISTINCT local FROM dbo.locales" } }
  resumen: { capability: mock-sql, params: { sql: "SELECT cuenta, monto FROM dbo.resumen WHERE periodo = :ctx.periodo AND :flt.zona AND :flt.local" } }
  movs:
    capability: mock-sql
    params: { sql: "SELECT mov, local FROM dbo.movs WHERE cuenta = :ctx.cuenta AND periodo = :ctx.periodo AND :flt.zona AND :flt.local" }
quality: {}
delivery: { render: [{ format: html, target: web }] }
`

export const SPEC_B = `
mira_version: "1.0"
identity: { id: pi-fijados-b, display_name: "Documento B", classification: internal }
controls:
  - { id: anio, label: "Año", source: data.anios.anio, default: max, single: true }
  - { id: mes, label: "Mes", source: data.meses.mes, default: max, single: false }
filters:
  - { id: region, label: "Región", source: data.territorio.region, multi: true }
  - { id: comuna, label: "Comuna", source: data.territorio.comuna, multi: true, depends_on: region }
piece:
  table:
    data: data.hechos
    columns: [{ field: comuna, label: "Comuna" }, { field: monto, label: "Monto" }]
data:
  anios: { capability: mock-sql, params: { sql: "SELECT anio FROM dbo.anios" } }
  meses: { capability: mock-sql, params: { sql: "SELECT mes FROM dbo.meses" } }
  territorio: { capability: mock-sql, params: { sql: "SELECT DISTINCT region, comuna FROM dbo.territorio" } }
  hechos: { capability: mock-sql, params: { sql: "SELECT comuna, monto FROM dbo.hechos WHERE anio = :ctx.anio AND mes IN (:ctx.mes) AND :flt.region AND :flt.comuna" } }
quality: {}
delivery: { render: [{ format: html, target: web }] }
`

export const SPEC_C = `
mira_version: "1.0"
identity: { id: pi-fijados-c, display_name: "Documento C", classification: internal }
controls:
  - { id: semana, label: "Semana", source: data.semanas.semana, default: max, single: true }
filters:
  - { id: umbral, label: "Umbral", source: data.umbrales.umbral, multi: true }
piece:
  table:
    data: data.alertas
    columns: [{ field: item, label: "Ítem" }, { field: umbral, label: "Umbral" }]
data:
  semanas: { capability: mock-sql, params: { sql: "SELECT semana FROM dbo.semanas" } }
  umbrales: { capability: mock-sql, params: { sql: "SELECT DISTINCT umbral FROM dbo.umbrales" } }
  alertas: { capability: mock-sql, params: { sql: "SELECT item, umbral FROM dbo.alertas WHERE semana = :ctx.semana AND :flt.umbral" } }
quality: {}
delivery: { render: [{ format: html, target: web }] }
`

export const SPECS = { A: SPEC_A, B: SPEC_B, C: SPEC_C } as const
export type SpecId = keyof typeof SPECS

/** 31 locales: más que el tope de la bandeja (12), así el fijado lleva buscador y plegado, y con dos
 *  elegidos dice «2 de 31». */
export const LOCALES = Array.from({ length: 31 }, (_, i) => `L${String(i + 1).padStart(2, '0')}`)
const TERRITORIO = [
  { region: 'Norte', comuna: 'N1' },
  { region: 'Norte', comuna: 'N2' },
  { region: 'Centro', comuna: 'C1' },
  { region: 'Centro', comuna: 'C2' },
  { region: 'Sur', comuna: 'S1' },
]

/** Datos con la forma de los catálogos. No emula el `IN (@binds)`: estas pruebas miden la barra y la
 *  bandeja, no el re-anclaje (eso ya lo mide `filtros-bandeja.test.ts`). */
export const mockSql: Capability = {
  name: 'mock-sql',
  async execute(params: unknown): Promise<unknown> {
    const sql = ((params ?? {}) as { sql: string }).sql
    if (/dbo\.periodos/.test(sql)) return { rows: [{ periodo: '2026-10' }, { periodo: '2026-11' }] }
    if (/dbo\.zonas/.test(sql)) return { rows: [{ zona_cod: 'Z1', zona_nom: 'Zona Norte' }, { zona_cod: 'Z2', zona_nom: 'Zona Sur' }] }
    if (/dbo\.locales/.test(sql)) return { rows: LOCALES.map((local) => ({ local })) }
    if (/dbo\.resumen/.test(sql)) return { rows: [{ cuenta: 'K1', monto: 10 }, { cuenta: 'K2', monto: 20 }] }
    if (/dbo\.movs/.test(sql)) return { rows: [{ mov: 'M-1', local: 'L01' }] }
    if (/dbo\.anios/.test(sql)) return { rows: [{ anio: '2025' }, { anio: '2026' }] }
    if (/dbo\.meses/.test(sql)) return { rows: [{ mes: '10' }, { mes: '11' }] }
    if (/dbo\.territorio/.test(sql)) return { rows: TERRITORIO }
    if (/dbo\.hechos/.test(sql)) return { rows: [{ comuna: 'N1', monto: 5 }] }
    if (/dbo\.semanas/.test(sql)) return { rows: [{ semana: '2026-W45' }, { semana: '2026-W46' }] }
    if (/dbo\.umbrales/.test(sql)) return { rows: [{ umbral: 'Bajo' }, { umbral: 'Medio' }, { umbral: 'Alto' }] }
    if (/dbo\.alertas/.test(sql)) return { rows: [{ item: 'I-1', umbral: 'Alto' }] }
    return { rows: [] }
  },
}

export interface RenderOpts {
  /** Query como la pediría el navegador (`?page=…&ctx.…&flt.…&from=…`). */
  query?: string
  /** Fijados guardados (`flt:<id>`) y, si quien mira es dueño, su formulario. Lo que pone el serving. */
  pins?: { refs: string[]; owner?: { action: string; csrf: string } }
  print?: boolean
}

/** Renderiza una de las specs con la query de una navegación. Devuelve el HTML y el log de Mira. */
export async function renderFijado(id: SpecId | { yaml: string }, o: RenderOpts = {}): Promise<{ html: string; log: { type?: string }[] }> {
  const q = new URLSearchParams((o.query ?? '').replace(/^\?/, ''))
  const ctx: Record<string, string | string[]> = {}
  const flt: Record<string, string | string[]> = {}
  for (const [k, v] of q) {
    const into = k.startsWith('ctx.') ? ctx : k.startsWith('flt.') ? flt : undefined
    if (!into) continue
    const key = k.slice(4)
    const prev = into[key]
    into[key] = prev === undefined ? v : [...(Array.isArray(prev) ? prev : [prev]), v]
  }
  const dir = mkdtempSync(join(tmpdir(), 'vergis-fijados-'))
  const specPath = join(dir, 'spec.yaml')
  writeFileSync(specPath, typeof id === 'string' ? SPECS[id] : id.yaml)
  const out = await runSpec({
    specPath,
    baseDir: dir,
    extraCapabilities: [mockSql],
    page: q.get('page') ?? undefined,
    ctx,
    flt,
    from: q.get('from') ?? undefined,
    print: o.print,
    ...(o.pins ? { pins: o.pins } : {}),
  })
  if (!out.ok) throw new Error(`render falló: ${out.fallback?.reason}`)
  return { html: out.html ?? '', log: out.log as { type?: string }[] }
}
