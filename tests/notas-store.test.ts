// El almacén de COMENTARIOS Y ANOTACIONES: se anota un REPORTE (congelado, personal) y se comenta un
// PI (vivo, colaborativo). Lo que se defiende acá:
//  · el verbo implica el instrumento: una anotación sin reporte, o un comentario sin PI, no se escribe;
//  · «Crear reporte» SIEMPRE crea uno nuevo (no hay materialización perezosa ni sesión de 12 h);
//  · el hilo de un PI es suyo: no mezcla PIs ni muestra el legado;
//  · la migración desde el esquema de 0.50.0 conserva todo y marca el comentario por registro como legado.
import { describe, it, expect } from 'vitest'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  SqliteNotasStore,
  NotasConflict,
  NOTAS_SCHEMA_VERSION,
  canonicalJson,
  substrateHash,
  openSqliteDb,
  persistSqliteDb,
} from '@vergis/capabilities'

const abrir = (s: SqliteNotasStore, over: Partial<Parameters<SqliteNotasStore['crearReporte']>[0]> = {}, opts?: { now?: number }) =>
  s.crearReporte({ piSlug: 'pi-12', owner: 'Ana@X.com', frozen: { type: 'table', rows: [] }, ...over }, opts)

describe('notas-store · helpers puros', () => {
  it('canonicalJson ordena las claves en todo nivel', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}')
  })

  it('substrateHash cambia con la vista, el ctx, el watermark y el spec', () => {
    const base = { piSlug: 'pi-12', page: 'p', ctxJson: '{}', watermark: 'w', specVersion: 'v' }
    const h = substrateHash(base)
    expect(substrateHash({ ...base, page: 'q' })).not.toBe(h)
    expect(substrateHash({ ...base, watermark: 'w2' })).not.toBe(h)
    expect(substrateHash({ ...base, specVersion: 'v2' })).not.toBe(h)
    expect(substrateHash({ ...base })).toBe(h)
  })
})

describe('notas-store · reportes', () => {
  it('crea un reporte normalizando el dueño y congelando el árbol', async () => {
    const s = await SqliteNotasStore.open(null)
    const r = await abrir(s, { page: 'principal', ctx: { b: '2', a: '1' }, watermark: '2026-11-30T00:00:00.000Z' })
    expect(r.owner).toBe('ana@x.com')
    expect(r.explicita).toBe(true)
    expect(r.ctxJson).toBe('{"a":"1","b":"2"}')
    expect(JSON.parse(r.frozenJson)).toEqual({ type: 'table', rows: [] })
    expect((await s.getImpresion(r.id))?.watermark).toBe('2026-11-30T00:00:00.000Z')
  })

  it('la misma vista dos veces son DOS reportes: «Crear reporte» es un acto, no una reutilización', async () => {
    const s = await SqliteNotasStore.open(null)
    const a = await abrir(s, { page: 'p' })
    const b = await abrir(s, { page: 'p' })
    expect(a.id).not.toBe(b.id)
    expect(await s.listImpresiones('ana@x.com')).toHaveLength(2)
  })

  it('borrar un reporte se lleva sus anotaciones, comparticiones y entregas', async () => {
    const s = await SqliteNotasStore.open(null)
    const imp = await abrir(s)
    const n = await s.crearNota({ especie: 'anotacion', autor: 'ana@x.com', contenido: 'x', impresionId: imp.id })
    await s.compartir(imp.id, 'ana@x.com', 'beto@x.com')
    await s.registrarEntrega(imp.id, 'beto@x.com', 'enlace', 'ana@x.com')
    await s.borrarImpresion(imp.id)
    expect(await s.getImpresion(imp.id)).toBeNull()
    expect(await s.getNota(n.id)).toBeNull()
    expect(await s.comparticionesDe(imp.id)).toHaveLength(0)
    expect(await s.entregasDe(imp.id)).toHaveLength(0)
  })
})

describe('notas-store · el verbo implica el instrumento', () => {
  it('una anotación exige un reporte; un comentario exige un PI', async () => {
    const s = await SqliteNotasStore.open(null)
    await expect(s.crearNota({ especie: 'anotacion', autor: 'a@x.com', contenido: 'x' })).rejects.toBeInstanceOf(NotasConflict)
    await expect(s.crearNota({ especie: 'comentario', autor: 'a@x.com', contenido: 'x' })).rejects.toBeInstanceOf(NotasConflict)
  })

  it('no se anota un PI ni se comenta un reporte (control negativo de cada cruce)', async () => {
    const s = await SqliteNotasStore.open(null)
    const imp = await abrir(s)
    await expect(
      s.crearNota({ especie: 'anotacion', autor: 'a@x.com', contenido: 'x', impresionId: imp.id, piSlug: 'pi-12' }),
    ).rejects.toThrow(/en el PI se comenta/)
    await expect(
      s.crearNota({ especie: 'comentario', autor: 'a@x.com', contenido: 'x', piSlug: 'pi-12', impresionId: imp.id }),
    ).rejects.toThrow(/el reporte se anota/)
    // Y los caminos derechos sí escriben.
    expect((await s.crearNota({ especie: 'anotacion', autor: 'a@x.com', contenido: 'x', impresionId: imp.id })).impresionId).toBe(imp.id)
    expect((await s.crearNota({ especie: 'comentario', autor: 'a@x.com', contenido: 'x', piSlug: 'pi-12' })).piSlug).toBe('pi-12')
  })

  it('una respuesta va en el hilo de su raíz: no salta de PI ni de un reporte a un PI', async () => {
    const s = await SqliteNotasStore.open(null)
    const imp = await abrir(s)
    const c = await s.crearNota({ especie: 'comentario', autor: 'a@x.com', contenido: 'raíz', piSlug: 'pi-12' })
    const a = await s.crearNota({ especie: 'anotacion', autor: 'a@x.com', contenido: 'raíz', impresionId: imp.id })
    await expect(s.crearNota({ especie: 'comentario', autor: 'b@x.com', contenido: 'r', piSlug: 'pi-99', parentId: c.id })).rejects.toBeInstanceOf(NotasConflict)
    await expect(s.crearNota({ especie: 'comentario', autor: 'b@x.com', contenido: 'r', piSlug: 'pi-12', parentId: a.id })).rejects.toBeInstanceOf(NotasConflict)
    const ok = await s.crearNota({ especie: 'comentario', autor: 'b@x.com', contenido: 'r', piSlug: 'pi-12', parentId: c.id })
    expect(ok.parentId).toBe(c.id)
  })
})

describe('notas-store · el hilo del PI', () => {
  it('guarda vista y fecha del dato como contexto de lectura, y el hilo es SOLO de su PI', async () => {
    const s = await SqliteNotasStore.open(null)
    const c1 = await s.crearNota({ especie: 'comentario', autor: 'Ana@x.com', contenido: 'ojo con el total', piSlug: 'pi-12', page: 'resumen', watermark: '2026-11-30T03:00:00.000Z' })
    await s.crearNota({ especie: 'comentario', autor: 'beto@x.com', contenido: 'de acuerdo', piSlug: 'pi-12', parentId: c1.id })
    await s.crearNota({ especie: 'comentario', autor: 'caro@x.com', contenido: 'otro PI', piSlug: 'pi-99' })
    const hilo = await s.comentariosDelPi('pi-12')
    expect(hilo.map((n) => n.contenido)).toEqual(['ojo con el total', 'de acuerdo'])
    expect(hilo[0]).toMatchObject({ autor: 'ana@x.com', page: 'resumen', watermark: '2026-11-30T03:00:00.000Z', legado: false })
    expect(hilo[1].parentId).toBe(c1.id)
    expect(await s.contarComentariosDelPi('pi-12')).toBe(2)
    expect(await s.contarComentariosDelPi('pi-99')).toBe(1)
    expect(await s.contarComentariosDelPi('pi-sin-hilo')).toBe(0)
  })

  it('editar/borrar es solo del autor; borrar con respuestas VACÍA (el hilo no se rompe)', async () => {
    const s = await SqliteNotasStore.open(null)
    const raiz = await s.crearNota({ especie: 'comentario', autor: 'ana@x.com', contenido: 'raíz', piSlug: 'pi-12' })
    await expect(s.editarNota(raiz.id, 'beto@x.com', 'hack')).rejects.toBeInstanceOf(NotasConflict)
    await expect(s.borrarNota(raiz.id, 'beto@x.com')).rejects.toBeInstanceOf(NotasConflict)
    const hija = await s.crearNota({ especie: 'comentario', autor: 'beto@x.com', contenido: 'respondo', piSlug: 'pi-12', parentId: raiz.id })
    expect((await s.editarNota(raiz.id, 'ana@x.com', 'raíz corregida')).contenido).toBe('raíz corregida')
    expect(await s.borrarNota(raiz.id, 'ana@x.com')).toEqual({ vaciada: true })
    expect((await s.getNota(raiz.id))?.contenido).toBe('')
    expect(await s.getNota(hija.id)).not.toBeNull()
    expect(await s.borrarNota(hija.id, 'beto@x.com')).toEqual({ vaciada: false })
  })

  it('hiloDe devuelve la conversación completa, se entre por donde se entre', async () => {
    const s = await SqliteNotasStore.open(null)
    const imp = await abrir(s)
    const a = await s.crearNota({ especie: 'anotacion', autor: 'ana@x.com', contenido: '1', impresionId: imp.id })
    const b = await s.crearNota({ especie: 'anotacion', autor: 'beto@x.com', contenido: '2', impresionId: imp.id, parentId: a.id })
    const c = await s.crearNota({ especie: 'anotacion', autor: 'ana@x.com', contenido: '3', impresionId: imp.id, parentId: b.id })
    expect((await s.hiloDe(c.id)).map((n) => n.id)).toEqual([a.id, b.id, c.id])
    expect((await s.hiloDe(a.id)).map((n) => n.id)).toEqual([a.id, b.id, c.id])
  })

  it('la estructura de voz existe (contenido_tipo/audio_ref) aunque no se escriba', async () => {
    const s = await SqliteNotasStore.open(null)
    const imp = await abrir(s)
    const n = await s.crearNota({ especie: 'anotacion', autor: 'a@x.com', contenido: '(transcripción)', contenidoTipo: 'voz', audioRef: 'blob://1', impresionId: imp.id })
    expect((await s.getNota(n.id))?.contenidoTipo).toBe('voz')
    expect((await s.getNota(n.id))?.audioRef).toBe('blob://1')
  })

  it('una anotación refresca last_activity de su reporte (base de la retención)', async () => {
    const s = await SqliteNotasStore.open(null)
    const imp = await abrir(s, {}, { now: Date.parse('2026-01-01T00:00:00.000Z') })
    await s.crearNota({ especie: 'anotacion', autor: 'a@x.com', contenido: 'x', impresionId: imp.id })
    const after = await s.getImpresion(imp.id)
    expect(after!.lastActivity > imp.lastActivity).toBe(true)
  })
})

// ── Migración desde el esquema de 0.50.0 ─────────────────────────────────────────────────────
// El DDL de abajo es, textual, el de `notas-store.ts` en 0.50.0 (esquema 1). El fixture reproduce la
// forma que la migración tiene que conservar —5 reportes, 2 anotaciones, 1 comentario por registro, 0
// comparticiones— y un segundo caso suma una compartición.
const DDL_V1 = [
  `CREATE TABLE impresion (id TEXT PRIMARY KEY, pi_slug TEXT NOT NULL, owner TEXT NOT NULL, created_at TEXT NOT NULL, last_activity TEXT NOT NULL, page TEXT, ctx_json TEXT, spec_version TEXT, watermark TEXT, substrate_hash TEXT NOT NULL, explicita INTEGER NOT NULL DEFAULT 0, frozen_json TEXT NOT NULL)`,
  `CREATE TABLE nota (id TEXT PRIMARY KEY, especie TEXT NOT NULL CHECK (especie IN ('anotacion','comentario')), autor TEXT NOT NULL, created_at TEXT NOT NULL, edited_at TEXT, contenido_tipo TEXT NOT NULL CHECK (contenido_tipo IN ('texto','voz')), contenido TEXT NOT NULL, audio_ref TEXT, parent_id TEXT, impresion_id TEXT, objetivo_tipo TEXT CHECK (objetivo_tipo IN ('celda','fila','agregado','elemento','impresion')), objetivo_json TEXT, entity_ref TEXT, llave_json TEXT, campo TEXT, ref_rota INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE nota_llave (nota_id TEXT NOT NULL, llave TEXT NOT NULL, valor TEXT NOT NULL, PRIMARY KEY (nota_id, llave))`,
  `CREATE TABLE comparticion (id TEXT PRIMARY KEY, impresion_id TEXT NOT NULL, emisor TEXT NOT NULL, receptor TEXT NOT NULL, created_at TEXT NOT NULL, revocada_at TEXT)`,
  `CREATE TABLE entrega (id TEXT PRIMARY KEY, impresion_id TEXT NOT NULL, destinatario TEXT NOT NULL, canal TEXT NOT NULL CHECK (canal IN ('enlace')), enviado_at TEXT, enviado_por TEXT)`,
  `CREATE INDEX idx_impresion_owner ON impresion (owner, last_activity)`,
  `CREATE INDEX idx_impresion_substrate ON impresion (substrate_hash, owner)`,
  `CREATE INDEX idx_nota_impresion ON nota (impresion_id)`,
  `CREATE INDEX idx_nota_entidad ON nota (entity_ref, llave_json)`,
  `CREATE INDEX idx_nota_parent ON nota (parent_id)`,
  `CREATE INDEX idx_comparticion_receptor ON comparticion (receptor)`,
]

/** Escribe un `notas.sqlite` del esquema 1 con N reportes, 2 anotaciones, 1 comentario por registro. */
async function archivoV1(comparticiones: number): Promise<{ file: string; volcado: Record<string, unknown[][]> }> {
  const dir = mkdtempSync(join(tmpdir(), 'notas-v1-'))
  const file = join(dir, 'notas.sqlite')
  const db = await openSqliteDb(null)
  for (const d of DDL_V1) db.run(d)
  db.run('PRAGMA user_version = 1')
  for (let i = 1; i <= 5; i++) {
    db.run(
      `INSERT INTO impresion VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [`imp-${i}`, i <= 3 ? 'pi-a' : 'pi-b', 'ana@x.com', `2026-11-0${i}T10:00:00.000Z`, `2026-11-0${i}T11:00:00.000Z`, i === 2 ? 'detalle' : null,
       i === 3 ? '{"semana":"24"}' : null, '2.1·abcd1234', `2026-11-0${i}T00:00:00.000Z`, `hash-${i}`, i === 5 ? 0 : 1, `{"title":"PI ${i}","resolved":{"type":"table","rows":[{"folio":${i}}]}}`],
    )
  }
  db.run(`INSERT INTO nota VALUES ('an-1','anotacion','ana@x.com','2026-11-01T10:30:00.000Z',NULL,'texto','este total no cuadra',NULL,NULL,'imp-1','fila','{"llave":{"folio":"1"},"tipo":"fila"}',NULL,NULL,NULL,0)`)
  db.run(`INSERT INTO nota_llave VALUES ('an-1','folio','1')`)
  db.run(`INSERT INTO nota VALUES ('an-2','anotacion','beto@x.com','2026-11-05T10:30:00.000Z',NULL,'texto','revisado',NULL,'an-1','imp-5','impresion','{"tipo":"impresion"}',NULL,NULL,NULL,0)`)
  db.run(`INSERT INTO nota VALUES ('co-1','comentario','caro@x.com','2026-11-06T09:00:00.000Z',NULL,'texto','Contabilidad: OK',NULL,NULL,NULL,NULL,NULL,'dbo.dim_folio','{"folio":"762"}','monto',0)`)
  db.run(`INSERT INTO nota_llave VALUES ('co-1','folio','762')`)
  for (let i = 0; i < comparticiones; i++) {
    db.run(`INSERT INTO comparticion VALUES (?,?,?,?,?,NULL)`, [`cp-${i}`, 'imp-1', 'ana@x.com', `rec${i}@x.com`, '2026-11-07T00:00:00.000Z'])
  }
  persistSqliteDb(db, file)
  const volcado: Record<string, unknown[][]> = {}
  for (const t of ['impresion', 'comparticion', 'entrega', 'nota_llave']) volcado[t] = db.exec(`SELECT * FROM ${t} ORDER BY 1`)[0]?.values ?? []
  volcado['nota'] = db.exec(`SELECT id, especie, autor, created_at, edited_at, contenido_tipo, contenido, audio_ref, parent_id, impresion_id, objetivo_tipo, objetivo_json, entity_ref, llave_json, campo, ref_rota FROM nota ORDER BY id`)[0]?.values ?? []
  db.close()
  return { file, volcado }
}

describe('notas-store · migración desde 0.50.0 (esquema 1 → 2)', () => {
  it('un archivo del esquema 1 (5 reportes · 2 anotaciones · 1 comentario por registro · 0 comparticiones) llega sin pérdida', async () => {
    const { file, volcado } = await archivoV1(0)
    const s = await SqliteNotasStore.open(file)

    // Todo reporte sigue legible, con su congelado y su procedencia, byte a byte.
    const reportes = await s.listImpresiones('ana@x.com')
    expect(reportes).toHaveLength(5)
    for (let i = 1; i <= 5; i++) {
      const r = await s.getImpresion(`imp-${i}`)
      expect(JSON.parse(r!.frozenJson).title).toBe(`PI ${i}`)
    }
    expect((await s.getImpresion('imp-5'))!.explicita).toBe(false) // el nacido de una anotación se conserva tal cual
    expect((await s.getImpresion('imp-3'))!.ctxJson).toBe('{"semana":"24"}')

    // Las dos anotaciones siguen en su reporte, con su objetivo y su hilo.
    expect((await s.notasDe('imp-1')).map((n) => [n.id, n.contenido, n.objetivoTipo])).toEqual([['an-1', 'este total no cuadra', 'fila']])
    const an2 = await s.getNota('an-2')
    expect(an2).toMatchObject({ especie: 'anotacion', impresionId: 'imp-5', parentId: 'an-1', legado: false })

    // El comentario por registro NO se borra ni se adivina su PI: queda legado, fuera de todo hilo.
    const co = await s.getNota('co-1')
    expect(co).toMatchObject({ especie: 'comentario', legado: true, entityRef: 'dbo.dim_folio', llaveJson: '{"folio":"762"}', campo: 'monto', contenido: 'Contabilidad: OK' })
    expect(co!.piSlug).toBeUndefined()
    expect(await s.comentariosDelPi('pi-a')).toHaveLength(0)
    expect(await s.comentariosDelPi('pi-b')).toHaveLength(0)
    expect((await s.comentariosLegado()).map((n) => n.id)).toEqual(['co-1'])

    // Sin pérdida, medido en bruto: cada fila de cada tabla del esquema 1 sigue igual en el esquema 2.
    await s.close()
    const db = await openSqliteDb(file)
    expect(Number(db.exec("PRAGMA user_version")[0].values[0][0])).toBe(NOTAS_SCHEMA_VERSION)
    for (const t of ['comparticion', 'entrega', 'nota_llave']) {
      expect(db.exec(`SELECT * FROM ${t} ORDER BY 1`)[0]?.values ?? []).toEqual(volcado[t])
    }
    // `impresion` suma `nombre` en 0.54.0 (nula): las columnas del esquema 1, idénticas.
    expect(
      db.exec(`SELECT id, pi_slug, owner, created_at, last_activity, page, ctx_json, spec_version, watermark, substrate_hash, explicita, frozen_json FROM impresion ORDER BY 1`)[0].values,
    ).toEqual(volcado['impresion'])
    expect(
      db.exec(`SELECT id, especie, autor, created_at, edited_at, contenido_tipo, contenido, audio_ref, parent_id, impresion_id, objetivo_tipo, objetivo_json, entity_ref, llave_json, campo, ref_rota FROM nota ORDER BY id`)[0].values,
    ).toEqual(volcado['nota'])
    expect(db.exec(`SELECT id, legado FROM nota ORDER BY id`)[0].values).toEqual([['an-1', 0], ['an-2', 0], ['co-1', 1]])
    db.close()
    // El respaldo pre-migración existe (recuperación de desastre, no camino de vuelta).
    expect(existsSync(`${file}.pre-2.bak`)).toBe(true)
  })

  it('con una compartición: sigue vigente y el receptor sigue viendo el reporte', async () => {
    const { file } = await archivoV1(1)
    const s = await SqliteNotasStore.open(file)
    expect(await s.tieneComparticionVigente('imp-1', 'rec0@x.com')).toBe(true)
    expect((await s.listCompartidasCon('rec0@x.com')).map((c) => c.impresion.id)).toEqual(['imp-1'])
  })

  it('es idempotente: reabrir el archivo migrado no duplica columnas ni cambia el legado', async () => {
    const { file } = await archivoV1(0)
    await (await SqliteNotasStore.open(file)).close()
    const s = await SqliteNotasStore.open(file)
    expect((await s.comentariosLegado()).map((n) => n.id)).toEqual(['co-1'])
    // Lo nuevo convive con el legado sin mezclarse.
    await s.crearNota({ especie: 'comentario', autor: 'ana@x.com', contenido: 'nuevo', piSlug: 'pi-a' })
    expect((await s.comentariosDelPi('pi-a')).map((n) => n.contenido)).toEqual(['nuevo'])
    expect(await s.comentariosLegado()).toHaveLength(1)
  })
})

describe('notas-store · compartición gobernada (D8)', () => {
  it('solo el dueño comparte y revoca; la revocación es hacia adelante', async () => {
    const s = await SqliteNotasStore.open(null)
    const imp = await abrir(s)
    await expect(s.compartir(imp.id, 'beto@x.com', 'caro@x.com')).rejects.toBeInstanceOf(NotasConflict)
    await s.compartir(imp.id, 'ANA@x.com', 'Beto@X.com')
    expect(await s.tieneComparticionVigente(imp.id, 'beto@x.com')).toBe(true)
    expect((await s.listCompartidasCon('beto@x.com'))[0].impresion.id).toBe(imp.id)
    await expect(s.revocar(imp.id, 'beto@x.com', 'beto@x.com')).rejects.toBeInstanceOf(NotasConflict)
    await s.revocar(imp.id, 'ana@x.com', 'beto@x.com')
    expect(await s.tieneComparticionVigente(imp.id, 'beto@x.com')).toBe(false)
    expect(await s.listCompartidasCon('beto@x.com')).toHaveLength(0)
    // El registro persiste: es auditoría, no un flag.
    const cs = await s.comparticionesDe(imp.id)
    expect(cs).toHaveLength(1)
    expect(cs[0].revocadaAt).toBeTruthy()
  })

  it('compartir dos veces no duplica el registro vigente', async () => {
    const s = await SqliteNotasStore.open(null)
    const imp = await abrir(s)
    const c1 = await s.compartir(imp.id, 'ana@x.com', 'beto@x.com')
    const c2 = await s.compartir(imp.id, 'ana@x.com', 'beto@x.com')
    expect(c2.id).toBe(c1.id)
  })
})

describe('notas-store · entrega (estructura D13) y retención (A7)', () => {
  it('el canal de entrega solo admite `enlace` (A6: nada viaja como contenido)', async () => {
    const s = await SqliteNotasStore.open(null)
    const imp = await abrir(s)
    await s.registrarEntrega(imp.id, 'beto@x.com', 'enlace', 'ana@x.com')
    expect((await s.entregasDe(imp.id))[0].canal).toBe('enlace')
    await expect(
      s.registrarEntrega(imp.id, 'beto@x.com', 'adjunto' as unknown as 'enlace', 'ana@x.com'),
    ).rejects.toBeTruthy()
  })

  it('la purga borra lo anterior al corte y respeta la actividad reciente', async () => {
    const s = await SqliteNotasStore.open(null)
    const vieja = await abrir(s, { page: 'vieja' }, { now: Date.parse('2025-01-01T00:00:00.000Z') })
    const nueva = await abrir(s, { page: 'nueva' }, { now: Date.parse('2026-07-01T00:00:00.000Z') })
    const purgados = await s.purgarPorRetencion('2025-07-01T00:00:00.000Z')
    expect(purgados).toEqual([vieja.id])
    expect(await s.getImpresion(vieja.id)).toBeNull()
    expect(await s.getImpresion(nueva.id)).not.toBeNull()
  })
})

// ── Migración de 0.54.0 (`impresion.nombre`, sin subir el esquema) ──────────────────────────────────
// El DDL de abajo es, textual, el de `notas-store.ts` en 0.53.1 (esquema 2). El fixture tiene un reporte,
// una anotación con una respuesta y una compartición vigente.
const DDL_V2 = [
  `CREATE TABLE impresion (id TEXT PRIMARY KEY, pi_slug TEXT NOT NULL, owner TEXT NOT NULL, created_at TEXT NOT NULL, last_activity TEXT NOT NULL, page TEXT, ctx_json TEXT, spec_version TEXT, watermark TEXT, substrate_hash TEXT NOT NULL, explicita INTEGER NOT NULL DEFAULT 0, frozen_json TEXT NOT NULL)`,
  `CREATE TABLE nota (id TEXT PRIMARY KEY, especie TEXT NOT NULL CHECK (especie IN ('anotacion','comentario')), autor TEXT NOT NULL, created_at TEXT NOT NULL, edited_at TEXT, contenido_tipo TEXT NOT NULL CHECK (contenido_tipo IN ('texto','voz')), contenido TEXT NOT NULL, audio_ref TEXT, parent_id TEXT, impresion_id TEXT, objetivo_tipo TEXT CHECK (objetivo_tipo IN ('celda','fila','agregado','elemento','impresion')), objetivo_json TEXT, entity_ref TEXT, llave_json TEXT, campo TEXT, ref_rota INTEGER NOT NULL DEFAULT 0, pi_slug TEXT, page TEXT, watermark TEXT, legado INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE nota_llave (nota_id TEXT NOT NULL, llave TEXT NOT NULL, valor TEXT NOT NULL, PRIMARY KEY (nota_id, llave))`,
  `CREATE TABLE comparticion (id TEXT PRIMARY KEY, impresion_id TEXT NOT NULL, emisor TEXT NOT NULL, receptor TEXT NOT NULL, created_at TEXT NOT NULL, revocada_at TEXT)`,
  `CREATE TABLE entrega (id TEXT PRIMARY KEY, impresion_id TEXT NOT NULL, destinatario TEXT NOT NULL, canal TEXT NOT NULL CHECK (canal IN ('enlace')), enviado_at TEXT, enviado_por TEXT)`,
  `CREATE INDEX idx_impresion_owner ON impresion (owner, last_activity)`,
  `CREATE INDEX idx_nota_impresion ON nota (impresion_id)`,
  `CREATE INDEX idx_nota_pi ON nota (pi_slug, especie, legado)`,
  `CREATE INDEX idx_nota_parent ON nota (parent_id)`,
  `CREATE INDEX idx_comparticion_receptor ON comparticion (receptor)`,
]

async function archivoV2(): Promise<{ file: string; volcado: Record<string, unknown[][]> }> {
  const dir = mkdtempSync(join(tmpdir(), 'notas-v2-'))
  const file = join(dir, 'notas.sqlite')
  const db = await openSqliteDb(null)
  for (const d of DDL_V2) db.run(d)
  db.run('PRAGMA user_version = 2')
  db.run(`INSERT INTO impresion VALUES ('imp-1','pi-16','ana@x.com','2026-12-01T10:00:00.000Z','2026-12-01T11:00:00.000Z','cruce',NULL,'2.1·abcd1234','2026-11-30T03:00:00.000Z','hash-1',1,'{"title":"Documentos de compra","page":"cruce","resolved":{"type":"table","rows":[{"folio":"100474"}]}}')`)
  db.run(`INSERT INTO nota VALUES ('an-1','anotacion','ana@x.com','2026-12-01T10:30:00.000Z',NULL,'texto','no cuadra',NULL,NULL,'imp-1','fila','{"fila":0,"tabla":0,"tipo":"fila"}',NULL,NULL,NULL,0,NULL,NULL,NULL,0)`)
  db.run(`INSERT INTO nota VALUES ('an-2','anotacion','beto@x.com','2026-12-01T10:40:00.000Z',NULL,'texto','revisado',NULL,'an-1','imp-1',NULL,NULL,NULL,NULL,NULL,0,NULL,NULL,NULL,0)`)
  db.run(`INSERT INTO comparticion VALUES ('cp-1','imp-1','ana@x.com','beto@x.com','2026-12-01T10:35:00.000Z',NULL)`)
  persistSqliteDb(db, file)
  const volcado: Record<string, unknown[][]> = {}
  for (const t of ['impresion', 'nota', 'comparticion', 'entrega', 'nota_llave']) volcado[t] = db.exec(`SELECT * FROM ${t} ORDER BY 1`)[0]?.values ?? []
  db.close()
  return { file, volcado }
}

describe('notas-store · migración de 0.54.0 (impresion.nombre, esquema 2 sin subir)', () => {
  it('todo legible e idéntico en bruto salvo la columna nueva; respaldo pre-054 una vez; el esquema no sube', async () => {
    const { file, volcado } = await archivoV2()
    const s = await SqliteNotasStore.open(file)
    expect(existsSync(`${file}.pre-054.bak`)).toBe(true)
    // El cinturón de `sqlite.ts` (que respalda al SUBIR el esquema) no corre: el esquema no sube.
    expect(existsSync(`${file}.pre-3.bak`)).toBe(false)
    expect((await s.getImpresion('imp-1'))!.nombre).toBeUndefined()
    expect((await s.notasDe('imp-1')).map((n) => n.id)).toEqual(['an-1', 'an-2'])
    expect(await s.tieneComparticionVigente('imp-1', 'beto@x.com')).toBe(true)
    await s.close()

    const db = await openSqliteDb(file)
    expect(Number(db.exec('PRAGMA user_version')[0].values[0][0])).toBe(2)
    expect(NOTAS_SCHEMA_VERSION).toBe(2)
    for (const t of ['nota', 'comparticion', 'entrega', 'nota_llave']) expect(db.exec(`SELECT * FROM ${t} ORDER BY 1`)[0]?.values ?? []).toEqual(volcado[t])
    // `impresion`: las columnas de antes, idénticas; la nueva, al final y nula.
    const imp = db.exec(`SELECT * FROM impresion ORDER BY 1`)[0]
    expect(imp.columns.at(-1)).toBe('nombre')
    expect(imp.values.map((r) => r.slice(0, -1))).toEqual(volcado['impresion'])
    expect(imp.values.map((r) => r.at(-1))).toEqual([null])
    db.close()
  })

  it('reabrir es idempotente: no duplica la columna ni rehace el respaldo', async () => {
    const { file } = await archivoV2()
    const s1 = await SqliteNotasStore.open(file)
    await s1.renombrarReporte('imp-1', 'ana@x.com', 'Cierre noviembre')
    await s1.close()
    const { statSync } = await import('node:fs')
    const bak1 = statSync(`${file}.pre-054.bak`).mtimeMs
    const s2 = await SqliteNotasStore.open(file)
    expect((await s2.getImpresion('imp-1'))!.nombre).toBe('Cierre noviembre')
    await s2.close()
    expect(statSync(`${file}.pre-054.bak`).mtimeMs).toBe(bak1)
    const db = await openSqliteDb(file)
    expect(db.exec(`PRAGMA table_info(impresion)`)[0].values.filter((v) => v[1] === 'nombre')).toHaveLength(1)
    db.close()
  })

  it('el respaldo es el archivo exacto de antes (sin la columna)', async () => {
    const { file } = await archivoV2()
    await (await SqliteNotasStore.open(file)).close()
    const db = await openSqliteDb(`${file}.pre-054.bak`)
    expect(db.exec(`PRAGMA table_info(impresion)`)[0].values.map((v) => v[1])).not.toContain('nombre')
    db.close()
  })

  it('renombrar: solo el dueño; vacío vuelve al nombre de omisión; el congelado no cambia', async () => {
    const s = await SqliteNotasStore.open(null)
    const imp = await abrir(s)
    await expect(s.renombrarReporte(imp.id, 'beto@x.com', 'X')).rejects.toBeInstanceOf(NotasConflict)
    expect((await s.renombrarReporte(imp.id, 'ANA@x.com', '  Para el comité  ')).nombre).toBe('Para el comité')
    expect((await s.getImpresion(imp.id))!.nombre).toBe('Para el comité')
    expect((await s.getImpresion(imp.id))!.frozenJson).toBe(imp.frozenJson)
    await s.renombrarReporte(imp.id, 'ana@x.com', '   ')
    expect((await s.getImpresion(imp.id))!.nombre).toBeUndefined()
  })
})
