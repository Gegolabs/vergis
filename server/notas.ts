/**
 * COMENTARIOS Y ANOTACIONES (vergis#84) — un solo handler para los dos verbos y sus dos instrumentos:
 * se COMENTA el PI (vivo, colaborativo) y se ANOTA un REPORTE (congelado, personal).
 *
 * Rutas:
 *   POST `/<slug>/reporte`                       «Crear reporte»: congela la vista actual
 *   POST `/<slug>/imprimir`                      igual que `/reporte` durante 0.51.x, 0.52.x y 0.53.x; se retira en 0.54.0
 *   POST `/<slug>/notas`                         410: en el PI se comenta; se anota en un reporte
 *   GET  `/<slug>/comentarios`                   el hilo del PI
 *   POST `/<slug>/comentarios`                   comenta el PI (o responde con `parentId`)
 *   POST `/<slug>/comentarios/<id>/editar|borrar` el autor edita o borra lo suyo
 *   GET  `/reportes`                             mis reportes + compartidos conmigo
 *   GET  `/reportes/<id>`                        el reporte congelado, read-only, con su panel de anotaciones
 *   GET  `/reportes/<id>/pdf`                    el reporte en PDF, desde el congelado (solo con el sidecar)
 *   GET  `/reportes/<id>/csv[?tabla=t<k>]`       una tabla del congelado en CSV (por defecto, la primera)
 *   POST `/reportes/<id>/anotaciones`            anota (o responde) sobre el reporte
 *   POST `/reportes/<id>/compartir` · `/revocar` · `/borrar`
 *   POST `/reportes/<id>/renombrar`              el dueño le pone o le cambia el nombre (vacío = el de omisión)
 *   *    `/impresiones` y `/impresiones/<id>/…`  301 a su par bajo `/reportes`
 *
 * Las reglas que gobiernan este archivo:
 *
 *  1. **El verbo implica el instrumento.** No existe anotar un PI ni comentar un reporte: ni en la
 *     interfaz, ni en la API. Un comentario vive en un PI y una anotación vive en un reporte.
 *  2. **El reporte congela dato YA filtrado por la RLS de su dueño.** No hay token por fila ni
 *     autorización diferida: el congelado nació de un render bajo la identidad de su dueño, así que
 *     anotarlo no vuelve a preguntar nada. Quien lo recibe compartido ve lo que el dueño vio (D8).
 *  3. **El hilo del PI se autoriza con el gate del PI y nada más.** Lee y escribe quien pasa
 *     `canAccess` del PI; quien no pasa recibe 404 (no se delata que el PI exista). No se consulta el
 *     dato, y el hilo no expone filas: la vista y la fecha del dato que guarda cada comentario son
 *     su contexto de lectura, no un ancla.
 *  4. **Se descarga lo que se ve, y lo descarga quien lo ve.** El PDF y el CSV de un reporte salen del
 *     congelado, nunca del dato vivo, y se autorizan con el mismo `exigirAcceso` que la vista. Quien
 *     no puede verlo recibe 404 en la descarga (no se delata que el reporte exista). Las anotaciones
 *     no viajan en ninguna de las dos: son personales.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  escapeHtml,
  renderCsvPiece,
  NotasConflict,
  type NotasStore,
  type Impresion,
  type Nota,
  type NotaObjetivoTipo,
  type ReporteDocumento,
  type InstanceBrand,
} from '@vergis/capabilities'
import { resolveTheme, type MiraSpec, type ResolvedNode } from '@vergis/mira'
import type { LogEventInput } from '@vergis/botler'
import { page, shellNav, send, redirect, readForm, requireCsrf, csrfFactory, CsrfError } from './ui'
import { readJsonBody, fail } from './http-util'
import { contentDisposition, PdfUnavailableError } from './pdf'
import { indexarCongelado, validarObjetivo, describirObjetivo, filasAnotadas, mapaDelCongelado, ObjetivoInvalido, GESTO_REPORTE_SOURCE } from './reporte-objetivo'

/** Lo que un render produce y un reporte congela. */
export interface CongeladoPi {
  piSlug: string
  piName: string
  title: string
  page?: string
  /** Título de la vista de origen (PI de varias vistas). Desde 0.54.0; un reporte anterior no lo trae. */
  pageTitle?: string
  ctx?: Record<string, string | string[]>
  /** Theme y paleta con que se sirvió el PI. Desde 0.54.0; sin ellos, el theme que hoy resuelva el PI. */
  theme?: string
  palette?: string
  watermark?: string
  specVersion?: string
  autor: string
  /** El árbol resuelto tal como se sirvió. */
  resolved: ResolvedNode
}

export interface NotasDeps {
  store: NotasStore
  /** slug → PI servible + su spec parseada, o undefined si no existe / no es servible. */
  resolve: (slug: string) => { code: string; name: string; slug: string; spec: MiraSpec } | undefined
  identityOf: (headers: IncomingMessage['headers']) => { user?: string }
  /** Gate de ARTEFACTO: ¿esta identidad puede abrir el PI? Es el único gate del hilo del PI. */
  canOpenPi: (slug: string, headers: IncomingMessage['headers']) => Promise<boolean>
  /** Renderiza el PI bajo la identidad del request y devuelve lo congelable. */
  congelar: (
    slug: string,
    page: string | undefined,
    ctx: Record<string, string | string[]> | undefined,
    headers: IncomingMessage['headers'],
  ) => Promise<CongeladoPi>
  /**
   * Render del árbol congelado a HTML: la página ENTERA (read-only, sin drills). `print` = el papel del
   * PDF. `reporte` = el modo reporte (CAP-239): identificación, anotaciones y cabecera de documento.
   * `avatar` y `codigo` los usa la barra de la vista de trabajo (el serving pone las marcas de la instancia).
   */
  renderCongelado: (frozen: CongeladoPi, opts?: RenderCongeladoOpts) => Promise<string>
  /**
   * Cliente del sidecar HTML→PDF (`server/pdf.ts`). AUSENTE = la instancia no monta el sidecar: la ruta
   * `/reportes/<id>/pdf` responde 404 y la vista no ofrece el botón, igual que en el PI.
   */
  convertirPdf?: (html: string) => Promise<Uint8Array>
  /** Menú de avatar de la identidad (para el shell de «Mis reportes»). */
  avatarFor: (email: string) => Promise<string>
  audit: (event: LogEventInput) => void
  secret: string
  brandTitle?: string
}

/** Opciones del render de un congelado. */
export interface RenderCongeladoOpts {
  print?: boolean
  reporte?: ReporteDocumento
  /** El menú de identidad de quien mira (la barra de la vista de trabajo). */
  avatar?: string
  /** El código del PI (`PI-16`) para el título de la barra; sin él, el slug. */
  codigo?: string
  /** Las marcas de la instancia (las pone el serving). Sin ellas, la plataforma se llama «Vergis». */
  marca?: InstanceBrand
}

export interface NotasHandler {
  tryHandle(req: IncomingMessage, res: ServerResponse): Promise<boolean>
}

class Forbidden extends Error {}
class NotFound extends Error {}
class NotImplementedYet extends Error {}
class BadRequest extends Error {}
class Gone extends Error {}
class Unavailable extends Error {}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Código HTTP de cada modo de falla. `NotImplementedYet` = la estructura existe, la función no. */
function statusOf(e: unknown): number {
  if (e instanceof CsrfError || e instanceof Forbidden) return 403
  if (e instanceof NotFound) return 404
  if (e instanceof Gone) return 410
  if (e instanceof Unavailable) return 503
  if (e instanceof NotImplementedYet) return 501
  if (e instanceof BadRequest || e instanceof ObjetivoInvalido) return 400
  if (e instanceof NotasConflict) return 409
  return 500
}

/** El cuerpo del 410 de `POST /<slug>/notas`: el contrato que reemplaza al gesto retirado. */
export const NOTAS_RETIRADA = 'En el PI se comenta; se anota en un reporte. Usa POST /<slug>/comentarios para comentar el PI, o POST /<slug>/reporte y anota dentro del reporte.'

/** Subrutas de `/impresiones/<id>` y su par bajo `/reportes/<id>` (la redirección 301). */
const SUBRUTA_NUEVA: Record<string, string> = { notas: 'anotaciones', compartir: 'compartir', revocar: 'revocar', borrar: 'borrar' }

/** La ruta nueva de una ruta vieja de `/impresiones…`, o null si no es una. Conserva la query. */
export function rutaNuevaDeImpresiones(url: string): string | null {
  const [path, query] = url.split('?', 2) as [string, string | undefined]
  const limpio = path.replace(/\/+$/, '') || '/'
  const q = query ? `?${query}` : ''
  if (limpio === '/impresiones') return `/reportes${q}`
  const m = limpio.match(/^\/impresiones\/([^/]+)(?:\/([^/]+))?$/)
  if (!m) return null
  if (!m[2]) return `/reportes/${m[1]}${q}`
  const sub = SUBRUTA_NUEVA[m[2]]
  return sub ? `/reportes/${m[1]}/${sub}${q}` : null
}

export function createNotas(deps: NotasDeps): NotasHandler {
  const csrf = csrfFactory(deps.secret)
  const pg = (title: string, body: string): string => page(`${deps.brandTitle ?? 'Vergis'} · Reportes`, title, body)

  const json = (res: ServerResponse, code: number, body: unknown): void => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  /** Identidad del request, normalizada. Vacía ⇒ no se escribe nada (jamás se infiere). */
  const emailOf = (req: IncomingMessage): string => (deps.identityOf(req.headers).user ?? '').trim().toLowerCase()

  /** La voz nace en el modelo, no en la función: cualquier intento de escribirla se rechaza claro. */
  function rechazarVoz(body: { contenidoTipo?: unknown; contenido_tipo?: unknown }): void {
    const tipo = String(body.contenidoTipo ?? body.contenido_tipo ?? 'texto')
    if (tipo !== 'texto') {
      throw new NotImplementedYet(
        'La voz llega en una versión próxima: el modelo ya la conoce, la captura y la transcripción todavía no existen.',
      )
    }
  }

  function contenidoDe(body: { contenido?: unknown }): string {
    const texto = String(body.contenido ?? '').trim()
    if (!texto) throw new BadRequest('El texto no puede ir vacío.')
    return texto
  }

  // ── Reportes: acceso ───────────────────────────────────────────────────────────────────────
  /** Un reporte se abre si eres su dueño o tienes compartición VIGENTE (revocada ⇒ 403). */
  async function exigirAcceso(id: string, email: string): Promise<Impresion> {
    const imp = await deps.store.getImpresion(id)
    if (!imp) throw new NotFound('El reporte no existe (o fue purgado por retención).')
    if (imp.owner === email) return imp
    if (await deps.store.tieneComparticionVigente(id, email)) return imp
    throw new Forbidden('No tienes acceso a este reporte.')
  }

  async function tryHandle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const rawUrl = req.url ?? '/'
    const path = rawUrl.split('?')[0].replace(/\/+$/, '') || '/'
    // Las rutas viejas de `/impresiones` responden 301 a su par bajo `/reportes` (§4.3).
    if (path === '/impresiones' || path.startsWith('/impresiones/')) {
      const nueva = rutaNuevaDeImpresiones(rawUrl)
      if (!nueva) {
        fail(res, 404, 'Ruta no encontrada')
        return true
      }
      res.writeHead(301, { location: nueva, 'cache-control': 'no-store' })
      res.end()
      return true
    }
    const esReportes = path === '/reportes' || path.startsWith('/reportes/')
    const mPi = path.match(/^\/([^/]+)\/(reporte|imprimir|notas|comentarios)(?:\/([^/]+)\/(editar|borrar))?$/)
    if (!esReportes && !mPi) return false
    if (mPi && mPi[3] && mPi[2] !== 'comentarios') return false

    const email = emailOf(req)
    const token = csrf(email)

    try {
      if (mPi) {
        await handlePi(req, res, mPi[1].toLowerCase(), mPi[2], email, token, mPi[3], mPi[4])
        return true
      }
      await handleReportes(req, res, path, email, token)
      return true
    } catch (e) {
      const code = statusOf(e)
      const quiereJson = (req.headers['accept'] ?? '').includes('application/json') || req.method === 'POST'
      if (quiereJson) json(res, code, { ok: false, error: errMsg(e) })
      else send(res, code, pg('No disponible', `<p class="msg err">${escapeHtml(errMsg(e))}</p><p><a href="/reportes">← Mis reportes</a></p>`))
      return true
    }
  }

  // ── Rutas del PI ───────────────────────────────────────────────────────────────────────────
  async function handlePi(
    req: IncomingMessage,
    res: ServerResponse,
    slug: string,
    op: string,
    email: string,
    token: string,
    notaId?: string,
    accion?: string,
  ): Promise<void> {
    // El gesto retirado responde 410 ANTES de mirar el PI: el contrato es el mismo para todos.
    if (op === 'notas') {
      if (req.method !== 'POST') throw new NotFound('Ruta no encontrada.')
      throw new Gone(NOTAS_RETIRADA)
    }
    // Gate del PI (regla 3): quien no lo puede abrir no distingue «no existe» de «no puedes».
    const target = deps.resolve(slug)
    if (!target || !(await deps.canOpenPi(slug, req.headers))) throw new NotFound('Producto de Información no encontrado.')

    if (op === 'comentarios' && req.method === 'GET' && !notaId) {
      const notas = await deps.store.comentariosDelPi(slug)
      // Sin identidad (un PI público abierto a cualquiera) el hilo dice el nombre visible del autor y
      // nunca su correo: el correo es un dato de la persona, no del PI.
      json(res, 200, { ok: true, pi: slug, yo: email || null, count: notas.length, notas: notas.map((n) => comentarioJson(n, !!email)) })
      return
    }

    if (req.method !== 'POST') throw new NotFound('Ruta no encontrada.')
    if (!email) throw new Forbidden('Sin identidad no se escribe nada.')
    const body = (await readJsonBody(req)) as Record<string, unknown>
    requireCsrf({ _csrf: String(body['_csrf'] ?? '') }, token)
    const pageParam = body['page'] == null || body['page'] === '' ? undefined : String(body['page'])
    const ctx = ctxDelCuerpo(body['ctx'])

    if (op === 'reporte' || op === 'imprimir') {
      const frozen = await deps.congelar(slug, pageParam, ctx, req.headers)
      const imp = await deps.store.crearReporte({
        piSlug: slug,
        owner: email,
        page: pageParam,
        ctx,
        specVersion: frozen.specVersion,
        watermark: frozen.watermark,
        frozen,
      })
      deps.audit({ type: 'reporte-crear', pi: slug, reporte: imp.id, ruta: op, by: email })
      json(res, 200, { ok: true, id: imp.id, url: `/reportes/${imp.id}` })
      return
    }

    // op === 'comentarios' (POST): el hilo del PI.
    if (notaId) {
      const nota = await deps.store.getNota(notaId)
      // Un id de otro PI, de un reporte o de legado no es de este hilo: 404, sin delatar nada.
      if (!nota || nota.especie !== 'comentario' || nota.legado || nota.piSlug !== slug) throw new NotFound('Comentario no encontrado.')
      if (nota.autor !== email) throw new Forbidden('Solo el autor edita o borra su comentario.')
      if (accion === 'editar') {
        await deps.store.editarNota(notaId, email, contenidoDe(body))
        deps.audit({ type: 'comentario-editar', pi: slug, comentario: notaId, by: email })
      } else {
        await deps.store.borrarNota(notaId, email)
        deps.audit({ type: 'comentario-borrar', pi: slug, comentario: notaId, by: email })
      }
      json(res, 200, { ok: true, id: notaId })
      return
    }
    rechazarVoz(body)
    const contenido = contenidoDe(body)
    const parentId = body['parentId'] == null || body['parentId'] === '' ? undefined : String(body['parentId'])
    const nota = await deps.store.crearNota({
      especie: 'comentario',
      autor: email,
      contenido,
      piSlug: slug,
      parentId,
      page: pageParam,
      watermark: watermarkDelCuerpo(body['watermark']),
    })
    deps.audit({ type: 'comentario-crear', pi: slug, comentario: nota.id, by: email })
    json(res, 200, { ok: true, id: nota.id })
  }

  // ── Rutas de reportes ──────────────────────────────────────────────────────────────────────
  async function handleReportes(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    email: string,
    token: string,
  ): Promise<void> {
    if (path === '/reportes') {
      if (req.method !== 'GET') throw new NotFound('Ruta no encontrada.')
      send(res, 200, await misReportesPage(email, token, new URL(req.url ?? '/', 'http://localhost')))
      return
    }
    const m = path.match(/^\/reportes\/([^/]+)(?:\/(anotaciones|compartir|revocar|borrar|renombrar|pdf|csv))?$/)
    if (!m) throw new NotFound('Ruta no encontrada.')
    const id = m[1]
    const op = m[2]
    if (op === 'pdf' || op === 'csv') {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new NotFound('Ruta no encontrada.')
      await descargar(req, res, id, op, email)
      return
    }
    if (!email) throw new Forbidden('Sin identidad no se accede a un reporte.')

    if (!op) {
      if (req.method !== 'GET') throw new NotFound('Ruta no encontrada.')
      const imp = await exigirAcceso(id, email)
      send(res, 200, await vistaReporte(imp, email, token))
      return
    }

    if (req.method !== 'POST') throw new NotFound('Ruta no encontrada.')

    if (op === 'anotaciones') {
      const body = (await readJsonBody(req)) as Record<string, unknown>
      requireCsrf({ _csrf: String(body['_csrf'] ?? '') }, token)
      rechazarVoz(body)
      const contenido = contenidoDe(body)
      const imp = await exigirAcceso(id, email)
      // El objetivo se valida contra el árbol congelado: una tabla, una fila, una columna o un
      // indicador que el reporte no tiene no se anota (400).
      const frozen = JSON.parse(imp.frozenJson) as CongeladoPi
      const objetivo = validarObjetivo(body['objetivo'], frozen.resolved)
      const parentId = body['parentId'] == null ? undefined : String(body['parentId'])
      const nota = await deps.store.crearNota({
        especie: 'anotacion',
        autor: email,
        contenido,
        impresionId: imp.id,
        objetivoTipo: objetivo.tipo as NotaObjetivoTipo,
        objetivo,
        parentId,
      })
      deps.audit({ type: 'reporte-anotar', reporte: imp.id, anotacion: nota.id, objetivo: objetivo.tipo, by: email })
      json(res, 200, { ok: true, id: nota.id })
      return
    }

    // compartir · revocar · borrar · renombrar — formularios del DUEÑO.
    const f = await readForm(req)
    requireCsrf(f, token)
    const imp = await deps.store.getImpresion(id)
    if (!imp) throw new NotFound('El reporte no existe.')
    if (op === 'renombrar') {
      await renombrar(req, res, imp, email, f)
      return
    }
    if (imp.owner !== email) throw new Forbidden('Solo el dueño del reporte puede compartirlo, revocarlo o borrarlo.')

    if (op === 'borrar') {
      await deps.store.borrarImpresion(id)
      deps.audit({ type: 'reporte-borrar', reporte: id, by: email })
      redirect(res, '/reportes')
      return
    }
    const receptor = (f['receptor'] ?? '').trim().toLowerCase()
    if (!receptor) throw new BadRequest('Indica el correo del receptor.')
    if (op === 'compartir') {
      // Sin validación de buzón ni envío de correo: el receptor lo descubre en «Compartidos conmigo».
      // El registro ES la auditoría (D8/D9).
      await deps.store.compartir(id, email, receptor)
      deps.audit({ type: 'reporte-compartir', reporte: id, receptor, by: email })
    } else {
      // Revocación HACIA ADELANTE: el receptor pierde acceso; sus anotaciones ya escritas persisten.
      await deps.store.revocar(id, email, receptor)
      deps.audit({ type: 'reporte-revocar', reporte: id, receptor, by: email })
    }
    redirect(res, `/reportes/${id}`)
  }

  // ── Renombrar (#80) ────────────────────────────────────────────────────────────────────────
  /**
   * El nombre lo pone el DUEÑO. Quien lo recibe compartido lo puede ver pero no cambiar (403: ya sabe
   * que el reporte existe); un tercero recibe 404, sin delatar que existe. El contenido del reporte no
   * cambia. Vacío vuelve al nombre de omisión.
   */
  async function renombrar(req: IncomingMessage, res: ServerResponse, imp: Impresion, email: string, f: Record<string, string>): Promise<void> {
    if (imp.owner !== email) {
      if (await deps.store.tieneComparticionVigente(imp.id, email)) throw new Forbidden('Solo el dueño del reporte puede cambiarle el nombre.')
      throw new NotFound('El reporte no existe.')
    }
    const nuevo = (f['nombre'] ?? '').trim()
    if ([...nuevo].length > NOMBRE_MAX) throw new BadRequest(`El nombre de un reporte tiene hasta ${NOMBRE_MAX} caracteres.`)
    const antes = nombreReporte(imp)
    const hecho = await deps.store.renombrarReporte(imp.id, email, nuevo || null)
    const despues = nombreReporte(hecho)
    deps.audit({ type: 'reporte-renombrar', reporte: imp.id, antes, despues, propio: !!hecho.nombre, by: email })
    if ((req.headers['accept'] ?? '').includes('application/json')) {
      json(res, 200, { ok: true, id: imp.id, nombre: despues, propio: !!hecho.nombre })
      return
    }
    // Vuelve a donde se pidió: la lista o el detalle de ESTE reporte. Nada más (no es un redirect abierto).
    redirect(res, f['volver'] === '/reportes' ? '/reportes' : `/reportes/${imp.id}`)
  }

  // ── Descargas del reporte: PDF y CSV, desde el congelado ───────────────────────────────────
  /**
   * La MISMA autorización que la vista (`exigirAcceso`), con el resultado negativo plegado a 404:
   * sin identidad, sin compartición, con la compartición revocada o con un id que no existe, la
   * respuesta es la misma: la descarga no distingue un reporte vedado de uno inexistente (la vista,
   * `GET /reportes/<id>`, sí: responde 403 al vedado).
   */
  async function accesoDescarga(id: string, email: string): Promise<Impresion> {
    const noEncontrado = new NotFound('Reporte no encontrado.')
    if (!email) throw noEncontrado
    try {
      return await exigirAcceso(id, email)
    } catch (e) {
      if (e instanceof Forbidden || e instanceof NotFound) throw noEncontrado
      throw e
    }
  }

  async function descargar(req: IncomingMessage, res: ServerResponse, id: string, op: 'pdf' | 'csv', email: string): Promise<void> {
    // Sin sidecar la ruta no existe, para todos: se responde ANTES de mirar el reporte.
    if (op === 'pdf' && !deps.convertirPdf) throw new NotFound('Ruta no encontrada.')
    const imp = await accesoDescarga(id, email)
    const frozen = JSON.parse(imp.frozenJson) as CongeladoPi
    // HEAD autoriza igual que GET y responde las mismas cabeceras, pero no convierte, no renderiza ni
    // audita: no entrega nada, así que no es una descarga.
    const head = req.method === 'HEAD'
    const cabeceras = (tipo: string, nombre: string): Record<string, string> => ({
      'content-type': tipo,
      'content-disposition': contentDisposition(nombre),
      'cache-control': 'no-store',
    })

    if (op === 'pdf') {
      const nombre = nombreDescarga(imp, frozen, 'pdf')
      if (head) {
        res.writeHead(200, cabeceras('application/pdf', nombre))
        res.end()
        return
      }
      // El PDF es el reporte hecho DOCUMENTO (#76): cabecera de documento y pie con la página, sin barra,
      // sin bandeja y sin anotaciones (son personales: decisión de 0.52.0, ratificada para 0.54.0).
      const html = await deps.renderCongelado(frozen, { print: true, reporte: documentoPapel(imp, frozen, deps.resolve(frozen.piSlug)?.code) })
      let pdf: Uint8Array
      try {
        pdf = await deps.convertirPdf!(html)
      } catch (e) {
        // El detalle técnico (URL interna del sidecar, status, causa) va al LOG, nunca al cuerpo.
        if (e instanceof PdfUnavailableError) {
          console.error(`[vergis-notas] PDF del reporte ${imp.id} no disponible: ${e.detail}`)
          throw new Unavailable('La generación de PDF no está disponible en este momento (el servicio de conversión no respondió). Intenta de nuevo.')
        }
        throw e
      }
      deps.audit({ type: 'reporte-descargar', reporte: imp.id, formato: 'pdf', by: email })
      res.writeHead(200, cabeceras('application/pdf', nombre))
      res.end(Buffer.from(pdf))
      return
    }

    const tablas = tablasDelCongelado(frozen.resolved)
    if (!tablas.length) throw new NotFound('Este reporte no tiene tablas.')
    const pedida = new URL(req.url ?? '/', 'http://localhost').searchParams.get('tabla')
    const k = pedida == null || pedida === '' ? 0 : indiceTabla(pedida)
    if (k == null || k >= tablas.length) throw new NotFound('Este reporte no tiene esa tabla.')
    const nombre = nombreDescarga(imp, frozen, 'csv', tablas.length > 1 ? k : undefined)
    if (head) {
      res.writeHead(200, cabeceras('text/csv; charset=utf-8', nombre))
      res.end()
      return
    }
    const { csv } = (await renderCsvPiece.execute({ piece: tablas[k], title: frozen.title, bom: true }, { agent: 'vergis-notas' })) as { csv: string }
    deps.audit({ type: 'reporte-descargar', reporte: imp.id, formato: 'csv', tabla: `t${k}`, by: email })
    res.writeHead(200, cabeceras('text/csv; charset=utf-8', nombre))
    res.end(csv)
  }

  // ── Superficie «Mis reportes» (T8) ─────────────────────────────────────────────────────────
  async function misReportesPage(email: string, token: string, url: URL): Promise<string> {
    const fPi = (url.searchParams.get('pi') ?? '').toLowerCase()
    const fDesde = url.searchParams.get('desde') ?? ''
    const fConNotas = url.searchParams.get('notas') === '1'
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()

    const mias = await deps.store.listImpresiones(email)
    const compartidas = await deps.store.listCompartidasCon(email)

    const notasDe = new Map<string, number>()
    for (const imp of [...mias, ...compartidas.map((c) => c.impresion)]) {
      if (!notasDe.has(imp.id)) notasDe.set(imp.id, (await deps.store.notasDe(imp.id)).length)
    }

    const pasa = (imp: Impresion): boolean => {
      if (fPi && imp.piSlug !== fPi) return false
      if (fDesde && imp.lastActivity < fDesde) return false
      if (fConNotas && !(notasDe.get(imp.id) ?? 0)) return false
      if (q && !nombreReporte(imp).toLowerCase().includes(q)) return false
      return true
    }

    const filaMia = (imp: Impresion): string =>
      `<tr><td><a href="/reportes/${escapeHtml(imp.id)}">${escapeHtml(nombreReporte(imp))}</a>` +
      formRenombrar(imp, token, '/reportes') +
      `<div class="sub">${escapeHtml(imp.piSlug)}${imp.page ? ' · ' + escapeHtml(imp.page) : ''}${imp.explicita ? '' : ' · nacido de una anotación (versión anterior)'}</div></td>` +
      `<td>${escapeHtml(fechaCorta(imp.createdAt))}</td>` +
      `<td>${notasDe.get(imp.id) ?? 0}</td>` +
      `<td class="r">` +
      `<form method="post" action="/reportes/${escapeHtml(imp.id)}/borrar" onsubmit="return confirm('¿Borrar este reporte y sus anotaciones?')">` +
      `<input type="hidden" name="_csrf" value="${token}"><button class="del">Borrar</button></form></td></tr>`

    const filaCompartida = (c: { impresion: Impresion; comparticion: { emisor: string; createdAt: string } }): string =>
      `<tr><td><a href="/reportes/${escapeHtml(c.impresion.id)}">${escapeHtml(nombreReporte(c.impresion))}</a>` +
      `<div class="sub">${escapeHtml(c.impresion.piSlug)}</div></td>` +
      `<td>${escapeHtml(c.comparticion.emisor)}</td>` +
      `<td>${escapeHtml(fechaCorta(c.comparticion.createdAt))}</td>` +
      `<td>${notasDe.get(c.impresion.id) ?? 0}</td></tr>`

    const misFilas = mias.filter(pasa).map(filaMia).join('')
    const compFilas = compartidas.filter((c) => pasa(c.impresion)).map(filaCompartida).join('')
    const pis = [...new Set([...mias, ...compartidas.map((c) => c.impresion)].map((i) => i.piSlug))].sort()

    const filtros =
      `<form method="get" action="/reportes" class="row">` +
      `<select name="pi"><option value="">Todos los PI</option>${pis
        .map((p) => `<option value="${escapeHtml(p)}"${p === fPi ? ' selected' : ''}>${escapeHtml(p)}</option>`)
        .join('')}</select>` +
      `<input type="date" name="desde" value="${escapeHtml(fDesde.slice(0, 10))}" aria-label="Desde">` +
      `<input name="q" value="${escapeHtml(q)}" placeholder="Buscar…" aria-label="Buscar">` +
      `<label class="fld"><input type="checkbox" name="notas" value="1"${fConNotas ? ' checked' : ''}> Solo con anotaciones</label>` +
      `<button class="add">Filtrar</button></form>`

    const body =
      `<style>${RENOMBRAR_CSS}</style>` +
      `<p class="sub">Un reporte es lo que viste, congelado tal como lo viste: filas, forma, recorte y fecha del dato. Se anota para uno mismo; lo que no compartes no aparece en la lista de nadie más.</p>` +
      filtros +
      `<h2>Míos</h2>` +
      `<table><thead><tr><th>Reporte</th><th>Creado</th><th>Anotaciones</th><th></th></tr></thead><tbody>${
        misFilas || `<tr><td colspan="4" class="sub">Todavía no has creado reportes. En cualquier PI, la bandeja trae «Crear reporte».</td></tr>`
      }</tbody></table>` +
      `<h2>Compartidos conmigo</h2>` +
      `<table><thead><tr><th>Reporte</th><th>De</th><th>Compartido</th><th>Anotaciones</th></tr></thead><tbody>${
        compFilas || `<tr><td colspan="4" class="sub">Nadie ha compartido un reporte contigo.</td></tr>`
      }</tbody></table>`

    return shellNav(
      `${deps.brandTitle ?? 'Vergis'}`,
      'Mis reportes',
      `<a class="catlink" href="/">← Catálogo de PIs</a><a href="/reportes" class="on">Mis reportes</a>`,
      await deps.avatarFor(email),
      body,
    )
  }

  // ── Vista de un reporte (T6 · CAP-239) ─────────────────────────────────────────────────────
  /**
   * La vista de trabajo de un reporte es UN documento (#76): la arma el render del congelado en modo
   * reporte, con la barra de la plataforma (marca → catálogo; `<código> · <PI>` → el PI vivo, el único
   * enlace a dato de hoy; vista `Reportes › <nombre>`; bandeja; avatar; organización) y, debajo, la
   * identificación del reporte y sus acciones. La cabecera del theme, «Inicio», «Catálogo» y la bandeja
   * del PI vivo no van: un reporte es un documento, no una vista del PI.
   */
  async function vistaReporte(imp: Impresion, email: string, token: string): Promise<string> {
    const frozen = JSON.parse(imp.frozenJson) as CongeladoPi
    const notas = await deps.store.notasDe(imp.id)
    const { tablas } = mapaDelCongelado(frozen.resolved)
    const anotadas = filasAnotadas(notas.map((n) => ({ tipo: n.objetivoTipo, json: n.objetivoJson })))
    const comparticiones = await deps.store.comparticionesDe(imp.id)
    const esDueno = imp.owner === email
    const pi = deps.resolve(frozen.piSlug)

    const hilo = notas
      .map((n) => {
        const responder =
          `<form class="notas-responder" data-parent="${escapeHtml(n.id)}">` +
          `<textarea placeholder="Responder…" aria-label="Responder"></textarea><button type="button" class="add">Responder</button></form>`
        return (
          `<li class="nota" data-id="${escapeHtml(n.id)}"${n.parentId ? ` data-parent="${escapeHtml(n.parentId)}"` : ''}>` +
          `<div class="sub">${escapeHtml(n.autor)} · ${escapeHtml(fechaCorta(n.createdAt))}${n.editedAt ? ' · editada' : ''}` +
          `${n.parentId ? '' : ((d) => (d ? ' · ' + escapeHtml(d) : ''))(describirObjetivo(n.objetivoJson, n.objetivoTipo, frozen.resolved))}` +
          `${n.refRota ? ' · referencia no resuelta' : ''}</div>` +
          `<div>${escapeHtml(n.contenido || '(anotación retirada)')}</div>` +
          responder +
          `</li>`
        )
      })
      .join('')

    const cfgGesto = {
      csrf: token,
      url: `/reportes/${imp.id}/anotaciones`,
      tablas: tablas.map((t, k) => ({ campos: (t.columnsSpec ?? []).map((c) => ({ field: c.field, label: String(c.label ?? c.field) })), anotadas: anotadas[`t${k}`] ?? [] })),
    }
    const script =
      `<script type="application/json" id="reporte-gesto">${JSON.stringify(cfgGesto).replace(/</g, '\\u003c')}</script>` +
      `<script>${GESTO_REPORTE_SOURCE}</script>`

    const anotar =
      `<section class="reporte-anotar"><h2>Anotaciones</h2>` +
      `<div id="nota-nueva"><textarea placeholder="Anota este reporte…" aria-label="Nueva anotación"></textarea>` +
      `<div class="nota-acciones"><button class="add" id="anotar-reporte" title="La anotación es sobre el reporte completo">Anotar el reporte completo</button>` +
      `<button class="add" id="anotar-seleccion" hidden>Anotar la selección</button></div></div>` +
      `<div id="nota-objetivo" role="status" aria-live="polite">Para anotar una fila, una celda, un total o un indicador, haz clic sobre él en el reporte.</div>` +
      `<ul class="notas">${hilo || '<li class="sub">Sin anotaciones todavía.</li>'}</ul></section>`

    const html = await deps.renderCongelado(
      { ...frozen, resolved: indexarCongelado(sinDrills(frozen.resolved)) },
      {
        avatar: await deps.avatarFor(email),
        codigo: pi?.code,
        reporte: {
          nombre: nombreReporte(imp),
          identificacion: identificacionReporte(imp, frozen, { esDueno, token, codigo: pi?.code, conPdf: !!deps.convertirPdf, comparticiones }),
          anotaciones: { panel: '', total: notas.filter((n) => !n.parentId).length },
          css: VISTA_REPORTE_CSS,
          tail: anotar + script,
        },
      },
    )
    return html
  }

  return { tryHandle }
}

// ── Helpers puros ─────────────────────────────────────────────────────────────────────────────

/**
 * EL nombre de un reporte (#79): uno solo, el mismo en «Mis reportes» (y su búsqueda), «Compartidos
 * conmigo», el `<h1>` y el `<title>` del detalle, la barra y la cabecera y el pie del PDF. Antes eran
 * dos funciones (`tituloDe` en la lista, `tituloReporte` en el detalle) y el mismo reporte se nombraba
 * distinto en cada lugar.
 *
 * Nombre de omisión: `<PI> · <vista> · dato del <DD-MM-AAAA>`. La vista es su título congelado
 * (`pageTitle`, desde 0.54.0); un reporte anterior usa el id de la vista, y sin vista el segmento no va.
 */
export function nombreReporte(imp: Pick<Impresion, 'piSlug' | 'frozenJson' | 'watermark'> & { nombre?: string }): string {
  const propio = (imp.nombre ?? '').trim()
  if (propio) return propio
  let f: Partial<CongeladoPi> = {}
  try {
    f = (JSON.parse(imp.frozenJson) ?? {}) as Partial<CongeladoPi>
  } catch {
    /* congelado ilegible: el slug y la fecha bastan */
  }
  const pi = f.title || f.piName || imp.piSlug
  const vista = f.pageTitle || f.page
  const marca = imp.watermark || f.watermark
  const dato = marca ? `dato del ${fechaDiaChile(marca)}` : 'sin fecha del dato'
  return [pi, vista, dato].filter(Boolean).join(' · ')
}

/**
 * Las tablas del congelado, en el MISMO orden en que `indexarCongelado` las numera (`t0`, `t1`, …),
 * porque es el mismo recorrido. El `?tabla=t<k>` de la descarga nombra la misma tabla que la vista.
 */
export function tablasDelCongelado(tree: ResolvedNode): ResolvedNode[] {
  return mapaDelCongelado(tree).tablas
}

/** `t<k>` → k; cualquier otra cosa → null. */
function indiceTabla(raw: string): number | null {
  const m = raw.trim().match(/^t(\d{1,4})$/)
  return m ? Number(m[1]) : null
}

/** Nombre de la descarga: `reporte-<slug>-<fecha del dato>-<id8>[-t<k>].pdf|csv`. */
export function nombreDescarga(imp: Impresion, frozen: CongeladoPi, ext: 'pdf' | 'csv', tabla?: number): string {
  const dato = imp.watermark || frozen.watermark ? fechaDia(imp.watermark || frozen.watermark || '') : 'sin-fecha'
  const t = tabla == null ? '' : `-t${tabla}`
  return `reporte-${imp.piSlug}-${dato}-${imp.id.replace(/-/g, '').slice(0, 8)}${t}.${ext}`
}

/**
 * Los parámetros de `render-html-piece` para dibujar un congelado: sin drills (es un documento), con su
 * fecha del dato como corte as-of (el congelado solo guarda la marca de agua, así que `source` es
 * `watermark`; sin ella, el tema dice «corte no disponible») y, con `print`, en papel: sin bandeja ni
 * scripts y con la paleta de impresión. Lo usan la vista, el PDF y sus pruebas: un solo lugar.
 */
export function paramsRenderCongelado(frozen: CongeladoPi, opts?: RenderCongeladoOpts): Record<string, unknown> {
  // CAP-239 · La vista de trabajo de un reporte lleva la barra de la plataforma (en papel, nunca).
  const barra = opts?.reporte && !opts.print
  return {
    piece: sinDrills(frozen.resolved),
    title: frozen.title,
    theme: frozen.theme,
    palette: frozen.palette,
    ...(opts?.print ? { print: true } : {}),
    ...(opts?.reporte ? { reporte: opts.reporte } : {}),
    ...(barra
      ? { topbar: { ...(opts?.marca ?? { plataforma: { nombre: 'Vergis' } }), inicioUrl: `/${frozen.piSlug}`, ...(opts?.avatar ? { avatar: opts.avatar } : {}) } }
      : {}),
    meta: {
      asOf: frozen.watermark ? { cutoff: frozen.watermark, source: 'watermark' } : undefined,
      code: opts?.codigo ?? frozen.piSlug,
    },
  }
}

/**
 * CAP-239 · El congelado con el theme con que se presenta: el suyo (desde 0.54.0) o, en uno anterior que
 * no lo guardó, el que HOY resuelve su PI (la misma resolución que Mira: el theme del render html del
 * spec gana; si falta, el default de plataforma por tipo de pieza). Sin spec (el PI ya no existe), tal
 * cual: el render cae al default.
 */
export function conThemeDelPi(frozen: CongeladoPi, spec?: MiraSpec): CongeladoPi {
  if (frozen.theme || !spec) return frozen
  const html = (spec.delivery?.render ?? []).find((r) => r.format === 'html') as { theme?: string } | undefined
  const { theme, palette } = resolveTheme(frozen.resolved, html?.theme)
  return { ...frozen, ...(theme ? { theme } : {}), ...(palette && !frozen.palette ? { palette } : {}) }
}

/** `PI-16 · Documentos de compra › Cruce`: el PI y la vista de origen de un reporte. */
function origenReporte(frozen: CongeladoPi, codigo?: string): string {
  const pi = `${codigo ?? frozen.piSlug} · ${frozen.title || frozen.piName || frozen.piSlug}`
  const vista = frozen.pageTitle || frozen.page
  return vista ? `${pi} › ${vista}` : pi
}

/** `dato del 30-11-2026` o `sin fecha del dato`. */
function datoDe(imp: Impresion, frozen: CongeladoPi): string {
  const marca = imp.watermark || frozen.watermark
  return marca ? `dato del ${fechaDiaChile(marca)}` : 'sin fecha del dato'
}

/** `02-12-2026 10:20` (la hora en UTC, como la guarda el store). */
function fechaHoraChile(iso: string): string {
  return `${fechaDiaChile(iso)} ${(iso ?? '').slice(11, 16)}`.trim()
}

/**
 * El reporte en papel (#76): la cabecera de documento —nombre; PI y vista; fecha del dato; autor y fecha
 * de creación; id corto— y el pie de cada hoja —nombre y fecha del dato; la página la pone `@page`—.
 */
export function documentoPapel(imp: Impresion, frozen: CongeladoPi, codigo?: string): ReporteDocumento {
  const nombre = nombreReporte(imp)
  const dato = datoDe(imp, frozen)
  const cabecera =
    `<header class="reporte-doc-cab"><div class="rdc-izq"><h1>${escapeHtml(nombre)}</h1>` +
    `<div class="rdc-origen">${escapeHtml(origenReporte(frozen, codigo))}</div></div>` +
    `<div class="rdc-der"><strong>${escapeHtml(dato.charAt(0).toUpperCase() + dato.slice(1))}</strong><br>` +
    `Creado por ${escapeHtml(nombreVisible(imp.owner))} (${escapeHtml(imp.owner)}) el ${escapeHtml(fechaHoraChile(imp.createdAt))}<br>` +
    `Reporte congelado · id ${escapeHtml(imp.id.replace(/-/g, '').slice(0, 8))}</div></header>`
  // El nombre de omisión ya dice la fecha del dato; un nombre propio no, y el pie la agrega.
  return { nombre, papel: { cabecera, pie: imp.nombre ? `${nombre} · ${dato}` : nombre } }
}

/**
 * La identificación del reporte en la vista de trabajo (#76): el nombre (con el ✎ del dueño, #80), el
 * PI y la vista de origen, la fecha del dato, el autor y la fecha de creación, y «congelado, solo
 * lectura». A la derecha, las acciones: PDF (si hay sidecar), CSV por tabla y Compartir (solo el dueño).
 */
export function identificacionReporte(
  imp: Impresion,
  frozen: CongeladoPi,
  o: { esDueno: boolean; token: string; codigo?: string; conPdf: boolean; comparticiones: { receptor: string; createdAt: string; revocadaAt?: string }[] },
): string {
  const id = escapeHtml(imp.id)
  const base = `/reportes/${id}`
  const tablas = tablasDelCongelado(frozen.resolved)
  const acciones: string[] = []
  if (o.conPdf) acciones.push(`<a class="ri-btn" href="${base}/pdf" title="El reporte como PDF, tal como se congeló">PDF</a>`)
  tablas.forEach((t, k) => {
    const rotulo = tablas.length > 1 ? `CSV · ${escapeHtml(String(t.title ?? `tabla ${k + 1}`))}` : 'CSV'
    acciones.push(`<a class="ri-btn" href="${base}/csv${tablas.length > 1 ? `?tabla=t${k}` : ''}" title="Las filas de la tabla congelada, valores sin formato">${rotulo}</a>`)
  })
  if (o.esDueno) {
    const filas =
      o.comparticiones
        .map(
          (c) =>
            `<tr><td>${escapeHtml(c.receptor)}</td><td>${escapeHtml(fechaCorta(c.createdAt))}</td>` +
            `<td>${c.revocadaAt ? 'revocada ' + escapeHtml(fechaCorta(c.revocadaAt)) : 'vigente'}</td>` +
            `<td class="r">${
              c.revocadaAt
                ? '<span class="sub">—</span>'
                : `<form method="post" action="${base}/revocar"><input type="hidden" name="_csrf" value="${escapeHtml(o.token)}"><input type="hidden" name="receptor" value="${escapeHtml(c.receptor)}"><button class="del">Revocar</button></form>`
            }</td></tr>`,
        )
        .join('') || `<tr><td colspan="4" class="sub">Sin compartir.</td></tr>`
    acciones.push(
      `<details class="ri-compartir"><summary class="ri-btn">Compartir</summary><div class="ri-pop">` +
        `<form method="post" action="${base}/compartir" class="row">` +
        `<input type="hidden" name="_csrf" value="${escapeHtml(o.token)}">` +
        `<input name="receptor" placeholder="correo@dominio" aria-label="Receptor"><button class="add">Compartir</button></form>` +
        `<p class="sub">Quien lo reciba verá exactamente lo que tú viste y podrá anotarlo. Lo encontrará en «Compartidos conmigo».</p>` +
        `<table><thead><tr><th>Receptor</th><th>Desde</th><th>Estado</th><th></th></tr></thead><tbody>${filas}</tbody></table>` +
        `</div></details>`,
    )
  }
  const meta =
    `Reporte de <b>${escapeHtml(origenReporte(frozen, o.codigo))}</b> · <b>${escapeHtml(datoDe(imp, frozen))}</b> · ` +
    `creado por <span title="${escapeHtml(imp.owner)}">${escapeHtml(nombreVisible(imp.owner))}</span> el ${escapeHtml(fechaHoraChile(imp.createdAt))}` +
    `${imp.explicita ? '' : ' · nacido de una anotación (versión anterior)'} · congelado, solo lectura`
  return (
    `<div class="reporte-ident">` +
    `<div class="ri-izq"><div class="ri-titulo"><h1 class="ri-nombre">${escapeHtml(nombreReporte(imp))}</h1>${o.esDueno ? formRenombrar(imp, o.token, base) : ''}</div>` +
    `<div class="ri-meta">${meta}</div></div>` +
    (acciones.length ? `<div class="ri-acc">${acciones.join('')}</div>` : '') +
    `</div>`
  )
}

/** Estilo del ✎ de renombrar: variables del theme con fallback claro. */
const RENOMBRAR_CSS =
  `details.renombrar{display:inline-block;margin-left:6px;vertical-align:middle}` +
  `details.renombrar>summary{list-style:none;cursor:pointer;color:var(--muted,var(--fg-dim,#64748b));font-size:13px;padding:0 4px}` +
  `details.renombrar>summary::-webkit-details-marker{display:none}details.renombrar>summary:hover{color:var(--accent,var(--green,#2563eb))}` +
  `.renombrar-form{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}` +
  `.renombrar-form input[name=nombre]{min-width:min(360px,70vw);padding:6px 8px;font:inherit;font-size:13px;border:1px solid var(--border,#e2e8f0);border-radius:7px;background:var(--bg,#fff);color:var(--fg,#1f2937)}` +
  `.renombrar-form .omision{font-size:12px;background:none;border:none;color:var(--muted,var(--fg-dim,#64748b));cursor:pointer;text-decoration:underline}`

/** La hoja de la vista de trabajo del reporte (pantalla). Variables del theme con fallback claro. */
const VISTA_REPORTE_CSS =
  RENOMBRAR_CSS +
  `.reporte-ident{display:flex;justify-content:space-between;align-items:flex-start;gap:18px;margin:0 0 14px}` +
  `.reporte-ident .ri-izq{min-width:0}` +
  `.reporte-ident .ri-titulo{display:flex;align-items:center;flex-wrap:wrap;gap:4px}` +
  `.reporte-ident h1.ri-nombre{font-size:21px;line-height:1.25;margin:0;color:var(--fg,#1f2937)}` +
  `.reporte-ident .ri-meta{margin-top:3px;font-size:12.5px;line-height:1.5;color:var(--fg-dim,var(--muted,#64748b))}` +
  `.reporte-ident .ri-meta b{color:var(--fg,#334155);font-weight:600}` +
  `.reporte-ident .ri-acc{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;flex:none}` +
  `.reporte-ident .ri-btn{display:inline-block;padding:7px 14px;font-size:12.5px;background:var(--card,var(--panel,#fff));color:var(--fg,#1f2937);border:1px solid var(--border,#e2e8f0);border-radius:7px;text-decoration:none;cursor:pointer;list-style:none}` +
  `.reporte-ident .ri-btn::-webkit-details-marker{display:none}.reporte-ident .ri-btn:hover{color:var(--green,#2563eb);border-color:var(--green,#2563eb)}` +
  `.ri-compartir{position:relative}.ri-compartir .ri-pop{position:absolute;right:0;top:40px;z-index:30;width:min(460px,86vw);padding:12px 14px;background:var(--panel,var(--card,#fff));border:1px solid var(--border,#e2e8f0);border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.18);font-size:12.5px}` +
  `.ri-compartir .row{display:flex;gap:6px}.ri-compartir input[name=receptor]{flex:1;padding:6px 8px;font:inherit;border:1px solid var(--border,#e2e8f0);border-radius:7px}` +
  `.ri-compartir table{width:100%;font-size:12px}.ri-compartir .sub{color:var(--fg-dim,#64748b)}` +
  `.reporte-cuerpo{margin-bottom:22px}` +
  `.reporte-cuerpo tr[data-nkey] td,.reporte-cuerpo td.vt-total,.reporte-cuerpo section.kpi{cursor:pointer}` +
  `.reporte-cuerpo .obj-sel{outline:2px solid var(--green,#2563eb);outline-offset:-2px}` +
  `.reporte-cuerpo tr.anotada td:first-child{box-shadow:inset 3px 0 0 var(--green,#2563eb)}` +
  `#nota-objetivo{font-size:12.5px;margin:8px 0 10px;color:var(--fg-dim,#64748b)}#nota-objetivo label{margin-right:14px;cursor:pointer}` +
  `.nota-acciones{display:flex;flex-direction:column;gap:6px}` +
  `ul.notas{list-style:none;padding:0}ul.notas li.nota{padding:11px 14px;margin:8px 0;background:var(--card,#fff);border:1px solid var(--border,#e2e8f0);border-radius:9px}ul.notas li.nota[data-parent]{margin-left:26px}` +
  `.notas-responder{display:flex;gap:8px;margin-top:8px}.notas-responder textarea,#nota-nueva textarea{flex:1;min-height:38px;border:1px solid var(--border,#e2e8f0);border-radius:7px;padding:7px 9px;font:inherit;font-size:13px}` +
  `#nota-nueva{display:flex;gap:8px;max-width:640px}` +
  `@media (max-width:700px){.reporte-ident{flex-direction:column}.reporte-ident .ri-acc{justify-content:flex-start}}`

/** Largo máximo del nombre propio de un reporte (#80), en caracteres. */
export const NOMBRE_MAX = 120

/**
 * El ✎ de renombrar (#80): un `<details>` con el formulario, sin JavaScript. Lo dibujan el detalle y
 * «Mis reportes», solo para el dueño. «Usar el nombre de omisión» manda el nombre vacío.
 */
export function formRenombrar(imp: Impresion, token: string, volver: string): string {
  const id = escapeHtml(imp.id)
  return (
    `<details class="renombrar"><summary title="Cambiar el nombre" aria-label="Cambiar el nombre del reporte">✎</summary>` +
    `<form method="post" action="/reportes/${id}/renombrar" class="renombrar-form">` +
    `<input type="hidden" name="_csrf" value="${escapeHtml(token)}"><input type="hidden" name="volver" value="${escapeHtml(volver)}">` +
    `<input name="nombre" maxlength="${NOMBRE_MAX}" value="${escapeHtml(imp.nombre ?? '')}" placeholder="${escapeHtml(nombreReporte({ ...imp, nombre: undefined }))}" aria-label="Nombre del reporte">` +
    `<button class="add">Guardar</button>` +
    (imp.nombre ? `<button class="omision" name="nombre" value="" formnovalidate title="Vuelve al nombre que se arma con el PI, la vista y la fecha del dato">Usar el nombre de omisión</button>` : '') +
    `</form></details>`
  )
}

function fechaDia(iso: string): string {
  return (iso ?? '').slice(0, 10)
}

/** `AAAA-MM-DD…` → `DD-MM-AAAA`, la fecha como se lee en Chile. Lo que no tenga esa forma, tal cual. */
export function fechaDiaChile(iso: string): string {
  const m = (iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : (iso ?? '').slice(0, 10)
}

function fechaCorta(iso: string): string {
  return (iso ?? '').slice(0, 16).replace('T', ' ')
}

/**
 * Quita las acciones de drill del árbol congelado. Un reporte es un DOCUMENTO: navegar desde él
 * a una vista viva rompería la promesa de que lo que se ve es lo que se vio — el drill llevaría a
 * dato de hoy dentro del marco de un dato de ayer.
 */
export function sinDrills(node: ResolvedNode): ResolvedNode {
  const { drills: _drills, ...resto } = node
  return {
    ...resto,
    ...(node.elements ? { elements: node.elements.map(sinDrills) } : {}),
  }
}

/**
 * Un comentario del hilo como sale por la API. `conCorreo` = quien pide tiene identidad: ve el correo
 * del autor (`autor`) además de su nombre visible. Sin identidad, `autor` es el nombre visible y el
 * correo no viaja.
 */
function comentarioJson(n: Nota, conCorreo: boolean): Record<string, unknown> {
  return {
    id: n.id,
    ...(conCorreo ? { autor: n.autor } : { autor: nombreVisible(n.autor) }),
    nombre: nombreVisible(n.autor),
    createdAt: n.createdAt,
    editedAt: n.editedAt,
    contenido: n.contenido,
    parentId: n.parentId,
    page: n.page,
    watermark: n.watermark,
  }
}

/**
 * Nombre visible de una persona a partir de su correo: la parte local, con `.`, `_`, `-` y `+` como
 * separadores y cada palabra con mayúscula inicial (`ana.perez@…` → «Ana Perez»). El dominio no se
 * muestra nunca. La plataforma no guarda otro nombre de las personas.
 */
export function nombreVisible(email: string): string {
  const local = (email ?? '').split('@')[0] ?? ''
  const palabras = local.split(/[._+-]+/).filter(Boolean)
  if (!palabras.length) return 'Alguien'
  return palabras.map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join(' ')
}

/** Fecha del dato que el cliente declara al comentar: contexto de lectura, no autoridad. Solo se
 *  acepta una fecha ISO parseable; cualquier otra cosa se descarta (el comentario sale sin ella). */
function watermarkDelCuerpo(raw: unknown): string | undefined {
  if (raw == null || raw === '') return undefined
  const s = String(raw).slice(0, 40)
  return Number.isNaN(Date.parse(s)) ? undefined : s
}

/** `ctx` del cuerpo de un POST → el mapa que la navegación usa (solo string o string[]). */
function ctxDelCuerpo(raw: unknown): Record<string, string | string[]> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, string | string[]> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(v)) out[k] = v.map((x) => String(x))
    else if (v != null) out[k] = String(v)
  }
  return Object.keys(out).length ? out : undefined
}

export { fail }
