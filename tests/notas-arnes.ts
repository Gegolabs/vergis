// Arnés compartido de las pruebas del reporte (0.54.0): pedidos y respuestas falsos para el handler de
// notas, y un `createNotas` con el render REAL (`renderHtmlPiece` + `paramsRenderCongelado`), como lo
// monta `serve-rls.ts`. No es un test: no lo recoge vitest (no termina en `.test.ts`).
import { Readable } from 'node:stream'
import type { IncomingMessage } from 'node:http'
import { createNotas, paramsRenderCongelado, type NotasDeps, type NotasHandler } from '../server/notas'
import { csrfFactory } from '../server/ui'
import { SqliteNotasStore, renderHtmlPiece, type ResolvedNode } from '@vergis/capabilities'
import type { MiraSpec } from '@vergis/mira'
import type { LogEventInput } from '@vergis/botler'

export const SECRET = 'reporte-054-secret'
export const csrf = csrfFactory(SECRET)

export function mockReq(method: string, url: string, user: string | undefined, body: unknown = '', json = true): IncomingMessage {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const r = Readable.from([text]) as unknown as IncomingMessage & { url: string; method: string; headers: Record<string, string> }
  r.url = url
  r.method = method
  r.headers = {
    ...(user ? { 'x-test-user': user } : {}),
    ...(json ? { accept: 'application/json' } : { 'content-type': 'application/x-www-form-urlencoded' }),
  }
  return r
}

export interface MockRes {
  statusCode: number
  headers: Record<string, string>
  body: string
  bytes: Buffer | null
  writeHead(code: number, h?: Record<string, string>): MockRes
  end(chunk?: string | Buffer): void
}

export function mockRes(): MockRes {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    bytes: null,
    writeHead(code, h) {
      this.statusCode = code
      Object.assign(this.headers, h ?? {})
      return this
    },
    end(chunk) {
      if (Buffer.isBuffer(chunk)) this.bytes = chunk
      else if (chunk) this.body += chunk
    },
  }
}

export const SPEC = {
  mira_version: '1.0',
  identity: { id: 'pi-16', display_name: 'Documentos de compra', classification: 'internal', version: '2.1' },
  data: { docs: { capability: 'mock' } },
  quality: {},
  delivery: {},
} as unknown as MiraSpec

/** Tabla sintética de documentos de compra: 6 filas, total en Monto. */
export const TABLA: ResolvedNode = {
  type: 'table',
  dataset: 'docs',
  title: 'Documentos',
  rows: [
    { folio: '100474', proveedor: 'Comercial Andina', monto: 1200 },
    { folio: '100511', proveedor: 'Insumos del Sur', monto: 300 },
    { folio: '100622', proveedor: 'Ferretería Centro', monto: 450 },
    { folio: '100701', proveedor: 'Transportes Norte', monto: 80 },
    { folio: '100755', proveedor: 'Agroquímica Valle', monto: 990 },
    { folio: '100802', proveedor: 'Envases Costa', monto: 60 },
  ],
  columnsSpec: [
    { field: 'folio', label: 'Folio' },
    { field: 'proveedor', label: 'Proveedor' },
    { field: 'monto', label: 'Monto', total: 'sum' },
  ],
}

export const ROBLE: ResolvedNode = { type: 'layout', layout: 'stack', elements: [{ type: 'kpi', label: 'Total comprado', value: 3080 }, TABLA] }

/** Las marcas de la instancia (sintéticas). */
export const MARCA = { plataforma: { nombre: 'Vergis' }, organizacion: { nombre: 'Organización Ejemplo', url: 'https://org.example/' } }

/** Quién abre qué PI. caro no abre ninguno. */
export const ACCESO: Record<string, string[]> = { 'ana@x.com': ['pi-16'], 'beto@x.com': ['pi-16'] }

export interface Arnes {
  store: SqliteNotasStore
  h: NotasHandler
  audit: LogEventInput[]
  alSidecar: string[]
  pedir(method: string, url: string, user: string | undefined, body?: unknown, json?: boolean): Promise<MockRes>
  /** POST JSON con el CSRF del usuario. */
  post(url: string, user: string, body?: Record<string, unknown>): Promise<MockRes>
  /** POST de formulario (urlencoded) con el CSRF del usuario. */
  form(url: string, user: string | undefined, campos?: Record<string, string>, conCsrf?: boolean): Promise<MockRes>
  crearReporte(user?: string, extra?: Record<string, unknown>): Promise<string>
}

export async function armar(opts: { congelado?: Partial<Parameters<NotasDeps['renderCongelado']>[0]>; deps?: Partial<NotasDeps> } = {}): Promise<Arnes> {
  const store = await SqliteNotasStore.open(null)
  const audit: LogEventInput[] = []
  const alSidecar: string[] = []
  const deps: NotasDeps = {
    store,
    resolve: (slug) => (slug === 'pi-16' ? { code: 'PI-16', name: 'Documentos de compra', slug, spec: SPEC } : undefined),
    identityOf: (hd) => ({ user: (hd as Record<string, string>)['x-test-user'] }),
    canOpenPi: async (slug, hd) => (ACCESO[(hd as Record<string, string>)['x-test-user']] ?? []).includes(slug),
    congelar: async (slug, page, ctx, hd) => ({
      piSlug: slug,
      piName: 'Documentos de compra',
      title: 'Documentos de compra',
      page,
      ctx,
      watermark: '2026-11-30T03:00:00.000Z',
      specVersion: '2.1·abc12345',
      autor: (hd as Record<string, string>)['x-test-user'],
      resolved: ROBLE,
      ...(opts.congelado ?? {}),
    }),
    // Como `serve-rls.ts`: el render real, con las marcas de la instancia para la barra.
    renderCongelado: async (frozen, o) =>
      ((await renderHtmlPiece.execute(paramsRenderCongelado(frozen, { ...o, marca: MARCA }), { agent: 'vergis-notas' })) as { html?: string }).html ?? '',
    convertirPdf: async (html) => {
      alSidecar.push(html)
      return new TextEncoder().encode(html)
    },
    avatarFor: async () => '<details class="avm"><summary class="av">AP</summary></details>',
    audit: (e) => audit.push(e),
    secret: SECRET,
    brandTitle: 'Vergis',
    ...(opts.deps ?? {}),
  }
  const h = createNotas(deps)
  const pedir = async (method: string, url: string, user: string | undefined, body: unknown = '', json = true): Promise<MockRes> => {
    const res = mockRes()
    await h.tryHandle(mockReq(method, url, user, body, json), res as never)
    return res
  }
  const post = (url: string, user: string, body: Record<string, unknown> = {}) => pedir('POST', url, user, { _csrf: csrf(user), ...body })
  const form = (url: string, user: string | undefined, campos: Record<string, string> = {}, conCsrf = true) =>
    pedir('POST', url, user, new URLSearchParams({ ...(conCsrf && user ? { _csrf: csrf(user) } : {}), ...campos }).toString(), false)
  const crearReporte = async (user = 'ana@x.com', extra: Record<string, unknown> = {}): Promise<string> => {
    const r = await post('/pi-16/reporte', user, { page: 'cruce', ...extra })
    if (r.statusCode !== 200) throw new Error(`crear reporte: ${r.statusCode} ${r.body}`)
    return (JSON.parse(r.body) as { id: string }).id
  }
  return { store, h, audit, alSidecar, pedir, post, form, crearReporte }
}
