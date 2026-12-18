import {
  VergisError,
  type Botlet,
  type BotletHost,
  type IdentityContext,
  type InvocationContext,
} from '@vergis/botler'
import { composePiece, type DatasetResult, type ResolvedNode } from './compose'
import { expectString, expectRows } from './contract'
import type { CtxValues, PagesNav, ControlResolved } from './mira-types'
import { applyCtx, stripCtrlSource, resolveControlValue, resolveControlValues, buildControlOptions, labelForValue, markedDefaults } from './controls'
import { resolveActiveView, normalizeCtx, watermarkDatasetOf, isMultiControl, asSingle, resolveContextSeals, parseBackChain, originQuery } from './views'
import { contextKeys } from './dsl/validate'
import { applyFlt, filterCarry, filterColumn, normalizeFlt, resolveFilters, stripFilterSource, type FilterResolved } from './filters'
import { parseSpec } from './dsl/parse'
import { anchorObsoleto, collectDataRefs, collectDatasetKeys, validateSpec, type MiraControl, type MiraDataset, type MiraPage, type MiraSpec } from './dsl/validate'
import { checkFreshness, type FreshnessVerdict } from './freshness'
import { resolveTheme } from './theme-config'

export interface MiraOptions {
  schema: object
  /**
   * Tope de filas que `interactions.filters` puede MATERIALIZAR en el HTML (la suma de todos los
   * datasets embebidos para el filtrado client-side). Superado, el render sale SIN facetas de
   * dashboard (la tabla sigue interactiva por su propio runtime) y se loguea el tamaño — mejor un
   * dashboard sin facetas que un HTML de decenas de MB. Lo inyecta el llamador (Mira no lee env;
   * el server lo toma de VERGIS_INTERACTIVE_MAX_ROWS). Default 5000.
   */
  interactiveMaxRows?: number
}

/** Default del tope de materialización client-side (ver MiraOptions.interactiveMaxRows). */
export const DEFAULT_INTERACTIVE_MAX_ROWS = 5000

/** Corte as-of derivado de la INGESTA que la plataforma inyecta por params (issue #108). */
export interface PiAsOfParam {
  cutoff: string | null
  detail: { domainId: string | null; label: string; lastSuccessAt: string }[]
}

/** El corte as-of que el header muestra, ya resuelto (mismo shape que `DashboardMeta.asOf`). */
export interface PiAsOfMeta {
  cutoff: string | null
  source: 'watermark' | 'ingesta' | 'none'
  detail?: { domainId: string | null; label: string; lastSuccessAt: string }[]
}

/**
 * PRECEDENCIA DEL CORTE AS-OF (issue #108 · D1), regla de plataforma y no knob del spec:
 *
 *  1. la **marca de agua del dato** si el spec la declara y resuelve — es el as-of más fiel (la fecha
 *     del CONTENIDO, no la de la corrida) y es la misma fecha que ya nombra el banner de staleness;
 *  2. la **ingesta** que derivó la plataforma — corte garantizado, sin cooperación del spec;
 *  3. nada: `none`, que el header pinta como «corte no disponible» (fail-visible, jamás la hora del render).
 */
export function asOfFor(freshness: FreshnessVerdict, param?: PiAsOfParam): PiAsOfMeta {
  if (freshness.watermarkRaw != null) return { cutoff: freshness.watermarkRaw, source: 'watermark' }
  if (param?.cutoff != null) return { cutoff: param.cutoff, source: 'ingesta', detail: param.detail }
  return { cutoff: null, source: 'none' }
}

export interface MiraOutput {
  id: string
  html: string
  /** Artefactos producidos: los publicados por un canal llevan `path`; los generados en memoria
   *  (p.ej. el CSV de `delivery.render`) llevan `content`. */
  artifacts: { format: string; path?: string; content?: string }[]
  /** El ÁRBOL RESUELTO que produjo el HTML — lo que una impresión congela (vergis#84 · D1). Mira lo
   *  expone; congelarlo o ignorarlo es decisión del llamador (cambio aditivo). */
  resolved?: ResolvedNode
  /** Veredicto de frescura de esta corrida: el `watermark` es la procedencia del dato congelado. */
  freshness?: { watermark?: string; stale?: boolean }
  /**
   * Con qué se presentó esta corrida: theme y paleta resueltos, y el título de la vista activa (solo
   * en un PI de varias vistas). Un reporte los congela para verse como el PI que lo produjo (0.54.0).
   */
  presentation?: { theme?: string; palette?: string; pageTitle?: string }
}

/**
 * Mira v0.1 — proto-Botlet platafórmico G1 (subconjunto del doc 2 §5.1).
 * Todo su código es genérico; la especialización vive en la configuración (DSL).
 * Pipeline: validar → recuperar → calidad → componer/render → distribuir → log.
 */
/** Specs cuyo aviso de campo obsoleto ya se emitió (el objeto parseado, memoizado por mtime). */
const AVISADOS = new WeakSet<object>()

export class MiraBotlet implements Botlet {
  readonly type = 'mira'
  readonly id: string
  private validated: MiraSpec | null = null

  constructor(private readonly spec: MiraSpec, private readonly opts: MiraOptions) {
    this.id = spec?.identity?.id ?? 'mira-unknown'
  }

  validate(ctx: { capabilities: string[] }): void {
    this.validated = validateSpec(this.spec, { capabilities: ctx.capabilities, schema: this.opts.schema })
    // Campo obsoleto: aviso, nunca rechazo (un spec que lo declara se sirve igual). Una vez por spec
    // cargado: `validate()` corre por request y el spec parseado se memoiza por mtime.
    if (!AVISADOS.has(this.spec)) {
      AVISADOS.add(this.spec)
      for (const aviso of anchorObsoleto(this.validated)) console.warn(`[mira] ${this.id}: ${aviso}`)
    }
  }

  async invoke(ctx: InvocationContext, host: BotletHost): Promise<MiraOutput> {
    const spec = this.validated
    if (!spec) {
      throw new VergisError({
        error: 'mira/invoke',
        code: 'not-validated',
        message: `Mira '${this.id}' invocada sin validación previa.`,
        remediation: 'Registrar el Botlet en el Botler (que valida) antes de invocarlo.',
      })
    }
    const identity = ctx.identity

    // 2·bis · VISTA ACTIVA (multi-vista) o pieza única — ver resolveActiveView.
    const pageParam = ctx.params?.['page'] as string | undefined
    const ctxValues = normalizeCtx(ctx.params?.['ctx'])
    const view = resolveActiveView(spec, pageParam, ctxValues)
    let { activePiece, datasetNames } = view
    const pagesNav = view.pagesNav
    const isMulti = pagesNav != null
    // Enlace a una página inexistente: se sirvió la 1ª en su lugar. Se audita en vez de fallar en silencio.
    if (view.pageUnknown) host.log({ type: 'mira-page-unknown', botletId: this.id, requested: pageParam, served: pagesNav?.active })
    // #458 · Las claves que faltan para la vista de detalle se nombran al operador, no en la cara.
    if (view.missingContext?.length) host.log({ type: 'mira-context-missing', botletId: this.id, page: pagesNav?.active, keys: view.missingContext })

    // 3 · Recuperación de datos (vía Botler.capability_call, nunca acceso directo)
    const results: Record<string, DatasetResult> = {}

    // 2·ter · CONTROLES DE CABECERA — ver resolveHeaderControls (muta results/ctxValues).
    const { controlsResolved, carryCtx } = await this.resolveHeaderControls(spec, ctxValues, results, host, identity)

    // 2·quater · FILTROS DE BANDEJA (#82) — DESPUÉS de los controles (sus catálogos pueden depender
    // del alcance vigente vía `:ctx.`) y ANTES de las queries de página (que llevan sus `:flt.`).
    const { filtersResolved, filterColumns } = await this.resolveTrayFilters(
      spec,
      ctxValues,
      normalizeFlt(ctx.params?.['flt']),
      results,
      host,
      identity,
    )
    const fltCarry = filterCarry(filtersResolved)

    // Frescura en multi-vista: `checkFreshness` resuelve el watermark GLOBAL contra `results`. En
    // multi-vista solo se recuperan los datasets de la página activa, así que si el `watermark_field`
    // apunta a un dataset de OTRA página, quedaría sin resolver → veredicto "fresco" en silencio.
    // Lo incluimos en la recuperación para que la garantía de frescura proteja TODA página, no solo la
    // que casualmente carga el dataset del watermark. Es una query pequeña. (Las frescuras POR-DATASET
    // se evalúan sobre lo recuperado: siguen la página que usa su dataset.)
    const wmDataset = watermarkDatasetOf(spec)
    if (wmDataset && spec.data[wmDataset] && !datasetNames.includes(wmDataset)) {
      datasetNames = [...datasetNames, wmDataset]
    }

    // Recuperación de los datasets de página EN PARALELO: no hay dependencias entre ellos (los
    // controles ya resolvieron `ctxValues` arriba, secuencialmente porque un control puede depender del
    // valor del anterior). El `checkShape` se mantiene por-dataset tras su retrieval; los logs pueden
    // intercalarse. Se saltan los ya recuperados (p.ej. fuente de un control).
    const pending = datasetNames.filter((name) => !results[name] && spec.data[name])
    await Promise.all(
      pending.map(async (name) => {
        const ds = spec.data[name]!
        const missing: string[] = []
        // `applyCtx` SIEMPRE: es no-op cuando el sql no contiene `:ctx.` (devuelve los params intactos).
        // Antes solo se aplicaba en multi-vista, y un PI de UNA vista con `controls` dejaba el `:ctx.<id>`
        // literal en el sql (falla en el motor) o hacía del control un no-op silencioso.
        const fltMissing: string[] = []
        const params = applyFlt(applyCtx(ds.params, ctxValues, missing), filtersResolved, filterColumns, fltMissing)
        if (missing.length > 0) host.log({ type: 'mira-ctx-missing', botletId: this.id, dataset: name, params: missing })
        if (fltMissing.length > 0) host.log({ type: 'mira-flt-missing', botletId: this.id, dataset: name, filters: fltMissing })
        host.log({ type: 'mira-retrieve', botletId: this.id, dataset: name, capability: ds.capability })
        const out = await host.capabilityCall(ds.capability, params, identity)
        results[name] = { rows: expectRows(name, ds.capability, out) }
        // 4a · Calidad: chequeo de shape (freshness se evalúa tras recuperar todo)
        this.checkShape(name, ds, results[name], host)
      }),
    )

    // 4 · freshness (doc 2 §5.3) — declaraciones global + por-dataset; el MÁS stale gana; el banner
    // nombra al/los dataset(s) atrasado(s). Degradación según quality.degradation.on_stale.
    const freshness = checkFreshness(spec, results, Date.now())
    const banner = this.staleBanner(spec, freshness, host)

    // 5 · Composición + render
    host.log({ type: 'mira-compose', botletId: this.id })
    const composed = composePiece(activePiece, results, spec)
    const resolved: ResolvedNode = banner ? { layout: 'rows', elements: [banner, composed] } : composed

    // 5·ter · CONTEXTO DEL DRILL Y REGRESO (#422). Los sellos muestran las claves recibidas por el drill
    // (rótulo y nombre resueltos del dato de esta vista, nunca de la URL); la cadena de regreso sale de
    // `from` (la query de la vista de origen), con títulos del spec; y `drillFrom` es la query de ESTA
    // vista, que cada drill desde ella lleva como su `from`.
    const activePage = isMulti ? spec.pages?.find((p) => p.id === pagesNav?.active) : undefined
    // Una clave que ya es un control de cabecera tiene su sello (el control): no se pinta dos veces.
    const ctxSinControles: CtxValues = { ...ctxValues }
    for (const k of Object.keys(carryCtx)) delete ctxSinControles[k]
    const { seals: contextSeals, sinDisplay } = resolveContextSeals(activePage, ctxSinControles, results, datasetNames)
    if (sinDisplay.length) host.log({ type: 'mira-context-display-missing', botletId: this.id, page: activePage?.id, keys: sinDisplay })
    const fromParam = typeof ctx.params?.['from'] === 'string' ? (ctx.params['from'] as string) : undefined
    const back = isMulti ? parseBackChain(fromParam, spec.pages) : []
    let drillFrom: string | undefined
    let stateKey: string | undefined
    if (activePage) {
      const ctxOrigen: CtxValues = { ...carryCtx }
      for (const k of contextKeys(activePage)) if (ctxValues[k] != null) ctxOrigen[k] = ctxValues[k]
      drillFrom = originQuery(activePage.id, ctxOrigen, fltCarry, back.length ? fromParam : undefined)
      stateKey = originQuery(activePage.id, ctxOrigen, fltCarry, undefined)
    }
    // #458 · Lo que un filtro de bandeja tiene que conservar al aplicarse o quitarse: TODO el ctx de la
    // vista (el carry de cabecera con sus defaults resueltos + las claves del drill que trajo la URL) y
    // su `from`. Solo con el carry, las claves del drill se perdían y la vista caía en la pieza-guía.
    const fltNav = { ctx: { ...ctxValues, ...carryCtx }, from: back.length ? fromParam : undefined }

    // 5·bis · COMENTARIOS Y ANOTACIONES (presentación): el contexto que la bandeja necesita para
    // «Crear reporte» y «Comentar el PI». Mira no lo lee ni lo calcula (D7: el motor no lee notas).
    const notasCtx = ctx.params?.['notas'] as { render?: unknown } | undefined
    // El contexto que se publica al cliente lleva el ctx EFECTIVO, no el de la URL (#185): un control
    // de alcance con `default:` se resuelve acá dentro, y el reporte tiene que congelar el MISMO
    // alcance con que corrieron las queries de esta página — otro sería un alcance que nadie sirvió.
    // Y la fecha del dato de ESTA página: el comentario la guarda como contexto de lectura («escrito
    // sobre el dato del …»), sin re-ejecutar nada para obtenerla.
    const notasRender = withWatermark(withEffectiveCtx(notasCtx?.render, ctxValues), freshness.watermark?.toISOString())

    // CORTE AS-OF por INGESTA (issue #108 · D6): lo deriva la PLATAFORMA (el server sabe qué procesos
    // producen las tablas del PI y cuándo corrieron por última vez) y viaja como param, igual que las
    // notas. Mira no lo consulta ni lo calcula: solo resuelve la precedencia contra su watermark.
    const asOfParam = ctx.params?.['asOf'] as PiAsOfParam | undefined

    // MODO PRINT (issue #65 · D4): el mismo render, para PAPEL. Lo pide el llamador (el endpoint
    // `/<slug>/pdf` del serving), nunca el spec — el PDF es un canal de descarga de la plataforma.
    // `pdfUrl` es su contracara: la URL de descarga que la bandeja ofrece cuando la feature está ON.
    const print = ctx.params?.['print'] === true
    const pdfUrl = ctx.params?.['pdfUrl'] as string | undefined

    // CAP-234 · FILTROS FIJADOS por el dueño del PI. Los guarda el gobierno, no la spec: el llamador
    // (el serving) los trae como referencias `flt:<id>` y acá se cruzan con los `filters:` que la spec
    // VIGENTE declara. Un fijado sin filtro (la spec lo retiró o renombró) es HUÉRFANO: no se pinta, se
    // nombra al operador y NO se borra — si la spec vuelve a declararlo, reaparece.
    const pins = this.resolvePins(spec, ctx.params?.['pins'], host)

    // CAP-238 · La BARRA SUPERIOR de la plataforma (marcas de la instancia, destino del título, avatar).
    // Es presentación del serving, como las notas: Mira no la lee, solo la pasa al render.
    const topbar = ctx.params?.['topbar']
    // Filtros de columna que el PDF respeta: presentación del serving, Mira solo los pasa al render.
    const tableFilters = ctx.params?.['tableFilters']

    // 5a · Interacción declarada acotada (doc 2 §10): si hay filtro, se materializan
    // los datasets para que la Faceta filtre client-side, sin nuevas queries.
    let interactive: { datasets: Record<string, Record<string, unknown>[]>; filters: NonNullable<NonNullable<MiraSpec['interactions']>['filters']> } | undefined
    // En multi-vista, un filtro solo aplica a la página cuyo dataset se recuperó.
    const filters = (spec.interactions?.filters ?? []).filter((f) => !isMulti || f.dataset in results)
    if (print && filters.length > 0) {
      // En papel no hay quién filtre: los datasets materializados son munición del script client-side.
      // No se materializan (el documento no engorda con payloads que nadie va a usar).
      host.log({ type: 'mira-interaction-skipped', botletId: this.id, reason: 'print' })
    } else if (filters.length > 0) {
      // Tope de materialización: los datasets se embeben COMPLETOS en el HTML para el filtrado
      // client-side. Sin cota, un dataset grande produce un documento de decenas de MB. Superado el
      // tope, NO se materializa (render sin facetas; la tabla sigue interactiva por su runtime).
      const maxRows = this.opts.interactiveMaxRows ?? DEFAULT_INTERACTIVE_MAX_ROWS
      let totalRows = 0
      for (const res of Object.values(results)) totalRows += res.rows.length
      if (totalRows > maxRows) {
        host.log({ type: 'mira-interaction-skipped', botletId: this.id, rows: totalRows, max: maxRows })
      } else {
        const datasets: Record<string, Record<string, unknown>[]> = {}
        for (const [name, res] of Object.entries(results)) datasets[name] = res.rows
        interactive = { datasets, filters }
        host.log({ type: 'mira-interaction', botletId: this.id, filters: filters.map((f) => f.field) })
      }
    }

    // 6 · Renders declarados. Soportados: `html` (el documento servido) y `csv` (artefacto en memoria
    // con las tablas del árbol resuelto — ver render-csv-piece). PDF no es un formato de DELIVERY del
    // spec: la plataforma ofrece «Descargar PDF» server-side (endpoint + sidecar HTML→PDF) sobre este
    // mismo render en modo print — un PI no lo declara, lo ofrece la instancia que monta el sidecar.
    const artifacts: MiraOutput['artifacts'] = []
    const renders = spec.delivery?.render ?? [{ format: 'html', target: 'web' }]
    let html = ''
    for (const r of renders) {
      if (r.format === 'csv') {
        const rendered = await host.capabilityCall(
          'render-csv-piece',
          { piece: resolved, title: spec.identity.display_name, bom: r.bom },
          identity,
        )
        // El contenido queda EN MEMORIA (artifacts[].content); se escribe a disco solo si un canal
        // de distribución lo publica (hoy los channels publican el HTML — ver §6·bis).
        artifacts.push({ format: 'csv', content: expectString('render-csv-piece', 'csv', rendered) })
        host.log({ type: 'mira-render', botletId: this.id, format: 'csv' })
        continue
      }
      if (r.format !== 'html') {
        host.log({ type: 'mira-render-skip', botletId: this.id, format: r.format, reason: 'no soportado en v0.1' })
        continue
      }
      html = await this.renderHtml(resolved, spec, freshness, interactive, pagesNav, controlsResolved, carryCtx, filtersResolved, fltCarry, r.theme, host, identity, notasRender, asOfParam, print, pdfUrl, { contextSeals, back, drillFrom, stateKey, fltNav }, pins, topbar, tableFilters)
      host.log({ type: 'mira-render', botletId: this.id, format: 'html' })
    }

    // Backstop: si se declararon renders pero NINGUNO produjo HTML (p.ej. `render: [{format: pdf}]` o
    // un typo como `htlm`), el server respondería 200 con cuerpo vacío = página en blanco silenciosa.
    // Fallamos ruidoso (la validación ya exige ≥1 render html; esto cubre el resto del pipeline).
    if (html === '' && renders.length > 0) {
      throw new VergisError({
        error: 'mira/render',
        code: 'no-html-output',
        message: `Ningún render de delivery.render produjo HTML (formatos: ${renders.map((r) => r.format).join(', ')}).`,
        remediation:
          'Declarar al menos un render con format: html (csv es adicional; el PDF no es formato de delivery: ' +
          'la plataforma lo ofrece como descarga server-side sobre este mismo render).',
      })
    }

    // 6·bis · Distribución
    for (const ch of spec.delivery?.channels ?? []) {
      const params = { ...(ch.params ?? {}), content: html, baseDir: ctx.params?.['baseDir'] }
      const out = (await host.capabilityCall(ch.capability, params, identity)) as { path?: string }
      host.log({ type: 'mira-publish', botletId: this.id, channel: ch.type, capability: ch.capability, path: out?.path })
      artifacts.push({ format: 'html', path: out?.path })
    }

    return {
      id: this.id,
      html,
      artifacts,
      resolved,
      freshness: { watermark: freshness.watermark?.toISOString(), stale: freshness.stale },
      presentation: {
        // La MISMA resolución que usa `renderHtml` (theme del render html declarado o default de plataforma).
        ...resolveTheme(resolved, renders.find((r) => r.format === 'html')?.theme),
        ...(pagesNav ? { pageTitle: pagesNav.items.find((p) => p.id === pagesNav.active)?.title } : {}),
      },
    }
  }

  /**
   * 2·ter · Resuelve los CONTROLES DE CABECERA — ANTES de las queries de página: cada control fija
   * su(s) valor(es) (de `ctx.<id>` en la URL, o el default computado sobre las opciones de su dataset
   * fuente) que se inyectan en `ctxValues` → aparecen como `:ctx.<id>` en las queries. El valor viaja
   * en la navegación (carryCtx) para que "pegue" al cambiar de página o drillear.
   * MUTA `results` (recupera los datasets-fuente) y `ctxValues` (fija los valores) — secuencial a
   * propósito: un control puede depender del valor del anterior.
   */
  private async resolveHeaderControls(
    spec: MiraSpec,
    ctxValues: CtxValues,
    results: Record<string, DatasetResult>,
    host: BotletHost,
    identity: IdentityContext,
  ): Promise<{ controlsResolved: ControlResolved[]; carryCtx: CtxValues }> {
    const controlsResolved: ControlResolved[] = []
    const carryCtx: CtxValues = {}
    // Params ya "poseídos": el PRIMER control que declara un `param` es su DUEÑO (aplica su default);
    // los siguientes con el mismo `param` (llaves alternativas) solo renderizan el valor vigente.
    const paramOwned = new Set<string>()
    for (const c of spec.controls ?? []) {
      const [dsName, field] = stripCtrlSource(c.source)
      // `param` (default = id): a qué `ctx.<param>` escribe. `display` (default = campo de source): qué
      // campo del MISMO dataset se muestra como etiqueta. Separar ambos roles habilita llaves alternativas.
      const param = c.param ?? c.id
      const displayField = c.display ?? field
      if (!results[dsName]) {
        const ds = spec.data[dsName]
        if (ds) {
          const missing: string[] = []
          const out = await host.capabilityCall(ds.capability, applyCtx(ds.params, ctxValues, missing), identity)
          if (missing.length > 0) host.log({ type: 'mira-ctx-missing', botletId: this.id, dataset: dsName, params: missing })
          results[dsName] = { rows: expectRows(dsName, ds.capability, out) }
          host.log({ type: 'mira-control-source', botletId: this.id, control: c.id, dataset: dsName, rows: results[dsName].rows.length })
        }
      }
      // Opciones como pares {value,label}: value del campo de source, label del campo de display.
      const options = buildControlOptions(results[dsName]?.rows ?? [], field, displayField)
      const optionValues = options.map((o) => o.value)
      const isOwner = !paramOwned.has(param)
      paramOwned.add(param)
      // El valor vigente es el de `ctx.<param>` (compartido por todas las llaves alternativas); el
      // default lo aplica SOLO el dueño (los demás heredan el valor que el dueño ya fijó).
      // `defaultField` (#235): el DATO designa la opción por defecto. Entra por el MISMO `??` que el
      // literal de #92 —o sea, como el argumento `def` de resolveControlValue— y así hereda gratis toda
      // la precedencia ya escrita: la URL gana (S3), fuera del dominio cae a `max` (S2), y si el dato no
      // designa exactamente una se evalúa `c.default` (S4). Replicar esa precedencia acá sería el error.
      const delDato = isOwner && c.defaultField ? markedDefaults(results[dsName]?.rows ?? [], field, c.defaultField) : undefined
      if (delDato && delDato.length !== 1) {
        // S2 es fail-safe, no fail-closed — pero no puede ser un SILENCIO: un PI que abre en la semana
        // equivocada porque el SQL dejó de marcar la fila tiene que poder diagnosticarse sin adivinar.
        host.log({
          type: 'mira-control-default-field',
          botletId: this.id,
          control: c.id,
          dataset: dsName,
          field: c.defaultField,
          marked: delDato.length,
          reason: delDato.length === 0 ? 'none-marked' : 'multiple-marked',
          fallback: c.default ?? 'max',
        })
      }
      const def = isOwner ? ((delDato?.length === 1 ? delDato[0] : undefined) ?? c.default) : undefined
      if (isMultiControl(c)) {
        // Multi-select: los valores de la URL se filtran contra las opciones; sin ninguno válido,
        // aplica el default (un solo valor, como en single). Se colapsa a string cuando queda uno
        // (los binds y la URL no distinguen un multi de un single de un valor).
        const values = resolveControlValues(ctxValues[param], optionValues, def)
        if (values.length > 0) {
          const v = values.length === 1 ? values[0] : values
          ctxValues[param] = v
          carryCtx[param] = v
        }
        const displayLabel = values.map((v) => labelForValue(options, v)).join(', ')
        controlsResolved.push({ id: c.id, param, label: c.label ?? c.id, options, value: values.join(', '), values, multi: true, displayLabel })
      } else {
        const value = resolveControlValue(asSingle(ctxValues[param]), optionValues, def)
        if (value !== '') {
          ctxValues[param] = value
          carryCtx[param] = value
        }
        controlsResolved.push({ id: c.id, param, label: c.label ?? c.id, options, value, displayLabel: labelForValue(options, value) })
      }
    }
    return { controlsResolved, carryCtx }
  }

  /**
   * 2·quater · FILTROS DE BANDEJA (#82): recupera los catálogos, cascadea las opciones y sanea la
   * selección de la URL.
   *
   * El catálogo vive SERVER-SIDE: no se materializa al HTML como las facetas client-side de
   * `interactions.filters`; solo las opciones visibles viajan. Varios filtros que comparten `source`
   * comparten también la recuperación (un solo `capabilityCall`).
   *
   * En multi-vista, un filtro se resuelve solo si su catálogo participa de la página activa o ya se
   * recuperó — misma regla que `interactions.filters`. Los `flt.` de otras páginas siguen viajando en
   * el carry (inofensivos donde no aplican) y reviven al volver a su página.
   */
  private async resolveTrayFilters(
    spec: MiraSpec,
    ctxValues: CtxValues,
    requested: Record<string, string[]>,
    results: Record<string, DatasetResult>,
    host: BotletHost,
    identity: IdentityContext,
  ): Promise<{ filtersResolved: FilterResolved[]; filterColumns: Record<string, string> }> {
    const declared = spec.filters ?? []
    if (declared.length === 0) return { filtersResolved: [], filterColumns: {} }
    const catalogs: Record<string, Record<string, unknown>[]> = {}
    for (const f of declared) {
      const [dsName] = stripFilterSource(f.source)
      if (catalogs[dsName]) continue
      if (results[dsName]) {
        catalogs[dsName] = results[dsName].rows
        continue
      }
      const ds = spec.data[dsName]
      if (!ds) continue
      const missing: string[] = []
      const out = await host.capabilityCall(ds.capability, applyCtx(ds.params, ctxValues, missing), identity)
      if (missing.length > 0) host.log({ type: 'mira-ctx-missing', botletId: this.id, dataset: dsName, params: missing })
      results[dsName] = { rows: expectRows(dsName, ds.capability, out) }
      catalogs[dsName] = results[dsName].rows
      host.log({ type: 'mira-filter-source', botletId: this.id, dataset: dsName, rows: catalogs[dsName].length })
    }
    // Un filtro cuyo catálogo no se recuperó (página que no lo usa) no se resuelve ni se muestra.
    const active = declared.filter((f) => catalogs[stripFilterSource(f.source)[0]] != null)
    const filtersResolved = resolveFilters(active, catalogs, requested)
    const filterColumns: Record<string, string> = {}
    for (const f of active) filterColumns[f.id] = filterColumn(f)
    const applied = filtersResolved.filter((f) => f.selected.length > 0)
    if (applied.length > 0) {
      host.log({ type: 'mira-filters', botletId: this.id, applied: applied.map((f) => `${f.id}=${f.selected.join('|')}`) })
    }
    return { filtersResolved, filterColumns }
  }

  /** CAP-234 · Fijados guardados → ids de `filters:` de la spec vigente (en orden) + el bloque del dueño. */
  private resolvePins(
    spec: MiraSpec,
    raw: unknown,
    host: BotletHost,
  ): { pinned: string[]; pinOwner?: { action: string; csrf: string; refs: string[] } } | undefined {
    if (!raw || typeof raw !== 'object') return undefined
    const p = raw as { refs?: unknown; owner?: { action?: unknown; csrf?: unknown } }
    const refs = Array.isArray(p.refs) ? p.refs.map(String) : []
    const declared = new Set((spec.filters ?? []).map((f) => f.id))
    const pinned: string[] = []
    const missing: string[] = []
    for (const r of refs) {
      if (r.startsWith('flt:') && declared.has(r.slice(4))) pinned.push(r.slice(4))
      else missing.push(r)
    }
    if (missing.length > 0) host.log({ type: 'mira-pin-missing', botletId: this.id, refs: missing })
    const o = p.owner
    const pinOwner = o && typeof o.action === 'string' && typeof o.csrf === 'string' ? { action: o.action, csrf: o.csrf, refs } : undefined
    return { pinned, pinOwner }
  }

  /** 4·bis · Banner de staleness según `quality.degradation.on_stale` (o null si el dato está fresco). */
  private staleBanner(spec: MiraSpec, freshness: FreshnessVerdict, host: BotletHost): ResolvedNode | null {
    if (!freshness.checked) return null
    if (!freshness.stale) {
      host.log({ type: 'mira-freshness', botletId: this.id, stale: false, watermark: freshness.watermark?.toISOString().slice(0, 10) })
      return null
    }
    const onStale = String(
      (spec.quality as { degradation?: Record<string, unknown> } | undefined)?.degradation?.['on_stale'] ?? 'warn_and_show',
    )
    const watermarkLabel = freshness.watermark?.toISOString().slice(0, 10) ?? '—'
    // El banner NOMBRA al/los dataset(s) atrasado(s) — con frescura por-dataset el lector sabe QUÉ
    // parte del PI está vieja, no solo que "algo" lo está.
    const who = freshness.staleDatasets?.length ? ` · dataset(s) atrasado(s): ${freshness.staleDatasets.join(', ')}` : ''
    host.log({ type: 'mira-freshness', botletId: this.id, stale: true, onStale, ageMs: freshness.ageMs, watermark: watermarkLabel, staleDatasets: freshness.staleDatasets })
    if (onStale === 'refuse_render') {
      throw new VergisError({
        error: 'mira/quality',
        code: 'stale-refused',
        message: `Datos stale (al ${watermarkLabel}, antigüedad ${freshness.ageHuman}${who}) y política on_stale=refuse_render.`,
        remediation: 'Refrescar los datos de origen o relajar quality.freshness.max_age.',
      })
    }
    if (onStale === 'agentic_fallback') {
      // PROVISIONAL: `agentic_fallback` promete que la Capa 2 (cognición) regenere el dato stale;
      // esa capa aún no está construida. Lanzar error acá mataba el PI por una promesa no
      // implementada — mientras la Capa 2 no exista, se degrada a warn_and_show con log explícito
      // y un banner que lo dice. Cuando la cognición llegue, este branch vuelve a escalar al Botler.
      host.log({ type: 'mira-agentic-fallback-degraded', botletId: this.id, watermark: watermarkLabel })
      return {
        type: 'banner',
        content:
          `⚠ Datos al ${watermarkLabel} — antigüedad ${freshness.ageHuman}, supera el máximo (${freshness.maxAgeRaw})${who}. ` +
          `La regeneración cognitiva (agentic_fallback) aún no está disponible; se muestran los datos con este aviso.`,
      }
    }
    if (onStale === 'show_last_valid') {
      // `show_last_valid` REAL (servir la última salida VÁLIDA en vez de la stale) requiere el
      // data-cache por-consumidor habilitado en la instancia (withResultCache del Botler,
      // VERGIS_DATA_CACHE_TTL_MS > 0), que retiene la última salida por (params, identidad). Mira
      // NO se acopla al wrapper: como el dato es data-anchored, «lo último válido» que el motor
      // devuelve ES el dato al watermark — se muestra con banner explícito de a qué fecha
      // corresponde lo mostrado.
      return {
        type: 'banner',
        content: `⚠ Mostrando datos al ${watermarkLabel} — antigüedad ${freshness.ageHuman}, supera el máximo (${freshness.maxAgeRaw})${who}.`,
      }
    }
    // warn_and_show (default) → banner + continuar
    return {
      type: 'banner',
      content: `⚠ Datos al ${watermarkLabel} — antigüedad ${freshness.ageHuman}, supera el máximo (${freshness.maxAgeRaw})${who}.`,
    }
  }

  /** 5·ter · Ensambla los params del render HTML e invoca la Capability (theme por tipo de PI). */
  private async renderHtml(
    resolved: ResolvedNode,
    spec: MiraSpec,
    freshness: FreshnessVerdict,
    interactive: unknown,
    pagesNav: PagesNav | undefined,
    controlsResolved: ControlResolved[],
    carryCtx: CtxValues,
    filters: FilterResolved[],
    fltCarry: Record<string, string[]>,
    themeOverride: string | undefined,
    host: BotletHost,
    identity: IdentityContext,
    notasRender?: unknown,
    asOfParam?: PiAsOfParam,
    print?: boolean,
    pdfUrl?: string,
    drill?: { contextSeals: unknown[]; back: { title: string; query: string }[]; drillFrom?: string; stateKey?: string; fltNav?: { ctx: CtxValues; from?: string } },
    pins?: { pinned: string[]; pinOwner?: { action: string; csrf: string; refs: string[] } },
    topbar?: unknown,
    tableFilters?: unknown,
  ): Promise<string> {
    // Theme/paleta por TIPO de PI (default de plataforma; el theme del spec, si existe, gana).
    const { theme, palette } = resolveTheme(resolved, themeOverride)
    const rendered = (await host.capabilityCall(
      'render-html-piece',
      {
        piece: resolved,
        title: spec.identity.display_name,
        theme,
        palette,
        meta: {
          asOf: asOfFor(freshness, asOfParam),
          org: spec.identity['org'] as string | undefined,
          classification: spec.identity.classification,
          code: spec.identity.code,
          version: spec.identity['version'] as string | undefined,
        },
        interactive,
        pages: pagesNav,
        controls: controlsResolved,
        carryCtx,
        notas: notasRender,
        filters,
        fltCarry,
        print,
        pdfUrl,
        contextSeals: drill?.contextSeals,
        back: drill?.back,
        drillFrom: drill?.drillFrom,
        stateKey: drill?.stateKey,
        fltNav: drill?.fltNav,
        // CAP-234 · Solo viajan si hay algo: sin fijados ni dueño, los params son los de siempre.
        ...(pins?.pinned.length ? { pinned: pins.pinned } : {}),
        ...(pins?.pinOwner ? { pinOwner: pins.pinOwner } : {}),
        // CAP-238 · Solo viaja si el serving la mandó: sin ella, la cabecera del theme de siempre.
        ...(topbar ? { topbar } : {}),
        ...(tableFilters ? { tableFilters } : {}),
      },
      identity,
    ))
    return expectString('render-html-piece', 'html', rendered)
  }

  private checkShape(name: string, ds: MiraDataset, res: DatasetResult, host: BotletHost): void {
    const shape = ds.shape
    if (!shape) return
    if (shape.type === 'single_row' && res.rows.length < 1) {
      throw new VergisError({
        error: 'mira/quality',
        code: 'shape-empty',
        path: `data.${name}`,
        message: `Dataset '${name}' declarado single_row pero no devolvió filas.`,
        remediation: 'Revisar la Capability o relajar la shape.',
      })
    }
    host.log({ type: 'mira-quality-ok', botletId: this.id, dataset: name, rows: res.rows.length })
  }
}

/**
 * Sella el ctx EFECTIVO en el contexto de la bandeja de reportes y comentarios (#185): el que el llamador armó con la
 * query de navegación se reemplaza por el que de verdad corrió las queries de esta página.
 *
 * NO decide precedencia — `ctxValues` ya la aplicó: un `ctx.<param>` explícito de la URL gana sobre
 * el `default:` del control, y uno fuera del dominio cae al default (fail-safe de `resolveControlValue`).
 * Acá solo se copia el resultado, porque el alcance que se publica al cliente tiene que ser el mismo
 * con el que se sirvieron las filas — si difieren, la escritura vuelve a buscar filas que no existen.
 */
function withEffectiveCtx(render: unknown, ctxValues: CtxValues): unknown {
  if (!render || typeof render !== 'object') return render
  const ctx: CtxValues = { ...ctxValues }
  return Object.keys(ctx).length > 0 ? { ...(render as Record<string, unknown>), ctx } : render
}

/** Sella la fecha del dato de la página en el contexto de la bandeja (contexto de lectura del comentario). */
function withWatermark(render: unknown, watermark: string | undefined): unknown {
  if (!render || typeof render !== 'object' || !watermark) return render
  return { ...(render as Record<string, unknown>), watermark }
}

/** Crea un Botlet Mira a partir del texto YAML del DSL. */
export function createMiraBotlet(specText: string, opts: MiraOptions): MiraBotlet {
  const spec = parseSpec(specText) as MiraSpec
  return new MiraBotlet(spec, opts)
}

