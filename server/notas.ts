/**
 * COMENTARIOS Y ANOTACIONES (vergis#84) — un solo handler para los dos verbos y sus dos instrumentos:
 * se COMENTA el PI (vivo, colaborativo) y se ANOTA un REPORTE (congelado, personal).
 *
 * Rutas:
 *   POST `/<slug>/reporte`                       «Crear reporte»: congela la vista actual
 *   POST `/<slug>/imprimir`                      igual que `/reporte` durante 0.51.x; se retira en la Y siguiente
 *   POST `/<slug>/notas`                         410: en el PI se comenta; se anota en un reporte
 *   GET  `/<slug>/comentarios`                   el hilo del PI
 *   POST `/<slug>/comentarios`                   comenta el PI (o responde con `parentId`)
 *   POST `/<slug>/comentarios/<id>/editar|borrar` el autor edita o borra lo suyo
 *   GET  `/reportes`                             mis reportes + compartidos conmigo
 *   GET  `/reportes/<id>`                        el reporte congelado, read-only, con su panel de anotaciones
 *   POST `/reportes/<id>/anotaciones`            anota (o responde) sobre el reporte
 *   POST `/reportes/<id>/compartir` · `/revocar` · `/borrar`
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
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  escapeHtml,
  NotasConflict,
  type NotasStore,
  type Impresion,
  type Nota,
  type NotaObjetivoTipo,
} from '@vergis/capabilities'
import type { MiraSpec, ResolvedNode } from '@vergis/mira'
import type { LogEventInput } from '@vergis/botler'
import { page, shellNav, send, redirect, readForm, requireCsrf, csrfFactory, CsrfError } from './ui'
import { readJsonBody, fail } from './http-util'
import { indexarCongelado, validarObjetivo, describirObjetivo, filasAnotadas, mapaDelCongelado, ObjetivoInvalido, GESTO_REPORTE_SOURCE } from './reporte-objetivo'

/** Lo que un render produce y un reporte congela. */
export interface CongeladoPi {
  piSlug: string
  piName: string
  title: string
  page?: string
  ctx?: Record<string, string | string[]>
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
  /** Render del árbol congelado a HTML (read-only, sin controles de datos). */
  renderCongelado: (frozen: CongeladoPi) => Promise<string>
  /** Menú de avatar de la identidad (para el shell de «Mis reportes»). */
  avatarFor: (email: string) => Promise<string>
  audit: (event: LogEventInput) => void
  secret: string
  brandTitle?: string
}

export interface NotasHandler {
  tryHandle(req: IncomingMessage, res: ServerResponse): Promise<boolean>
}

class Forbidden extends Error {}
class NotFound extends Error {}
class NotImplementedYet extends Error {}
class BadRequest extends Error {}
class Gone extends Error {}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Código HTTP de cada modo de falla. `NotImplementedYet` = la estructura existe, la función no. */
function statusOf(e: unknown): number {
  if (e instanceof CsrfError || e instanceof Forbidden) return 403
  if (e instanceof NotFound) return 404
  if (e instanceof Gone) return 410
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
    const m = path.match(/^\/reportes\/([^/]+)(?:\/(anotaciones|compartir|revocar|borrar))?$/)
    if (!m) throw new NotFound('Ruta no encontrada.')
    const id = m[1]
    const op = m[2]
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

    // compartir · revocar · borrar — formularios del DUEÑO.
    const f = await readForm(req)
    requireCsrf(f, token)
    const imp = await deps.store.getImpresion(id)
    if (!imp) throw new NotFound('El reporte no existe.')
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
      if (q && !tituloDe(imp).toLowerCase().includes(q)) return false
      return true
    }

    const filaMia = (imp: Impresion): string =>
      `<tr><td><a href="/reportes/${escapeHtml(imp.id)}">${escapeHtml(tituloDe(imp))}</a>` +
      `<div class="sub">${escapeHtml(imp.piSlug)}${imp.page ? ' · ' + escapeHtml(imp.page) : ''}${imp.explicita ? '' : ' · nacido de una anotación (versión anterior)'}</div></td>` +
      `<td>${escapeHtml(fechaCorta(imp.createdAt))}</td>` +
      `<td>${notasDe.get(imp.id) ?? 0}</td>` +
      `<td class="r">` +
      `<form method="post" action="/reportes/${escapeHtml(imp.id)}/borrar" onsubmit="return confirm('¿Borrar este reporte y sus anotaciones?')">` +
      `<input type="hidden" name="_csrf" value="${token}"><button class="del">Borrar</button></form></td></tr>`

    const filaCompartida = (c: { impresion: Impresion; comparticion: { emisor: string; createdAt: string } }): string =>
      `<tr><td><a href="/reportes/${escapeHtml(c.impresion.id)}">${escapeHtml(tituloDe(c.impresion))}</a>` +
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

  // ── Vista de un reporte (T6) ───────────────────────────────────────────────────────────────
  async function vistaReporte(imp: Impresion, email: string, token: string): Promise<string> {
    const frozen = JSON.parse(imp.frozenJson) as CongeladoPi
    // Cada fila de la copia que se muestra lleva su posición en el congelado: es lo que identifica la
    // fila o la celda que se anota (ver `reporte-objetivo.ts`).
    const cuerpo = await deps.renderCongelado({ ...frozen, resolved: indexarCongelado(sinDrills(frozen.resolved)) })
    const notas = await deps.store.notasDe(imp.id)
    const { tablas } = mapaDelCongelado(frozen.resolved)
    const anotadas = filasAnotadas(notas.map((n) => ({ tipo: n.objetivoTipo, json: n.objetivoJson })))
    const comparticiones = await deps.store.comparticionesDe(imp.id)
    const esDueno = imp.owner === email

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

    const compartirForm = esDueno
      ? `<h2>Compartir</h2>` +
        `<form method="post" action="/reportes/${escapeHtml(imp.id)}/compartir" class="row">` +
        `<input type="hidden" name="_csrf" value="${token}">` +
        `<input name="receptor" placeholder="correo@dominio" aria-label="Receptor"><button class="add">Compartir</button></form>` +
        `<p class="sub">Quien lo reciba verá exactamente lo que tú viste y podrá anotarlo. Lo encontrará en «Compartidos conmigo»; la notificación por correo llega en una versión próxima.</p>` +
        `<table><thead><tr><th>Receptor</th><th>Desde</th><th>Estado</th><th></th></tr></thead><tbody>${
          comparticiones
            .map(
              (c) =>
                `<tr><td>${escapeHtml(c.receptor)}</td><td>${escapeHtml(fechaCorta(c.createdAt))}</td>` +
                `<td>${c.revocadaAt ? 'revocada ' + escapeHtml(fechaCorta(c.revocadaAt)) : 'vigente'}</td>` +
                `<td class="r">${
                  c.revocadaAt
                    ? '<span class="sub">—</span>'
                    : `<form method="post" action="/reportes/${escapeHtml(imp.id)}/revocar"><input type="hidden" name="_csrf" value="${token}"><input type="hidden" name="receptor" value="${escapeHtml(c.receptor)}"><button class="del">Revocar</button></form>`
                }</td></tr>`,
            )
            .join('') || `<tr><td colspan="4" class="sub">Sin compartir.</td></tr>`
        }</tbody></table>`
      : ''

    const banner =
      `<div class="imp-banner">Creado el ${escapeHtml(fechaCorta(imp.createdAt))} por ${escapeHtml(imp.owner)}` +
      `${imp.explicita ? '' : ' (nacido de una anotación, versión anterior)'} · solo lectura, sin drills</div>`

    // Lo que el gesto necesita saber de cada tabla: sus columnas (para la celda de una tabla estática,
    // que no rotula sus encabezados) y qué filas ya tienen anotación (para marcarlas).
    const cfgGesto = {
      csrf: token,
      url: `/reportes/${imp.id}/anotaciones`,
      tablas: tablas.map((t, k) => ({ campos: (t.columnsSpec ?? []).map((c) => ({ field: c.field, label: String(c.label ?? c.field) })), anotadas: anotadas[`t${k}`] ?? [] })),
    }
    const script =
      `<script type="application/json" id="reporte-gesto">${JSON.stringify(cfgGesto).replace(/</g, '\\u003c')}</script>` +
      `<script>${GESTO_REPORTE_SOURCE}</script>`

    const css = `<style>
.imp-banner{padding:10px 14px;margin:0 0 18px;border-radius:9px;background:var(--card);border:1px solid var(--border);font-size:12.5px;color:var(--muted)}
.imp-cuerpo{border:1px solid var(--border);border-radius:10px;padding:6px 14px;margin-bottom:22px;overflow-x:auto}
.imp-cuerpo tr[data-nkey] td,.imp-cuerpo td.vt-total,.imp-cuerpo section.kpi{cursor:pointer}
.imp-cuerpo .obj-sel{outline:2px solid var(--green,#2563eb);outline-offset:-2px}
.imp-cuerpo tr.anotada td:first-child{box-shadow:inset 3px 0 0 var(--green,#2563eb)}
#nota-objetivo{font-size:12.5px;margin:8px 0 10px;color:var(--muted)}
.nota-acciones{display:flex;flex-direction:column;gap:6px}
#nota-objetivo label{margin-right:14px;cursor:pointer}
ul.notas{list-style:none;padding:0}
ul.notas li.nota{padding:11px 14px;margin:8px 0;background:var(--card);border:1px solid var(--border);border-radius:9px}
ul.notas li.nota[data-parent]{margin-left:26px}
.notas-responder{display:flex;gap:8px;margin-top:8px}
.notas-responder textarea{flex:1;min-height:38px;background:var(--bg);color:var(--fg);border:1px solid var(--border);border-radius:7px;padding:7px 9px;font:inherit;font-size:13px}
#nota-nueva{display:flex;gap:8px;max-width:640px}
#nota-nueva textarea{flex:1;min-height:64px;background:var(--bg);color:var(--fg);border:1px solid var(--border);border-radius:7px;padding:8px 10px;font:inherit;font-size:13px}
</style>`

    return page(
      `${deps.brandTitle ?? 'Vergis'} · Reporte`,
      tituloReporte(imp),
      css +
        `<p><a href="/reportes">← Mis reportes</a></p>` +
        banner +
        `<div class="imp-cuerpo">${cuerpo}</div>` +
        `<h2>Anotaciones</h2>` +
        `<div id="nota-nueva"><textarea placeholder="Anota este reporte…" aria-label="Nueva anotación"></textarea>` +
        `<div class="nota-acciones"><button class="add" id="anotar-reporte" title="La anotación es sobre el reporte completo">Anotar el reporte completo</button>` +
        `<button class="add" id="anotar-seleccion" hidden>Anotar la selección</button></div></div>` +
        `<div id="nota-objetivo" role="status" aria-live="polite">Para anotar una fila, una celda, un total o un indicador, haz clic sobre él en el reporte.</div>` +
        `<ul class="notas">${hilo || '<li class="sub">Sin anotaciones todavía.</li>'}</ul>` +
        compartirForm +
        script,
    )
  }

  return { tryHandle }
}

// ── Helpers puros ─────────────────────────────────────────────────────────────────────────────

/** Título legible de un reporte en la lista: el del congelado, con el PI y la fecha como respaldo. */
export function tituloDe(imp: Impresion): string {
  try {
    const f = JSON.parse(imp.frozenJson) as CongeladoPi
    const base = f.title || f.piName || imp.piSlug
    return f.page ? `${base} · ${f.page}` : base
  } catch {
    return `${imp.piSlug} · ${fechaCorta(imp.createdAt)}`
  }
}

/** Título de la vista de un reporte: «Reporte de <PI> · dato del <fecha>». */
export function tituloReporte(imp: Impresion): string {
  let pi = imp.piSlug
  try {
    const f = JSON.parse(imp.frozenJson) as CongeladoPi
    pi = f.title || f.piName || imp.piSlug
  } catch {
    /* congelado ilegible: el slug basta */
  }
  const dato = imp.watermark ? fechaDia(imp.watermark) : 'sin marca de frescura'
  return `Reporte de ${pi} · dato del ${dato}`
}

function fechaDia(iso: string): string {
  return (iso ?? '').slice(0, 10)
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
