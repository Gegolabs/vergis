/**
 * EL NODO del banco de identidades de servicio (diseño 022 §6.4).
 *
 * Es el router de PRODUCCIÓN (`server/routes.ts`) con el resolver de identidad, el store de gobierno,
 * la proyección y el registro de accesos de producción, y `VERGIS_GATE_SECRET` activo. Lo único doble
 * es el render de un PI (no hay motor de datos en el banco): devuelve una página que dice para QUIÉN
 * se renderizó, que es lo que los casos necesitan leer.
 *
 * Además anota cada request que le llega, con los NOMBRES de sus cabeceras de identidad (nunca los
 * valores) en `<run>/nodo.jsonl`: así el banco puede decir qué vio el nodo, que es la pregunta de C2.
 *
 * Uso: npx tsx nodo.ts <run-dir> <puerto>
 */
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import type { GateHeaders } from '@vergis/botler'
import { SqliteGovernanceStore } from '@vergis/capabilities'
import { createRequestHandler } from '../../../../server/routes'
import { createIdentity } from '../../../../server/identity'
import { ServiceProjection, createServiceAccessLog, createAgentHeaderWatch, cabecerasDeIdentidad, createRenovador } from '../../../../server/service-identity'
import type { Report } from '../../../../server/discovery'

const RUN = process.argv[2]
const PUERTO = Number(process.argv[3] ?? 47184)
if (!RUN) throw new Error('uso: nodo.ts <run-dir> <puerto>')
mkdirSync(RUN, { recursive: true })

const ADMIN = 'admin@ejemplo.test'
const GATE = 'secreto-del-proxy-del-banco'
const QW04: Report = { code: 'QW-04', slug: 'qw-04', name: 'Asistencia', specName: 'Asistencia', specPath: '/a.yaml', proto: 'mira', tables: ['t'], databaseRefs: [] }
const QW05: Report = { ...QW04, code: 'QW-05', slug: 'qw-05', name: 'Ventas' }
const enDias = (d: number): string => new Date(Date.now() + d * 86_400_000).toISOString()

const store = await SqliteGovernanceStore.open(join(RUN, 'gobierno.sqlite'), { admins: [ADMIN] })
const tokens: Record<string, { token: string; tokenId: string }> = {}
for (const [nombre, extra] of [
  ['lector', { pis: ['QW-04'], claims: { viewer_area: ['norte'] }, superficies: ['healthz'] }],
  ['revocable', { pis: ['QW-04'] }],
] as const) {
  const id = `servicio:${nombre}`
  await store.upsertServiceIdentity({ id, patrocinador: ADMIN, vence: enDias(30), ...extra }, ADMIN)
  tokens[nombre] = await store.issueServiceToken({ identityId: id, by: ADMIN, instancia: 'banco', tarea: `banco:${nombre}` })
}
// Carga por correo (P1): un canal de escritura con su credencial de renovación.
await store.upsertServiceIdentity({ id: 'servicio:escritor', patrocinador: ADMIN, modo: 'escritura', superficies: ['cargar:ventas'], vence: enDias(30) }, ADMIN)
tokens['escritor'] = await store.issueServiceToken({ identityId: 'servicio:escritor', by: ADMIN, instancia: 'banco', tarea: 'banco:escritor' })
writeFileSync(join(RUN, 'tokens.json'), JSON.stringify(tokens), { mode: 0o600 })

const proj = new ServiceProjection('banco')
await proj.refresh(store)
setInterval(() => void proj.refresh(store), 200).unref()
const log = createServiceAccessLog(join(RUN, 'servicio-accesos.banco.log'))
const watch = createAgentHeaderWatch(['agente-a@ejemplo.test'], log)
const identityFor = createIdentity({ groups: 'x-forwarded-groups' }, null, null, proj).identityFor

const handler = createRequestHandler({
  engine: 'clickhouse',
  gateSecret: GATE,
  isReady: () => true,
  // Doble de la Administración: responde 200 si alguien llega. Una identidad de servicio no debe llegar.
  getAdmin: () => ({
    tryHandle: async (_req, res) => {
      res.writeHead(200)
      res.end('admin')
      return true
    },
    // Doble de la carga del canal: dice QUIÉN llegó, que es lo que el banco necesita leer.
    cargarServicio: async (req, res, p) => {
      req.resume()
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ estado: 'cargado', servicio: p.id, archivos: [] }))
    },
  }),
  getPiConfig: () => null,
  discover: () => [QW04, QW05],
  identityFor,
  renderReport: async (r, headers) => `<html>${r.code} para ${identityFor(headers as GateHeaders).user ?? 'nadie'}</html>`,
  indexReports: async (all) => all,
  renderIndexPage: async (v) => `<html>INDICE ${v.map((r) => r.code).join(',')}</html>`,
  canOpenPi: async () => true,
  service: {
    verify: (a) => proj.verify(a),
    record: (e) => log.record(e),
    renovar: createRenovador({ store, instancia: 'banco', refrescar: async () => void (await proj.refresh(store)), avisarOperador: () => {} }),
  },
  agentHeaderWatch: (req) => void watch.observe(req),
})

// Revocar desde fuera del proceso, como lo haría la Administración: `POST /__banco/revocar` en un
// puerto SOLO de loopback y distinto del que ve el borde.
createServer(async (req, res) => {
  if (req.url === '/__banco/revocar' && req.method === 'POST') {
    await store.revokeServiceToken(tokens['revocable'].tokenId, ADMIN)
    await proj.refresh(store)
    res.writeHead(200)
    return res.end(new Date().toISOString())
  }
  res.writeHead(404)
  res.end()
}).listen(PUERTO + 100, '127.0.0.1')

createServer((req, res) => {
  appendFileSync(
    join(RUN, 'nodo.jsonl'),
    JSON.stringify({ t: Date.now(), method: req.method, path: (req.url ?? '/').split('?')[0], cabeceras: cabecerasDeIdentidad(req.headers), xff: req.headers['x-forwarded-for'] ?? null }) + '\n',
  )
  handler(req, res)
}).listen(PUERTO, '127.0.0.1', () => console.log(`[nodo-banco] 127.0.0.1:${PUERTO} · gate A10 activo · tokens en ${join(RUN, 'tokens.json')}`))
