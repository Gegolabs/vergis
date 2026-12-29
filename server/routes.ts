/**
 * Router del servidor RLS — módulo del refactor createApp() (A14). `createRequestHandler(deps)` es el
 * RequestListener PURO: hace el dispatch (healthz · gate opt-in · admin · config-por-PI · gate ready ·
 * reportes y comentarios · índice per-consumidor · PI) con todas sus dependencias INYECTADAS. Los getters
 * (`isReady`/`getAdmin`/`getPiConfig`) se leen en call-time → reflejan el estado mutable del server
 * (admin/piConfig se asignan durante el bootstrap async). Testeable con req/res fakes.
 */
import type { IncomingMessage, ServerResponse, RequestListener } from 'node:http'
import type { GateHeaders, IdentityContext } from '@vergis/botler'
import { navFromUrl } from './nav'
import { fail, constantTimeEqual, headerValue } from './http-util'
import { contentDisposition, PdfUnavailableError } from './pdf'
import type { Report } from './discovery'
import type { AdminHandler } from './admin'
import { parseRenewalBearer, type RenewalResult } from '@vergis/capabilities'
import type { PiConfigHandler } from './pi-config'
import type { MirandaHandler } from './miranda'
import type { ConsolaHandler } from './consola'
import type { NotasHandler } from './notas'
import { omitirPorLets, omitirPorNodo, type StaticCollection } from './static-config'
import { resolveStatic } from './static-serve'
import { createReadStream, existsSync } from 'node:fs'
import {
  esBearerDeServicio,
  marcarPrincipal,
  mensajeRechazo,
  valoresDeAuthorization,
  cabecerasDeIdentidad,
  principalPermitePi,
  principalTieneSuperficie,
  ipDe,
  RUTA_RENOVAR,
  RUTA_CARGA_SERVICIO,
  type ServicePrincipal,
  type ServiceVerification,
  type ServiceAccessEvent,
} from './service-identity'

export interface RouteDeps {
  engine: string
  /** Secreto de gate opt-in (A10); vacío = sin chequeo. */
  gateSecret: string
  isReady: () => boolean
  getAdmin: () => AdminHandler | null
  /** CONTRATO OPERATIVO (`/contrato`, issue #139) — handler o null. Ausente ⇒ la ruta ni se intercepta
   *  (cae al slug-lookup → 404 de siempre): la superficie sin la dep es idéntica a la de antes. */
  getContract?: () => ((req: IncomingMessage, res: ServerResponse) => Promise<boolean>) | null
  /**
   * NOVEDADES (`/novedades`, issue #308) — handler o null. Ausente ⇒ la ruta ni se intercepta (cae al
   * slug-lookup → 404 de siempre): la superficie sin la dep es idéntica a la de antes de la capacidad.
   */
  getNovedades?: () => ((req: IncomingMessage, res: ServerResponse) => Promise<boolean>) | null
  getPiConfig: () => PiConfigHandler | null
  /** Handler de Miranda (cluster 077) o null si el flag `MIRANDA_ENABLED` está apagado (default).
   * null ⇒ `/miranda*` cae al 404 normal: con el flag apagado la superficie es idéntica a hoy. */
  getMiranda?: () => MirandaHandler | null
  /** Handler de la CONSOLA SQL (#306) o null con el flag `VERGIS_CONSOLA_ENABLED` apagado (default).
   *  null ⇒ `/consola*` cae al 404 normal: con el flag apagado la superficie es idéntica a hoy. */
  getConsola?: () => ConsolaHandler | null
  /** Handler de COMENTARIOS Y ANOTACIONES (reportes, anotaciones, comentarios, compartición) o null si el
   *  store no abrió: sin él, sus rutas caen al 404 normal y el resto del serving sigue intacto. */
  getNotas?: () => NotasHandler | null
  discover: () => Report[]
  /**
   * COLECCIONES ESTÁTICAS de la instancia (`VERGIS_STATIC`, CAP-195) — el arreglo VIVO, leído en
   * call-time igual que `getAdmin`/`getPiConfig`: una recarga en caliente cambia lo que se sirve sin
   * re-cablear el router.
   *
   * AUSENTE (o vacío) ⇒ ningún prefijo se intercepta y la superficie es EXACTAMENTE la de antes de la
   * capacidad. Es la propiedad que hace seguro el despliegue: una instancia que no declara estáticos
   * no puede notar que el nodo aprendió a servirlos.
   */
  getStaticCollections?: () => readonly StaticCollection[]
  /**
   * LA COLECCIÓN PROPIA DEL NODO (`VERGIS_DATADOC`, CAP-197) — el catálogo del esquema que el nodo
   * GENERA y sirve por la misma vía que las de instancia: el mismo `resolveStatic`, la misma
   * contención de ruta, la misma lista blanca de tipos, la misma autorización (la del catálogo).
   *
   * Es una dep propia y no una entrada más de `getStaticCollections` porque el directorio de salida
   * es estado del Producto bajo `VERGIS_OUT`: si lo declarara la instancia, tendría que conocer el
   * layout interno del nodo y se rompería el día que ese layout cambie, sin que el Producto pueda
   * avisar. Acá el puntero lo tiene quien lo escribe.
   *
   * Se antepone a las de instancia y su prefijo queda RESERVADO (`omitirPorNodo`) mientras la dep
   * esté presente. AUSENTE ⇒ ningún prefijo se reserva y la superficie es EXACTAMENTE la de antes de
   * la capacidad — la propiedad que hace seguro el despliegue.
   */
  getDatadocCollection?: () => { collection: StaticCollection; sinBuild: () => string } | null
  identityFor: (headers: GateHeaders) => IdentityContext
  /** Render por-consumidor de un PI (con RLS). */
  renderReport: (report: Report, headers: GateHeaders, nav: ReturnType<typeof navFromUrl>) => Promise<string>
  /**
   * «Descargar PDF» server-side (issue #65): el MISMO render por-consumidor, en modo print, pasado al
   * sidecar de conversión. AUSENTE = la feature está apagada (sin `VERGIS_PDF_SERVICE_URL`) y la ruta
   * `/<slug>/pdf` NI SIQUIERA se intercepta: cae al slug-lookup y responde el 404 de siempre. La
   * superficie sin la env es idéntica a la de antes del issue.
   */
  renderPdf?: (report: Report, headers: GateHeaders, nav: ReturnType<typeof navFromUrl>) => Promise<{ pdf: Uint8Array; filename: string }>
  /**
   * PUERTA DE SALIDA GENÉRICA (H3 · #295 · D-72): despacha un request a un Let por su proto-Botlet.
   * `rest` es la ruta RELATIVA al Let (`''` para `/<slug>`, `api/guides` para `/<slug>/api/guides`).
   * Devuelve `true` si el Let respondió; `false` si la ruta no es suya (el router responde 404).
   *
   * AUSENTE ⇒ el router se comporta como antes de H3: `/<slug>` se sirve con `renderReport` y
   * cualquier subruta responde 404. Es la superficie de siempre para un despliegue que no la inyecta.
   */
  invokeLet?: (report: Report, req: IncomingMessage, res: ServerResponse, rest: string) => Promise<boolean>
  /** PIs visibles para la identidad (ACL de artefacto si está encendida; si no, acceso a dato). */
  indexReports: (all: Report[], identity: IdentityContext) => Promise<Report[]>
  /** HTML de la página índice (título + avatar + gobierno por PI). */
  renderIndexPage: (visible: Report[], identity: IdentityContext) => Promise<string>
  /** Gate de ARTEFACTO por-PI: ¿la identidad puede abrir este PI? (la RLS de datos aplica igual). */
  canOpenPi: (report: Report, identity: IdentityContext) => Promise<boolean>
  /** Servibilidad POR PI (issue #52): motivo por el que este PI NO se sirve, o null si sirve. Un PI
   * bloqueado responde 503 con su motivo; los demás siguen sirviendo. Ausente = solo el gate global. */
  piBlocked?: (report: Report) => string | null
  /** Conteo para /healthz (sin slugs ni mensajes — healthz corre sin gate y se mantiene reducido).
   * null = el motor no distingue servibilidad por PI (clickhouse). */
  healthSummary?: () => { total: number; serving: number } | null
  /**
   * Cuántos stores embebidos quedaron DEGRADADOS por el guard de escritura concurrente (#299). Esa
   * condición es **terminal**: el nodo sigue sirviendo lecturas pero toda escritura falla hasta que
   * se lo reinicie. Antes no salía en `/healthz` —el nodo decía `serving` y `ok:true` mientras
   * devolvía 500 en cada `POST`—, así que ni el conmutador de anillos ni un balanceador lo sacaban.
   *
   * AUSENTE ⇒ 0: un despliegue que no la inyecta ve exactamente el healthz de antes.
   */
  degradedStores?: () => number
  /**
   * PLANO DE CONTROL del nodo. Un nodo sin control **sirve lecturas** y no escribe nada: sus lazos de
   * fondo están desarmados y sus mutaciones se rechazan con 409 nombrando al activo.
   *
   * AUSENTE ⇒ el nodo siempre controla, que es la superficie de antes de que el plano existiera: fase
   * `serving` y mutaciones aceptadas. Así un despliegue de un solo nodo y todo test previo se comportan
   * exactamente igual.
   */
  control?: {
    hasControl: () => boolean
    /** Quién es el activo, para el mensaje del 409 (titular observado + época). */
    activeHolder: () => string
  }
  /**
   * IDENTIDADES DE SERVICIO (diseño 022 §3.2): verificación del token `Bearer vgs_…` y registro de lo
   * que cada una leyó. AUSENTE (capacidad apagada, `VERGIS_SERVICE_IDENTITIES` sin definir) ⇒ toda
   * request que calce con el patrón del borde responde 401 igual: el borde ya la sacó de delante del
   * proxy, y servirla por el camino de siempre sería servir a quien no pasó por ningún login.
   */
  service?: {
    verify: (authorization: string) => ServiceVerification
    record: (e: ServiceAccessEvent) => void
    /**
     * Renovación con credencial (`POST /servicio/renovar`, carga por correo P1). AUSENTE ⇒ la ruta
     * responde 401 «apagada» a toda credencial: sin renovador, un canal de escritura vive lo que dure
     * su token.
     */
    renovar?: (authorization: string) => Promise<RenewalResult>
  }
  /** G3 (diseño 022 §6.3): observa las requests SIN token de servicio. Ausente ⇒ no se cuenta nada. */
  agentHeaderWatch?: (req: IncomingMessage) => void
}

/** Métodos que no mutan: los únicos que un nodo sin control puede atender en superficie de gestión. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Métodos que una identidad de servicio en modo `lectura` puede usar (§3.2 «Autorización»). */
const LECTURA = new Set(['GET', 'HEAD'])

/** Respuesta JSON de las rutas de un canal de escritura (las consume una máquina, no un navegador). */
function json(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra })
  res.end(JSON.stringify(body))
}

/** 401 del camino de servicio. Propio y no `fail`: lleva `www-authenticate` y nunca hace eco de nada. */
function rechazarServicio(res: ServerResponse, msg: string): void {
  res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'www-authenticate': 'Bearer realm="vergis-servicio"' })
  res.end(msg + '\n')
}

/**
 * Mide lo que la request devolvió (status, bytes, ms) y lo registra al cerrarse. Envuelve `write`/`end`
 * para contar los bytes del CUERPO; `close` dispara siempre, también si el cliente cortó (entonces
 * `completa: false`).
 */
function instrumentarAcceso(req: IncomingMessage, res: ServerResponse, p: ServicePrincipal, record: (e: ServiceAccessEvent) => void, url: string): void {
  const t0 = Date.now()
  let bytes = 0
  const contar = (chunk: unknown, encoding?: unknown): void => {
    if (chunk == null || typeof chunk === 'function') return
    if (typeof chunk === 'string') bytes += Buffer.byteLength(chunk, typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8')
    else if (chunk instanceof Uint8Array) bytes += chunk.byteLength
  }
  const write = res.write.bind(res) as (...a: unknown[]) => boolean
  const end = res.end.bind(res) as (...a: unknown[]) => ServerResponse
  ;(res as unknown as { write: (...a: unknown[]) => boolean }).write = (...a: unknown[]) => {
    contar(a[0], a[1])
    return write(...a)
  }
  ;(res as unknown as { end: (...a: unknown[]) => ServerResponse }).end = (...a: unknown[]) => {
    contar(a[0], a[1])
    return end(...a)
  }
  res.once('close', () => {
    record({
      type: 'acceso-servicio',
      id: p.id,
      tokenId: p.tokenId,
      ...(p.tarea ? { tarea: p.tarea } : {}),
      method: (req.method ?? 'GET').toUpperCase(),
      path: url,
      status: res.statusCode,
      bytes,
      ms: Date.now() - t0,
      ip: ipDe(req),
      completa: res.writableFinished,
    })
  })
}

export function createRequestHandler(deps: RouteDeps): RequestListener {
  /** ¿Este nodo tiene el plano de control? Sin la dep, sí — la superficie de un nodo suelto no cambia. */
  const hasControl = (): boolean => deps.control?.hasControl() ?? true
  /**
   * Gate de MUTACIÓN de las superficies de gestión (administración, config por-PI, notas, Miranda,
   * intake). Un nodo en standby no escribe: aceptar la mutación sería volcar su snapshot rancio encima
   * de lo que el activo lleva escrito. El 409 **nombra al activo** para que quien lo recibe sepa dónde
   * sí se puede escribir, en vez de leer «conflicto» y no saber con qué.
   */
  const mutacionSinControl = (req: IncomingMessage, res: ServerResponse): boolean => {
    if (SAFE_METHODS.has((req.method ?? 'GET').toUpperCase()) || hasControl()) return false
    fail(
      res,
      409,
      `Este nodo está en espera (standby): no tiene el plano de control y por eso no escribe. ` +
        `El nodo activo es ${deps.control?.activeHolder() ?? 'otro nodo'}. Reintenta contra el activo.`,
    )
    return true
  }
  /** `proto` del Let que responde a este slug, o `undefined` si el slug no existe. Las ramas
   *  MIRA-ESPECÍFICAS del router (`/pdf`, `/config`, notas por PI) se guardan con esto: para un Let
   *  de otra familia esas rutas NO se interceptan y caen a `invokeLet`, que es quien sabe si son
   *  suyas. Con el catálogo vacío (arranque) devuelve `undefined` y nada se guarda — la superficie
   *  de antes de H3. */
  const protoDe = (slug: string): string | undefined => deps.discover().find((r) => r.slug === slug.toLowerCase())?.proto
  const esDeOtraFamilia = (slug: string): boolean => {
    const p = protoDe(slug)
    return p !== undefined && p !== 'mira'
  }
  return (req, res) => {
    const url = (req.url ?? '/').split('?')[0]
    // IDENTIDAD DE SERVICIO — AL PRINCIPIO DEL DESPACHO, ANTES DE TODA RUTA (diseño 022 §3.2, punto 4).
    // El borde desvía al camino de servicio toda request cuyo `Authorization` calce con
    // `^Bearer\s+vgs_`, y ese camino NO pasa por el proxy. Hay rutas que se sirven sin resolver
    // identidad —`/healthz`, `/novedades`, el contenido estático, el Datadoc— porque su autorización
    // es «el proxy está delante»: si el token se verificara solo donde se resuelve la identidad, esas
    // rutas quedarían abiertas a cualquiera que mande `Bearer vgs_basura`. Por eso acá, con el mismo
    // patrón que el borde (ni más ni menos), esté o no `VERGIS_GATE_SECRET`.
    //
    // Se decide con TODOS los valores de `Authorization` que llegaron (`rawHeaders`), no con el que
    // Node deja en `req.headers` (el primero): el borde desvía si CUALQUIERA calza. Más de un valor es
    // 401 siempre, calce o no alguno: con dos, el borde y el nodo pueden estar leyendo cabeceras
    // distintas, y ninguna request legítima —ni la del proxy ni la de un agente— trae dos.
    let svc: ServicePrincipal | null = null
    const auths = valoresDeAuthorization(req)
    if (auths.length > 1) {
      deps.service?.record({
        type: 'rechazo-servicio',
        motivo: 'ambigua',
        method: (req.method ?? 'GET').toUpperCase(),
        path: url,
        ip: ipDe(req),
        cabeceras: cabecerasDeIdentidad(req.headers),
      })
      return rechazarServicio(res, mensajeRechazo('ambigua'))
    }
    const auth = auths[0]
    if (esBearerDeServicio(auth)) {
      const method = (req.method ?? 'GET').toUpperCase()
      // RENOVACIÓN (carga por correo, P1 · J-6): la ÚNICA ruta donde vale una credencial de renovación
      // (`vgs_<instancia>_r<id>_<secreto>`). Va antes de verificar el token porque lo que llega no es un
      // token: `verify` la rechazaría como malformada, y en cualquier otra ruta eso es lo correcto.
      if (url === RUTA_RENOVAR) {
        const rechazo = (motivo: string, renovacionId?: string): void => {
          deps.service?.record({ type: 'rechazo-servicio', motivo, ...(renovacionId ? { tokenId: renovacionId } : {}), method, path: url, ip: ipDe(req), cabeceras: cabecerasDeIdentidad(req.headers) })
          json(res, 401, { error: 'credencial-rechazada', motivo }, { 'www-authenticate': 'Bearer realm="vergis-servicio"' })
        }
        req.resume()
        if (method !== 'POST') return json(res, 405, { error: 'metodo', detalle: `${RUTA_RENOVAR} solo admite POST.` }, { allow: 'POST' })
        if (!deps.service?.renovar) return rechazo('apagada')
        // La forma se mira ANTES del standby: un 409 a cualquier `Bearer vgs_basura` diría a quien prueba
        // que el nodo está en espera. Y el 409 no nombra al activo: quien lo recibe todavía no probó nada.
        if (!parseRenewalBearer(auth)) return rechazo('malformada')
        // Renovar ESCRIBE el store: un nodo en espera no lo hace (el canal reintenta contra el activo).
        if (!hasControl()) return json(res, 409, { error: 'standby', detalle: 'Este nodo está en espera: no renueva. Reintenta.' })
        const renovar = deps.service.renovar
        renovar(auth)
          .then((r) => {
            if (!r.ok) return rechazo(r.motivo, r.renovacionId)
            const t = r.token
            deps.service?.record({ type: 'renovacion-servicio', id: r.identityId, tokenId: t.tokenId, renovacionUsada: r.renovacionUsada, renovacionNueva: t.renovacion?.renovacionId ?? '', method, path: url, ip: ipDe(req), status: 200 })
            json(res, 200, {
              identidad: r.identityId,
              token: t.token,
              token_id: t.tokenId,
              vence: t.vence,
              renovacion: t.renovacion?.credencial,
              renovacion_id: t.renovacion?.renovacionId,
              renovacion_vence: t.renovacion?.vence,
            })
          })
          .catch((e) => json(res, 500, { error: 'interno', detalle: errMsg(e) }))
        return
      }
      const v: ServiceVerification = deps.service ? deps.service.verify(auth) : { ok: false, motivo: 'apagada' }
      if (!v.ok) {
        deps.service?.record({
          type: 'rechazo-servicio',
          motivo: v.motivo,
          ...(v.tokenId ? { tokenId: v.tokenId } : {}),
          method,
          path: url,
          ip: ipDe(req),
          cabeceras: cabecerasDeIdentidad(req.headers),
        })
        return rechazarServicio(res, mensajeRechazo(v.motivo))
      }
      svc = v.principal
      marcarPrincipal(req, svc)
      // Una identidad de ESCRITURA es un canal de carga (carga por correo, P1 · J-3): pasa SOLO por
      // `POST /cargar/servicio` (la renovación ya se atendió arriba). Toda otra ruta, GET o POST, da 403
      // ACÁ, en el despacho, antes de que ningún handler la vea.
      if (svc.modo === 'escritura') {
        if (url !== RUTA_CARGA_SERVICIO || method !== 'POST') {
          deps.service?.record({ type: 'rechazo-servicio', motivo: 'fuera-del-canal', tokenId: svc.tokenId, id: svc.id, method, path: url, ip: ipDe(req), cabeceras: [] })
          return fail(res, 403, `La identidad ${svc.id} es un canal de escritura: solo puede POST ${RUTA_CARGA_SERVICIO} y POST ${RUTA_RENOVAR}.`)
        }
        if (deps.service) instrumentarAcceso(req, res, svc, deps.service.record, url)
        if (!hasControl()) {
          req.resume()
          return json(res, 409, { estado: 'rechazado', error: 'standby', detalle: `Este nodo está en espera: no escribe. El nodo activo es ${deps.control?.activeHolder() ?? 'otro nodo'}.`, archivos: [] })
        }
        const admin = deps.getAdmin()
        if (!admin?.cargarServicio) {
          req.resume()
          return json(res, 503, { estado: 'rechazado', error: 'carga-deshabilitada', detalle: 'La carga de archivos no está habilitada en este nodo.', archivos: [] })
        }
        const principal = svc
        admin.cargarServicio(req, res, principal).catch((e) => json(res, 500, { estado: 'rechazado', error: 'interno', detalle: errMsg(e), archivos: [] }))
        return
      }
      // Una identidad de LECTURA no muta: 403 ANTES de que ningún handler vea la request.
      if (!LECTURA.has(method)) {
        deps.service?.record({ type: 'rechazo-servicio', motivo: 'escritura', tokenId: svc.tokenId, id: svc.id, method, path: url, ip: ipDe(req), cabeceras: [] })
        return fail(res, 403, `La identidad ${svc.id} es de solo lectura: ${method} no está permitido.`)
      }
      if (deps.service) instrumentarAcceso(req, res, svc, deps.service.record, url)
    } else {
      deps.agentHeaderWatch?.(req)
    }
    /** 403 de alcance de una identidad de servicio: distinto del 401 de credencial (CA-3). */
    const fueraDeAlcance = (que: string): void =>
      fail(res, 403, `La identidad ${svc?.id ?? ''} no tiene ${que} en su alcance.`)
    /** Superficies de GESTIÓN: ninguna identidad de servicio entra (§3.2 «Autorización»). */
    const gestionVedada = (): boolean => {
      if (!svc) return false
      fail(res, 403, `La identidad ${svc.id} es de servicio: las superficies de gestión no están a su alcance.`)
      return true
    }
    if (url === '/healthz') {
      if (svc && !principalTieneSuperficie(svc, 'healthz')) return fueraDeAlcance('la superficie healthz')
      // Distingue ARRANCANDO (nada evaluado aún → 503) de N-de-M DEGRADADOS (el proceso está sano y
      // sirve el resto → 200, ok:false) de EN ESPERA (standby: sano, sirve lecturas, no controla).
      // Solo CONTEOS: healthz corre sin gate y se mantiene reducido (sin slugs ni mensajes de error).
      //
      // `standby` es HTTP 200 y NO relaja `serving`: el predicado del conmutador y del poller de cortes
      // es `HTTP 200 ∧ phase=serving ∧ lets.serving=N`, y un standby **no debe** satisfacerlo — rutear
      // tráfico de escritura a un nodo que responde 409 sería peor que no rutear nada. Precedencia:
      // `starting` (nada evaluado) → `standby` (no controla) → `degraded` → `serving`. Un standby con
      // Lets degradados sigue delatando su degradación en `ok:false` y en los conteos de `lets`.
      const ready = deps.isReady()
      const lets = deps.healthSummary?.() ?? null
      const degraded = lets ? lets.total - lets.serving : 0
      // Un store degradado degrada el NODO (#299): sirve lecturas, pero no escribe ninguna y no se
      // recupera solo. Entra en `phase` y en `ok` por el mismo eje que los Lets degradados, y se
      // publica como CONTEO —`stores.degraded`— solo cuando lo hay: con cero, el JSON es el de antes.
      const stores = deps.degradedStores?.() ?? 0
      const roto = degraded > 0 || stores > 0
      const phase = !ready ? 'starting' : !hasControl() ? 'standby' : roto ? 'degraded' : 'serving'
      res.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          ok: ready && !roto,
          engine: deps.engine,
          phase,
          ...(lets ? { lets } : {}),
          ...(stores > 0 ? { stores: { degraded: stores } } : {}),
        }),
      )
      return
    }
    // A10 · gate opt-in: sin el token del proxy no se sirve nada (salvo el healthz de arriba).
    // Comparación en tiempo constante (D6 del diseño 004/10): `!==` corta en el primer byte
    // distinto y filtra por temporización cuántos caracteres del token acertó quien prueba.
    // El CSRF de `ui.ts` ya usaba `constantTimeEqual`; este gate era la asimetría que quedaba.
    // `?? ''` porque el header puede venir ausente o repetido (array): ambos casos son «no acertó».
    //
    // Un token de servicio VÁLIDO es la otra vía del gate (diseño 022 §3.2 «Gate A10»): las dos son un
    // secreto que el cliente no puede adivinar, y así el camino del agente no necesita conocer el del
    // proxy. Uno inválido nunca llega acá (401 arriba).
    if (deps.gateSecret && !svc && !constantTimeEqual(headerValue(req.headers['x-gate-token']), deps.gateSecret)) {
      return fail(res, 403, 'Acceso denegado: falta el token del gate (el request no pasó por el proxy).')
    }
    // CONTRATO OPERATIVO (`/contrato`, issue #139) — gateado por rol DENTRO del handler. Va DESPUÉS
    // del token del gate y ANTES del gate `ready`: el contrato debe poder responder aunque el motor no
    // haya verificado — «¿por qué no arranca?» es justo la pregunta que se le hace a un nodo no-listo.
    const contract = deps.getContract?.() ?? null
    if (contract && url === '/contrato') {
      if (svc && !principalTieneSuperficie(svc, 'contrato')) return fueraDeAlcance('la superficie contrato')
      contract(req, res).catch((e) => fail(res, 500, `Error en el contrato operativo: ${errMsg(e)}`))
      return
    }
    // NOVEDADES (`/novedades`, issue #308) — el CHANGELOG embarcado en la imagen, como página. Va
    // junto al contrato y ANTES del gate `ready`: no sirve dato gobernado, y «¿qué versión es ésta y
    // qué trae?» es justo la pregunta que se le hace a un nodo que todavía no terminó de arrancar.
    // Su autorización es la del resto del nodo (el token del gate, ya verificado arriba): no hay rol
    // nuevo — el changelog de la imagen que uno usa no es superficie de administración.
    const novedades = deps.getNovedades?.() ?? null
    if (novedades && url === '/novedades') {
      if (svc && !principalTieneSuperficie(svc, 'novedades')) return fueraDeAlcance('la superficie novedades')
      novedades(req, res).catch((e) => fail(res, 500, `Error en las novedades: ${errMsg(e)}`))
      return
    }
    // ADMINISTRACIÓN — gateada por rol DENTRO del handler. Va antes del gate `ready` (no sirve dato gobernado).
    const admin = deps.getAdmin()
    // #269·P2 · la puerta `/cargar` es superficie de gestión (sube archivos) con el MISMO gate de rol
    // que la administración; la atiende el mismo handler.
    if (admin && (url === '/admin' || url.startsWith('/admin/') || url === '/cargar' || url.startsWith('/cargar/'))) {
      if (gestionVedada()) return
      // La administración es la superficie de escritura gobernada (incluida la ingesta de archivos):
      // sin control, su mutación se rechaza ANTES de que el handler toque el store.
      if (mutacionSinControl(req, res)) return
      admin.tryHandle(req, res).catch((e) => fail(res, 500, `Error en Administración: ${errMsg(e)}`))
      return
    }
    // Configuración por-PI — gateada por rol de PI dentro del handler.
    const piConfig = deps.getPiConfig()
    const configMatch = url.match(/^\/([^/]+)\/config(?:\/|$)/)
    if (piConfig && configMatch && !esDeOtraFamilia(configMatch[1])) {
      if (gestionVedada()) return
      if (mutacionSinControl(req, res)) return
      piConfig
        .tryHandle(req, res)
        .then((handled) => {
          if (!handled) fail(res, 404, 'Ruta no encontrada')
        })
        .catch((e) => fail(res, 500, `Error en configuración del PI: ${errMsg(e)}`))
      return
    }
    // MIRANDA (cluster 077) — gateada por scope DENTRO del handler. Va antes del gate `ready` (es una
    // superficie de gestión; la preview de un draft sí sirve dato gobernado, pero por serve-rls). Con el
    // flag apagado `getMiranda` es undefined/null → `/miranda*` cae al slug-lookup normal → 404 de hoy.
    const miranda = deps.getMiranda?.() ?? null
    if (miranda && (url === '/miranda' || url.startsWith('/miranda/'))) {
      if (gestionVedada()) return
      if (mutacionSinControl(req, res)) return
      miranda
        .tryHandle(req, res)
        .then((handled) => {
          if (!handled) fail(res, 404, 'Ruta no encontrada')
        })
        .catch((e) => fail(res, 500, `Error en Miranda: ${errMsg(e)}`))
      return
    }
    // CONSOLA SQL (#306) — gateada por scope DENTRO del handler, junto a Miranda y por la misma razón:
    // es superficie de gestión, y va antes del gate `ready` porque su 503 por Conector no verificado
    // es justo lo que hay que poder leer cuando el nodo todavía no terminó de verificar. Con el flag
    // apagado `getConsola` es null → `/consola*` cae al slug-lookup → 404 de siempre.
    const consola = deps.getConsola?.() ?? null
    if (consola && (url === '/consola' || url.startsWith('/consola/'))) {
      if (gestionVedada()) return
      // Ejecutar ESCRIBE el log de auditoría en el volumen compartido: dos nodos escribiendo
      // `consola-audit.log` es W-01. Un nodo en standby no ejecuta.
      if (mutacionSinControl(req, res)) return
      consola
        .tryHandle(req, res)
        .then((handled) => {
          if (!handled) fail(res, 404, 'Ruta no encontrada')
        })
        .catch((e) => fail(res, 500, `Error en la Consola SQL: ${errMsg(e)}`))
      return
    }
    // REPORTES — `/reportes*` (y `/impresiones*`, que redirige 301). No va tras el gate `ready`:
    // `/reportes` no sirve dato gobernado — sirve dato YA congelado bajo la RLS de quien creó el
    // reporte. Las rutas por-PI (`/<slug>/{reporte,notas,comentarios}`) van más abajo.
    const notas = deps.getNotas?.() ?? null
    const esReportes = url === '/reportes' || url.startsWith('/reportes/') || url === '/impresiones' || url.startsWith('/impresiones/')
    if (notas && esReportes) {
      if (gestionVedada()) return
      if (mutacionSinControl(req, res)) return
      notas
        .tryHandle(req, res)
        .then((handled) => {
          if (!handled) fail(res, 404, 'Ruta no encontrada')
        })
        .catch((e) => fail(res, 500, `Error en reportes y comentarios: ${errMsg(e)}`))
      return
    }
    // Gate GLOBAL solo para el ARRANQUE EN FRÍO (nada evaluado aún). Después, la servibilidad es
    // por-PI (`piBlocked`): un PI degradado responde 503 con motivo y los demás siguen (issue #52).
    if (!deps.isReady()) return fail(res, 503, 'Inicializando…')
    const all = deps.discover()
    const blockedReason = (report: Report): string | null => deps.piBlocked?.(report) ?? null
    // CONTENIDO ESTÁTICO DE LA INSTANCIA (`VERGIS_STATIC`, CAP-195) — despacho por prefijo, con la
    // MISMA autorización que el catálogo: lo que el gate dejó entrar arriba ve el contenido, que es
    // exactamente lo que daba el `forward_auth` del borde que esta capacidad retira.
    //
    // Va DESPUÉS de `/healthz`, `/contrato`, `/admin`, la config por-PI y las notas —una colección no
    // puede taparlas, y el parser además rechaza esos prefijos al cargar—, y ANTES del despacho por
    // slug de Let. Y va DESPUÉS del gate `ready`, deliberadamente: el desempate con un Let se decide
    // contra el catálogo VIVO (`all`), y durante el arranque en frío el catálogo está vacío, así que
    // despachar antes le daría la ruta a la colección justo en la ventana en que el Let todavía no se
    // descubrió. Un `503 Inicializando…` es la respuesta honesta de esa ventana.
    const datadoc = deps.getDatadocCollection?.() ?? null
    const estaticas = deps.getStaticCollections?.() ?? []
    if (estaticas.length || datadoc) {
      // GANA EL LET, siempre: el dato gobernado manda. Misma función que usan el contrato del nodo y
      // el aviso de arranque — la regla de desempate vive en un solo lugar (`omitirPorLets`).
      const deInstancia = omitirPorLets(estaticas, new Set(all.map((r) => r.slug))).collections
      // …y el prefijo que el nodo sirve por sí mismo se le reserva: una colección de instancia con ese
      // nombre taparía el catálogo que el nodo produce con algo que nadie coordinó.
      const propias = datadoc ? [datadoc.collection] : []
      const reservados = new Set(propias.map((c) => c.path))
      const servibles = [...propias, ...omitirPorNodo(deInstancia, reservados).collections]
      const hit = resolveStatic(servibles, url, req.method ?? 'GET')
      if (hit) {
        // Una identidad de servicio lee una colección solo si la declara (`estatico:<prefijo>`): el
        // contenido estático no tiene RLS, así que su único alcance es éste (§3.2, punto 4).
        // El prefijo se toma de la URL y no de `hit.collection`: un 404/405 de la colección tampoco se
        // le contesta a quien no la tiene en su alcance (diría qué existe).
        const prefijo = url.replace(/^\/+/, '').split('/')[0].toLowerCase()
        if (svc && !principalTieneSuperficie(svc, `estatico:${prefijo}`)) return fueraDeAlcance(`la colección estática '${prefijo}'`)
        // Sin un solo build, `current` no existe y `resolveStatic` responde 404. Un 404 pelado en la
        // ÚNICA URL que el menú de la instancia enlaza le diría al usuario «esto no existe» cuando lo
        // cierto es «esto todavía no se generó» — dos cosas distintas, con remediaciones distintas.
        if (hit.status === 404 && datadoc && !existsSync(datadoc.collection.dir)) {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' })
          if ((req.method ?? 'GET').toUpperCase() === 'HEAD') return void res.end()
          return void res.end(datadoc.sinBuild())
        }
        if (hit.status !== 200) return fail(res, hit.status, hit.error)
        res.writeHead(200, hit.headers)
        if ((req.method ?? 'GET').toUpperCase() === 'HEAD') return void res.end()
        // Se lee del disco POR REQUEST (sin caché en memoria): actualizar el contenido es copiar el
        // archivo, y ésa es la propiedad que la capacidad busca. El stream evita cargar en memoria un
        // PDF o una fuente enteros; su error se traga al log porque las cabeceras ya salieron.
        const stream = createReadStream(hit.file)
        stream.on('error', (e) => {
          console.error(`[vergis-rls] estático '${hit.collection.path}' (${hit.file}): ${errMsg(e)}`)
          res.destroy()
        })
        return void stream.pipe(res)
      }
    }
    // Rutas ATADAS A UN PI (crear reporte, hilo del PI, el 410 de la anotación retirada): necesitan el
    // PI descubierto (por eso van tras el gate `ready`).
    // `/<slug>/imprimir` (el nombre de 0.51–0.53) se retiró en 0.54.0: ya no es de esta familia.
    const notasPiMatch = url.match(/^\/([^/]+)\/(?:reporte|notas|comentarios(?:\/[^/]+\/(?:editar|borrar))?)$/)
    if (notas && notasPiMatch && !esDeOtraFamilia(notasPiMatch[1])) {
      if (gestionVedada()) return
      if (mutacionSinControl(req, res)) return
      notas
        .tryHandle(req, res)
        .then((handled) => {
          if (!handled) fail(res, 404, 'Ruta no encontrada')
        })
        .catch((e) => fail(res, 500, `Error en reportes y comentarios: ${errMsg(e)}`))
      return
    }
    const identity = deps.identityFor(req.headers as GateHeaders)
    /** Gate de artefacto + el alcance por PI de una identidad de servicio (`pis`). */
    const puedeAbrir = (r: Report, ident: IdentityContext): Promise<boolean> =>
      svc && !principalPermitePi(svc, r.code) ? Promise.resolve(false) : deps.canOpenPi(r, ident)
    const sendHtml = (html: string): void => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(html)
    }
    // Índice PER-CONSUMIDOR.
    if (url === '/' || url === '') {
      deps
        .indexReports(all, identity)
        .then((v) => (svc ? v.filter((r) => principalPermitePi(svc!, r.code)) : v))
        .then(async (visible) => {
          // CAP-238 · `/?catalogo` es el catálogo DE VERDAD aunque haya un solo PI visible: es el destino
          // de la marca de la plataforma, y un clic en el logo que devuelve al mismo PI sería un no-op.
          const pideCatalogo = new URLSearchParams((req.url ?? '').split('?')[1] ?? '').has('catalogo')
          if (visible.length === 1 && !pideCatalogo) {
            // Un solo visible: se sirve EN LA RAÍZ, como siempre… mientras sea Mira. Un Let de otra
            // familia emite su propio HTML con enlaces relativos a `/<slug>` (imágenes, API, reportes):
            // servirlo en `/` le rompería cada URL que emite. Por eso redirige en vez de renderizar.
            if (visible[0].proto !== 'mira') {
              res.writeHead(302, { location: `/${visible[0].slug}`, 'cache-control': 'no-store' })
              res.end()
              return
            }
            return deps.renderReport(visible[0], req.headers as GateHeaders, navFromUrl(req.url ?? '/')).then(sendHtml)
          }
          sendHtml(await deps.renderIndexPage(visible, identity))
        })
        .catch((e) => fail(res, 500, errMsg(e)))
      return
    }
    // DESCARGA PDF (#65 · D7) — `/<slug>/pdf` con EXACTAMENTE los gates de la página del PI: mismo
    // token de gate (arriba), mismo `ready`, mismo `piBlocked`, mismo `canOpenPi`, misma identidad al
    // render. Sin `renderPdf` inyectado el match NO intercepta (la URL sigue al slug-lookup → 404).
    // Sin CSRF: es un GET de descarga, no muta estado.
    const pdfMatch = url.match(/^\/([^/]+)\/pdf$/)
    const pdfReport = pdfMatch ? all.find((r) => r.slug === pdfMatch[1].toLowerCase()) : undefined
    // Un Let de otra familia con una ruta `/pdf` propia NO se intercepta acá: cae a `invokeLet`.
    if (pdfMatch && deps.renderPdf && (pdfReport === undefined || pdfReport.proto === 'mira')) {
      const renderPdf = deps.renderPdf
      if (!pdfReport) return fail(res, 404, `Producto de Información no encontrado. <a href="/">Ver disponibles</a>`)
      const pdfBlocked = blockedReason(pdfReport)
      if (pdfBlocked) return fail(res, 503, `Producto de Información no disponible: ${pdfBlocked}`)
      puedeAbrir(pdfReport, identity)
        .then(async (allowed) => {
          if (!allowed) return fail(res, 403, `No tienes acceso a este Producto de Información. <a href="/">Ver disponibles</a>`)
          const { pdf, filename } = await renderPdf(pdfReport, req.headers as GateHeaders, navFromUrl(req.url ?? '/'))
          res.writeHead(200, {
            'content-type': 'application/pdf',
            'content-disposition': contentDisposition(filename),
            'cache-control': 'no-store',
          })
          res.end(Buffer.from(pdf))
        })
        .catch((e) => {
          // El detalle técnico (URL interna del sidecar, status, causa) va al LOG, nunca al cuerpo.
          if (e instanceof PdfUnavailableError) {
            console.error(`[vergis-rls] PDF no disponible (${pdfReport.slug}): ${e.detail}`)
            return fail(
              res,
              503,
              'La generación de PDF no está disponible en este momento (el servicio de conversión no respondió). Intenta de nuevo o usa Imprimir.',
            )
          }
          fail(res, 500, `Error al generar el PDF: ${errMsg(e)}`)
        })
      return
    }
    // DESPACHO POR LET (H3 · #295). El primer segmento es el slug; el RESTO es del Let. El router
    // aplica los mismos gates de siempre (existencia · `piBlocked` · `canOpenPi`) y recién entonces
    // entrega la invocación: qué rutas existen, cuáles escriben y quién puede verlas es del dominio.
    const sinBarra = url.replace(/^\//, '')
    const corte = sinBarra.indexOf('/')
    const slug = (corte === -1 ? sinBarra : sinBarra.slice(0, corte)).toLowerCase()
    const rest = corte === -1 ? '' : sinBarra.slice(corte + 1).replace(/\/$/, '')
    const report = all.find((r) => r.slug === slug)
    if (!report) return fail(res, 404, `Producto de Información no encontrado. <a href="/">Ver disponibles</a>`)
    const blocked = blockedReason(report)
    if (blocked) return fail(res, 503, `Producto de Información no disponible: ${blocked}`)
    // Gate de ARTEFACTO (si ACL encendida). La RLS de datos aplica igual al render.
    puedeAbrir(report, identity)
      .then(async (allowed) => {
        if (!allowed) return fail(res, 403, `No tienes acceso a este Producto de Información. <a href="/">Ver disponibles</a>`)
        if (deps.invokeLet) {
          const atendido = await deps.invokeLet(report, req, res, rest)
          if (!atendido) fail(res, 404, `Ruta no encontrada`)
          return
        }
        // Sin la dep: la superficie de antes de H3 — la raíz del Let se renderiza, el resto es 404.
        if (rest !== '') return fail(res, 404, `Ruta no encontrada`)
        return deps.renderReport(report, req.headers as GateHeaders, navFromUrl(req.url ?? '/')).then(sendHtml)
      })
      .catch((e) => fail(res, 500, `Error al render por-consumidor: ${errMsg(e)}`))
  }
}
