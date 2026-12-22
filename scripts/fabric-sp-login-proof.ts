// Prueba VIVA del INICIO DE SESIÓN de producción contra un Warehouse Fabric real — el camino que
// `fab:proof` NO pisa.
//
// ─────────────────────────────────────────────────────────────────────────────────────────────
// POR QUÉ EXISTE, aparte de `fab:proof`: `fab:proof` conecta con `azure-active-directory-access-token`,
// un token emitido por fuera. Producción, en el modo por defecto (`auth: secret`), conecta con
// `azure-active-directory-service-principal-secret`: tedious pide el token con `ClientSecretCredential`
// de `@azure/identity`, que va sobre `@azure/msal-node`, y abre TLS con `encrypt: true` y
// `trustServerCertificate: false`. Un cambio en cualquiera de esas capas (el driver, identity, msal,
// TLS) solo se mide acá. Precedente: D-85 (msal-node) y el juicio del PR que subió tedious a 20.4.x.
//
// MIDE, con el MISMO código que sirve en producción (`createExecuteSqlDwh` y `createConsolaSql`, sin
// configuración escrita a mano para la ocasión):
//   L1 · conexión con principal de servicio + secreto, TLS estricto, y un SELECT que lee DATE,
//        DATETIME2 y DECIMAL: tipos y valores comparados contra lo esperado.
//   L2 · control negativo: con el secreto alterado NO conecta.
//   L3 · cancelación: un AbortSignal corta una consulta larga del serving.
//   L4 · la consola: tope de filas (corte por streaming) y tope de tiempo.
// NO MIDE: la semántica de máscara y RLS (eso es `fab:proof`), ni otro SKU que F2, ni los modos
// `federated` e `imds` (obtienen el token con código propio de Vergis, no con identity/msal).
//
// TRES ESTADOS, como `fab:proof`: ✓ medí y salió bien · ✗ medí y salió mal · ⚠ no pude medir.
// Código de salida: 0 sin fallos ni ⚠ · 1 con fallos · 3 solo con ⚠ · 2 la sonda no pudo correr.
//
// Uso (la capacidad tiene que estar PRENDIDA; ver `scripts/README-fabric-lab.md`):
//   FAB_SERVER=<host>.datawarehouse.fabric.microsoft.com FAB_DATABASE=vergislab \
//   FAB_SP_TENANT=<tenant> FAB_SP_CLIENT_ID=<appId> FAB_SP_SECRET=<secreto> npm run fab:sp-login
// El secreto entra por el entorno y nunca se imprime.
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { createExecuteSqlDwh, type SqlConnectionProfile } from '../packages/capabilities/src/execute-sql-dwh'
import { createConsolaSql } from '../packages/capabilities/src/consola-sql'

let fallos = 0
let sinMedir = 0
const ok = (cond: boolean, msg: string): void => {
  if (!cond) fallos++
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
}
const nomido = (msg: string): void => {
  sinMedir++
  console.log(`⚠ ${msg}`)
}
const primera = (e: unknown): string => String((e as Error)?.message ?? e).split('\n')[0]!.slice(0, 300)
// La cadena entera de un error: mssql envuelve el de tedious en `originalError`, y tedious entrega el
// fallo de la credencial como `AggregateError` ([EFEDAUTH, el error de @azure/identity]) con mensaje
// vacío. Sin recorrerla, «por qué falló» no se puede leer.
function cadena(e: unknown, visto = new Set<unknown>()): { code?: unknown; message?: unknown }[] {
  if (e === null || typeof e !== 'object' || visto.has(e)) return []
  visto.add(e)
  const x = e as { originalError?: unknown; cause?: unknown; errors?: unknown }
  const hijos = [x.originalError, x.cause, ...(Array.isArray(x.errors) ? x.errors : [])]
  return [e as { code?: unknown; message?: unknown }, ...hijos.flatMap((h) => cadena(h, visto))]
}

function version(pkg: string, desde?: string): string {
  try {
    const req = createRequire(desde ?? import.meta.url)
    let dir = dirname(req.resolve(pkg))
    for (let i = 0; i < 6; i++) {
      try {
        const j = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string; version?: string }
        if (j.name === pkg) return j.version ?? '?'
      } catch {
        /* subir */
      }
      dir = dirname(dir)
    }
  } catch {
    /* no resuelve */
  }
  return '?'
}

async function main(): Promise<number> {
  const env = process.env
  const faltan = ['FAB_SERVER', 'FAB_SP_TENANT', 'FAB_SP_CLIENT_ID', 'FAB_SP_SECRET'].filter((k) => !env[k])
  if (faltan.length) {
    console.error(`fab:sp-login no puede correr: faltan ${faltan.join(', ')}`)
    return 2
  }
  const mssqlMain = createRequire(import.meta.url).resolve('mssql')
  console.log(
    `node ${process.version} · mssql ${version('mssql')} · tedious ${version('tedious', mssqlMain)} (resuelto desde mssql) · ` +
      `@azure/identity ${version('@azure/identity', mssqlMain)} · @azure/msal-node ${version('@azure/msal-node', mssqlMain)}`,
  )

  const cred = { auth: 'secret' as const, tenantId: env.FAB_SP_TENANT!, clientId: env.FAB_SP_CLIENT_ID!, clientSecret: env.FAB_SP_SECRET! }
  const perfil = (secreto: string): SqlConnectionProfile => ({
    server: env.FAB_SERVER!,
    database: env.FAB_DATABASE ?? 'vergislab',
    ...cred,
    clientSecret: secreto,
    consola: { ...cred, clientSecret: secreto },
  })
  const ident = { agent: 'vergis', user: 'fab-sp-login@lab', claims: {} }

  let conecto = false
  // ── L1 · conexión de producción + tipos ─────────────────────────────────────────────────────
  const dwh = createExecuteSqlDwh({ lab: perfil(cred.clientSecret) }) as ReturnType<typeof createExecuteSqlDwh> & { close(): Promise<void> }
  const t1 = Date.now()
  try {
    const r = (await dwh.execute(
      {
        database_ref: 'lab',
        sql:
          "SELECT CAST('2026-12-07' AS date) AS d, CAST('2026-12-07T10:11:12.345' AS datetime2(3)) AS t, " +
          'CAST(1234.5678 AS decimal(18,4)) AS n, CAST(-0.0001 AS decimal(9,4)) AS m, @@VERSION AS v',
      },
      ident,
    )) as { rows: Record<string, unknown>[] }
    const f = r.rows[0] ?? {}
    conecto = true
    ok(true, `L1 · conectó con principal de servicio + secreto (encrypt:true, trustServerCertificate:false) en ${Date.now() - t1} ms`)
    const d = f['d']
    const t = f['t']
    ok(d instanceof Date && d.toISOString().slice(0, 10) === '2026-12-07', `L1 · DATE llega como Date: ${d instanceof Date ? d.toISOString() : JSON.stringify(d)}`)
    ok(t instanceof Date && t.toISOString() === '2026-12-07T10:11:12.345Z', `L1 · DATETIME2(3) llega como Date: ${t instanceof Date ? t.toISOString() : JSON.stringify(t)}`)
    ok(f['n'] === 1234.5678, `L1 · DECIMAL(18,4) llega como número: ${JSON.stringify(f['n'])}`)
    ok(f['m'] === -0.0001, `L1 · DECIMAL(9,4) negativo: ${JSON.stringify(f['m'])}`)
    console.log(`  motor: ${String(f['v'] ?? '').split('\n')[0]}`)
  } catch (e) {
    ok(false, `L1 · no conectó o el SELECT falló tras ${Date.now() - t1} ms: ${primera(e)}`)
  }

  // ── L3 · cancelación del serving por AbortSignal ───────────────────────────────────────────
  // Consulta que tarda: producto cartesiano del catálogo, contado. Si termina antes del aborto, no
  // mide la cancelación (⚠), no la da por buena.
  const LARGA =
    'SELECT COUNT_BIG(*) AS n FROM sys.all_columns a CROSS JOIN sys.all_columns b CROSS JOIN sys.all_columns c'
  {
    const ac = new AbortController()
    const t3 = Date.now()
    const timer = setTimeout(() => ac.abort(), 1500)
    try {
      await dwh.execute({ database_ref: 'lab', sql: LARGA }, ident, ac.signal)
      nomido(`L3 · la consulta larga terminó en ${Date.now() - t3} ms, antes del aborto a 1500 ms: la cancelación no se midió`)
    } catch (e) {
      const ms = Date.now() - t3
      // Solo la cancelación que pedimos (`ECANCEL` de mssql) prueba que el aborto cortó la consulta;
      // cualquier otro error entre 1,5 y 10 s es una consulta que no llegó a correr o murió por otra cosa.
      if ((e as { code?: unknown }).code !== 'ECANCEL') nomido(`L3 · la consulta larga falló a los ${ms} ms por otra razón que la cancelación: no se midió · ${primera(e)}`)
      else ok(ac.signal.aborted && ms < 10_000, `L3 · AbortSignal a 1500 ms cortó la consulta a los ${ms} ms: ${primera(e)}`)
    } finally {
      clearTimeout(timer)
    }
    // Tras cancelar, el pool sigue sirviendo.
    try {
      const r = (await dwh.execute({ database_ref: 'lab', sql: 'SELECT 1 AS uno' }, ident)) as { rows: Record<string, unknown>[] }
      ok(r.rows[0]?.['uno'] === 1, 'L3 · después de cancelar, el mismo pool responde otra consulta')
    } catch (e) {
      ok(false, `L3 · después de cancelar, el pool quedó inservible: ${primera(e)}`)
    }
  }
  await dwh.close()

  // ── L4 · la consola: tope de filas y tope de tiempo ────────────────────────────────────────
  const consola = (maxRows: number, timeoutMs: number) => createConsolaSql({ lab: perfil(cred.clientSecret) }, { injections: [], maxRows, timeoutMs })
  try {
    const r = await consola(3, 30_000).execute({ ref: 'lab', sql: 'SELECT TOP 10 object_id FROM sys.all_objects' }, ident)
    ok(r.filas === 3 && r.truncado, `L4 · tope de 3 filas sobre 10: ${r.filas} fila(s), truncado=${r.truncado}`)
  } catch (e) {
    ok(false, `L4 · tope de filas: ${primera(e)}`)
  }
  {
    const t4 = Date.now()
    try {
      await consola(100, 2000).execute({ ref: 'lab', sql: LARGA }, ident)
      nomido(`L4 · la consulta larga terminó en ${Date.now() - t4} ms, dentro del tope de 2000 ms: el timeout no se midió`)
    } catch (e) {
      const ms = Date.now() - t4
      const motivo = (e as { motivo?: string }).motivo
      ok(motivo === 'consola/timeout' && ms < 10_000, `L4 · tope de 2000 ms cortó a los ${ms} ms con motivo '${motivo}': ${primera(e)}`)
    }
  }

  // ── L2 · control negativo: el mismo camino con el secreto alterado no conecta ──────────────
  // Va al final: si el negativo dejara algo raro en el proceso, no contamina lo de arriba.
  const malo = createExecuteSqlDwh({ lab: perfil(`${cred.clientSecret}x`) }) as ReturnType<typeof createExecuteSqlDwh> & { close(): Promise<void> }
  const t2 = Date.now()
  try {
    await malo.execute({ database_ref: 'lab', sql: 'SELECT 1 AS uno' }, ident)
    ok(false, 'L2 · ✗ con el secreto alterado CONECTÓ: el control negativo no discrimina')
  } catch (e) {
    // Falla, sí — ¿pero por LA razón? Solo el rechazo de la credencial prueba el negativo: tedious lo
    // marca `EFEDAUTH` y Entra ID lo nombra con su código `AADSTS…`. Sin red, con la capacidad apagada o
    // con el driver roto también «no conecta», y eso es «no se midió». Del error de Entra ID se imprime
    // solo el código: su texto lleva el id de la aplicación y de la traza.
    const errs = cadena(e)
    const fedauth = errs.some((x) => x.code === 'EFEDAUTH')
    const aadsts = errs.map((x) => /AADSTS\d+/.exec(String(x.message ?? ''))?.[0]).find(Boolean)
    const ms = Date.now() - t2
    if (!conecto) nomido(`L2 · L1 no conectó: que el secreto alterado tampoco conecte no dice nada (${ms} ms) · ${primera(e)}`)
    else if (fedauth && aadsts) ok(true, `L2 · con el secreto alterado Entra ID rechaza la credencial (${ms} ms) · ${aadsts}`)
    else nomido(`L2 · con el secreto alterado no conecta (${ms} ms), pero no por el rechazo de la credencial${fedauth ? ' (EFEDAUTH sin código AADSTS)' : ''}: no se midió · ${primera(e)}`)
  } finally {
    await malo.close()
  }

  console.log(`\nResumen: ${fallos} fallo(s), ${sinMedir} sin medir.`)
  return fallos ? 1 : sinMedir ? 3 : 0
}

main().then(
  (rc) => process.exit(rc),
  (e) => {
    console.error(`fab:sp-login: la sonda no pudo correr: ${primera(e)}`)
    process.exit(2)
  },
)
