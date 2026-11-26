// #45 · Casos del golden de retrocompatibilidad de la tabla: specs y nodos SIN `group.by|label|open|subtotal`.
// Sus hashes se calcularon con `main` (38c8a57) ANTES del cambio; la rama debe reproducirlos byte a byte.
import type { ResolvedNode } from '@vergis/capabilities'

// Estado de resultados genérico: tres niveles con su campo de orden, la cuenta y dos montos.
export const FILAS = [
  { n1: 'Margen Bruto', n1_ord: 1, n2: 'Ingresos', n2_ord: 1, cuenta: 'Ventas nacionales', real: 1200, ppto: 1300 },
  { n1: 'Margen Bruto', n1_ord: 1, n2: 'Ingresos', n2_ord: 1, cuenta: 'Exportaciones', real: 700, ppto: 700 },
  { n1: 'Margen Bruto', n1_ord: 1, n2: 'Costo de Ventas', n2_ord: 2, cuenta: 'Materiales', real: -900, ppto: -950 },
  { n1: 'Margen Bruto', n1_ord: 1, n2: 'Costo de Ventas', n2_ord: 2, cuenta: 'Mano de obra', real: -580, ppto: -540 },
  { n1: 'Gastos Operacionales', n1_ord: 2, n2: 'Administración', n2_ord: 1, cuenta: 'Remuneraciones', real: -500, ppto: -480 },
  { n1: 'Gastos Operacionales', n1_ord: 2, n2: 'Administración', n2_ord: 1, cuenta: 'Arriendos', real: -300, ppto: -280 },
]

export const COLS = [
  { field: 'n1', label: 'Nivel 1', sortBy: 'n1_ord' },
  { field: 'n2', label: 'Nivel 2', sortBy: 'n2_ord' },
  { field: 'cuenta', label: 'Cuenta' },
  { field: 'real', label: 'Real', format: 'int_0', align: 'right', total: 'sum' as const },
  { field: 'ppto', label: 'Ppto', format: 'int_0', align: 'right', total: 'sum' as const },
]

const base = (over: Partial<ResolvedNode> = {}): ResolvedNode => ({ type: 'table', title: 'Resultado', rows: FILAS, interactive: true, columnsSpec: COLS, ...over })

export const CASOS: [string, ResolvedNode, { print?: boolean }][] = [
  ['interactiva-sortBy', base(), {}],
  ['interactiva-plana', base({ columnsSpec: COLS.map(({ sortBy: _s, ...c }) => c) }), {}],
  ['interactiva-collapsed', base({ groupStart: 'collapsed' }), {}],
  ['interactiva-drill-tones', base({ drills: [{ to: 'mov', by: ['cuenta'] }], columnsSpec: [...COLS, { field: 'n1', label: 'Bloque', tones: { 'Margen Bruto': 'green' } }] }), {}],
  ['estatica', base({ interactive: false, columnsSpec: COLS.map(({ sortBy: _s, ...c }) => c) }), {}],
  ['papel', base(), { print: true }],
]

export const SPEC_YAML = `
mira_version: "1.0"
identity: { id: pi-eerr, display_name: "Estado de resultados", classification: internal }
piece:
  layout: rows
  elements:
    - table:
        data: data.eerr
        title: Resultado
        group: { start: collapsed }
        columns:
          - { field: n1, label: "Nivel 1", sortBy: n1_ord }
          - { field: n2, label: "Nivel 2", sortBy: n2_ord }
          - { field: cuenta, label: "Cuenta" }
          - { field: real, label: "Real", format: int_0, align: right, total: sum }
          - { field: ppto, label: "Ppto", format: int_0, align: right, total: true }
        drillthrough:
          - { to: movimientos, by: cuenta, label: "Movimientos" }
data:
  eerr: { capability: mock-sql, params: { sql: "select 1 as x" } }
quality: {}
delivery: { render: [{ format: html, target: web }] }
`
