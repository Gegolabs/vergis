/**
 * LA CARGA POR UN CANAL — `POST /cargar/servicio` (carga por correo, P1 + P3; diseño `work/417` §5
 * opción A, plan `work/462`).
 *
 * Un lector de buzón (u otro canal futuro) autentica el correo, se presenta con el token de una
 * identidad de servicio en modo `escritura` y entrega los adjuntos A NOMBRE DE la persona que los
 * mandó. **El nodo es la única autoridad** de qué se carga y a nombre de quién (J-12): el canal no
 * decide el tipo de archivo ni la autorización; las decide esta ruta, con las mismas piezas que la
 * pantalla `/cargar` (`nombreCanonico`, `decidirDestino`, `recibir`).
 *
 * Las compuertas, en orden, y por qué en ese orden:
 *  1. **Cabeceras** (`X-Vergis-A-Nombre-De`, `X-Vergis-Acto`): una sola cada una, sin CR/LF, con la
 *     forma exacta. Una falta o un defecto ⇒ 400, antes de mirar nada más.
 *  2. **Acto ya procesado** (`acto_ref` = el Message-ID): 200 «ya procesado» con lo que dejó entonces,
 *     sin una corrida nueva. Es la llave de idempotencia del canal (J-1).
 *  3. **¿Remitente declarado?** Si la persona no figura en `mail.senders` de NINGÚN tipo que el canal
 *     pueda cargar ⇒ 403 `remitente-no-declarado`, sin decir nada de los tipos. El canal no le
 *     contesta (J-4): por eso la respuesta lo dice con un campo y no con un texto.
 *  4. **Enrutamiento** por nombre sobre TODOS los tipos: si un archivo no enruta ⇒ 400 y no se carga
 *     ninguno (el lote es el correo).
 *  5. **Autorización por archivo** (J-5): el tipo tiene `mail:`, el token tiene `cargar:<tipo>` y la
 *     persona está en sus `senders` (`steward` con la regla de `/cargar`; una casilla, exacta). Ser
 *     admin no basta: abre solo si `steward` está en la lista. Una falla ⇒ 403 y no se carga ninguno.
 *  6. **Contenido ya aceptado** en el tipo (`findUploadBySha`) ⇒ «ya estaba»: NO se vuelve a cargar.
 *     Es lo contrario de la pantalla, que avisa y deja seguir, porque acá no hay una persona delante
 *     para el «¿Continuar?» (J-8).
 *  7. `recibir(..., persona, 'correo', acto)`: el mismo cuerpo de toda subida.
 *
 * El 409 de un nodo en espera y el 403 de toda otra ruta para un token de escritura los pone el
 * router (`routes.ts`), antes de llegar acá.
 */
import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { canManageDomain, type IntakeSlot } from '@vergis/capabilities'
import { nombreCanonico } from '../packages/capabilities/src/intake'
import { readMultipart } from './multipart'
import { decidirDestino, recibir, textoNinguno, avisoDeDuplicado, insumosDeDuplicado, ultimaConContenido, type Entrante } from './cargar'
import type { AdminDeps } from './admin'
import { RUTA_CARGA_SERVICIO, type ServicePrincipal } from './service-identity'

export { RUTA_CARGA_SERVICIO }
export const CABECERA_A_NOMBRE_DE = 'x-vergis-a-nombre-de'
export const CABECERA_ACTO = 'x-vergis-acto'
/** El mismo tope de la pantalla. */
const LIMITE_BYTES = 60 * 1024 * 1024
/** Una dirección de correo en minúsculas, sin espacios ni separadores (la forma de `mail.senders`). */
const PERSONA_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/
/** Message-ID entre ángulos, sin espacios ni ángulos internos; el tope es el de una línea RFC 5322. */
const MESSAGE_ID_RE = /^<[^<>\s]{3,996}>$/
const CONTROL_RE = /[\u0000-\u001f\u007f]/
/** Las claves del JSON de `X-Vergis-Acto`: las que manda el lector de buzón (P5), ni más ni menos. */
const ACTO_CLAVES = ['message_id', 'de', 'authentication_results', 'authas'] as const
const ACTO_MAX = 8 * 1024

/** El acto que trajo la carga: el Message-ID, la dirección autenticada y la evidencia que la autenticó. */
export interface ActoDeCanal {
  messageId: string
  from: string
  authenticationResults: string
  authAs: string
}

export type EstadoArchivo = 'recibido' | 'ya-estaba' | 'rechazado' | 'no-enruta' | 'no-autorizado'

/** Un archivo en la respuesta. `tipo` y `tipo_label` faltan cuando no enrutó. */
export interface ArchivoRespuesta {
  nombre: string
  estado: EstadoArchivo
  tipo?: string
  tipo_label?: string
  /** Código estable del motivo (`slot-sin-correo`, `fuera-del-canal`, `remitente-no-autorizado`, …). */
  motivo?: string
  /** El texto para la persona, en su idioma. */
  texto?: string
  /** «ya estaba»: cuándo se cargó la vez que cuenta. */
  cargado_el?: string
}

/** El cuerpo JSON de toda respuesta de esta ruta (también los errores). */
export interface RespuestaCargaServicio {
  estado: 'cargado' | 'ya-estaba' | 'ya-procesado' | 'rechazado'
  /** Código estable cuando `estado` es `rechazado`. */
  error?: 'carga-deshabilitada' | 'cabecera-invalida' | 'cuerpo-invalido' | 'sin-adjuntos' | 'nombres-repetidos' | 'acto-en-curso' | 'remitente-no-declarado' | 'no-enruta' | 'no-autorizado' | 'rechazado' | 'registro-no-disponible'
  /** Texto legible del error (para el operador; el de la persona va por archivo y en `mensaje`). */
  detalle?: string
  /** El mismo código de `error` cuando es `remitente-no-declarado`: el canal calla con él (contrato de P5). */
  motivo?: 'remitente-no-declarado'
  /** El texto para la PERSONA, listo para la respuesta del canal: lo arma el nodo con lo de cada archivo. */
  mensaje?: string
  acto_ref?: string
  /** ¿El nodo reconoce a la persona como remitente declarado de algún tipo? Si es `false`, el canal NO
   *  le contesta (J-4). Ausente cuando no se llegó a evaluar (cabeceras, carga deshabilitada). */
  remitente_declarado?: boolean
  archivos: ArchivoRespuesta[]
}

/** El texto para la persona: una línea por archivo, con lo que pasó. Vacío si no hay nada que decirle. */
export function mensajeParaLaPersona(b: RespuestaCargaServicio): string {
  const lineas = b.archivos.map((a) => {
    const tipo = a.tipo_label ? ` («${a.tipo_label}»)` : ''
    if (a.estado === 'recibido') return `«${a.nombre}»${tipo}: recibido.`
    if (a.estado === 'ya-estaba') return `«${a.nombre}»${tipo}: ${a.texto ?? 'ya estaba cargado.'}`
    return `«${a.nombre}»${tipo}: ${a.texto ?? 'no se cargó.'}`
  })
  if (b.estado === 'ya-procesado') lineas.unshift('Este correo ya se había procesado. Esto fue lo que pasó con sus archivos:')
  if (!lineas.length && b.estado === 'rechazado' && b.remitente_declarado) lineas.push(b.detalle ?? 'No se pudo cargar el correo.')
  return lineas.join('\n')
}

function responder(res: ServerResponse, status: number, body: RespuestaCargaServicio): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  const mensaje = body.mensaje ?? mensajeParaLaPersona(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify({ ...body, ...(mensaje ? { mensaje } : {}) }))
}

/** Todos los valores de una cabecera tal como llegaron por el cable (Node une los repetidos con coma). */
function valoresDe(req: IncomingMessage, nombre: string): string[] {
  const raw = req.rawHeaders
  if (Array.isArray(raw)) {
    const out: string[] = []
    for (let i = 0; i + 1 < raw.length; i += 2) if (String(raw[i]).toLowerCase() === nombre) out.push(String(raw[i + 1]))
    return out
  }
  const h = req.headers[nombre]
  return h === undefined ? [] : Array.isArray(h) ? h.map(String) : [String(h)]
}

/** Lee y valida las dos cabeceras del acto. Devuelve el motivo del 400, o la persona y el acto. */
export function leerCabecerasDelActo(req: IncomingMessage): { ok: true; persona: string; acto: ActoDeCanal } | { ok: false; detalle: string } {
  const nombres = valoresDe(req, CABECERA_A_NOMBRE_DE)
  if (nombres.length !== 1) return { ok: false, detalle: `${CABECERA_A_NOMBRE_DE}: se espera exactamente una (llegaron ${nombres.length}).` }
  const persona = nombres[0]!
  if (CONTROL_RE.test(persona)) return { ok: false, detalle: `${CABECERA_A_NOMBRE_DE}: trae caracteres de control (CR, LF u otros).` }
  if (persona !== persona.trim() || persona !== persona.toLowerCase() || !PERSONA_RE.test(persona))
    return { ok: false, detalle: `${CABECERA_A_NOMBRE_DE}: se espera una sola dirección, en minúsculas, sin espacios ni comas.` }
  const actos = valoresDe(req, CABECERA_ACTO)
  if (actos.length !== 1) return { ok: false, detalle: `${CABECERA_ACTO}: se espera exactamente una (llegaron ${actos.length}).` }
  const crudo = actos[0]!
  if (crudo.length > ACTO_MAX) return { ok: false, detalle: `${CABECERA_ACTO}: pasa de ${ACTO_MAX} bytes.` }
  if (CONTROL_RE.test(crudo)) return { ok: false, detalle: `${CABECERA_ACTO}: trae caracteres de control (CR, LF u otros).` }
  let o: unknown
  try {
    o = JSON.parse(crudo)
  } catch {
    return { ok: false, detalle: `${CABECERA_ACTO}: no es JSON.` }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { ok: false, detalle: `${CABECERA_ACTO}: se espera un objeto JSON (${ACTO_CLAVES.join(', ')}).` }
  const r = o as Record<string, unknown>
  for (const k of Object.keys(r)) if (!(ACTO_CLAVES as readonly string[]).includes(k)) return { ok: false, detalle: `${CABECERA_ACTO}: clave desconocida '${k}' (esperadas: ${ACTO_CLAVES.join(', ')}).` }
  for (const k of ACTO_CLAVES) {
    const v = r[k]
    if (typeof v !== 'string' || !v.trim()) return { ok: false, detalle: `${CABECERA_ACTO}: falta '${k}' (texto no vacío).` }
    if (CONTROL_RE.test(v)) return { ok: false, detalle: `${CABECERA_ACTO}: '${k}' trae caracteres de control.` }
  }
  const acto: ActoDeCanal = { messageId: String(r['message_id']), from: String(r['de']), authenticationResults: String(r['authentication_results']), authAs: String(r['authas']) }
  if (!MESSAGE_ID_RE.test(acto.messageId)) return { ok: false, detalle: `${CABECERA_ACTO}: 'message_id' no tiene la forma <id@dominio>.` }
  // La dirección autenticada del acto y la persona a cuyo nombre se carga son la MISMA: si difieren, el
  // canal está cargando a nombre de alguien que no es quien autenticó.
  if (acto.from !== persona) return { ok: false, detalle: `${CABECERA_ACTO}: 'de' no es la dirección de ${CABECERA_A_NOMBRE_DE}.` }
  return { ok: true, persona, acto }
}

/** Lo que el nodo sabe de la persona para decidir `steward` (la regla de `cargarContexto`). */
export interface Persona {
  email: string
  isAdmin: boolean
  stewardAll: boolean
  groups: string[]
}

async function resolverPersona(deps: AdminDeps, email: string): Promise<Persona> {
  const isAdmin = await deps.adminStore.isAdmin(email)
  const groups = deps.groupStore ? await deps.groupStore.groupsOf(email) : []
  const stewardAll = !!deps.domainStewardGroups?.length && groups.some((g) => deps.domainStewardGroups!.includes(g))
  return { email, isAdmin, stewardAll, groups }
}

/**
 * ¿La persona es `steward` del tipo? La MISMA regla con que la pantalla `/cargar` decide qué tipos puede
 * subir (`cargarContexto` en `admin.ts`): admin, steward de todos los dominios, o `canManageDomain`
 * sobre el dominio declarado del tipo. Un tipo sin dominio declarado no lo sube nadie por la pantalla,
 * y tampoco por correo.
 */
function esStewardDe(deps: AdminDeps, slot: IntakeSlot, p: Persona): boolean {
  const d = (deps.domains ?? []).find((x) => x.id === (slot.domain ?? ''))
  if (!d) return false
  return p.isAdmin || p.stewardAll || canManageDomain(d, p.email, false, p.groups)
}

/** Compuerta 3 de J-5: ¿la persona está en `mail.senders` del tipo? (falso si el tipo no tiene `mail:`). */
export function remitentePermitido(deps: AdminDeps, slot: IntakeSlot, p: Persona): boolean {
  if (!slot.mail) return false
  if (slot.mail.casillas.includes(p.email)) return true
  return slot.mail.steward && esStewardDe(deps, slot, p)
}

const puedeCargarElCanal = (principal: ServicePrincipal, slot: IntakeSlot): boolean => principal.superficies.includes(`cargar:${slot.id}`)

/** Actos en curso en ESTE nodo: un reintento que llega mientras el primero sigue adentro recibe 409. */
const enCurso = new Set<string>()

/** Lo que la persona lee cuando un archivo no le está permitido: UN solo motivo y UN solo texto. Por qué
 *  (sin `mail:`, fuera del canal, fuera de `senders`) queda en la auditoría, no en su correo. */
const TEXTO_NO_AUTORIZADO = (nombre: string): string => `No puedes enviar «${nombre}» por correo.`
const TEXTO_LOTE = 'No se cargó: otro archivo del mismo correo no se pudo cargar.'

/** Una falla del registro de cargas en esta ruta: sin él no hay idempotencia, así que no se carga. */
class RegistroNoDisponible extends Error {}

/**
 * Atiende `POST /cargar/servicio` para un principal en modo `escritura` que el router ya verificó.
 * Responde siempre JSON (`RespuestaCargaServicio`).
 */
export async function atenderCargaServicio(deps: AdminDeps, req: IncomingMessage, res: ServerResponse, principal: ServicePrincipal): Promise<void> {
  const drenar = (): void => void req.resume()
  if (!deps.intake || !deps.intakeUploads?.findUploadsByActo) {
    drenar()
    return responder(res, 503, { estado: 'rechazado', error: 'carga-deshabilitada', detalle: 'La carga de archivos no está habilitada en este nodo.', archivos: [] })
  }
  const cab = leerCabecerasDelActo(req)
  if (!cab.ok) {
    drenar()
    return responder(res, 400, { estado: 'rechazado', error: 'cabecera-invalida', detalle: cab.detalle, archivos: [] })
  }
  const { persona, acto } = cab
  const actoRef = acto.messageId
  const uploads = deps.intakeUploads
  const findUploadsByActo = uploads.findUploadsByActo!.bind(uploads)
  /** La auditoría lleva el DETALLE (`detalle` por archivo), que a la persona no se le dice. */
  const auditar = (resultado: string, status: number, archivos: ArchivoRespuesta[], detalle: Record<string, string> = {}): void =>
    deps.audit({
      type: 'intake-servicio',
      servicio: principal.id,
      tokenId: principal.tokenId,
      persona,
      acto_ref: actoRef,
      // La evidencia con que el canal autenticó el correo: queda junto al acto, no en la fila de la carga.
      auth: { authentication_results: acto.authenticationResults, auth_as: acto.authAs },
      resultado,
      status,
      archivos: archivos.map((a) => ({ nombre: a.nombre, estado: a.estado, ...(a.tipo ? { tipo: a.tipo } : {}), ...(a.motivo ? { motivo: a.motivo } : {}), ...(detalle[a.nombre] ? { detalle: detalle[a.nombre] } : {}) })),
    })
  const noDeclarado = (resultado: string): void => {
    drenar()
    auditar(resultado, 403, [])
    responder(res, 403, { estado: 'rechazado', error: 'remitente-no-declarado', motivo: 'remitente-no-declarado', detalle: 'La persona no es remitente declarado de ningún tipo de archivo de este canal.', acto_ref: actoRef, remitente_declarado: false, archivos: [] })
  }
  const registroCaido = (e: unknown): void => {
    drenar()
    console.error(`[vergis-rls] /cargar/servicio: el registro de cargas falló (acto ${actoRef}): ${e instanceof Error ? e.message : String(e)}`)
    auditar('registro-no-disponible', 503, [])
    responder(res, 503, { estado: 'rechazado', error: 'registro-no-disponible', detalle: 'El registro de cargas no respondió: no se cargó nada. Reintenta.', acto_ref: actoRef, archivos: [] })
  }

  if (enCurso.has(actoRef)) {
    drenar()
    return responder(res, 409, { estado: 'rechazado', error: 'acto-en-curso', detalle: 'Ese acto se está procesando en este momento: reintenta en unos segundos.', acto_ref: actoRef, archivos: [] })
  }
  enCurso.add(actoRef)
  try {
    const p = await resolverPersona(deps, persona)
    const todos = deps.intakeSlots ?? []
    // Los tipos donde la persona es remitente declarado por ESTE canal. Se enruta solo sobre ellos,
    // como la pantalla enruta sobre los tipos de quien sube.
    const suyos = todos.filter((s) => s.mail && puedeCargarElCanal(principal, s) && remitentePermitido(deps, s, p))
    if (!suyos.length) return noDeclarado('remitente-no-declarado')

    let previas: Awaited<ReturnType<typeof findUploadsByActo>>
    try {
      previas = await findUploadsByActo(actoRef)
    } catch (e) {
      return registroCaido(e)
    }
    // El acto es de UNA persona: un Message-ID ya registrado a nombre de otra no se le muestra ni se le
    // completa a quien lo presenta ahora.
    if (previas.some((r) => (r.uploadedBy ?? '') !== persona)) return noDeclarado('acto-de-otra-persona')

    let multipart: Awaited<ReturnType<typeof readMultipart>>
    try {
      multipart = await readMultipart(req, LIMITE_BYTES)
    } catch (e) {
      drenar()
      const detalle = e instanceof Error ? e.message : String(e)
      const grande = /demasiado grande/.test(detalle)
      return responder(res, grande ? 413 : 400, {
        estado: 'rechazado',
        error: 'cuerpo-invalido',
        detalle,
        ...(grande ? { mensaje: `El correo trae más de ${LIMITE_BYTES / (1024 * 1024)} MB de adjuntos: envíalos en correos separados.` } : {}),
        acto_ref: actoRef,
        remitente_declarado: true,
        archivos: [],
      })
    }
    const adjuntos = multipart.files.filter((f) => f.field === 'file' && f.filename).map((f) => ({ filename: nombreCanonico(f.filename), bytes: f.bytes }))
    if (!adjuntos.length) {
      auditar('sin-adjuntos', 400, [])
      return responder(res, 400, { estado: 'rechazado', error: 'sin-adjuntos', detalle: "El cuerpo no trae ningún archivo en el campo 'file'.", acto_ref: actoRef, remitente_declarado: true, archivos: [] })
    }
    const repetidos = adjuntos.map((a) => a.filename).filter((n, i, all) => all.indexOf(n) !== i)
    if (repetidos.length) {
      const archivos = [...new Set(repetidos)].map((n): ArchivoRespuesta => ({ nombre: n, estado: 'rechazado', motivo: 'nombre-repetido', texto: `El correo trae dos archivos llamados «${n}»: no se puede saber cuál cargar.` }))
      auditar('nombres-repetidos', 400, archivos)
      return responder(res, 400, { estado: 'rechazado', error: 'nombres-repetidos', acto_ref: actoRef, remitente_declarado: true, archivos })
    }

    // 2 · el acto ya procesado. Lo es si TODOS sus adjuntos tienen fila de ese acto, o si alguna fila
    // es un rechazo (el lote se decidió entero). Un acto a medias —se cayó el almacenamiento entre dos
    // adjuntos— sigue con los que faltan.
    const filaPrevia = (n: string) => previas.find((r) => r.filename === n)
    const comoArchivo = (r: (typeof previas)[number]): ArchivoRespuesta => {
      const s = todos.find((x) => x.id === r.slotId)
      return {
        nombre: r.filename,
        estado: r.ok ? 'recibido' : 'rechazado',
        tipo: r.slotId,
        ...(s ? { tipo_label: s.label } : {}),
        ...(!r.ok && r.error ? { motivo: 'rechazado', texto: r.error } : {}),
        cargado_el: r.uploadedAt,
      }
    }
    if (previas.length && (previas.some((r) => !r.ok) || adjuntos.every((a) => filaPrevia(a.filename)))) {
      const archivos = previas.map(comoArchivo)
      auditar('ya-procesado', 200, archivos)
      return responder(res, 200, { estado: 'ya-procesado', acto_ref: actoRef, remitente_declarado: true, archivos })
    }
    const yaDelActo = previas.map(comoArchivo)
    const pendientes = adjuntos.filter((a) => !filaPrevia(a.filename))

    // 4 · enrutar por nombre SOBRE LOS SUYOS. Lo que no enruta ahí pero sí sobre todos los tipos es un
    // archivo que no le está permitido (403); lo que no enruta en ningún lado, un nombre que no sirve (400).
    const enrutados: Entrante[] = []
    const sinRuta: ArchivoRespuesta[] = []
    const fuera: ArchivoRespuesta[] = []
    const detalle: Record<string, string> = {}
    for (const a of pendientes) {
      const d = decidirDestino(suyos, a.filename)
      if (d.kind === 'aqui' || d.kind === 'va') {
        enrutados.push({ ...a, slot: d.slot })
        continue
      }
      if (d.kind === 'elegir') {
        sinRuta.push({
          nombre: a.filename,
          estado: 'no-enruta',
          motivo: 'ambiguo',
          texto: `El nombre «${a.filename}» corresponde a más de un tipo de archivo (${d.candidatos.map((s) => `«${s.label}»`).join(', ')}): cámbiale el nombre para que calce con uno solo.`,
        })
        continue
      }
      const enTodos = decidirDestino(todos, a.filename)
      if (enTodos.kind === 'aqui' || enTodos.kind === 'va' || enTodos.kind === 'elegir') {
        // Calza con un tipo que no es suyo: la compuerta que falla (J-5) va a la auditoría.
        const s = enTodos.kind === 'elegir' ? enTodos.candidatos[0]! : enTodos.slot
        detalle[a.filename] = !s.mail ? `slot-sin-correo:${s.id}` : !puedeCargarElCanal(principal, s) ? `fuera-del-canal:${s.id}` : `remitente-no-autorizado:${s.id}`
        fuera.push({ nombre: a.filename, estado: 'no-autorizado', motivo: 'no-autorizado', texto: TEXTO_NO_AUTORIZADO(a.filename) })
      } else sinRuta.push({ nombre: a.filename, estado: 'no-enruta', motivo: 'ninguno', texto: await textoNinguno(deps, suyos, a.filename) })
    }
    const restoDelLote = (excluir: ArchivoRespuesta[]): ArchivoRespuesta[] =>
      enrutados.filter((u) => !excluir.some((f) => f.nombre === u.filename)).map((u): ArchivoRespuesta => ({ nombre: u.filename, estado: 'rechazado', tipo: u.slot.id, tipo_label: u.slot.label, motivo: 'lote', texto: TEXTO_LOTE }))
    if (fuera.length) {
      const archivos = [...fuera, ...sinRuta, ...restoDelLote([])]
      auditar('no-autorizado', 403, archivos, detalle)
      return responder(res, 403, { estado: 'rechazado', error: 'no-autorizado', acto_ref: actoRef, remitente_declarado: true, archivos })
    }
    if (sinRuta.length) {
      const archivos = [...sinRuta, ...restoDelLote([])]
      auditar('no-enruta', 400, archivos)
      return responder(res, 400, { estado: 'rechazado', error: 'no-enruta', acto_ref: actoRef, remitente_declarado: true, archivos })
    }

    // 5 · el contenido ya aceptado en su tipo NO se vuelve a cargar. Si el registro no responde, no se
    // carga nada (503): sin él, «ya estaba» no se puede afirmar ni negar.
    const lote: Entrante[] = []
    const yaEstaban: ArchivoRespuesta[] = []
    try {
      for (const u of enrutados) {
        const sha = createHash('sha256').update(u.bytes).digest('hex')
        const previa = await uploads.findUploadBySha(u.slot.id, sha)
        if (!previa) {
          lote.push(u)
          continue
        }
        const ultima = (await ultimaConContenido(uploads, u.slot.id, sha)) ?? previa
        const aviso = avisoDeDuplicado(ultima, await insumosDeDuplicado(deps, u.slot), Date.now()).texto
        yaEstaban.push({ nombre: u.filename, estado: 'ya-estaba', tipo: u.slot.id, tipo_label: u.slot.label, motivo: 'ya-estaba', texto: aviso, cargado_el: previa.uploadedAt })
      }
    } catch (e) {
      return registroCaido(e)
    }
    // Un acto a medias: los tipos de sus adjuntos ya aterrizados no alcanzaron a dispararse (la corrida
    // va después del lote). Se disparan ahora, una vez por tipo, si el lote nuevo no lo hace ya.
    const tiposPrevios = [...new Set(previas.filter((r) => r.ok).map((r) => r.slotId))].map((id) => todos.find((s) => s.id === id)).filter((s): s is IntakeSlot => !!s)
    if (!lote.length) {
      for (const s of tiposPrevios) if (s.trigger && deps.intake.runNow) await deps.intake.runNow(s.trigger, s.target)
      const archivos = [...yaDelActo, ...yaEstaban]
      auditar('ya-estaba', 200, archivos)
      return responder(res, 200, { estado: yaDelActo.length ? 'cargado' : 'ya-estaba', acto_ref: actoRef, remitente_declarado: true, archivos })
    }

    // 6 · el cuerpo común de toda subida, a nombre de la persona y con origen `correo`. Con acto, el
    // registro no se traga sus fallas: una que ocurra deja el acto a medias y se responde 503.
    let r: Awaited<ReturnType<typeof recibir>>
    try {
      r = await recibir(deps, [...new Set(lote.map((u) => u.slot))], lote, multipart.fields, persona, 'correo', actoRef)
    } catch (e) {
      return registroCaido(new RegistroNoDisponible(e instanceof Error ? e.message : String(e)))
    }
    if (!r.ok) {
      const archivos: ArchivoRespuesta[] = [
        { nombre: r.filename, estado: 'rechazado', ...(r.slot ? { tipo: r.slot.id, tipo_label: r.slot.label } : {}), motivo: r.reason === 'accept' ? 'nombre' : 'validacion', texto: r.error },
        ...lote.filter((u) => u.filename !== r.filename).map((u): ArchivoRespuesta => ({ nombre: u.filename, estado: 'rechazado', tipo: u.slot.id, tipo_label: u.slot.label, motivo: 'lote', texto: TEXTO_LOTE })),
      ]
      auditar('rechazado', 400, archivos)
      return responder(res, 400, { estado: 'rechazado', error: 'rechazado', acto_ref: actoRef, remitente_declarado: true, archivos })
    }
    const disparados = new Set(r.conDisparo.map((s) => s.id))
    for (const s of tiposPrevios) if (!disparados.has(s.id) && s.trigger && deps.intake.runNow) await deps.intake.runNow(s.trigger, s.target)
    const recibidos = lote.map((u): ArchivoRespuesta => ({ nombre: u.filename, estado: 'recibido', tipo: u.slot.id, tipo_label: u.slot.label }))
    const archivos = [...yaDelActo, ...recibidos, ...yaEstaban]
    auditar('cargado', 200, archivos)
    return responder(res, 200, { estado: 'cargado', acto_ref: actoRef, remitente_declarado: true, archivos })
  } finally {
    enCurso.delete(actoRef)
  }
}
