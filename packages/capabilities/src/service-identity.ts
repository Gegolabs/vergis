import { createHash, randomBytes } from 'node:crypto'
import { adminIsAdmin, normEmail } from './admin-roles'
import { selectAll, type SqlDb } from './sqlite'
import { ServiceIdentityError } from './service-identity-ns'

export { SERVICE_ID_PREFIX, ServiceIdentityError, esServicio, assertNoEsServicio } from './service-identity-ns'

/**
 * IDENTIDADES DE SERVICIO (diseño `work/022-acceso-de-agentes` §3.1): sujetos de Mira que no son
 * personas —un agente que mide, el smoke de una instalación— y que se presentan con un token propio
 * (`Authorization: Bearer vgs_…`) en vez de con las cabeceras del proxy.
 *
 * Las OPS son funciones puras sobre un `SqlDb` (patrón `admin-roles.ts` / `job-publication.ts`): las
 * comparte el store consolidado de gobierno, que corre el DDL en su `open`. Las tablas son ADITIVAS
 * (no tocan ninguna existente), así que no suben `SCHEMA_VERSION`.
 *
 * **Los invariantes los hace cumplir el STORE, no la pantalla.** Una pantalla se puede saltar —un
 * script, una migración, otra superficie futura—; el store es el único camino de escritura. Por eso
 * cada regla de §3.1 vive acá y lanza con nombre:
 *
 *   · el id es `servicio:<nombre>`, y ese espacio de nombres no lo alcanza ningún otro camino (el
 *     resolver por cabeceras lo descarta, y el alta de admin lo rechaza: ver `assertNoEsServicio`);
 *   · el patrocinador y quien emite un token son ADMINS de plataforma en el momento del acto;
 *   · el modo es `lectura`. La escritura de §5 (identidad aparte, `cargar:<slot>`, acto nombrado) no
 *     está construida: aceptar la fila sería autorizar algo que ninguna ruta sabe acotar;
 *   · `vence` es obligatorio, futuro y a lo más 90 días; el de un token, a lo más el de su identidad;
 *   · las superficies salen de un vocabulario CERRADO: una superficie mal escrita no abre nada en
 *     silencio, se rechaza al escribirla.
 *
 * **El secreto no se guarda.** El token se arma una sola vez al emitirlo y se devuelve al llamador;
 * el store guarda `sha256(secreto)`. Nadie —ni el Producto— puede volver a mostrarlo.
 */

const ID_RE = /^servicio:[a-z0-9][a-z0-9-]{0,62}$/
/** El nombre de la instancia que va dentro del token (`VERGIS_SERVICE_IDENTITIES`). */
export const INSTANCIA_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
const TOKEN_ID_RE = /^[0-9a-f]{16}$/
/** 32 bytes en base64url sin relleno = 43 caracteres. */
const SECRETO_RE = /^[A-Za-z0-9_-]{43}$/
const PI_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const CLAIM_RE = /^[a-z_][a-z0-9_]{0,63}$/
const PREFIJO_ESTATICO_RE = /^[a-z0-9][a-z0-9_.-]{0,63}$/
export const MAX_VIGENCIA_DIAS = 90
const DIA_MS = 24 * 60 * 60 * 1000

/** Superficies que no son un PI. Vocabulario CERRADO (§3.1, §3.2 punto 4). */
export const SUPERFICIES_FIJAS = ['healthz', 'novedades', 'contrato'] as const
export type SuperficieFija = (typeof SUPERFICIES_FIJAS)[number]

export type ServiceMode = 'lectura'

export interface ServiceIdentity {
  /** `servicio:<nombre>`. */
  id: string
  /** El humano que responde por ella: un admin de plataforma al momento del alta. */
  patrocinador: string
  modo: ServiceMode
  /** Códigos de PI que puede abrir, o `['*']`. Vacío = ninguno. */
  pis: string[]
  /** `healthz` · `novedades` · `contrato` · `estatico:<prefijo>`. */
  superficies: string[]
  /** Claims de RLS con que lee, DECLARADOS. Sin claims ⇒ cero filas en todo dato gobernado. */
  claims: Record<string, string[]>
  /** ISO-8601. */
  vence: string
  creadaPor: string
  creadaEn: string
  revocadaEn?: string
  revocadaPor?: string
}

export interface ServiceIdentityInput {
  id: string
  patrocinador: string
  modo?: string
  pis?: string[]
  superficies?: string[]
  claims?: Record<string, string[]>
  vence: string
}

export interface ServiceToken {
  tokenId: string
  identityId: string
  /** sha256(secreto) en hex. Nunca el secreto. */
  secretSha256: string
  emitidoPor: string
  emitidoEn: string
  /** Para qué se emitió (opcional). Viaja al registro de accesos. */
  tarea?: string
  vence: string
  revocadoEn?: string
  revocadoPor?: string
}

/** Lo que vuelve de una emisión: el token entero aparece UNA vez, acá. */
export interface IssuedToken {
  tokenId: string
  token: string
  vence: string
}


// ─── DDL ──────────────────────────────────────────────────────────────────────────────────────────

const IDENTITY_DDL = `CREATE TABLE IF NOT EXISTS service_identity (
  id TEXT PRIMARY KEY,
  patrocinador TEXT NOT NULL,
  modo TEXT NOT NULL,
  pis TEXT NOT NULL,
  superficies TEXT NOT NULL,
  claims TEXT NOT NULL,
  vence TEXT NOT NULL,
  creada_por TEXT NOT NULL,
  creada_en TEXT NOT NULL,
  revocada_en TEXT,
  revocada_por TEXT
);`
const TOKEN_DDL = `CREATE TABLE IF NOT EXISTS service_token (
  token_id TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL,
  secret_sha256 TEXT NOT NULL,
  emitido_por TEXT NOT NULL,
  emitido_en TEXT NOT NULL,
  tarea TEXT,
  vence TEXT NOT NULL,
  revocado_en TEXT,
  revocado_por TEXT
);`
const TOKEN_IDX = `CREATE INDEX IF NOT EXISTS service_token_identity ON service_token (identity_id);`

export function ensureServiceIdentityTables(db: SqlDb): void {
  db.run(IDENTITY_DDL)
  db.run(TOKEN_DDL)
  db.run(TOKEN_IDX)
}

// ─── Reglas ───────────────────────────────────────────────────────────────────────────────────────

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')

function parseFecha(v: string, campo: string): number {
  const t = Date.parse(v)
  if (!v || Number.isNaN(t)) throw new ServiceIdentityError(`'${campo}' no es una fecha válida: '${v}'.`)
  return t
}

function validarVence(vence: string, ahora: number, tope: number, campo = 'vence'): string {
  const t = parseFecha(vence, campo)
  if (t <= ahora) throw new ServiceIdentityError(`'${campo}' tiene que ser futuro (${vence}).`)
  if (t > tope) throw new ServiceIdentityError(`'${campo}' pasa el tope permitido (${new Date(tope).toISOString()}).`)
  return new Date(t).toISOString()
}

/** Normaliza y valida una superficie del vocabulario cerrado. */
export function normalizarSuperficie(s: string): string {
  const v = s.trim()
  if ((SUPERFICIES_FIJAS as readonly string[]).includes(v)) return v
  if (v.startsWith('estatico:') && PREFIJO_ESTATICO_RE.test(v.slice('estatico:'.length))) return v
  if (v.startsWith('cargar:')) {
    throw new ServiceIdentityError(`La superficie '${v}' es de escritura, y la escritura de una identidad de servicio no está habilitada en esta versión.`)
  }
  throw new ServiceIdentityError(`Superficie desconocida '${v}' (válidas: ${SUPERFICIES_FIJAS.join(', ')}, estatico:<prefijo>).`)
}

function validarIdentidad(db: SqlDb, input: ServiceIdentityInput, ahora: number): Omit<ServiceIdentity, 'creadaPor' | 'creadaEn'> {
  const id = input.id.trim().toLowerCase()
  if (!ID_RE.test(id)) throw new ServiceIdentityError(`Id inválido '${input.id}' (esperado servicio:<nombre>, con [a-z0-9-]).`)
  const modo = (input.modo ?? 'lectura').trim()
  if (modo === 'escritura') {
    throw new ServiceIdentityError('El modo escritura no está habilitado en esta versión: una identidad de servicio solo lee.')
  }
  if (modo !== 'lectura') throw new ServiceIdentityError(`Modo desconocido '${modo}' (válido: lectura).`)
  const patrocinador = normEmail(input.patrocinador)
  if (!adminIsAdmin(db, patrocinador)) {
    throw new ServiceIdentityError(`El patrocinador '${input.patrocinador}' no es admin de plataforma: una identidad de servicio la patrocina un admin.`)
  }
  const pis = [...new Set((input.pis ?? []).map((p) => p.trim()).filter(Boolean))]
  if (pis.includes('*') && pis.length > 1) throw new ServiceIdentityError(`'*' en pis va solo: abre todos los PI.`)
  for (const p of pis) if (p !== '*' && !PI_RE.test(p)) throw new ServiceIdentityError(`Código de PI inválido '${p}'.`)
  const superficies = [...new Set((input.superficies ?? []).map(normalizarSuperficie))]
  const claims: Record<string, string[]> = {}
  for (const [c, vals] of Object.entries(input.claims ?? {})) {
    if (!CLAIM_RE.test(c)) throw new ServiceIdentityError(`Nombre de claim inválido '${c}'.`)
    const vs = [...new Set((vals ?? []).map((v) => String(v).trim()).filter(Boolean))]
    if (!vs.length) throw new ServiceIdentityError(`El claim '${c}' no trae ningún valor.`)
    claims[c] = vs
  }
  const vence = validarVence(input.vence, ahora, ahora + MAX_VIGENCIA_DIAS * DIA_MS)
  return { id, patrocinador, modo: 'lectura', pis, superficies, claims, vence }
}

// ─── Ops ──────────────────────────────────────────────────────────────────────────────────────────

const parseJson = <T>(v: unknown, fallback: T): T => {
  try {
    return v == null ? fallback : (JSON.parse(String(v)) as T)
  } catch {
    return fallback
  }
}

const filaIdentidad = (r: Record<string, unknown>): ServiceIdentity => ({
  id: String(r['id']),
  patrocinador: String(r['patrocinador']),
  modo: 'lectura',
  pis: parseJson<string[]>(r['pis'], []),
  superficies: parseJson<string[]>(r['superficies'], []),
  claims: parseJson<Record<string, string[]>>(r['claims'], {}),
  vence: String(r['vence']),
  creadaPor: String(r['creada_por']),
  creadaEn: String(r['creada_en']),
  ...(r['revocada_en'] ? { revocadaEn: String(r['revocada_en']) } : {}),
  ...(r['revocada_por'] ? { revocadaPor: String(r['revocada_por']) } : {}),
})

const filaToken = (r: Record<string, unknown>): ServiceToken => ({
  tokenId: String(r['token_id']),
  identityId: String(r['identity_id']),
  secretSha256: String(r['secret_sha256']),
  emitidoPor: String(r['emitido_por']),
  emitidoEn: String(r['emitido_en']),
  ...(r['tarea'] ? { tarea: String(r['tarea']) } : {}),
  vence: String(r['vence']),
  ...(r['revocado_en'] ? { revocadoEn: String(r['revocado_en']) } : {}),
  ...(r['revocado_por'] ? { revocadoPor: String(r['revocado_por']) } : {}),
})

const q = (s: string): string => `'${s.replace(/'/g, "''")}'`

export function getServiceIdentity(db: SqlDb, id: string): ServiceIdentity | undefined {
  const r = selectAll(db, `SELECT * FROM service_identity WHERE id = ${q(id.trim().toLowerCase())}`)[0]
  return r ? filaIdentidad(r) : undefined
}

export function listServiceIdentities(db: SqlDb): ServiceIdentity[] {
  return selectAll(db, `SELECT * FROM service_identity ORDER BY id ASC`).map(filaIdentidad)
}

export function listServiceTokens(db: SqlDb, identityId?: string): ServiceToken[] {
  const where = identityId ? ` WHERE identity_id = ${q(identityId.trim().toLowerCase())}` : ''
  return selectAll(db, `SELECT * FROM service_token${where} ORDER BY emitido_en DESC, token_id ASC`).map(filaToken)
}

/**
 * Alta o redefinición de una identidad. Redefinir conserva sus tokens: el alcance vive en la
 * identidad, no en el token, así que achicar `pis` surte efecto en el próximo request de todos sus
 * tokens. Una identidad REVOCADA no se redefine (se crea otra): revocar es definitivo, y dejar que un
 * guardado la reviviera borraría el rastro de la revocación.
 */
export function upsertServiceIdentity(db: SqlDb, input: ServiceIdentityInput, by: string, ahora = Date.now()): ServiceIdentity {
  const actor = normEmail(by)
  if (!adminIsAdmin(db, actor)) throw new ServiceIdentityError(`'${by}' no es admin de plataforma: no puede declarar identidades de servicio.`)
  const v = validarIdentidad(db, input, ahora)
  const previa = getServiceIdentity(db, v.id)
  if (previa?.revocadaEn) throw new ServiceIdentityError(`La identidad '${v.id}' está revocada: revocar es definitivo. Crea una con otro nombre.`)
  const en = new Date(ahora).toISOString()
  db.run(
    `INSERT INTO service_identity (id, patrocinador, modo, pis, superficies, claims, vence, creada_por, creada_en)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET patrocinador=excluded.patrocinador, modo=excluded.modo, pis=excluded.pis,
       superficies=excluded.superficies, claims=excluded.claims, vence=excluded.vence`,
    [v.id, v.patrocinador, v.modo, JSON.stringify(v.pis), JSON.stringify(v.superficies), JSON.stringify(v.claims), v.vence, actor, en],
  )
  // Un token no puede durar más que su identidad: si se acortó `vence`, se acortan sus tokens.
  db.run(`UPDATE service_token SET vence = ? WHERE identity_id = ? AND vence > ?`, [v.vence, v.id, v.vence])
  return getServiceIdentity(db, v.id)!
}

export function revokeServiceIdentity(db: SqlDb, id: string, by: string, ahora = Date.now()): boolean {
  const actual = getServiceIdentity(db, id)
  if (!actual) throw new ServiceIdentityError(`No existe la identidad '${id}'.`)
  if (actual.revocadaEn) return false
  db.run(`UPDATE service_identity SET revocada_en = ?, revocada_por = ? WHERE id = ?`, [new Date(ahora).toISOString(), normEmail(by), actual.id])
  return true
}

export function revokeServiceToken(db: SqlDb, tokenId: string, by: string, ahora = Date.now()): boolean {
  const t = selectAll(db, `SELECT * FROM service_token WHERE token_id = ${q(tokenId.trim().toLowerCase())}`)[0]
  if (!t) throw new ServiceIdentityError(`No existe el token '${tokenId}'.`)
  if (t['revocado_en']) return false
  db.run(`UPDATE service_token SET revocado_en = ?, revocado_por = ? WHERE token_id = ?`, [new Date(ahora).toISOString(), normEmail(by), String(t['token_id'])])
  return true
}

/**
 * Emite un token para una identidad. El valor completo vuelve UNA vez; el store guarda su hash.
 * `instancia` va dentro del token: un token de otra instancia no valida acá aunque su secreto fuera
 * de esta (no puede serlo, pero el prefijo hace que el error se diga con su nombre).
 */
export function issueServiceToken(
  db: SqlDb,
  opts: { identityId: string; by: string; instancia: string; tarea?: string; vence?: string },
  ahora = Date.now(),
): IssuedToken {
  if (!INSTANCIA_RE.test(opts.instancia)) throw new ServiceIdentityError(`Nombre de instancia inválido '${opts.instancia}'.`)
  const actor = normEmail(opts.by)
  if (!adminIsAdmin(db, actor)) throw new ServiceIdentityError(`'${opts.by}' no es admin de plataforma: no puede emitir tokens.`)
  const ident = getServiceIdentity(db, opts.identityId)
  if (!ident) throw new ServiceIdentityError(`No existe la identidad '${opts.identityId}'.`)
  if (ident.revocadaEn) throw new ServiceIdentityError(`La identidad '${ident.id}' está revocada.`)
  const topeIdent = Date.parse(ident.vence)
  if (topeIdent <= ahora) throw new ServiceIdentityError(`La identidad '${ident.id}' venció (${ident.vence}).`)
  const vence = opts.vence?.trim() ? validarVence(opts.vence.trim(), ahora, topeIdent, 'vence del token') : ident.vence
  const tarea = (opts.tarea ?? '').trim()
  if (tarea.length > 200) throw new ServiceIdentityError('La tarea no puede pasar de 200 caracteres.')
  const tokenId = randomBytes(8).toString('hex')
  const secreto = randomBytes(32).toString('base64url')
  db.run(
    `INSERT INTO service_token (token_id, identity_id, secret_sha256, emitido_por, emitido_en, tarea, vence) VALUES (?,?,?,?,?,?,?)`,
    [tokenId, ident.id, sha256(secreto), actor, new Date(ahora).toISOString(), tarea || null, vence],
  )
  return { tokenId, token: `vgs_${opts.instancia}_${tokenId}_${secreto}`, vence }
}

// ─── El token ─────────────────────────────────────────────────────────────────────────────────────

/**
 * El patrón con que el BORDE desvía una request al camino de servicio (`deploy/Caddyfile.reference`,
 * `header_regexp Authorization ^Bearer\s+vgs_`). Vergis reconoce EXACTAMENTE el mismo, ni más ni menos
 * (§3.2 punto 4): si reconociera menos, una variante que Caddy desvía —y que por eso no pasó por el
 * proxy— caería al camino de cabeceras; si reconociera más, se tragaría requests que sí pasaron.
 *
 * `\s` de RE2 (el motor de Caddy) es `[\t\n\f\r ]`, más estrecho que el `\s` de JavaScript (que
 * incluye `\v` y los espacios Unicode). Por eso se escribe la clase explícita.
 */
export const SERVICE_BEARER_RE = /^Bearer[\t\n\f\r ]+vgs_/

/** ¿Este valor de `Authorization` va por el camino de servicio? */
export const esBearerDeServicio = (authorization: string | string[] | undefined): boolean => {
  const v = Array.isArray(authorization) ? authorization[0] : authorization
  return typeof v === 'string' && SERVICE_BEARER_RE.test(v)
}

export interface TokenPartes {
  instancia: string
  tokenId: string
  secreto: string
}

/** Desarma `Bearer vgs_<instancia>_<tokenId>_<secreto>`. `null` si la forma no es exactamente esa. */
export function parseServiceBearer(authorization: string): TokenPartes | null {
  const m = authorization.match(/^Bearer[\t\n\f\r ]+(vgs_\S+)$/)
  if (!m) return null
  const cuerpo = m[1].slice('vgs_'.length)
  // La instancia no lleva `_` (INSTANCIA_RE) y el tokenId tampoco: lo que sigue al segundo `_` es el
  // secreto, que SÍ puede llevarlo (base64url).
  const i1 = cuerpo.indexOf('_')
  if (i1 < 0) return null
  const i2 = cuerpo.indexOf('_', i1 + 1)
  if (i2 < 0) return null
  const instancia = cuerpo.slice(0, i1)
  const tokenId = cuerpo.slice(i1 + 1, i2)
  const secreto = cuerpo.slice(i2 + 1)
  if (!INSTANCIA_RE.test(instancia) || !TOKEN_ID_RE.test(tokenId) || !SECRETO_RE.test(secreto)) return null
  return { instancia, tokenId, secreto }
}

export const hashSecreto = sha256
