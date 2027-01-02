import type { Capability } from '@vergis/botler'
import { publicarArtefacto } from './publicar-artefacto'
import { renderCsvPiece } from './render-csv-piece'
import { renderHtmlPiece } from './render-html-piece'
import { staticData } from './static-data'

export { staticData } from './static-data'
export { renderHtmlPiece } from './render-html-piece'
export {
  CHART_MAX_BARS,
  chartCacheStats,
  groupedTopN,
  labelledDomain,
  themeChartSvg,
  labelMode,
  labelWidthPx,
  chartLegendConfig,
  LEGEND_RIGHT_LABEL_LIMIT_PX,
  legendColumns,
  legendEntryWidthPx,
  barStepPx,
  lanesPadFraction,
  stackTotals,
  totalsPadFraction,
  assignLanes,
  assignLanesSigned,
  markTopPx,
  seriesLabelStride,
  seriesLabelIndices,
  seriesLanes,
  spreadNameTops,
  svgTitlesDesdeAria,
} from './render-chart'
export type { TopNRank, LabelMode, LegendPosition } from './render-chart'
export { FILTER_VISIBLE_MAX } from './render-html-piece'
export { TABLE_SSR_MAX_ROWS, TABLE_PRINT_MAX_ROWS, magnitudeColumns } from './render-table'
export { ESCALONES_PAPEL, PAPEL_ANCHO_UTIL_PX, planPapel, partirColumnas, largosMinimos, anchosColumnas, esColumnaFecha, identificacionPorOmision } from './papel-tabla'
export type { PlanPapel, EscalonPapel, ColumnaPapel } from './papel-tabla'
export { MAGNITUDE_CSS } from './piece-css'
export { parseTableFilters, tableFilterActive } from './table-filters'
export type { TableFilters, TableFilterState } from './table-filters'
export { renderCsvPiece } from './render-csv-piece'
export type { ResolvedNode, TableColumn, TableGroupDecl, ChartSort, FilterResolved, PagesNav, ReporteDocumento } from './piece-types'
export { renderNotasCrearReporte, renderNotasComentariosPanel, renderNotasBadge, llaveCanonicaDeFila, NOTAS_CSS, NOTAS_RUNTIME_SOURCE } from './notas-render'
export { renderTopBar, renderTopBarTray, TOPBAR_CSS, CATALOGO_HREF, BRAND_SIDES } from './topbar'
export type { BrandMark, BrandSide, InstanceBrand, TopbarParams, TopbarView } from './topbar'
export type { NotasRenderContext, TablaAncla } from './notas-render'
export {
  TABLE_RUNTIME_SOURCE,
  TABLE_RUNTIME_SOURCE_TONES,
  TABLE_RUNTIME_SOURCE_GROUPS_COLLAPSED,
  TABLE_RUNTIME_SOURCE_GROUP_SORT,
  TABLE_RUNTIME_SOURCE_GROUP_DECL,
  tableRuntimeSource,
  vtGroupCollapsed,
  vtGroupCollapsedAt,
  vtGroupRowCells,
  vtGroupRowsHtml,
  vtDeclLevels,
  vtGroupSortTree,
  vtNorm,
  vtIsNumericCol,
  vtIsDateCol,
  vtPopKind,
  vtDistinct,
  vtSortValues,
  vtIsCategorical,
  vtFormat,
  vtIsNeg,
  vtNegCls,
  vtToneKey,
  vtToneCls,
  TABLE_TONES,
  vtStateKey,
  vtShouldRestore,
  vtFitHeight,
  VT_FIT_MIN,
  VT_FIT_GAP,
  vtApply,
  vtFacetOptions,
  vtNumFilterLabel,
  vtDateFilterLabel,
  vtPopHtml,
  vtGroup,
  vtGroupTree,
  vtTotals,
  vtGroupHeadCells,
  vtCsvCell,
  vtCsv,
  vtCsvNum,
  vtCsvName,
  vtDownloadName,
} from './table-runtime'
export type { VtState, VtNumFilter, VtDateFilter, VtTreeNode } from './table-runtime'
export {
  openNotasStore,
  SqliteNotasStore,
  NotasConflict,
  canonicalJson,
  substrateHash,
  NOTAS_SCHEMA_VERSION,
} from './notas-store'
export type {
  NotasStore,
  Impresion,
  Nota,
  Comparticion,
  Entrega,
  NotaEspecie,
  NotaContenidoTipo,
  NotaObjetivoTipo,
  EntregaCanal,
  CrearReporteInput,
  CrearNotaInput,
} from './notas-store'
export {
  openSqliteDb,
  persistSqliteDb,
  selectAll,
  sqliteControlStatus,
  sqliteDegradedStores,
  sqliteAnyDegraded,
  SqliteSchemaTooNewError,
  SqliteEpochFencedError,
  SqliteConcurrentWriteError,
} from './sqlite'
export type {
  SqlDb,
  SqlStmt,
  SqliteControlOptions,
  SqliteOpenOptions,
  SqliteControlStatus,
  EpochProvider,
} from './sqlite'
export {
  ControlLease,
  SingleControlPlane,
  createControlPlane,
  resolveControlPlaneConfig,
  controlLeaseFile,
  controlHandoverFile,
  readHandoverIntent,
  evaluarRelevo,
  CONTROL_LEASE_FILENAME,
  CONTROL_HANDOVER_FILENAME,
  DEFAULT_RENEW_MS,
  DEFAULT_STALE_MS,
} from './control-lease'
export type {
  ControlMode,
  ControlPlane,
  ControlPlaneConfig,
  ControlLeaseOptions,
  ControlLeaseRecord,
  ControlLeaseStatus,
  ControlLeaseReason,
  HandoverIntent,
  HandoverVerdict,
  HandoverReading,
  RelevoDecision,
} from './control-lease'
export {
  parseMasterDataConfig,
  pkColumn,
  coerceValue,
  coerceRow,
} from './master-data'
export type { MasterDataEntity, MasterDataColumn, MasterDataColumnType, CoerceResult, PublicationTargetDecl } from './master-data'
export {
  SqliteMasterDataStore,
  createDwhMasterDataStore,
  MasterDataConflict,
  MASTER_DATA_SCHEMA_VERSION,
} from './master-data-store'
export type { MasterDataStore, MasterDataRow } from './master-data-store'
export {
  SqliteEvaluacionesStore,
  openEvaluacionesStore,
  instrumentoInmutable,
  confianzaDe,
  extraJson,
  parseExtra,
  ausente,
  EVALUACIONES_SCHEMA_VERSION,
} from './evaluaciones-store'
export type {
  Instrumento,
  PublicarInstrumentoInput,
  Intento,
  IntentoIn,
  Seccion,
  SeccionIn,
  Respuesta,
  RespuestaIn,
  Reporte,
  ReporteIn,
  Confianza,
  Extra,
} from './evaluaciones-store'
export {
  importarDaftar,
  exportarProgreso,
  progresoAIntento,
  verificarRoundTrip,
  estudiantesDe,
  sha256De,
  totalItemsDe,
  totalSeccionesDe,
} from './evaluaciones-import'
export type { InformeImportacion, FilaInforme, EstadoImportacion, ImportarDaftarInput } from './evaluaciones-import'
export { createDwhPublisher, replicaTable, replicaStagingTable, masterDataPublishPlan } from './master-data-publish'
export type { Publisher, PublisherTarget, PublishTargetResult, ReplicaCountResult } from './master-data-publish'
export { parseDomainsConfig, canManageDomain, manageableDomains, domainOfConnection, stewardGroupId, STEWARD_GROUP_PREFIX } from './domain'
export type { DomainDecl } from './domain'
export { parseIntakeConfig, matchSlot, slotsQueAceptan, validateUpload, validateMeta, validateRut, buildSidecar, sidecarName, isSidecarName, globToRegExp, slotMaxBytes, slotLogPath, DEFAULT_INGEST_LOG, deriveMetaFromFilename, tokenFromFilename, filenamePatternToRegExp, metaEsDerivada, slotRunLogsDir, parseMail } from './intake'
export { RUN_LOG_DIR_DEFAULT, RUN_LOG_RETENTION, runLogFileName, parseRunLogTimestamp, resolveRunLog, contarCorridasSinLog, redactSecrets, parseRunFileOutcomes, extraerSufijoDesenlace, DESENLACE_CODIGO_RE } from './run-logs'
export type { RunLogResolution, FileOutcome } from './run-logs'
export {
  FAMILIAS_PRODUCTO,
  GUIA_ACTORES,
  LINEA_ACTOR,
  DATO_NO_INFORMADO,
  familiaDe,
  familiaDeCodigo,
  parseIntakeGuias,
  parseIntakeGuiasConfig,
  formatoLista,
  interpolarGuia,
  resolverGuia,
  guiasDelSlot,
} from './intake-guias'
export type { GuiaActor, GuiaParams, GuiaTexto, FamiliaDesenlace, GuiaDecl, GuiaNivel, GuiaResuelta } from './intake-guias'
export { expectedInLanding, classifySlot, intakeAlerts, parseIntakeWatchState, INTAKE_WATCH_STATE_KEY, DEFAULT_MAX_AGE_MINUTES, DEFAULT_MAX_RUN_MINUTES, DEFAULT_INTAKE_WATCH_MS, SIN_MEDIDA_TICKS } from './intake-observability'
export type { SlotObservation, MedidaCalidad, SlotAlertReason, SlotWatchState, SlotAlert, SlotClassification, SlotWatchConfig, SlotProjection, SlotWatchInput, ArchivoVarado, CargaRegistrada, RetiroRegistrado } from './intake-observability'
export type { IntakeSlot, IntakeMail, IntakeMetaField, IntakeMetaOption, IntakeCatalog, IntakeMetaType, IntakeFromFilename, IntakeTarget, IntakeTrigger, ValidateResult, ValidateMetaResult, DeriveResult } from './intake'
export { credentialProviderFor, resolveAuthMode, SCOPE_ONELAKE, SCOPE_FABRIC } from './aad-token'
export type { CredentialProvider, TokenSource, AccessToken, AuthMode, CredentialSource, SqlAuth, CredentialProviderOpts } from './aad-token'
export { createOneLakeIntake, createOneLakeReader, createFabricJobs, createFabricJobStatus, asUtcIso, instanceIdDeLocation } from './intake-onelake'
export type { OneLakeIntake, OneLakeReader, OneLakeListingReader, OneLakeListing, OneLakeEntry, FabricJobs, FabricJobStatus, RunNowOptions, RunNowStarted } from './intake-onelake'
export { createEjecutarAhora, parseEjecutarDecl, duracionASegundos, ensureProcesoEjecucionTables } from './ejecutar-ahora'
export type {
  EjecutarDecl,
  EjecutarAhora,
  EjecutarAhoraOps,
  EjecutarAhoraDeps,
  EstadoEjecucion,
  DesenlacePedido,
  InstanciaViva,
  PedidoEjecucionRow,
  ReservaEjecucionRow,
  ResultadoEjecucion,
  ProcesoEjecucionStore,
} from './ejecutar-ahora'
export { deriveRevertPlan, executeRevertPlan, revertManifestName, buildRevertManifest } from './intake-revert'
export type { RevertPlan, RevertDeps, RevertRef, RevertResult, ClaveAccion } from './intake-revert'
export { createFabricScheduler, createFabricEngineClient } from './fabric-engine'
export type { FabricScheduler, EngineResolver } from './fabric-engine'
export { createFabricItemAuthoring, AuthoringError, AuthoringDenied, AuthoringConflict, AuthoringUnknown } from './fabric-authoring'
export type { ItemAuthoringClient, ItemDeclaration, ItemDefinition, DefinitionPart } from './fabric-authoring'
export { SqliteAdminStore, AdminLockout, ADMIN_SCHEMA_VERSION } from './admin-roles'
export type { AdminStore, AdminEntry } from './admin-roles'
export { SqliteGovernanceStore, GovernanceConflict, SCHEMA_VERSION, INGESTION_RUN_RETENTION, INTAKE_WATCH_RUN_RETENTION, PI_DISPLAY_NAME_MAX, emparejarSustituidas } from './governance-store'
export { PI_PINNED_FILTERS_MAX, PIN_REF_RE } from './pinned-filters'
export type { FilaDeCorridaProyectada } from './governance-store'
export type { PiDisplayName } from './governance-store'
export type {
  GovernanceStore,
  GroupStore,
  PiGovStore,
  PlatformSettingStore,
  MiraGroup,
  GroupMember,
  GroupSeed,
  GovernanceSeed,
  ReseedSeed,
  PiGovernance,
  PiDemanda,
} from './governance-store'
export { effectiveRole, canOpen, canCollaborate, canGovern, rankOf, higher } from './pi-authz'
export type { PiRole, PiVisibility, PrincipalType, PiGrant, EffectiveRoleArgs } from './pi-authz'
export type { SourceRow, ProcessRow, EngineRef, ProcessLogsRef, SourceRegistryStore } from './governance-store'
export type { MirandaStore, MirandaSession, MirandaMessage, MirandaArtifact } from './governance-store'
export type { IntakeUploadStore, IntakeUploadRow } from './governance-store'
export type { IntakeDesenlaceStore, CargaDesenlace, CargaDesenlaceInput, IntakeGuiaStatsStore, DesenlaceCodigoConteo, DesenlaceParams } from './governance-store'
export type { IntakeWatchStore, SlotWatchSnapshot } from './governance-store'
export type { IntakeRevertStore, IntakeRevertRow } from './governance-store'
export type { IngestionRunStore, IngestionRunSnapshot, ProcessObservation } from './governance-store'
export type { JobPublicationStore } from './governance-store'
// #159 · el mapa identidad→claims como estado de gobierno (con procedencia) + su import desde el
// archivo desplegado. El server lo consume por el barrel: el trust-base es capacidad del Producto.
export type {
  IdentityClaimStore,
  IdentityClaimEntry,
  IdentityClaimInput,
  IdentityOrigin,
  IdentityReconcileEntry,
  IdentityReconcileResult,
} from './governance-store'
export { parseIdentityMapFile, importIdentityMap, importIdentityMapFile } from './identity-map-import'
export type { IdentityMapFile, IdentityMapImportResult } from './identity-map-import'
// #107 fase 2 · H3 — ledger de publicaciones de jobs y derivación del plan (puro sobre shas).
export {
  ensureJobPublicationTable,
  recordPublication,
  lastOkPublication,
  listPublications,
  pendingUnknownPublications,
  resolveUnknownPublication,
  derivePublishPlan,
  assertParamsSinSecretos,
  resolucionMarca,
  JOB_PUBLICATION_DDL,
  RESOLUCION_PREFIJO,
} from './job-publication'
export type { PublishAction, PublishOutcome, PublishParams, PublicationRow, PublicationInput, PublishPlanInput, PublishPlan } from './job-publication'
export {
  SERVICE_ID_PREFIX,
  SERVICE_BEARER_RE,
  SUPERFICIES_FIJAS,
  INSTANCIA_RE,
  MAX_VIGENCIA_DIAS,
  MAX_VIGENCIA_ESCRITURA_HORAS,
  SERVICE_MODES,
  SUPERFICIE_CARGAR,
  ServiceIdentityError,
  esServicio,
  esBearerDeServicio,
  esSuperficieDeEscritura,
  parseServiceBearer,
  parseRenewalBearer,
  hashSecreto,
  normalizarSuperficie,
} from './service-identity'
export type { ServiceIdentity, ServiceIdentityInput, ServiceToken, IssuedToken, IssuedRenewal, ServiceRenewal, RenewalResult, RenovacionPartes, TokenPartes, ServiceMode } from './service-identity'
export { parseGroupsConfig, parsePiOwnersConfig, parseSourcesConfig } from './governance-config'
export type { SourcesConfig } from './governance-config'
export { requireRootKey } from './config-root'
export { canonicalDefinitionSha256, definitionsEquivalent, canonicalPayload } from './definition-canonical'
export type { CanonicalizablePart } from './definition-canonical'
export { parseJobTemplatesConfig, parseTemplateParts, renderTemplate } from './job-templates'
export type { JobTemplate, JobTemplateParam, JobTemplatePart, JobTemplatesConfig, RenderedPart, RenderedDefinition } from './job-templates'
export { canTransition, isMirandaState, MIRANDA_STATES } from './miranda-session'
export type { MirandaSessionState, MirandaMessageRole, MirandaArtifactKind } from './miranda-session'
export {
  durationToSeconds,
  secondsToDuration,
  demandaCeilingSeconds,
  isDemandaWithinCeiling,
  requiredCadenceSeconds,
  deriveIngestionMap,
  deriveEntityFreshness,
  processBelongsToDomain,
  OFERTA_EVENTO,
  isEventDriven,
  validateOferta,
  manualFedProcesses,
} from './freshness'
export type { SourceInfo, ProcessInfo, IngestionMapRow, EntityFreshnessRow, DeriveMapInput } from './freshness'
export { classifyProcess, alertReason, reconcilePlan, freshnessAlerts, diffAlertState, parseAlertState, FRESHNESS_ALERT_STATE_KEY, deriveAsOfIngesta, createAsOfProvider, SIN_DOMINIO_LABEL } from './ingestion-observability'
export type { RunStatus, RunRecord, ProcessHealth, ReconcilePlan, ProcessAlert, IngestionEngineClient, AsOfDetail, PiAsOf } from './ingestion-observability'
export { publicarArtefacto } from './publicar-artefacto'
export { renderMarkdown, escapeHtml } from './markdown'
export { createExecuteSqlDwh } from './execute-sql-dwh'
export type { SqlConnectionProfile } from './execute-sql-dwh'
// Consola SQL (#306): ejecución de T-SQL libre bajo el principal de consola del Conector.
export { createConsolaSql, ConsolaError, abrirSesionConsola, CLAVE_SONDA_CONSOLA } from './consola-sql'
export { xlsxUnaHoja } from './xlsx-writer'
export type {
  SesionConsola,
  ConsolaSql,
  ConsolaSqlOptions,
  ConsolaResultado,
  ConsolaRecordset,
  ConsolaColumna,
  ConsolaMotivo,
  ConsolaPoolLike,
  ConsolaRequestLike,
  SesionConsolaOptions,
  SondaReadOnlyResultado,
} from './consola-sql'
export { createExecuteSqlClickHouse, fetchChTransport } from './execute-sql-ch'
export type { ClickHouseProfile, ChQueryRequest, ChQueryResult, ChTransport } from './execute-sql-ch'
export { bootstrapClickHouse, createIngestClickHouse } from './clickhouse-store'
export type { ChAdminConn, ChColumnType, ChStoreSchema, BootstrapOptions } from './clickhouse-store'
export {
  getTheme,
  registerTheme,
  defaultTheme,
  robleTheme,
  resolveChartTokens,
  chartVarMap,
  chartVarDeclarations,
} from './themes'
export type { Theme, ThemeTokens, DashboardMeta } from './themes'

/**
 * Conjunto starter genérico (sin acceso a recursos externos): stubs + renders (html y csv).
 * `execute-sql-dwh` no entra aquí porque requiere perfiles de conexión — se crea
 * con `createExecuteSqlDwh(profiles)` y se registra aparte.
 */
export const starterCapabilities: Capability[] = [staticData, renderHtmlPiece, renderCsvPiece, publicarArtefacto]
export { singleFlight } from './single-flight'
