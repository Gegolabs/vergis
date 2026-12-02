/**
 * Arnés de ROLLBACK del store de notas de 0.54.0 contra el código de 0.53.0 (decisión D1 del diseño
 * `work/022-reportes-054`). Fuera de CI: necesita un worktree en el tag `v0.53.0`.
 *
 * 0.54.0 suma `impresion.nombre` y la anotación de varias filas (`objetivo_json` con `filas`) SIN subir
 * `NOTAS_SCHEMA_VERSION`. Eso solo es honesto si la versión anterior opera el archivo migrado. Lo que
 * se mide, con el `notas-store.ts` y el `reporte-objetivo.ts` del tag, sobre UN archivo real:
 *
 *  A. 0.53 crea el archivo: un reporte, una anotación de fila, una respuesta y una compartición.
 *  B. 0.54 lo abre (migra y deja `notas.sqlite.pre-054.bak`), renombra el reporte y escribe una
 *     anotación de TRES filas.
 *  C. 0.53 lo vuelve a abrir EN ESCRITURA: lee todo (la anotación de varias filas aparece en su
 *     primera fila) y escribe: crea un reporte, anota, responde, edita y comparte.
 *  D. 0.54 lo abre otra vez: el nombre propio sigue, la anotación de varias filas sigue completa, lo
 *     que escribió 0.53 está, el esquema sigue en 2 y el respaldo no se rehízo.
 *
 * Control negativo (corre siempre, después): la misma corrida con el archivo marcado en esquema 3 tras
 * el paso B —lo que pasaría si 0.54 subiera el esquema—. El paso C TIENE que fallar (0.53 se niega a
 * abrir); si no falla, el arnés no ve lo que dice medir.
 *
 *   npx tsx scripts/arnes-notas-rollback-053.ts <dir del worktree en v0.53.0>
 *
 * rc 0 = 0.53 opera el archivo migrado y el negativo falla · rc 1 = algún paso falla (D1 cambia: se
 * sube el esquema a 3) · rc 2 = no pude medir (sin worktree del tag) · rc 3 = el control negativo no falló.
 */
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SqliteNotasStore, NOTAS_SCHEMA_VERSION, openSqliteDb, persistSqliteDb } from '@vergis/capabilities'

const dir053 = process.argv[2] ? resolve(process.argv[2]) : ''
const fuente053 = join(dir053, 'packages/capabilities/src/notas-store.ts')
if (!dir053 || !existsSync(fuente053)) {
  console.error('NO PUDE MEDIR: indica el directorio de un worktree en el tag v0.53.0 (git worktree add --detach <dir> v0.53.0).')
  process.exit(2)
}
const pkg = JSON.parse(readFileSync(join(dir053, 'package.json'), 'utf8')) as { version: string }
if (pkg.version !== '0.53.0') {
  console.error(`NO PUDE MEDIR: el worktree está en ${pkg.version}, no en 0.53.0.`)
  process.exit(2)
}

interface Store053 {
  crearReporte(i: { piSlug: string; owner: string; page?: string; frozen: unknown; watermark?: string }): Promise<{ id: string }>
  getImpresion(id: string): Promise<Record<string, unknown> | null>
  listImpresiones(owner: string): Promise<{ id: string }[]>
  listCompartidasCon(email: string): Promise<{ impresion: { id: string } }[]>
  crearNota(i: Record<string, unknown>): Promise<{ id: string }>
  notasDe(id: string): Promise<{ id: string; contenido: string; objetivoTipo?: string; objetivoJson?: string }[]>
  editarNota(id: string, autor: string, contenido: string): Promise<unknown>
  compartir(id: string, emisor: string, receptor: string): Promise<unknown>
  tieneComparticionVigente(id: string, email: string): Promise<boolean>
  close(): Promise<void>
}
const store053 = (await import(pathToFileURL(fuente053).href)) as { SqliteNotasStore: { open(f: string): Promise<Store053> }; NOTAS_SCHEMA_VERSION: number }
const objetivo053 = (await import(pathToFileURL(join(dir053, 'server/reporte-objetivo.ts')).href)) as {
  filasAnotadas(o: { tipo?: string; json?: string }[]): Record<string, number[]>
}

const CONGELADO = {
  piSlug: 'pi-16',
  piName: 'Documentos de compra',
  title: 'Documentos de compra',
  page: 'cruce',
  resolved: { type: 'table', rows: [{ folio: '100474' }, { folio: '100511' }, { folio: '100622' }, { folio: '100701' }, { folio: '100755' }] },
}

type Resultado = { ok: boolean; pasos: string[]; error?: string }

async function corrida(simularEsquema3: boolean): Promise<Resultado> {
  const pasos: string[] = []
  const ok = (cond: boolean, que: string): void => {
    if (!cond) throw new Error(`falla: ${que}`)
    pasos.push(`✓ ${que}`)
  }
  const file = join(mkdtempSync(join(tmpdir(), 'notas-rollback-053-')), 'notas.sqlite')
  try {
    // A · 0.53 crea el archivo.
    const a = await store053.SqliteNotasStore.open(file)
    const r1 = await a.crearReporte({ piSlug: 'pi-16', owner: 'ana@x.com', page: 'cruce', frozen: CONGELADO, watermark: '2026-11-30T03:00:00.000Z' })
    const an1 = await a.crearNota({ especie: 'anotacion', autor: 'ana@x.com', contenido: 'no cuadra', impresionId: r1.id, objetivoTipo: 'fila', objetivo: { tipo: 'fila', tabla: 0, fila: 0 } })
    await a.crearNota({ especie: 'anotacion', autor: 'ana@x.com', contenido: 'revisado', impresionId: r1.id, parentId: an1.id })
    await a.compartir(r1.id, 'ana@x.com', 'beto@x.com')
    await a.close()
    ok(store053.NOTAS_SCHEMA_VERSION === 2, 'A · 0.53 crea el archivo en esquema 2 (reporte, anotación, respuesta, compartición)')

    // B · 0.54 migra, renombra y anota tres filas.
    const b = await SqliteNotasStore.open(file)
    ok(existsSync(`${file}.pre-054.bak`), 'B · 0.54 deja notas.sqlite.pre-054.bak al adoptar el archivo')
    await b.renombrarReporte(r1.id, 'ana@x.com', 'Cierre noviembre · para el comité')
    const multi = await b.crearNota({ especie: 'anotacion', autor: 'ana@x.com', contenido: 'tres proveedores sin OC', impresionId: r1.id, objetivoTipo: 'fila', objetivo: { tipo: 'fila', tabla: 0, fila: 1, filas: [1, 2, 4] } })
    await b.close()
    const bakMtime = statSync(`${file}.pre-054.bak`).mtimeMs
    ok(NOTAS_SCHEMA_VERSION === 2, 'B · 0.54 escribe sin subir el esquema (sigue en 2)')
    if (simularEsquema3) {
      const db = await openSqliteDb(file)
      db.run('PRAGMA user_version = 3')
      persistSqliteDb(db, file)
      db.close()
    }

    // C · 0.53 vuelve a abrir EN ESCRITURA, lee y escribe.
    const c = await store053.SqliteNotasStore.open(file)
    const imp = await c.getImpresion(r1.id)
    ok(!!imp && JSON.parse(String(imp['frozenJson'])).title === 'Documentos de compra', 'C · 0.53 lee el reporte migrado (el congelado intacto)')
    const notas = await c.notasDe(r1.id)
    ok(notas.length === 3, 'C · 0.53 lee las tres anotaciones (fila, respuesta y la de varias filas)')
    const marcas = objetivo053.filasAnotadas(notas.map((n) => ({ tipo: n.objetivoTipo, json: n.objetivoJson })))
    ok(JSON.stringify(marcas['t0']) === JSON.stringify([0, 1]), 'C · 0.53 ve la anotación de varias filas en su PRIMERA fila (marca las filas 0 y 1, no 2 ni 4)')
    const r2 = await c.crearReporte({ piSlug: 'pi-16', owner: 'ana@x.com', page: 'cruce', frozen: CONGELADO })
    await c.crearNota({ especie: 'anotacion', autor: 'ana@x.com', contenido: 'anotada en 0.53', impresionId: r2.id, objetivoTipo: 'impresion', objetivo: { tipo: 'impresion' } })
    await c.crearNota({ especie: 'anotacion', autor: 'beto@x.com', contenido: 'respuesta en 0.53', impresionId: r1.id, parentId: multi.id })
    await c.editarNota(an1.id, 'ana@x.com', 'no cuadra (editado en 0.53)')
    await c.compartir(r2.id, 'ana@x.com', 'caro@x.com')
    ok((await c.listImpresiones('ana@x.com')).length === 2, 'C · 0.53 escribe: crea un reporte, anota, responde, edita y comparte')
    await c.close()

    // D · 0.54 abre otra vez.
    const d = await SqliteNotasStore.open(file)
    ok((await d.getImpresion(r1.id))?.nombre === 'Cierre noviembre · para el comité', 'D · el nombre propio sobrevive a la escritura de 0.53')
    ok((await d.getImpresion(r2.id))?.nombre === undefined, 'D · el reporte que creó 0.53 queda con el nombre de omisión')
    const m = (await d.getNota(multi.id))!
    ok(JSON.parse(m.objetivoJson ?? '{}').filas?.join(',') === '1,2,4', 'D · la anotación de varias filas sigue completa (filas 1, 2 y 4)')
    const n1 = (await d.notasDe(r1.id)).map((n) => n.contenido)
    ok(n1.includes('no cuadra (editado en 0.53)') && n1.includes('respuesta en 0.53'), 'D · lo que editó y respondió 0.53 está')
    ok((await d.notasDe(r2.id)).length === 1 && (await d.tieneComparticionVigente(r2.id, 'caro@x.com')), 'D · el reporte, la anotación y la compartición de 0.53 están')
    await d.close()
    const db = await openSqliteDb(file)
    ok(Number(db.exec('PRAGMA user_version')[0].values[0][0]) === 2, 'D · el archivo sigue en esquema 2')
    db.close()
    ok(statSync(`${file}.pre-054.bak`).mtimeMs === bakMtime, 'D · el respaldo pre-054 no se rehízo')
    return { ok: true, pasos }
  } catch (e) {
    return { ok: false, pasos, error: e instanceof Error ? `${e.constructor.name}: ${e.message}` : String(e) }
  }
}

console.log(`Arnés de rollback · store de notas de 0.54.0 contra el código de ${pkg.version} (${dir053})\n`)
const real = await corrida(false)
for (const p of real.pasos) console.log(`  ${p}`)
if (!real.ok) console.log(`  ✗ ${real.error}`)

console.log('\nControl negativo · el mismo archivo marcado en esquema 3 tras el paso B (0.53 tiene que negarse):')
const neg = await corrida(true)
for (const p of neg.pasos) console.log(`  ${p}`)
console.log(neg.ok ? '  ✗ el paso C NO falló con el esquema 3: el arnés no ve lo que dice medir' : `  ✓ falla como debe: ${neg.error}`)

if (neg.ok) process.exit(3)
if (!real.ok) {
  console.log('\nRESULTADO: 0.53 NO opera el archivo migrado → D1 cambia: subir NOTAS_SCHEMA_VERSION a 3.')
  process.exit(1)
}
console.log(`\nRESULTADO: 0.53 opera el archivo migrado (${real.pasos.length} comprobaciones) y el negativo falla → D1 se sostiene: el esquema no sube.`)
process.exit(0)
