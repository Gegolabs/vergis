// Lo que el operador ve de los comentarios por registro que quedaron como legado, y el aviso de un
// slug de PI que choca con una ruta reservada del nodo. Son las dos superficies que la capa de
// comentarios y anotaciones le promete al operador y que no pasan por el handler de notas:
//  · `/admin/plataforma` lista cada comentario legado con su entidad, llave, autor y texto;
//  · el descubrimiento avisa por log si un PI usa como slug una ruta propia del nodo (`reportes`…).
import { describe, it, expect } from 'vitest'
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createAdmin, type AdminDeps } from '../server/admin'
import { createDiscovery } from '../server/discovery'
import { createProtoRegistry } from '../server/proto-registry'
import { createMiraProto } from '@vergis/mira'
import { SqliteMasterDataStore, SqliteAdminStore } from '@vergis/capabilities'
import type { PolicyDecl } from '@vergis/policy'

function mockReq(method: string, url: string, user: string): IncomingMessage {
  const r = Readable.from(['']) as unknown as IncomingMessage & { url: string; method: string; headers: Record<string, string> }
  r.url = url
  r.method = method
  r.headers = { 'x-test-user': user }
  return r
}
function mockRes() {
  return {
    statusCode: 0,
    body: '',
    writeHead(code: number) {
      this.statusCode = code
      return this
    },
    end(chunk?: string) {
      if (chunk) this.body += chunk
    },
  }
}

async function plataforma(comentariosLegado?: AdminDeps['comentariosLegado']): Promise<{ status: number; html: string }> {
  const admin = createAdmin({
    entities: [],
    mdStore: await SqliteMasterDataStore.open(null, []),
    adminStore: await SqliteAdminStore.open(null, ['admin@x.test']),
    identityOf: (h) => ({ user: (h as Record<string, string>)['x-test-user'] }),
    audit: () => {},
    secret: 'test-secret',
    ...(comentariosLegado ? { comentariosLegado } : {}),
  })
  const res = mockRes()
  await admin.tryHandle(mockReq('GET', '/admin/plataforma', 'admin@x.test'), res as unknown as ServerResponse)
  return { status: res.statusCode, html: res.body }
}

const LEGADO = {
  id: 'co-1',
  autor: 'caro@x.test',
  createdAt: '2026-11-06T09:00:00.000Z',
  contenido: 'Revisado: <b>OK</b>',
  entityRef: 'dbo.dim_folio',
  llaveJson: '{"folio":"762"}',
  campo: 'monto',
}

describe('comentarios por registro (legado) · lo que ve el operador en /admin/plataforma', () => {
  it('lista cada comentario legado con su entidad, llave, campo, autor y texto (escapado)', async () => {
    const { status, html } = await plataforma(async () => [LEGADO])
    expect(status).toBe(200)
    expect(html).toContain('Comentarios por registro (legado)')
    expect(html).toContain('dbo.dim_folio')
    expect(html).toContain('{&quot;folio&quot;:&quot;762&quot;}')
    expect(html).toContain('campo monto')
    expect(html).toContain('caro@x.test')
    expect(html).toContain('Revisado: &lt;b&gt;OK&lt;/b&gt;')
    expect(html).not.toContain('<b>OK</b>')
  })

  it('control: sin legado (lista vacía, o sin la dep) la sección no existe', async () => {
    expect((await plataforma(async () => [])).html).not.toContain('Comentarios por registro (legado)')
    const sinDep = await plataforma()
    expect(sinDep.status).toBe(200)
    expect(sinDep.html).not.toContain('Comentarios por registro (legado)')
  })

  it('si el almacén falla, la página se sirve igual y lo dice (no tumba Plataforma)', async () => {
    const { status, html } = await plataforma(async () => {
      throw new Error('store cerrado')
    })
    expect(status).toBe(200)
    expect(html).toContain('No se pudo leer el legado: store cerrado')
  })
})

describe('descubrimiento · un slug de PI que es una ruta reservada del nodo', () => {
  const spec = (code: string): string =>
    [
      `identity: { code: ${code}, display_name: "${code}" }`,
      `data:`,
      `  d1: { capability: execute-sql-ch, params: { sql: "SELECT * FROM qw04.areas" } }`,
      `piece: { layout: rows, elements: [] }`,
      `delivery: { render: [{ format: html, target: web }] }`,
    ].join('\n')
  const avisos = (code: string): string[] => {
    const logs: string[] = []
    const d = createDiscovery({
      store: new Map<string, PolicyDecl>([['qw04.areas', { public: true }]]),
      servingCaps: new Set(['execute-sql-ch']),
      protos: createProtoRegistry([createMiraProto({ render: async () => '<html>PI</html>' })]),
      specPaths: () => ['/a.yaml'],
      readSpec: () => spec(code),
      engine: 'clickhouse',
      log: (m) => logs.push(m),
    })
    d.discover()
    return logs.filter((l) => l.includes('ruta reservada del nodo'))
  }

  it('avisa nombrando el spec y el slug: `reportes` e `impresiones` (que sigue reservado por la redirección)', () => {
    for (const code of ['Reportes', 'impresiones']) {
      const a = avisos(code)
      expect(a, code).toHaveLength(1)
      expect(a[0]).toContain("'/a.yaml'")
      expect(a[0]).toContain(`'${code.toLowerCase()}'`)
    }
  })

  it('control: un slug que no es ruta del nodo no recibe el aviso (`reporte`, en singular, es libre)', () => {
    expect(avisos('QW-04')).toEqual([])
    expect(avisos('reporte')).toEqual([])
  })
})
