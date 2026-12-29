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
 *   · el modo es `lectura` o `escritura` (carga por correo, `work/417` §5 opción A). Una identidad en
 *     `escritura` solo declara superficies `cargar:<slot>` —ni PIs, ni claims, ni otra superficie— y
 *     una en `lectura` no declara ninguna `cargar:`. El modo de una identidad no cambia: una de
 *     lectura que pasara a escritura volvería escritores a tokens que se emitieron para leer;
 *   · el token de una identidad en `escritura` vence a lo más en 24 h (`MAX_VIGENCIA_ESCRITURA_HORAS`)
 *     y nace con una CREDENCIAL DE RENOVACIÓN (`vgs_<instancia>_r<id>_<secreto>`) que se rota en cada
 *     uso; repetir una ya usada revoca la cadena entera (`renewServiceToken`);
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
/** Tope de vigencia de un TOKEN de una identidad en `escritura` (la identidad sigue con sus 90 días). */
export const MAX_VIGENCIA_ESCRITURA_HORAS = 24
const DIA_MS = 24 * 60 * 60 * 1000
const HORA_MS = 60 * 60 * 1000
/** El slot de una superficie `cargar:<slot>`: la misma forma que el id de un slot de intake. */
const SLOT_RE = /^[a-z][a-z0-9_]*$/
/** Id de una credencial de renovación: `r` + 16 hex. La `r` la vuelve inconfundible con un tokenId
 *  (16 hex), así que `parseServiceBearer` la rechaza y no vale fuera de `/servicio/renovar`. */
const RENOVACION_ID_RE = /^r[0-9a-f]{16}$/

/** Superficies que no son un PI. Vocabulario CERRADO (§3.1, §3.2 punto 4). */
export const SUPERFICIES_FIJAS = ['healthz', 'novedades', 'contrato'] as const
export type SuperficieFija = (typeof SUPERFICIES_FIJAS)[number]

export type ServiceMode = 'lectura' | 'escritura'
export const SERVICE_MODES: readonly ServiceMode[] = ['lectura', 'escritura']
/** El prefijo de las superficies de escritura (`cargar:<slot>`). */
export const SUPERFICIE_CARGAR = 'cargar:'

export interface ServiceIdentity {
  /** `servicio:<nombre>`. */
  id: string
  /** El humano que responde por ella: un admin de plataforma al momento del alta. */
  patrocinador: string
  modo: ServiceMode
  /** Códigos de PI que puede abrir, o `['*']`. Vacío = ninguno. */
  pis: string[]
  /** `healthz` · `novedades` · `contrato` · `estatico:<prefijo>` (lectura) · `cargar:<slot>` (escritura). */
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
  /** Solo para una identidad en `escritura`: la credencial de renovación, también UNA sola vez. */
  renovacion?: IssuedRenewal
}

/** Una credencial de renovación emitida (`vgs_<instancia>_r<id>_<secreto>`). */
export interface IssuedRenewal {
  renovacionId: string
  credencial: string
  vence: string
}

/**
 * Una credencial de renovación guardada. Como el token, se guarda `sha256(secreto)`. `cadena` es el id
 * de la PRIMERA credencial de la serie: todas las que salen de rotarla la comparten, y un reuso revoca
 * la cadena entera (tokens y credenciales).
 */
export interface ServiceRenewal {
  renovacionId: string
  identityId: string
  cadena: string
  secretSha256: string
  /** El token que se emitió junto con esta credencial. */
  tokenId: string
  emitidoPor: string
  emitidoEn: string
  vence: string
  /** Cuándo se usó (una credencial vale UNA vez). */
  usadaEn?: string
  revocadaEn?: string
  revocadaPor?: string
}

/** Resultado de una renovación. Los motivos de rechazo son vocabulario cerrado (van al 401 y al registro). */
export type RenewalResult =
  | { ok: true; identityId: string; cadena: string; renovacionUsada: string; token: IssuedToken }
  | { ok: false; motivo: 'malformada' | 'otra-instancia' | 'desconocida' | 'revocada' | 'vencida' | 'no-escritura'; renovacionId?: string; identityId?: string }
  /** La credencial YA se había usado: se revocó la cadena entera (el aviso al operador lo da el nodo). */
  | { ok: false; motivo: 'reusada'; renovacionId: string; identityId: string; cadena: string; tokensRevocados: string[]; renovacionesRevocadas: string[] }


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
// Credenciales de renovación (carga por correo, P1). Tabla ADITIVA: una versión anterior no la lee, y
// sin ella una identidad en escritura simplemente no renueva (sus tokens vencen y el canal se cae).
const RENEWAL_DDL = `CREATE TABLE IF NOT EXISTS service_renewal (
  renovacion_id TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL,
  cadena TEXT NOT NULL,
  secret_sha256 TEXT NOT NULL,
  token_id TEXT NOT NULL,
  emitido_por TEXT NOT NULL,
  emitido_en TEXT NOT NULL,
  vence TEXT NOT NULL,
  usada_en TEXT,
  revocada_en TEXT,
  revocada_por TEXT
);`
const RENEWAL_IDX = `CREATE INDEX IF NOT EXISTS service_renewal_cadena ON service_renewal (cadena);`

export function ensureServiceIdentityTables(db: SqlDb): void {
  db.run(IDENTITY_DDL)
  db.run(TOKEN_DDL)
  db.run(TOKEN_IDX)
  db.run(RENEWAL_DDL)
  db.run(RENEWAL_IDX)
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

/** Normaliza y valida una superficie del vocabulario cerrado (de lectura o de escritura). */
export function normalizarSuperficie(s: string): string {
  const v = s.trim()
  if ((SUPERFICIES_FIJAS as readonly string[]).includes(v)) return v
  if (v.startsWith('estatico:') && PREFIJO_ESTATICO_RE.test(v.slice('estatico:'.length))) return v
  if (v.startsWith(SUPERFICIE_CARGAR) && SLOT_RE.test(v.slice(SUPERFICIE_CARGAR.length))) return v
  throw new ServiceIdentityError(`Superficie desconocida '${v}' (válidas: ${SUPERFICIES_FIJAS.join(', ')}, estatico:<prefijo>, cargar:<slot>).`)
}

/** ¿Es una superficie de escritura (`cargar:<slot>`)? */
export const esSuperficieDeEscritura = (s: string): boolean => s.startsWith(SUPERFICIE_CARGAR)

function validarIdentidad(db: SqlDb, input: ServiceIdentityInput, ahora: number): Omit<ServiceIdentity, 'creadaPor' | 'creadaEn'> {
  const id = input.id.trim().toLowerCase()
  if (!ID_RE.test(id)) throw new ServiceIdentityError(`Id inválido '${input.id}' (esperado servicio:<nombre>, con [a-z0-9-]).`)
  const modo = (input.modo ?? 'lectura').trim() as ServiceMode
  if (!SERVICE_MODES.includes(modo)) throw new ServiceIdentityError(`Modo desconocido '${modo}' (válidos: ${SERVICE_MODES.join(', ')}).`)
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
  if (modo === 'escritura') {
    // Una identidad de escritura es un CANAL: carga a los slots que nombra y nada más. Ni lee PIs, ni
    // lleva claims, ni toca otra superficie — y sin ningún `cargar:` no serviría para nada.
    if (pis.length) throw new ServiceIdentityError(`Una identidad en escritura no abre PIs (trae: ${pis.join(', ')}).`)
    if (Object.keys(claims).length) throw new ServiceIdentityError('Una identidad en escritura no lleva claims.')
    const otras = superficies.filter((x) => !esSuperficieDeEscritura(x))
    if (otras.length) throw new ServiceIdentityError(`Una identidad en escritura solo admite superficies cargar:<slot> (trae: ${otras.join(', ')}).`)
    if (!superficies.length) throw new ServiceIdentityError('Una identidad en escritura necesita al menos una superficie cargar:<slot>.')
  } else {
    const escr = superficies.filter(esSuperficieDeEscritura)
    if (escr.length) throw new ServiceIdentityError(`La superficie '${escr[0]}' es de escritura: solo la admite una identidad en modo escritura.`)
  }
  const vence = validarVence(input.vence, ahora, ahora + MAX_VIGENCIA_DIAS * DIA_MS)
  return { id, patrocinador, modo, pis, superficies, claims, vence }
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
  // Un valor que no es del vocabulario se lee como `lectura`: lo único que un dato corrupto no puede
  // hacer es volverse escritor.
  modo: r['modo'] === 'escritura' ? 'escritura' : 'lectura',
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
  if (previa && previa.modo !== v.modo) {
    throw new ServiceIdentityError(`La identidad '${v.id}' es de ${previa.modo}: el modo no cambia (sus tokens se emitieron para eso). Crea una con otro nombre.`)
  }
  const en = new Date(ahora).toISOString()
  db.run(
    `INSERT INTO service_identity (id, patrocinador, modo, pis, superficies, claims, vence, creada_por, creada_en)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET patrocinador=excluded.patrocinador, modo=excluded.modo, pis=excluded.pis,
       superficies=excluded.superficies, claims=excluded.claims, vence=excluded.vence`,
    [v.id, v.patrocinador, v.modo, JSON.stringify(v.pis), JSON.stringify(v.superficies), JSON.stringify(v.claims), v.vence, actor, en],
  )
  // Un token no puede durar más que su identidad: si se acortó `vence`, se acortan sus tokens (y sus
  // credenciales de renovación).
  db.run(`UPDATE service_token SET vence = ? WHERE identity_id = ? AND vence > ?`, [v.vence, v.id, v.vence])
  db.run(`UPDATE service_renewal SET vence = ? WHERE identity_id = ? AND vence > ?`, [v.vence, v.id, v.vence])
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
  const en = new Date(ahora).toISOString()
  const por = normEmail(by)
  db.run(`UPDATE service_token SET revocado_en = ?, revocado_por = ? WHERE token_id = ?`, [en, por, String(t['token_id'])])
  // Revocar el token de un canal corta su CADENA entera, como el reuso: las credenciales de renovación
  // (si no, una sucesora emitiría un token nuevo y la revocación no cortaría nada) y los tokens vivos
  // que salieron de rotarla (si no, el token de la rotación siguiente seguiría cargando).
  const cadenas = `SELECT cadena FROM service_renewal WHERE token_id = ?`
  db.run(
    `UPDATE service_token SET revocado_en = ?, revocado_por = ? WHERE token_id IN (SELECT token_id FROM service_renewal WHERE cadena IN (${cadenas})) AND revocado_en IS NULL`,
    [en, por, String(t['token_id'])],
  )
  db.run(`UPDATE service_renewal SET revocada_en = ?, revocada_por = ? WHERE cadena IN (${cadenas}) AND revocada_en IS NULL`, [en, por, String(t['token_id'])])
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
  // El token de un canal de escritura vive a lo más 24 h; lo que lo mantiene vivo es la renovación.
  const tope = ident.modo === 'escritura' ? Math.min(topeIdent, ahora + MAX_VIGENCIA_ESCRITURA_HORAS * HORA_MS) : topeIdent
  const vence = opts.vence?.trim() ? validarVence(opts.vence.trim(), ahora, tope, 'vence del token') : new Date(tope).toISOString()
  const tarea = (opts.tarea ?? '').trim()
  if (tarea.length > 200) throw new ServiceIdentityError('La tarea no puede pasar de 200 caracteres.')
  const t = insertarToken(db, ident.id, actor, tarea, vence, opts.instancia, ahora)
  if (ident.modo !== 'escritura') return t
  const renovacion = insertarRenovacion(db, { identityId: ident.id, tokenId: t.tokenId, by: actor, vence: ident.vence, instancia: opts.instancia, cadena: null }, ahora)
  return { ...t, renovacion }
}

function insertarToken(db: SqlDb, identityId: string, by: string, tarea: string, vence: string, instancia: string, ahora: number): IssuedToken {
  const tokenId = randomBytes(8).toString('hex')
  const secreto = randomBytes(32).toString('base64url')
  db.run(
    `INSERT INTO service_token (token_id, identity_id, secret_sha256, emitido_por, emitido_en, tarea, vence) VALUES (?,?,?,?,?,?,?)`,
    [tokenId, identityId, sha256(secreto), by, new Date(ahora).toISOString(), tarea || null, vence],
  )
  return { tokenId, token: `vgs_${instancia}_${tokenId}_${secreto}`, vence }
}

function insertarRenovacion(
  db: SqlDb,
  o: { identityId: string; tokenId: string; by: string; vence: string; instancia: string; cadena: string | null },
  ahora: number,
): IssuedRenewal {
  const renovacionId = 'r' + randomBytes(8).toString('hex')
  const secreto = randomBytes(32).toString('base64url')
  db.run(
    `INSERT INTO service_renewal (renovacion_id, identity_id, cadena, secret_sha256, token_id, emitido_por, emitido_en, vence) VALUES (?,?,?,?,?,?,?,?)`,
    [renovacionId, o.identityId, o.cadena ?? renovacionId, sha256(secreto), o.tokenId, o.by, new Date(ahora).toISOString(), o.vence],
  )
  return { renovacionId, credencial: `vgs_${o.instancia}_${renovacionId}_${secreto}`, vence: o.vence }
}

const filaRenovacion = (r: Record<string, unknown>): ServiceRenewal => ({
  renovacionId: String(r['renovacion_id']),
  identityId: String(r['identity_id']),
  cadena: String(r['cadena']),
  secretSha256: String(r['secret_sha256']),
  tokenId: String(r['token_id']),
  emitidoPor: String(r['emitido_por']),
  emitidoEn: String(r['emitido_en']),
  vence: String(r['vence']),
  ...(r['usada_en'] ? { usadaEn: String(r['usada_en']) } : {}),
  ...(r['revocada_en'] ? { revocadaEn: String(r['revocada_en']) } : {}),
  ...(r['revocada_por'] ? { revocadaPor: String(r['revocada_por']) } : {}),
})

export function listServiceRenewals(db: SqlDb, identityId?: string): ServiceRenewal[] {
  const where = identityId ? ` WHERE identity_id = ${q(identityId.trim().toLowerCase())}` : ''
  return selectAll(db, `SELECT * FROM service_renewal${where} ORDER BY emitido_en DESC, renovacion_id ASC`).map(filaRenovacion)
}

/**
 * RENUEVA el token de una identidad en escritura con su credencial de renovación (J-6). La credencial
 * vale UNA vez: se marca usada y se emiten un token nuevo (≤ 24 h) y una credencial nueva de la misma
 * cadena. El actor de la emisión es la propia identidad: no hay un admin delante.
 *
 * **Reuso ⇒ se revoca la cadena entera.** Una credencial ya usada que vuelve a presentarse significa
 * que dos copias andan sueltas (la vieja se filtró, o el lector no guardó la rotada). No hay forma de
 * saber cuál de las dos es la legítima, así que se revocan los tokens y las credenciales vivos de la
 * cadena, y el nodo avisa al operador. El canal se cae: es lo que tiene que pasar.
 *
 * El secreto se compara por su hash en tiempo constante (el mismo criterio del token).
 */
export function renewServiceToken(db: SqlDb, opts: { credencial: string; instancia: string }, ahora = Date.now()): RenewalResult {
  const partes = parseRenewalBearer(opts.credencial)
  if (!partes) return { ok: false, motivo: 'malformada' }
  if (partes.instancia !== opts.instancia) return { ok: false, motivo: 'otra-instancia', renovacionId: partes.renovacionId }
  const fila = selectAll(db, `SELECT * FROM service_renewal WHERE renovacion_id = ${q(partes.renovacionId)}`)[0]
  const r = fila ? filaRenovacion(fila) : undefined
  if (!r || !igualesEnTiempoConstante(sha256(partes.secreto), r.secretSha256)) return { ok: false, motivo: 'desconocida', renovacionId: partes.renovacionId }
  const en = new Date(ahora).toISOString()
  if (r.usadaEn) {
    const por = `${r.identityId}#reuso-de-renovacion`
    const tokensRevocados = selectAll(
      db,
      `SELECT DISTINCT token_id FROM service_renewal WHERE cadena = ${q(r.cadena)}`,
    )
      .map((x) => String(x['token_id']))
      .filter((tid) => selectAll(db, `SELECT token_id FROM service_token WHERE token_id = ${q(tid)} AND revocado_en IS NULL`).length > 0)
    for (const tid of tokensRevocados) db.run(`UPDATE service_token SET revocado_en = ?, revocado_por = ? WHERE token_id = ?`, [en, por, tid])
    const renovacionesRevocadas = selectAll(db, `SELECT renovacion_id FROM service_renewal WHERE cadena = ${q(r.cadena)} AND revocada_en IS NULL`).map((x) => String(x['renovacion_id']))
    db.run(`UPDATE service_renewal SET revocada_en = ?, revocada_por = ? WHERE cadena = ? AND revocada_en IS NULL`, [en, por, r.cadena])
    return { ok: false, motivo: 'reusada', renovacionId: r.renovacionId, identityId: r.identityId, cadena: r.cadena, tokensRevocados, renovacionesRevocadas }
  }
  if (r.revocadaEn) return { ok: false, motivo: 'revocada', renovacionId: r.renovacionId, identityId: r.identityId }
  // El token que salió con esta credencial está revocado: la credencial no lo resucita.
  if (selectAll(db, `SELECT token_id FROM service_token WHERE token_id = ${q(r.tokenId)} AND revocado_en IS NOT NULL`).length)
    return { ok: false, motivo: 'revocada', renovacionId: r.renovacionId, identityId: r.identityId }
  const ident = getServiceIdentity(db, r.identityId)
  if (!ident) return { ok: false, motivo: 'desconocida', renovacionId: r.renovacionId }
  if (ident.revocadaEn) return { ok: false, motivo: 'revocada', renovacionId: r.renovacionId, identityId: ident.id }
  if (ident.modo !== 'escritura') return { ok: false, motivo: 'no-escritura', renovacionId: r.renovacionId, identityId: ident.id }
  const topeIdent = Date.parse(ident.vence)
  if (Date.parse(r.vence) <= ahora || topeIdent <= ahora) return { ok: false, motivo: 'vencida', renovacionId: r.renovacionId, identityId: ident.id }
  // Se marca usada ANTES de emitir: una excepción a mitad deja la credencial gastada y sin sucesora, y
  // el lector se detiene y avisa — nunca dos sucesoras de la misma credencial.
  db.run(`UPDATE service_renewal SET usada_en = ? WHERE renovacion_id = ? AND usada_en IS NULL`, [en, r.renovacionId])
  const tarea = selectAll(db, `SELECT tarea FROM service_token WHERE token_id = ${q(r.tokenId)}`)[0]?.['tarea']
  const vence = new Date(Math.min(topeIdent, ahora + MAX_VIGENCIA_ESCRITURA_HORAS * HORA_MS)).toISOString()
  const t = insertarToken(db, ident.id, ident.id, tarea ? String(tarea) : 'renovación', vence, opts.instancia, ahora)
  const renovacion = insertarRenovacion(db, { identityId: ident.id, tokenId: t.tokenId, by: ident.id, vence: ident.vence, instancia: opts.instancia, cadena: r.cadena }, ahora)
  return { ok: true, identityId: ident.id, cadena: r.cadena, renovacionUsada: r.renovacionId, token: { ...t, renovacion } }
}

/** Comparación de dos hex de igual largo sin cortar en el primer byte distinto. */
function igualesEnTiempoConstante(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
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

export interface RenovacionPartes {
  instancia: string
  renovacionId: string
  secreto: string
}

/**
 * Desarma una credencial de renovación, con o sin `Bearer `: `vgs_<instancia>_r<16 hex>_<secreto>`.
 * Empieza por `vgs_` a propósito: el borde la desvía al camino de servicio con su matcher de hoy
 * (`^Bearer\s+vgs_`), sin tocar el Caddyfile. `null` si la forma no es exactamente esa.
 */
export function parseRenewalBearer(valor: string): RenovacionPartes | null {
  const m = valor.match(/^(?:Bearer[\t\n\f\r ]+)?(vgs_\S+)$/)
  if (!m) return null
  const cuerpo = m[1].slice('vgs_'.length)
  const i1 = cuerpo.indexOf('_')
  if (i1 < 0) return null
  const i2 = cuerpo.indexOf('_', i1 + 1)
  if (i2 < 0) return null
  const instancia = cuerpo.slice(0, i1)
  const renovacionId = cuerpo.slice(i1 + 1, i2)
  const secreto = cuerpo.slice(i2 + 1)
  if (!INSTANCIA_RE.test(instancia) || !RENOVACION_ID_RE.test(renovacionId) || !SECRETO_RE.test(secreto)) return null
  return { instancia, renovacionId, secreto }
}

export const hashSecreto = sha256
