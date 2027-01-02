# Catálogo de capacidades de Vergis (`CAP-NN`)

> **Índice de superficie del Producto**: qué existe, cómo se llama, desde qué versión, y dónde se
> explica. Vive versionado en el repo para que viaje en el mismo commit que la capacidad que
> describe, se revise en el PR que la agrega, y tenga URL estable para citarlo desde afuera.

## ¿Qué es este documento?

Una lista numerada de **lo que Vergis ya sabe hacer**, para que una petición que la plataforma
satisface hoy se pueda contestar citando su identificador en vez de re-descubrirla o construirla de
nuevo. Nació de [#264](https://github.com/Gegolabs/vergis/issues/264), abierto porque desde afuera
del repo **no hay lista que leer**: dos issues del mismo día pidieron capacidades que ya existían, y
ninguno era un capricho — era la mejor lectura disponible sin un índice.

## ¿Qué NO es?

- **No es un manual de uso.** Una línea por capacidad; el detalle vive en el enlace de la última
  columna. Si la línea no alcanza, el documento enlazado es la fuente.
- **No es el roadmap.** Lo que no está construido **no entra**. Un elemento diseñado y no construido
  aparece solo si el propio documento de diseño lo declara así, y se marca **(no construido)**.
- **No es la fuente de verdad del comportamiento.** La fuente es el código, el schema y el
  `CHANGELOG.md`. Este índice los indexa; cuando discrepen, gana la fuente y el índice se corrige.

## ¿Cómo se citan estos identificadores?

Cada área es una sección con ancla propia. Desde un ticket externo se cita la URL del documento más
el ancla del área, y el identificador de la fila:

```
CAP-85 · https://github.com/Gegolabs/vergis/blob/main/docs/capacidades.md#autorización
```

## ¿Cuál es la regla de los identificadores?

**`CAP-NN` estables, y jamás se reusan.** El número se asigna al agregar la fila y no cambia con
reordenamientos, renombres ni cambios de área — su único trabajo es que una cita sobreviva.

Una capacidad **retirada conserva su número** con estado `retirada` en [§Capacidades
retiradas](#capacidades-retiradas): su fila no se borra, porque la cita vieja tiene que poder
resolverse a «esto existió y ya no». Un número nunca se recicla para nombrar otra cosa.

`npm run capacidades:cotejo` hace cumplir la parte mecánica de esta regla — ver
[§¿Qué garantiza el cotejo?](#qué-garantiza-el-cotejo).

## ¿Cómo se lee la columna «Desde»?

La versión del `CHANGELOG.md` que publicó la capacidad. `≤0.9` cuando la capacidad es anterior al
registro fino y su versión exacta no se puede afirmar. La ortografía es una sola y el cotejo la hace
cumplir (#335): `≤0.9` · `—` (no construida) · `sin publicar` (con ` · X.Y.Z` si ya tiene versión
objetivo) · una o más versiones `X.Y.Z` unidas por ` · `, con paréntesis libres (`(#123)`). Una
versión debe existir como encabezado `## X.Y.Z` del `CHANGELOG.md`, y `sin publicar` no puede llevar
una versión ya cortada.

---

## Piezas del DSL

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-01` | Bloque de texto en Markdown | `markdown_block` | ≤0.9 | [validate.ts · `ELEMENT_TYPES`](../packages/mira/src/dsl/validate.ts) |
| `CAP-02` | Indicador — medida con número grande, acento y comparación | `kpi`, con `kpi.metric`, `kpi.comparison`, `kpi.accent`, `kpi.size` | ≤0.9 | [catalogo-elementos.md §1](catalogo-elementos.md) (distinción vs `dato`) |
| `CAP-03` | Atributo rotulado — par etiqueta + valor, nunca interactivo | `dato` (`label`, `value`, `format`) | 0.10.0 | [catalogo-elementos.md §1](catalogo-elementos.md) |
| `CAP-04` | Semáforo — rol visual de alerta con umbrales | `semaforo` (`thresholds.green` / `.yellow`) | ≤0.9 | [catalogo-elementos.md §5](catalogo-elementos.md) (cubre el rol de `alert`) |
| `CAP-05` | Tabla de datos | `table` (`data`, `columns[]`) | ≤0.9 | [arquitectura-multi-reporte.md §3](arquitectura-multi-reporte.md) |
| `CAP-06` | Barras de una métrica | `distribution` con `dimension` + `metric` | ≤0.9 | [catalogo-elementos.md §2](catalogo-elementos.md) |
| `CAP-07` | Barras agrupadas multi-métrica (formato ancho) | `distribution.metrics[]` (2+ series, `field` + `label`) | 0.10.0 | [catalogo-elementos.md §2](catalogo-elementos.md) |
| `CAP-08` | Series de barras desde una COLUMNA (formato largo) | `distribution.series: <campo>` | 0.18.0 | [catalogo-elementos.md §2 · «Series desde una COLUMNA»](catalogo-elementos.md) |
| `CAP-09` | Barras apiladas | `distribution.stacked: true` | 0.18.0 | [catalogo-elementos.md §2](catalogo-elementos.md) |
| `CAP-10` | Orientación de las barras | `distribution.orientation: horizontal \| vertical` | ≤0.9 | [catalogo-elementos.md §2](catalogo-elementos.md) |
| `CAP-11` | Líneas de 1..N series sobre un eje | `series` (`data`, `x`, `metrics[]`) | 0.10.0 | [catalogo-elementos.md §3](catalogo-elementos.md) |
| `CAP-225` | **Líneas desde una COLUMNA (formato largo)**: cada fila del dataset es `(x, serie, valor)` y las series salen de los valores de la columna; el número de líneas cambia con el dato (p. ej. las versiones que el usuario elige en un control multi). Mismo pliegue y misma cota que `CAP-08`/`CAP-33`; la celda ausente es un hueco, no un cero | `series.series: <campo>` + `series.value: <campo>` (excluyente con `metrics`; `series-series-metrics-collision`, `series-value-missing`, `series-value-without-series`, `series-series-not-field`, `series-series-field-dangling`, `series-value-field-dangling`) | 0.48.0 | [catalogo-elementos.md §3](catalogo-elementos.md) |
| `CAP-226` | **Nombre de la serie sobre cada línea**: rótulo con el nombre en el último punto con dato, a la derecha, con la altura repartida para que dos líneas que terminan juntas no se pisen; apagado por defecto (el render existente no cambia) | `series.names: true` (otro tipo → `series-names-not-boolean`) | 0.48.0 | [catalogo-elementos.md §3](catalogo-elementos.md) |
| `CAP-12` | Composición en rejilla | `layout: grid` + `columns` + `span` por elemento | ≤0.9 | [catalogo-elementos.md §1](catalogo-elementos.md) |
| `CAP-13` | Agregaciones declaradas sobre un dataset | `agg.op`: `sum` · `ratio` (`num`/`den`) · `avg` · `count` · `min` · `max` · `count_distinct` | ≤0.9 | [piece-types.ts · `Aggregation`](../packages/capabilities/src/piece-types.ts) |
| `CAP-14` | Columnas de tabla declaradas | `columns[]`: `field`, `label`, `format`, `align` | ≤0.9 | [arquitectura-multi-reporte.md §3](arquitectura-multi-reporte.md) |
| `CAP-15` | Override por columna de las afordancias automáticas | `sortable`, `searchable`, `filter` (booleano; string `vals \| num \| date` → CAP-191), `groupBy`, `colorscale` | 0.18.0 | [catalogo-elementos.md §4·bis](catalogo-elementos.md) |
| `CAP-16` | Tabla estática (sin runtime de interacción) | `table.interactive: false`; `single_row` como display puro | 0.8.0 | [CHANGELOG 0.8.0](../CHANGELOG.md) |
| `CAP-17` | Ancla de negocio de un dataset — **obsoleta y sin efecto** (el comentario es del PI): el esquema la sigue aceptando y la carga del spec emite un aviso de campo obsoleto | `data.<ds>.anchor` = `{ entity, key[], display }` | 0.13.0 | [capa-de-notas.md §4](capa-de-notas.md) |
| `CAP-18` | Identidad del PI | `identity.id`, `identity.display_name`, `identity.description`, `identity.owner`, `identity.tags` | ≤0.9 | [schema/mira-spec.schema.json](../schema/mira-spec.schema.json) |
| `CAP-19` | Clasificación del PI | `identity.classification`: `public` · `internal` · `confidential` · `regulated` | ≤0.9 | [schema/mira-spec.schema.json](../schema/mira-spec.schema.json) |
| `CAP-20` | Versión del PI, visible en el pie de la bandeja | `identity.version` | 0.2.1 | [CHANGELOG 0.2.1](../CHANGELOG.md) |
| `CAP-21` | Slug de URL derivado del código del PI | `identity.code` | 0.18.0 | [CHANGELOG 0.18.0 (#207)](../CHANGELOG.md) |
| `CAP-22` | Contrato de datos de un dataset | `data.<ds>.capability` + `params` + `shape` | ≤0.9 | [arquitectura-multi-reporte.md §2](arquitectura-multi-reporte.md) |
| `CAP-23` | Bloques de calidad y de entrega del spec | `quality` (frescura: `watermark_field`, `max_age`, `timezone`; sin `max_age` la marca de agua declara el corte del header sin SLA ni banner, #411) · `delivery.render[]` | ≤0.9 | [schema/mira-spec.schema.json](../schema/mira-spec.schema.json) |
| `CAP-24` | Canales de entrega **declarados en el DSL y sin implementación** — **(no construido)** | `delivery.channels[]` | — | [mejoras-diagnostico.md §Brechas de cobertura](mejoras-diagnostico.md) |
| `CAP-25` | Elementos diseñados y **no construidos**, con su disparador escrito | `narrative` · `alert` · `comparison` — **(no construido)** | — | [catalogo-elementos.md §5](catalogo-elementos.md) |

## Formatos y orden

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-26` | Entero con separador de miles es-CL, seguro sobre `BIGINT` servido como string | `format: int_0` | 0.4.0 | [table-runtime.ts · `vtFormat`](../packages/capabilities/src/table-runtime.ts) |
| `CAP-27` | Porcentaje con un decimal | `format: percent_1` | ≤0.9 | [table-runtime.ts · `vtFormat`](../packages/capabilities/src/table-runtime.ts) |
| `CAP-28` | Porcentaje redondeado | `format: percent` | ≤0.9 | [table-runtime.ts · `vtFormat`](../packages/capabilities/src/table-runtime.ts) |
| `CAP-29` | Magnitud abreviada es-CL (`1,2M` · `340K` · `2.500M`; sin «B» a propósito) | `format: abbr` | 0.10.0 | [catalogo-elementos.md §2 · «Formato `abbr`»](catalogo-elementos.md) |
| `CAP-30` | Fecha recortada a `YYYY-MM-DD`. **El recorte es automático** para un `Date` o un string ISO; el token `format: date` que documenta el `dato` no tiene rama propia en el formateador | `format: date` (documentado); recorte por defecto de `vtFormat` | 0.10.0 | [catalogo-elementos.md §1](catalogo-elementos.md) · [table-runtime.ts](../packages/capabilities/src/table-runtime.ts) |
| `CAP-31` | Orden declarable de las categorías de un chart, vocabulario cerrado | `sort: magnitude` (default) · `sort: chrono` (manda el `ORDER BY`) · `sort: value:<serie>` | 0.18.0 | [catalogo-elementos.md §2 · «`sort`»](catalogo-elementos.md) |
| `CAP-32` | Cota top-N de categorías con colapso en «(otros)», sumando cada serie por separado | `CHART_MAX_BARS` (30) — convención de plataforma, no se declara | 0.10.0 | [catalogo-elementos.md §2](catalogo-elementos.md) |
| `CAP-33` | Cota de series con colapso en «(otras)», atada al tamaño de la paleta | `CHART_MAX_SERIES` (8) | 0.18.0 | [catalogo-elementos.md §2](catalogo-elementos.md) |
| `CAP-34` | Corte as-of del documento en la cabecera | «Datos al …» — convención de plataforma | 0.14.0 | [CHANGELOG 0.14.0 (#108)](../CHANGELOG.md) |

## Filtros y facetas

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-35` | Control de cabecera **server-side**: fija un alcance que se inyecta como `:ctx.<id>` en las queries | `controls[]`, con `controls[].id` y `controls[].source` | 0.2.0 | [superficie-de-estado.md §4·bis](superficie-de-estado.md) |
| `CAP-36` | Rótulo del control en la banda de contexto | `controls[].label` | 0.2.0 | [superficie-de-estado.md §3](superficie-de-estado.md) |
| `CAP-37` | Llaves alternativas del mismo alcance (dos sellos, un alcance) | `controls[].param` | 0.9.0 | [superficie-de-estado.md §7·1](superficie-de-estado.md) |
| `CAP-38` | Etiqueta de la opción tomada de otro campo del mismo dataset | `controls[].display` | 0.9.0 | [superficie-de-estado.md §7](superficie-de-estado.md) |
| `CAP-39` | Valor inicial del control: computado (`max` / `min` / `first`) o **literal del dominio** | `controls[].default` | 0.9.0 · 0.22.0 (#246: literal alcanzable) | [CHANGELOG 0.22.0](../CHANGELOG.md) |
| `CAP-40` | Valor inicial designado **por el dato** (columna booleana del mismo dataset) | `controls[].defaultField` | 0.22.0 (#235) | [superficie-de-estado.md §7·3](superficie-de-estado.md) |
| `CAP-41` | Control de selección múltiple | `controls[].single` (false ⇒ checkboxes en la bandeja) | 0.8.0 | [superficie-de-estado.md §5](superficie-de-estado.md) |
| `CAP-42` | Filtro de bandeja **server-side**: sustracción opcional que re-ancla el documento (`:flt.<id>`) | `filters[]`, con `filters[].id` y `filters[].source` | 0.18.0 (#82) | [superficie-de-estado.md §4·bis · «El bloque `filters:`»](superficie-de-estado.md) |
| `CAP-43` | Rótulo del filtro de bandeja | `filters[].label` | 0.18.0 | [superficie-de-estado.md §4·bis](superficie-de-estado.md) |
| `CAP-44` | Columna que el predicado filtra, distinta del catálogo de opciones | `filters[].column` | 0.18.0 | [superficie-de-estado.md §4·bis](superficie-de-estado.md) |
| `CAP-45` | Filtro de bandeja de selección múltiple | `filters[].multi` | 0.18.0 | [superficie-de-estado.md §4·bis](superficie-de-estado.md) |
| `CAP-46` | Cascada: la selección de un filtro condiciona las opciones de otro | `filters[].depends_on` | 0.18.0 | [superficie-de-estado.md §4·bis](superficie-de-estado.md) |
| `CAP-222` | **Rótulo de las opciones de un filtro de bandeja** tomado de otro campo del mismo catálogo: la bandeja, el chip activo y el buscador muestran y buscan el rótulo; el bind, el saneo y la URL siguen sobre el valor. Rótulo vacío → el valor; rótulos repetidos → « rótulo (valor) ». Sin `display`, el render es el de antes | `filters[].display` (`data.<dataset>.<campo>`, mismo dataset que `source`) | 0.46.0 (#420) | [catalogo-elementos.md §4·octies](catalogo-elementos.md) |
| `CAP-47` | Facetas **client-side** sobre el dato ya materializado (checkboxes de la bandeja) | `interactions.filters[]` (`dataset`, `field`, `label`, `multi`) | ≤0.9 | [superficie-de-estado.md §4·bis](superficie-de-estado.md) |
| `CAP-48` | Tope de materialización client-side (por encima, las facetas no se materializan) | `VERGIS_INTERACTIVE_MAX_ROWS` | ≤0.9 | [server/config.ts](../server/config.ts) |
| `CAP-49` | Chips removibles del filtro activo en la cara del documento, imprimibles | chips `vflt` (× por valor o por filtro) | 0.14.0 (#114) | [superficie-de-estado.md §4](superficie-de-estado.md) |
| `CAP-50` | Facetas plegables con tope de opciones visibles y buscador local | tope de 12 + buscador (`.faceta-options`, CSS-only) | 0.18.0 (#209) | [CHANGELOG 0.18.0](../CHANGELOG.md) |
| `CAP-51` | Carry del alcance y de los filtros en TODA navegación (páginas, drills, chips) | `?ctx.<param>=…` y `&flt.<id>=…` | 0.9.0 | [superficie-de-estado.md §4](superficie-de-estado.md) |
| `CAP-52` | Cascada `narrows:` entre controles — **(no construido)** | `narrows:` | — | [superficie-de-estado.md §7·2](superficie-de-estado.md) |
| `CAP-184` | **Filtros de número** en el embudo de una columna numérica (atajos `> 0` / `< 0` / `= 0` + operador `mayor que` · `menor que` · `entre` · `igual a`), con chip legible removible | convención de plataforma, decidida por el dato (`vtIsNumericCol`) — no se declara en el spec | 0.24.0 | [catalogo-elementos.md §4·ter](catalogo-elementos.md) |
| `CAP-185` | **Rango de fechas** en el embudo de una columna de fecha ISO (`Desde` / `Hasta` inclusivos + atajos `Este mes` · `Mes anterior` · `Últimos 30 días`), con chip legible removible | convención de plataforma, decidida por el dato (`vtIsDateCol`, evaluada después de `vtIsNumericCol`) — no se declara en el spec | 0.25.0 | [catalogo-elementos.md §4·ter](catalogo-elementos.md) |
| `CAP-191` | **Total al pie de la tabla por columna** (`sum` · `avg` · `count`), en los tres modos de render (interactivo, estático, papel) y **recalculado con los filtros de la bandeja** | `table.columns[].total` (opt-in por columna; `true` es alias de `sum`) | 0.28.0 | [catalogo-elementos.md §4·quáter](catalogo-elementos.md) |
| `CAP-192` | **Clase de embudo declarada por columna** (`filter: vals \| num \| date`), prevalece sobre la heurística del dato — la salida para los identificadores numéricos (`Id Persona`, folio, número de documento), a los que «Positivos / Negativos / En cero» no les dice nada | `columns[].filter: vals \| num \| date` (el booleano conserva su significado de override del auto-on) | 0.29.0 | [catalogo-elementos.md §4·ter](catalogo-elementos.md) |
| `CAP-193` | **Subtotal por grupo en la fila de cabecera de cada nivel de agrupación** (columnas con `total`), mismo cálculo que el pie y sigue a los filtros | `table.columns[].total` + agrupación del usuario en la bandeja (opt-in doble; sin vocabulario nuevo en el spec) | `0.29.0` | [catalogo-elementos.md §4·quinquies](catalogo-elementos.md) |
| `CAP-221` | **Negativos en rojo por convención de plataforma**: toda cifra cuyo valor **mostrado** es negativo se pinta con el token `--neg` en celdas, total al pie, subtotales de grupo, `kpi` y `dato`, en el SSR y tras re-render del cliente (una sola función de decisión, `vtIsNeg`). Salida por columna o elemento con `negative: plain` | sin env; `table.columns[].negative`, `kpi.negative`, `dato.negative` (solo `plain`; otro valor → `negative-invalid`) | 0.46.0 (#421) | [catalogo-elementos.md §4·septies](catalogo-elementos.md) |
| `CAP-224` | **Color de celda por valor categórico**: una columna de `table` declara `tones: {<valor>: <tono>}`; el valor se compara sin mayúsculas, tildes ni espacios de borde, con tonos del sistema de diseño (contraste AA en claro, oscuro y papel) y el texto siempre visible; un valor sin tono queda neutro. Una sola función de decisión para SSR y cliente (`vtToneCls`) | sin env; `table.columns[].tones` (tonos `green · blue · red · yellow · orange · purple · gray · neutral`; otro → `table-column-tone-unknown`) | 0.47.0 (#441) | [catalogo-elementos.md §4·nonies](catalogo-elementos.md) |
| `CAP-230` | **Orden de los grupos por un campo que no se muestra**: la columna que agrupa declara el campo del dataset que ordena sus grupos; el grupo se rotula con la columna y se ordena por ese campo, en cada nivel de una agrupación multinivel y venga de donde venga la agrupación (bandeja, vista guardada, regreso del detalle). Numérico si todos los valores son números. Sin declarar, el orden natural de la etiqueta | sin env; `table.columns[].sortBy: <campo>` (implica `groupBy`; no es un nombre → `table-column-sortby-invalid`; con `groupBy: false` → `table-column-sortby-ungroupable`; con `interactive: false` → `table-column-sortby-static`; fuera de `shape.fields` → `table-column-sortby-unknown`) | 0.51.0 (#480) | [catalogo-elementos.md §4·undecies](catalogo-elementos.md) |
| `CAP-227` | **Grupos que nacen colapsados al agrupar**: la tabla declara que, cuando el lector agrupa desde la bandeja, cada grupo nace colapsado (solo su cabecera con conteo y subtotales) y el clic abre su detalle; un grupo que aparece después nace como dice el defecto; lo abierto sobrevive a la ida y vuelta del detalle | sin env; `table.group.start: collapsed \| expanded` (defecto `expanded`; otro → `table-group-start-unknown`; con `interactive: false` → `table-group-static`) | 0.49.0 | [catalogo-elementos.md §4·decies](catalogo-elementos.md) |
| `CAP-235` | **Tabla jerárquica declarada en el spec**: la tabla abre agrupada por los niveles que declara (`by`), en el orden de su campo oculto si lo tiene; con `label`, una sola columna de rótulos con sangría (las columnas de nivel se ocultan y la cabecera de grupo muestra solo el valor); `open` abre hasta una profundidad; el subtotal va en la cabecera (`head`) o en una fila de cierre bajo el detalle (`foot`, que vuelve a la cabecera al colapsar). «Limpiar todo» vuelve a lo declarado; una vista guardada con niveles y el regreso del detalle mandan | sin env; `table.group: { by: [campo, …], label: <campo>, open: <n \| all>, subtotal: head \| foot }` (rechazos `table-group-by-*`, `table-group-label-*`, `table-group-open-invalid`, `table-group-start-open`, `table-group-subtotal-unknown`, `table-group-static`) | 0.51.0 (#45) | [catalogo-elementos.md §4·terdecies](catalogo-elementos.md) |
| `CAP-240` | **La tabla en papel se ajusta al ancho de la hoja, y si se parte repite la columna que identifica la fila**: en el PDF (A4 apaisado) el servidor elige la letra más grande con que la tabla cabe entera (13, 10, 9, 8 o 7 px); si ni a 7 px cabe, la parte en bloques de columnas, cada uno con su rótulo, su pie de totales y las columnas de identificación repetidas. Se repiten las que declaran `rowHeader: true`; si ninguna, las `groupBy: true`; si tampoco, la primera columna con más de un valor. El papel declara la forma en una línea bajo el título | sin env; `table.columns[].rowHeader` (booleano; otro valor → `table-column-rowheader-invalid`) | 0.55.0 (#84; la regla nace en 0.54.0 con tres escalones) | [catalogo-elementos.md §4·quaterdecies](catalogo-elementos.md) |

## Vistas multi-página

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-53` | PI multi-vista con barra de navegación | `pages[]` (`id`, `title`, `piece`), URL `?page=<id>` | ≤0.9 | [arquitectura-multi-reporte.md §1](arquitectura-multi-reporte.md) |
| `CAP-54` | Contexto exigido por una página | `pages[].context[]` | ≤0.9 | [schema/mira-spec.schema.json](../schema/mira-spec.schema.json) |
| `CAP-55` | Drill-through de una fila a otra vista, pasando claves de contexto | `drills[]` = `{ to, by[], label }` (clave simple o compuesta) | 0.2.0 | [CHANGELOG 0.2.0](../CHANGELOG.md) |
| `CAP-223` | **Contexto del drill visible, regreso con su ruta y estado de la tabla al volver**: sellos de solo lectura por clave de `context` (nombre resuelto del dato de la vista destino, nunca de la URL), migas `← vista de origen` con su ctx y filtros (cadena de hasta 3), y orden, facetas, búsqueda, agrupación y scroll restituidos al volver por atrás o por miga | `pages[].context[]` como objeto `{ key, label?, display? }` (o string); query `from` y `vret` (las pone la plataforma); evento `mira-context-display-missing` | 0.46.0 (#422) | [superficie-de-estado.md §3·bis](superficie-de-estado.md) |
| `CAP-228` | **Cabecera de navegación en toda vista**: botones «← Volver» (a la vista de origen del drill; sin origen no aparece), «Inicio» (la primera vista del PI) y «Catálogo» (el listado de PI, que dejó la bandeja); con dos o más niveles de drill, la ruta de migas debajo. Los filtros de bandeja conservan el registro del drill y su regreso | plataforma (`<nav class="vnav">`), sin declaración en el spec | 0.50.0 | [CHANGELOG · 0.50.0](../CHANGELOG.md) |
| `CAP-56` | PI de una sola vista | `piece` (excluyente con `pages`) | ≤0.9 | [schema/mira-spec.schema.json](../schema/mira-spec.schema.json) |

## Bandeja

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-57` | La convención: **cara = estado · bandeja = maquinaria · print = estado como texto** | banda de contexto `vctxbar` + bandeja lateral | 0.8.0 | [superficie-de-estado.md §1](superficie-de-estado.md) |
| `CAP-58` | Sello de alcance clickeable (la banda de contexto ES el selector) | `vctxbar` con `<select>` / `<details>` nativos | 0.8.0 | [superficie-de-estado.md §3](superficie-de-estado.md) |
| `CAP-234` | **Filtros fijados en la cabecera**: el dueño del PI fija desde la bandeja hasta dos filtros de servidor, que se ven además en la barra superior con su valor («Sin filtrar», el rótulo, «2 de 31») y se operan ahí; son el mismo filtro de la bandeja (un solo `flt.<id>`), no emiten chip y no cambian el papel. Se guarda en el gobierno del PI, no en la spec; `/config` lista los fijados y los huérfanos | alfiler en el título de cada filtro de la bandeja (solo el dueño, solo con store de gobierno) · `POST /<slug>/config/fijados` · tabla `pi_pinned_filter` · tope `PI_PINNED_FILTERS_MAX = 2` · eventos `pi-config-pin`, `mira-pin-missing`, `mira-pin-store-error` | 0.51.0 | [superficie-de-estado.md §3·ter](superficie-de-estado.md) |
| `CAP-238` | **Barra superior fija y bandeja por intención**: todo PI vivo y el catálogo llevan la misma barra (`position: sticky`) con la marca de la plataforma (→ catálogo, también con un solo PI; la de la organización puede ir a su izquierda), `<código> · <nombre>` del PI (→ su vista de entrada), la vista actual, la bandeja, el avatar y la marca de la organización (sin destino declarado, sin enlace); el theme pone colores, no estructura. La bandeja tiene cuatro tabs: Controles (solo filtrar) · Vista (vistas guardadas y «Sacar una copia»: «Crear reporte», PDF y CSV juntos) · Comentarios (el hilo del PI, con el contador; solo con identidad y almacén) · Config (apariencia). En papel y en el reporte congelado no hay barra | `VERGIS_BRAND` → `plataforma: { nombre, logo }` · `organizacion: { nombre, logo, url, lado }` (`lado: izquierda \| derecha`, omitido ⇒ derecha; recargable en caliente; sin él, `VERGIS_INDEX_TITLE`/`VERGIS_INDEX_LOGO`); ruta `/?catalogo` | 0.53.0 (#72) · 0.53.3 (#85: `lado`) | [CHANGELOG · 0.53.0](../CHANGELOG.md) |
| `CAP-59` | Kit de afordancias de la bandeja: buscar · agrupar · limpiar (el CSV, en «Sacar una copia» desde CAP-238) | tab «Controles» de la bandeja | 0.8.0 | [superficie-de-estado.md §5](superficie-de-estado.md) |
| `CAP-60` | Selector de tabla objetivo cuando hay ≥2 tablas interactivas | selector del kit | 0.8.0 | [superficie-de-estado.md §5](superficie-de-estado.md) |
| `CAP-61` | Orden, búsqueda global y por columna, y agrupación en la tabla | runtime de tabla (`vtApply`) | ≤0.9 | [table-runtime.ts](../packages/capabilities/src/table-runtime.ts) |
| `CAP-62` | Contador de filas al pie de cada tabla, imprimible | pie discreto de la tabla | 0.8.0 | [superficie-de-estado.md §5](superficie-de-estado.md) |
| `CAP-229` | **La caja de la tabla mide hasta el borde inferior de la pantalla**, descontando lo que tiene encima y su pie: la barra horizontal y las últimas filas quedan a la vista al cargar | runtime de tabla (`vtFitHeight`), sin declaración en el spec | 0.50.0 | [CHANGELOG · 0.50.0](../CHANGELOG.md) |
| `CAP-63` | Selector de **Apariencia** (paleta del theme), persistido por reporte | grupo «Apariencia» de la bandeja + `localStorage` | 0.10.0 | [catalogo-elementos.md §4](catalogo-elementos.md) |
| `CAP-64` | Color de magnitud en tablas, encendido por el lector y apagado por defecto | interruptor de la bandeja; `--mag` / `--mag-h` / `--mag-s` del theme | 0.18.0 (#210) | [catalogo-elementos.md §4·bis](catalogo-elementos.md) |
| `CAP-65` | Descargar CSV de la **vista actual** (separador `;`, BOM UTF-8, anti formula-injection; números con coma decimal y las columnas `int_0` redondeadas como en pantalla, desde 0.54.1) | botón «CSV» de «Sacar una copia», tab «Vista» de la bandeja (CAP-238) | 0.7.0 (#61) · 0.54.1 (#87: coma decimal) | [CHANGELOG 0.7.0 · 0.14.0 · 0.54.1](../CHANGELOG.md) |
| `CAP-66` | Descargar **PDF** server-side del documento con su alcance y filtros | `GET /<slug>/pdf`; requiere `VERGIS_PDF_SERVICE_URL` (sidecar WeasyPrint) | 0.14.0 (#65) | [CHANGELOG 0.14.0](../CHANGELOG.md) |
| `CAP-67` | Modo **print**: mismo pipeline, sin maquinaria ni scripts, tablas completas | `print: true` (render dedicado; `TABLE_PRINT_MAX_ROWS`) | 0.14.0 (#65) | [piece-types.ts · `RenderParams.print`](../packages/capabilities/src/piece-types.ts) |
| `CAP-68` | **Vistas guardadas** de una tabla, con vista por defecto fijable | tab «Vista» de la bandeja (★ = por defecto, ↻ actualizar, × eliminar); persistidas por reporte | ≤0.9 | [table-runtime.ts](../packages/capabilities/src/table-runtime.ts) |
| `CAP-69` | Faceta por columna desde el encabezado de la tabla (popover con buscador) | popover del `<th>` («Buscar valor…», «Todos» / «Limpiar») | ≤0.9 | [table-runtime.ts](../packages/capabilities/src/table-runtime.ts) |
| `CAP-70` | Doble pista de versión en el pie de la bandeja | versión del PI + `Mira v<versión>` (de `package.json`) | 0.2.1 | [CHANGELOG 0.2.1](../CHANGELOG.md) |

## Gráficos

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-71` | Render server-side a SVG estático (Vega-Lite → Vega → SVG) con caché LRU | pipeline de `render-chart` — imprime sin trabajo extra | ≤0.9 | [catalogo-elementos.md](catalogo-elementos.md) (cabecera) |
| `CAP-72` | Rótulo de valor sobre cada marca, pre-computado server-side | convención de plataforma; usa el `format` del chart, si no `abbr` | 0.10.0 | [catalogo-elementos.md §2 · «Rótulos de valor»](catalogo-elementos.md) |
| `CAP-73` | Anti-colisión de rótulos (rotar/omitir, carril por posición del punto) | decisión del motor — **no se declara por spec** | 0.16.0 (#166) | [catalogo-elementos.md §2](catalogo-elementos.md) |
| `CAP-74` | Paleta categórica de series del theme, con re-color en vivo por variable CSS | token `chartSeries`; `Theme.chartTokensByPalette`; `--chart-*` | 0.10.0 · 0.16.0 | [catalogo-elementos.md §4](catalogo-elementos.md) |
| `CAP-75` | Fondo y theme por tipo de PI, conmutables por la instancia | `VERGIS_THEME_REPORT` / `VERGIS_THEME_DASHBOARD` (`theme[@paleta]`) | 0.10.0 | [catalogo-elementos.md §4](catalogo-elementos.md) |
| `CAP-76` | Render de gráficos **sin E/S**: gate declarativo y loader que niega red y disco | gate del render de charts | 0.16.0 | [CHANGELOG 0.16.0](../CHANGELOG.md) |
| `CAP-208` | **Total de cada barra apilada**, rotulado fuera de la barra en la punta de su signo (sobre/bajo en vertical, derecha/izquierda en horizontal): Σ de los segmentos, incluida «(otras)», con el formato del chart (si no `abbr`), siempre visible (carriles, lienzo que se ensancha) y repetido en el tooltip de cada segmento | encendido por defecto en `distribution.stacked: true`; `distribution.totals: false` lo apaga | 0.38.0 | [catalogo-elementos.md §2 · «Total de cada barra apilada»](catalogo-elementos.md) |
| `CAP-216` | **Rótulo de columna de tabla derivado del dato**, resuelto por request con el `ctx` vigente desde la primera fila del dataset; resuelto vacío cae al literal sin llaves o al `field`, nunca a un `{{data.…}}` crudo | `table.columns[].label: "{{data.<dataset>.<campo>}}"` | 0.40.0 (#377) | [catalogo-elementos.md §4·sexies](catalogo-elementos.md) |
| `CAP-220` | **Posición de la leyenda declarable por spec**: arriba en filas por defecto (CV-05) o a la derecha y vertical, con rótulos enteros hasta 25 caracteres; vocabulario cerrado, un valor fuera de él rechaza el spec | `distribution.legend` · `series.legend`: `top` (default) · `right` | 0.45.0 (#365) | [catalogo-elementos.md §2 · «¿Dónde va la leyenda?»](catalogo-elementos.md) |

## Comentarios y anotaciones

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-77` | **Reporte**: congelar la vista tal como se ve (filas, forma, recorte, fecha del dato, versión del spec, autoría), solo con «Crear reporte» | `POST /<slug>/reporte` (`POST /<slug>/imprimir` se retiró en 0.54.0), `GET /reportes` | 0.13.0 | [capa-de-notas.md §3](capa-de-notas.md) |
| `CAP-78` | **Anotación** sobre un reporte, con respuestas: una fila, varias filas de una tabla (hasta 500, desde 0.54.0), una celda, el total de una columna, un indicador o el reporte completo; la fila se identifica por su posición en el congelado; su autor la edita o la borra, entera | `POST /reportes/<id>/anotaciones` con `objetivo` `impresion` · `fila` (con `filas`) · `celda` · `agregado`; `POST /reportes/<id>/anotaciones/<nid>/editar` · `/borrar` | 0.13.0 | [capa-de-notas.md §3](capa-de-notas.md) |
| `CAP-80` | Compartir un reporte: solo el dueño, auditado y revocable hacia adelante | `/reportes/<id>/compartir` · `/revocar` | 0.13.0 | [capa-de-notas.md §5](capa-de-notas.md) |
| `CAP-81` | «Mis reportes» en el menú del avatar | entrada del menú + `GET /reportes` (`/impresiones…` responde 301 a `/reportes…`) | 0.13.0 | [capa-de-notas.md §6](capa-de-notas.md) |
| `CAP-82` | Retención y purga de reportes | setting de plataforma `notas_retencion_impresiones` (`P12M`; purga al arranque y cada 24 h) | 0.13.0 | [capa-de-notas.md §8](capa-de-notas.md) |
| `CAP-83` | Configuración de comentarios y anotaciones | `VERGIS_NOTES_DB`, `VERGIS_CSRF_SECRET` | 0.13.0 | [capa-de-notas.md §8](capa-de-notas.md) |
| `CAP-236` | **Comentario del PI**: un hilo por PI, con respuestas, que lee y escribe quien puede abrir el PI (quien no, 404); cada comentario guarda la vista y la fecha del dato en que se escribió como contexto de lectura, no como ancla; el autor edita o borra lo suyo. La bandeja del PI vivo trae exactamente «Crear reporte» y «Comentar el PI» (con el número de comentarios); no hay marcador por fila ni gesto de anotar en el PI vivo (`POST /<slug>/notas` responde 410). Los comentarios por registro de versiones anteriores quedan como legado, listados en `/admin/plataforma` | `GET` · `POST /<slug>/comentarios`; `POST /<slug>/comentarios/<id>/editar` · `/borrar`; esquema de notas 2 (`nota.pi_slug`, `page`, `watermark`, `legado`) | 0.51.0 (#69) | [capa-de-notas.md §4](capa-de-notas.md) |
| `CAP-239` | **El reporte es un documento de la plataforma**: su vista lleva la barra de CAP-238 (vista «Reportes › <nombre>», botón «Anotaciones N») y la identificación del reporte (nombre, PI y vista, fecha del dato, autor) con PDF, CSV y Compartir; sin la cabecera del theme, con el theme del PI. Las anotaciones se ven junto a lo que anotan: marca al final de la fila anotada (con cuántas), esquina en la celda o el total, marca en el indicador, globo con el hilo y el campo para anotar en el lugar, franja «Sobre el reporte completo» arriba del cuerpo e índice en el orden del documento en la bandeja; varias filas se eligen con Shift/Ctrl + clic o con casillas. **Un solo nombre** en la lista, el detalle, lo compartido y el PDF, que el autor puede cambiar. El PDF lleva cabecera de documento y pie con «Página N de M» | `GET /reportes/<id>`; `POST /reportes/<id>/renombrar`; render `reporte` (`ReporteDocumento`) y `documento` en `Theme.wrap`; columna `impresion.nombre` (esquema de notas 2, sin subirlo); eventos `reporte-renombrar`, `reporte-anotacion-editar`, `reporte-anotacion-borrar` | 0.54.0 (#75, #76, #77, #79, #80) | [capa-de-notas.md §3](capa-de-notas.md) · [CHANGELOG · 0.54.0](../CHANGELOG.md) |
| `CAP-237` | **El reporte se descarga en PDF y en CSV** desde su vista (grupo «Descargar»), los dos desde el congelado y nunca desde el dato vivo, con la misma autorización que verlo (quien no puede, `404` en las dos rutas). El PDF va por el sidecar del PI, en papel y con la cabecera del reporte; el CSV, una tabla por descarga con la regla del CSV del PI. Las anotaciones no viajan | `GET /reportes/<id>/pdf` (requiere `VERGIS_PDF_SERVICE_URL`) · `GET /reportes/<id>/csv[?tabla=t<k>]`; evento `reporte-descargar` | 0.52.0 (#71) | [capa-de-notas.md §3](capa-de-notas.md) |

## Autorización

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-85` | RLS multi-PI **data-anchored, default-deny**: la política se ancla al dato, el spec es authz-blind | `entidades.yaml` + policy store; motores ClickHouse y Fabric push-down | ≤0.9 | [gobierno-permisos.md §6](gobierno-permisos.md) |
| `CAP-86` | Modelo de tres estados del gobierno (declarado · aplicado · efectivo) | `GovernanceStore` | ≤0.9 | [gobierno-permisos.md §1](gobierno-permisos.md) |
| `CAP-87` | Dos capas ortogonales: gate de **artefacto** (¿puede abrir el PI?) y RLS de **dato**, en AND y sin bypass | `VERGIS_PI_ACL` enciende el ACL de artefacto; `canOpenPi` + RLS | ≤0.9 | [gobierno-permisos.md §3](gobierno-permisos.md) |
| `CAP-88` | Roles de PI anidados y visibilidad por PI | roles (`viewer` · `collaborator` · `owner`) y visibilidad | ≤0.9 | [gobierno-permisos.md §4](gobierno-permisos.md) |
| `CAP-89` | Grupos gestionados por Mira (no grupos AAD), administrables sin reiniciar | `/admin/grupos`; pertenencia resuelta por request | 0.17.0 (#183) | [gobierno-permisos.md §4](gobierno-permisos.md) |
| `CAP-90` | Rol admin de plataforma, con semilla y **revocación in-app** | `VERGIS_ADMIN_SEED`; tombstone `admin_seed_removed` + aviso de drift | 0.17.0 (#182) | [gobierno-permisos.md §5](gobierno-permisos.md) |
| `CAP-91` | Mapa identidad→claims administrado desde la plataforma, con escritura auditada | superficie admin de identidades | 0.16.0 (#159) | [CHANGELOG 0.16.0](../CHANGELOG.md) |
| `CAP-92` | Claim como **conjunto** (doble pertenencia), con la negación explicada por cardinalidad | claims del gate | 0.16.0 (#165) | [CHANGELOG 0.16.0](../CHANGELOG.md) |
| `CAP-93` | Control por **columna**: vista de máscara + Dynamic Data Masking (no soportado en ClickHouse) | `vw_mask_<tabla>` + DDM; preflight que nombra los objetos | 0.16.0 · 0.17.0 (#163) | [gobierno-permisos.md §6·bis](gobierno-permisos.md) |
| `CAP-94` | Separación de planos persona/máquina, y `GRANT UNMASK` granular por columna | `GRANT UNMASK ON [esquema].[tabla]([columna])` | 0.21.0 · 0.22.0 (#238) | [gobierno-permisos.md §6·bis](gobierno-permisos.md) |
| `CAP-95` | Diagnóstico visual de la máscara, que no colapsa dos causas | `•••` = persona sin derecho · `xxxx` = capacidad ausente | 0.21.0 (#238) | [CHANGELOG 0.21.0](../CHANGELOG.md) |
| `CAP-96` | `grant: all` como política explícita, sin tomar de rehén una columna de negocio | `grant: all` | 0.19.0 (#164) | [CHANGELOG 0.19.0](../CHANGELOG.md) |
| `CAP-97` | Herencia de gobierno vista→base | vista-contrato `WITH SCHEMABINDING` sobre tablas gobernadas | 0.4.0 (#54) | [gobierno-permisos.md §6·bis](gobierno-permisos.md) |
| `CAP-98` | Fail-closed **por PI**: el PI que no verifica su RLS responde 503 con motivo; los demás siguen | `piBlocked` → 503 | 0.4.0 (#52) | [arquitectura-multi-reporte.md §3](arquitectura-multi-reporte.md) |
| `CAP-99` | Gate del proxy por token, con comparación en tiempo constante | `VERGIS_GATE_SECRET` / header `x-gate-token` | 0.12.0 | [gobierno-permisos.md §4](gobierno-permisos.md) |
| `CAP-231` | **Identidades de servicio: una máquina lee la plataforma con un token propio, sin suplantar a nadie ante el proxy.** Un admin declara `servicio:<nombre>` con patrocinador, PIs que abre (o `*`), superficies (`healthz`, `novedades`, `contrato`, `estatico:<prefijo>`), claims de RLS explícitos (sin claims, cero filas gobernadas) y vencimiento ≤ 90 días; emite tokens `vgs_<instancia>_<id>_<secreto>` (el secreto se muestra una vez; el store guarda su hash) y los revoca. El borde desvía `^Bearer\s+vgs_` al conmutador sin pasar por el SSO, borrando toda `X-Forwarded-*` y `X-Gate-Token`; el nodo verifica el token **antes de toda ruta**, `/healthz` incluido: inválido, vencido o revocado = 401, nunca la caída a las cabeceras; más de una cabecera `Authorization` = 401. Una identidad de `lectura` solo lee (403 a todo no-GET/HEAD antes del handler; la de `escritura`, desde 0.56.0, es CAP-241), nunca gestión (`/admin`, `/cargar`, config por PI, Miranda, Consola, reportes y comentarios: 403), alcance por PI y por superficie (403); un token válido es la otra vía del gate A10. Cada request queda en un registro encadenado por anillo | `VERGIS_SERVICE_IDENTITIES=<instancia>`; `Authorization: Bearer vgs_…`; `/admin/servicio`; `servicio-accesos.<anillo>.log`; `/contrato.servicio`; bloque `>>> servicio` de `deploy/Caddyfile.reference` | 0.51.0 | [gobierno-permisos.md §5·bis](gobierno-permisos.md) |
| `CAP-232` | **Cabeceras de agente por el gate (G3)**: el nodo cuenta las requests que llegan por el camino del proxy con un `X-Forwarded-Email` de una lista de agentes —direcciones que no son usuarios del IdP—, deja un evento `cabecera-de-agente` y publica el conteo. Mide, no bloquea | `VERGIS_AGENT_EMAILS`; `/contrato.servicio.cabecerasDeAgente` | 0.51.0 | [gobierno-permisos.md §5·bis](gobierno-permisos.md) |
| `CAP-100` | Identidad de desarrollo inyectable, inerte si el gate está activo | `VERGIS_DEV_IDENTITY` (`email` o `email:grupo1,grupo2`) | 0.12.0 | [gobierno-permisos.md §4 · «Identidad de desarrollo»](gobierno-permisos.md) |
| `CAP-101` | Custodios de un dominio, admitiendo grupos | `stewards:` (`ana@ga.test` o `group:<grupo>`) + `VERGIS_DEFAULT_STEWARD_GROUPS` | 0.17.0 (#183) | [gestion-de-dominio.md §1](gestion-de-dominio.md) |
| `CAP-102` | Pertenencia del proceso al dominio exigida en las acciones de Frescura | predicado fail-closed heredado de la fuente que ingesta | 0.22.0 (#253) | [CHANGELOG 0.22.0](../CHANGELOG.md) |
| `CAP-198` | **Consola SQL: T-SQL libre sobre un Conector registrado, acotado por la misma RLS que un PI.** Ejecuta bajo un **principal de consola** propio del Conector (jamás el de serving, que es Admin), con los claims del ingeniero en `SESSION_CONTEXT` marcado `@read_only` y una conexión dedicada que se cierra. Un Conector se ofrece **solo si se mide** que su principal no puede escribir, que toda tabla base tiene política nativa —**medido bajo el principal de serving**, porque el gobierno es propiedad del terreno y `sys.security_policies` está filtrada por permiso (#340); si el principal que sondea no puede ver la vista, el Conector se rechaza por «no se pudo medir el gobierno», que NO es «no hay política»— y que el motor honra `@read_only`. Una tabla base cuenta como **cubierta** por `SECURITY POLICY` **o** porque el principal de consola no tiene `SELECT` sobre ella (`DENY SELECT ON <tabla> TO [<principal de consola>]`, medido con `HAS_PERMS_BY_NAME`): lo que no se puede leer no puede filtrar, y el `DENY` es de objeto y de un principal, así que no toca al pipeline como sí lo haría una política de fila `deny` (#342). Un permiso que no se pudo medir NO cubre, y las tablas excluidas por permiso no se listan en el árbol de esquema; un Conector con reglas de columna **no se ofrece** (bajo SQL libre el predicado se evalúa contra el valor real: la máscara se infiere sin verse). Toda ejecución deja entrada en un log append-only con el actor del gate | `VERGIS_CONSOLA_ENABLED` · `VERGIS_CONSOLA_SCOPE_GROUP` · `VERGIS_CONSOLA_MAX_ROWS` · `VERGIS_CONSOLA_TIMEOUT_MS` · `VERGIS_CONSOLA_MAX_CONCURRENTES`; sub-perfil `consola` en `VERGIS_CONNECTIONS`; `GET /consola`; `/contrato.consola` | 0.33.0 (#306) | [consola-sql.md](consola-sql.md) |
| `CAP-219` | **La Consola SQL enlaza al Datadoc**, junto al editor y en pestaña nueva (`noopener`), para que quien escribe SQL sepa qué significa cada tabla. El destino lo declara la instancia —ruta del nodo o `https://`, validada al arrancar: una mala es fatal— y, sin declaración, es el Datadoc del propio nodo si está encendido (CAP-197); si no, no hay enlace y la página es la de antes | `VERGIS_CONSOLA_DATADOC_URL` (`/…` · `https://…` · `off`); `/contrato.consola.datadoc` (`{ url, origen: env \| nodo }` o `null`) | 0.43.0 (#405) | [consola-sql.md §enlace al Datadoc](consola-sql.md) |

## Data maestra y publicación

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-103` | Publicación **universal** de data maestra a un consumidor (no un shortcut de Fabric) | proyección read-only publicada por la plataforma | ≤0.9 | [data-maestra-y-publicacion.md §3](data-maestra-y-publicacion.md) |
| `CAP-104` | Los tres roles de una entidad maestra (origen · canónica · publicada) | modelo de la capacidad | ≤0.9 | [data-maestra-y-publicacion.md §2](data-maestra-y-publicacion.md) |
| `CAP-105` | Convención de nombres de la proyección publicada (estándar de Producto) | sufijo `__replica` | ≤0.9 | [data-maestra-y-publicacion.md §4](data-maestra-y-publicacion.md) |
| `CAP-106` | Store de data maestra versionado, con esquema declarado en la imagen | `MASTER_DATA_SCHEMA_VERSION`; label `vergis.schema.stores` | 0.22.0 | [CONTRIBUTING.md](../CONTRIBUTING.md) |
| `CAP-186` | Store de **evaluaciones** embebido y opt-in (instrumento inmutable por id · intento · respuesta verbatim con confianza derivada · revisión · reporte), sin superficie HTTP propia | `VERGIS_EVALUACIONES=1` / `VERGIS_EVALUACIONES_DB`; label `vergis.schema.stores` (`evaluaciones=1`); `control.store[]` de `/contrato` cuando está encendido | 0.27.0 | [CHANGELOG · Sin publicar](../CHANGELOG.md) |
| `CAP-187` | **Segundo proto-Botlet: `daftar`** — el nodo hospeda un Let evaluador (catálogo por identidad, aplicación del instrumento, corrección, reporte e impresión) además de los PIs de Mira | spec `daftar.yaml` con clave raíz `daftar_version` en `VERGIS_SPECS_DIR`; instrumentos en `VERGIS_INSTRUMENTOS_DIR`; store con `VERGIS_EVALUACIONES=1`; claim `student` en el directorio de identidad | 0.27.0 | [CHANGELOG · Sin publicar](../CHANGELOG.md) |
| `CAP-188` | **Puerta de salida genérica del nodo** (`ProtoBotlet.invoke`): el router despacha `/<slug>[/…]` por la familia del Let, y Mira pasa por ella sin cambiar de conducta | interno del nodo — no se declara en ningún spec; el `Report.proto` decide quién atiende | 0.27.0 | [CHANGELOG · Sin publicar](../CHANGELOG.md) |
| `CAP-189` | **Arranque sin motor de datos**: un nodo cuyas specs no consumen datos gobernados no exige datasets, conexiones ni bootstrap del esquema | derivado del catálogo (`consumesData` del proto), no de una env | 0.27.0 | [CHANGELOG · Sin publicar](../CHANGELOG.md) |
| `CAP-107` | Catálogo de la instancia como fuente de opciones de un campo editable | `options_ref` (dropdown con validación server-side) | 0.14.0 (#109) | [gestion-de-dominio.md §4 · «`options_ref`»](gestion-de-dominio.md) |
| `CAP-108` | Publicar la definición del job de un proceso en el motor, con el drift a la vista | plantillas de job de la instancia + read-back canónico | 0.15.0 (#107 f2) | [gestion-de-dominio.md §5](gestion-de-dominio.md) |
| `CAP-109` | Gestión in-app de fuentes, procesos y salidas, con precedencia sobre la semilla YAML | `managed_at` + tombstones | 0.14.0 (#107 f1) | [gobierno-permisos.md §2 · «Precedencia runtime-sobre-semilla»](gobierno-permisos.md) |
| `CAP-110` | Override del nombre visible de un PI sin desplegar | configuración del PI (gate de colaborador); tabla `pi_display_name` | 0.18.0 (#207) | [CHANGELOG 0.18.0](../CHANGELOG.md) |
| `CAP-111` | **Publish-on-write**: cada edición en Administración republica la proyección, atómica (staging + swap) | `masterDataPublishPlan` → `md_<id>__replica_new` → swap | ≤0.9 | [master-data-publish.ts](../packages/capabilities/src/master-data-publish.ts) |
| `CAP-112` | Autoría única de data maestra editable in-app (CRUD gobernado) | `MasterDataStore`; entidades `md_<id>`; `VERGIS_MASTER_DATA`, `VERGIS_MASTER_DATA_DB` | ≤0.9 | [data-maestra-y-publicacion.md §2](data-maestra-y-publicacion.md) |

> **Aviso de deriva, medido al barrer (2026-09-02):** la tabla §9 «Estado de implementación» de
> [data-maestra-y-publicacion.md](data-maestra-y-publicacion.md) declara el mecanismo de publicación y el
> publish-on-write como «diseñados, por construir». **El código los tiene** (`master-data-publish.ts`,
> invocado desde Administración). Es exactamente el defecto que motivó [#264](https://github.com/Gegolabs/vergis/issues/264):
> quien leyó ese doc pidió como nueva una capacidad que ya existía. La corrección del doc va aparte de
> este catálogo.

## Ingesta y contrato `_logs/`

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-113` | Ingesta de archivos a **staging**, nunca directo a las tablas | slots declarativos de la instancia (`slots.yaml`) | 0.5.0 | [gestion-de-dominio.md §4](gestion-de-dominio.md) |
| `CAP-114` | Metadata declarada por slot, y derivada del nombre del archivo | bloque de metadata del slot | 0.14.0 (#95) | [gestion-de-dominio.md §4 · «Metadata declarada»](gestion-de-dominio.md) |
| `CAP-115` | Consola de **Cargas** por dominio, con una casilla por vez y URL propia | `/admin/dominio/<id>/cargas?slot=<slotId>` | 0.5.0 · 0.16.0 (#178) | [gestion-de-dominio.md §4 · «La consola de Cargas»](gestion-de-dominio.md) |
| `CAP-116` | Dedup por contenido al subir, con pre-check y badge «sin cambios en el dato» | SHA-256 contra el historial del slot; `[delta] sin cambios en el dato` | 0.7.0 (#62) | [gobierno-permisos.md §2 · «Registro de cargas»](gobierno-permisos.md) |
| `CAP-117` | **Revertir** una carga, con plan sellado por hash y compensación por clave | `revert_delete`; `_processed/<clave>/` → `_retirado/`; audit `intake_revert` | 0.7.0 · 0.14.0 (#63) | [gestion-de-dominio.md §4 · «Revertir una carga»](gestion-de-dominio.md) |
| `CAP-118` | Retiro y reactivación de residuos del landing a un clic | `_retirado/` ↔ `_processed/` | 0.5.0 (#57) | [gestion-de-dominio.md §4](gestion-de-dominio.md) |
| `CAP-119` | Contrato del log por corrida en OneLake, con gramática por archivo | `_logs/run-<ts>.txt` | 0.14.0 · 0.16.0 (#162) | [contrato-ingesta-logs.md](contrato-ingesta-logs.md) |
| `CAP-120` | Desenlace por archivo, con su causa | `procesada` · `saltada` · `fallida` · `sin-informe` · `varada` | 0.16.0 (#162) | [contrato-ingesta-logs.md §2](contrato-ingesta-logs.md) |
| `CAP-121` | Degradación honesta cuando el job no cumple el contrato | calidad de la medida: `fresca` · `ultima-conocida` · `contradice-registro` · `ninguna` | 0.16.0 (#161) | [contrato-ingesta-logs.md §4](contrato-ingesta-logs.md) |
| `CAP-122` | Vigilancia de cargas declarada por slot, fail-closed | bloque `watch:` (ausente = defaults; `watch: false` = opt-out total) | 0.16.0 (#161) | [contrato-ingesta-logs.md §4](contrato-ingesta-logs.md) |
| `CAP-123` | Log de la última conversión visible desde la consola | el slot declara `log` (default `Files/code/_ingest_log.txt`) | 0.5.0 (#55) | [gestion-de-dominio.md §4](gestion-de-dominio.md) |
| `CAP-124` | Acuse ruidoso de incoherencia slot ↔ proceso | aviso en Frescura y en la consola | 0.5.0 (#56) | [gestion-de-dominio.md §4](gestion-de-dominio.md) |
| `CAP-125` | Capabilities de OneLake para operar el landing | `OneLakeReader`: `list` · `copy` · `remove` · `readBytes` (DFS) | 0.5.0 | [CHANGELOG 0.5.0](../CHANGELOG.md) |
| `CAP-199` | **Código estable del desenlace** en el contrato `_logs/`: sufijo opcional al final de la línea, con los datos del caso; se persiste con el desenlace y el motivo queda sin él. Un sufijo que no calza entero no existe | `… — <motivo> ⟦<familia>[/<especifico>] clave=valor …⟧` · `FileOutcome.codigo`/`params` · columnas `desenlace_codigo`/`desenlace_params` | 0.34.0 (#346) | [contrato-ingesta-logs.md §2](contrato-ingesta-logs.md) |
| `CAP-200` | **Catálogo de guías de carga**: 14 familias del Producto con actor fijo (usuario · operador · nadie) y guía genérica, más familias y guías propias de la instancia, por código y opcionalmente por slot; validado al arrancar y recargado en caliente conservando lo vigente si viene roto | bloque raíz `guias:` (`familias`, `entradas`) del archivo `VERGIS_INTAKE` · `resolverGuia` | 0.34.0 (#346) | [contrato-ingesta-logs.md §7](contrato-ingesta-logs.md) |
| `CAP-201` | **La guía se le muestra a quien subió**: celda Desenlace con actor, qué pasó y qué hacer (motivo técnico completo plegado), página «Errores frecuentes» por casilla ordenada por frecuencia, correo con la guía y señal de cobertura para el operador | `/admin/dominio/<id>/errores/<slot>` (gate de Cargas) · flujo `cargas-usuario` | 0.34.0 (#346) | [contrato-ingesta-logs.md §7](contrato-ingesta-logs.md) |
| `CAP-202` | **El estado de una carga sale solo de lo declarado y lo registrado, y avanza hasta uno final** con historia de intentos: lo que el job declaró de ESE archivo (por su nombre conocido) más los actos registrados —re-subida, retiro en `_retirado/` en sus tres formas, reversión, «Deshacer»—; la ausencia de declaración nunca es un resultado; un único puente histórico anclado a `contrato_desde` por slot | `resolverEstadoDeCarga` · estados finales `procesada` · `retirada` · `reemplazada` · `deshecha` · tabla `intake_intento` · claves de slot `contrato_desde`, `target.processed` | 0.35.0 (#351) | [contrato-ingesta-logs.md §3](contrato-ingesta-logs.md) |
| `CAP-203` | **Consola de Cargas veraz**: «Recibido» y «⏳ Cargando» en vez de celda vacía, los estados finales con su fecha, el motivo del rechazo en la puerta, qué tomó cada corrida de ese tipo de archivo, «Vigente» para el slot que no archiva, **señal de contrato** (lo que salió del landing fuera de `_retirado/`, lo declarado «no cargado» y archivado igual, nombres que calzan con dos tipos) y aviso de duplicado que cita la carga más reciente con su estado | `/admin/dominio/<id>/cargas?slot=<slotId>` · puerta con nombre normalizado a NFC y rechazo del nombre que calza con dos o más tipos | 0.35.0 (#351) | [contrato-ingesta-logs.md §4](contrato-ingesta-logs.md) |
| `CAP-204` | **Aviso al operador por carga** `sin-informe` o con guía de actor operador, deduplicado; el aviso al usuario nombra a quién avisar según lo que la instancia declaró (destino suscrito, o `contacto`, o nada) | flujo `cargas-operador` en `VERGIS_NOTIFY` (opcional) · clave `contacto:` del archivo de intake (raíz, heredable por slot) | 0.35.0 (#351) | [contrato-ingesta-logs.md §5](contrato-ingesta-logs.md) |
| `CAP-205` | **Puerta única de carga con ficha por tipo de archivo**: zona general que enruta cada archivo por su nombre (lo inequívoco va solo; lo ambiguo, o lo que solo un tipo sin patrón aceptaría, se manda a elegir; nunca más estricta que la subida con tipo elegido), revisión en el navegador antes de subir, y una página por tipo con la ficha que declara la instancia (qué es, de dónde se saca, cómo se llama, qué reemplaza, qué va junto, qué subir antes), sus cargas en palabras de quien sube y sus problemas frecuentes | `/cargar` · `/cargar/<slot>` · bloque `ficha:` del slot (`origen`, `nombre`, `ejemplo`, `regimen`, `clave`, `juego`, `requiere`, `cadencia`) · `meta[].ayuda` · `describirPatron` | 0.36.0 | [gestion-de-dominio.md §4](gestion-de-dominio.md) |
| `CAP-206` | **Estado vivo de las cargas sin empujar nada**: el fragmento de la lista se pide cada 10 s mientras haya cargas no finales (pausa con la pestaña oculta) y lee solo el registro y la proyección; tras subir o retirar, el vigilante observa y resuelve ese tipo cada 30 s mientras tenga cargas no finales de menos de 45 min | `GET /cargar/<slot>/cargas` (cabecera `x-hay-no-finales`) · `intakeLoop.acelerar` | 0.36.0 | [gestion-de-dominio.md §4](gestion-de-dominio.md) |
| `CAP-207` | **Los flujos de aviso en el contrato operativo**: cuántos destinos tiene suscritos cada flujo ahora mismo, sin direcciones | `/contrato` → `avisos` (`alerts`, `reports`, `cargas-usuario`, `cargas-operador`) | 0.36.0 | [contrato-ingesta-logs.md §4](contrato-ingesta-logs.md) |
| `CAP-241` | **Carga por correo, del lado del nodo: escritura de servicio por canal.** Una identidad de servicio en modo `escritura` (solo superficies `cargar:<slot>`, tokens de ≤ 24 h, renovación con credencial que rota en cada uso y revoca la cadena si se reusa) entrega a nombre de una persona; carga quien puede cargar ese tipo por pantalla, y solo en tipos abiertos al correo. Lista blanca de dos rutas en el despacho; idempotencia por acto (`acto_ref`) y por contenido | `POST /cargar/servicio` (`X-Vergis-A-Nombre-De`, `X-Vergis-Acto`) · `POST /servicio/renovar` · `mail: true` en el slot | 0.56.0 (#102) | [CHANGELOG 0.56.0](../CHANGELOG.md) |
| `CAP-242` | **El canal de una carga es de primera clase**: `intake_upload.origen` admite `correo`, una carga por correo llega a su desenlace, avisa y aparece en la historia igual que una de la pantalla, y la historia de `/cargar` dice «· por correo» | `intake_upload.origen` (`upload` · `correo` · `retro`); evento `intake` del audit con `origen` | 0.56.0 (#99) | [CHANGELOG 0.56.0](../CHANGELOG.md) |
| `CAP-243` | **Aviso de desenlace «cargado»** a quien subió, por correo o por pantalla, con tope por persona y por hora (las fallas con cupo propio); la carga por correo lo recibe en el hilo de su correo | flujo `cargas-usuario` con `$uploader`; claves `replyTo` y `uploaderMaxPerHour` del destino `email-smtp` de `VERGIS_NOTIFY` | 0.56.0 (#100) | [CHANGELOG 0.56.0](../CHANGELOG.md) |
| `CAP-244` | **Lector de buzón**: contenedor propio que lee una casilla por Microsoft Graph, autentica cada correo fail-closed (una sola `Authentication-Results` del receptor, DMARC alineado con el `From`, casilla en `To`/`Cc`), revisa los `.xlsx` en un subproceso aislado y entrega el correo como un lote; mueve antes de responder y solo contesta a remitentes declarados | servicio de compose `buzon-cargas` (imagen `ghcr.io/gegolabs/vergis-buzon-cargas`), variables `BUZON_*` y dos archivos de secreto | 0.56.0 (#101) | [CHANGELOG 0.56.0](../CHANGELOG.md) |
| `CAP-245` | **Avisos por Microsoft Graph**: un destino de correo de `VERGIS_NOTIFY` que envía desde una casilla de Microsoft 365 con la llave de una aplicación (client credentials), sin cuenta SMTP; el secreto se lee de un archivo montado. Mismo comportamiento que `email-smtp`: hilo del correo, éxito solo a quien cargó, tope por persona | destino `type: email-graph` con `graph.tenantId` · `graph.clientId` · `graph.clientSecretFile`, `from`, `to`, `replyTo`, `uploaderMaxPerHour` | 0.57.0 (#104) | [CHANGELOG 0.57.0](../CHANGELOG.md) |

## Frescura

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-126` | Frescura gobernada por **oferta / demanda** — dos conceptos distintos a propósito | `quality.freshness` (demanda) vs cadencia del proceso (oferta) | ≤0.9 | [frescura-oferta-demanda.md §1](frescura-oferta-demanda.md) |
| `CAP-127` | Techo de la demanda: un PI no puede pedir más fresco de lo que la oferta entrega | reconciliación oferta/demanda | ≤0.9 | [frescura-oferta-demanda.md §2](frescura-oferta-demanda.md) |
| `CAP-128` | Fuentes **event-driven** además de las de cadencia | `oferta: evento` | 0.6.0 | [frescura-oferta-demanda.md §3](frescura-oferta-demanda.md) |
| `CAP-129` | Observabilidad de ingestión proyectada localmente (Frescura no toca el motor al abrirse) | `ingestion_run` · `ingestion_process_state` | 0.14.0 (#105) | [frescura-oferta-demanda.md §5](frescura-oferta-demanda.md) |
| `CAP-130` | Motivo de falla del job disparado, visible en la vista | `failureReason` en «Última corrida» y «Otras cargas» | 0.4.0 (#53) | [CHANGELOG 0.4.0](../CHANGELOG.md) |
| `CAP-131` | Cadencia, pausa y reanudación de un proceso desde Frescura | acciones por proceso | 0.14.0 (#107 f1) | [gestion-de-dominio.md §1](gestion-de-dominio.md) |
| `CAP-132` | Avisos con destino declarativo y enlaces profundos | `VERGIS_NOTIFY` | 0.14.0 (#100) | [CHANGELOG 0.14.0](../CHANGELOG.md) |
| `CAP-133` | Reporte periódico por email, con SMTP propio y sin dependencias | reporte periódico de Frescura | 0.14.0 (#102) | [CHANGELOG 0.14.0](../CHANGELOG.md) |
| `CAP-246` | **«Ejecutar ahora» un proceso desde Frescura**: botón por proceso con UN `engine` que declara `ejecutar:`; autoriza el `canMng` del dominio y la pertenencia del proceso, en el servidor; confirmación en una página del servidor; guarda viva sobre `jobs/instances` (corrida en curso, lectura fallida o estado desconocido = no lanza), enfriamiento, reserva por item con índice único y registro por pedido; la vista dice «En curso desde · por», «Terminó · ok» o «Falló · motivo» y se recarga sola mientras corre | clave `ejecutar:` del proceso en `VERGIS_SOURCES` (`confirmar`, `minIntervalo`, `reservaMax`, `argumentos`); tablas `proceso_ejecucion` · `proceso_ejecucion_reserva`; lazo `ejecutar-ahora` | 0.58.0 (#106) | [gestion-de-dominio.md §1](gestion-de-dominio.md) |
| `CAP-134` | Banner de staleness en el documento (también en print) | banner de la cara | 0.14.0 | [superficie-de-estado.md §1](superficie-de-estado.md) |

## Plano de control (lease, anillos, handover)

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-135` | Plano de control por **lease**: un solo nodo escribe, el otro sirve lecturas | `${VERGIS_OUT}/control.lease.json` (época, relevo por staleness, release ordenado) | 0.19.0 | [CHANGELOG 0.19.0 · 0.20.0](../CHANGELOG.md) |
| `CAP-136` | Selección del modo de control y sus tiempos | `VERGIS_CONTROL` (`lease` \| `single`), `VERGIS_LEASE_STALE_MS`, `VERGIS_LEASE_RENEW_MS` | 0.19.0 | [CHANGELOG 0.19.0](../CHANGELOG.md) |
| `CAP-137` | Lazos de fondo colgados del plano de control (re-ingesta, purga, frescura, vigilancia, reporte) | se arman solo en el nodo que controla | 0.20.0 | [CHANGELOG 0.20.0](../CHANGELOG.md) |
| `CAP-138` | Señal para soltar el control sin bajar el proceso | `SIGUSR2` (suelta y queda en espera); `SIGTERM` suelta antes de cerrar | 0.20.0 | [CHANGELOG 0.20.0](../CHANGELOG.md) |
| `CAP-139` | Handover **dirigido** por intent, en vez de esperar el vencimiento del lease | `${VERGIS_OUT}/control.handover.json` = `{successor, expiresAt}` | 0.22.0 (#232) | [CHANGELOG 0.22.0](../CHANGELOG.md) |
| `CAP-140` | Despliegue por **anillos** conmutados en el borde, sin ventana de mantención | `deploy/Caddyfile.reference`, listener interno `:8079`, `rings/active.caddy` | 0.21.0 (#210) | [deploy/rollout/RUNBOOK.md](../deploy/rollout/RUNBOOK.md) |
| `CAP-141` | Herramienta de ciclo de vida de anillos | `botler-rollout`: `install` · `promote` · `rollback` · `retire` · `prune` · `status` (antes `vergis-rollout`; el nombre viejo queda como alias que avisa) | 0.21.0 (desde 0.27.0: `botler-rollout`) | [deploy/rollout/RUNBOOK.md](../deploy/rollout/RUNBOOK.md) |
| `CAP-142` | Identidad de anillo por versión + digest, con rechazo de tags móviles | rechazo de `latest` · `main` · una serie | 0.21.0 | [CHANGELOG 0.21.0](../CHANGELOG.md) |
| `CAP-143` | Pre-flight y smoke de la promoción, contra el bloque `control` de `/contrato` | pre-flight + smoke por el borde con el predicado canónico | 0.21.0 | [CHANGELOG 0.21.0](../CHANGELOG.md) |
| `CAP-144` | Sala de espera del borde durante el flip | página 503 con auto-refresh (`deploy/edge/espera.html`) | 0.21.0 | [CHANGELOG 0.21.0 · 0.22.0 (#256)](../CHANGELOG.md) |
| `CAP-145` | Retención de anillos y presupuesto de la ventana de promoción | `RINGS_RETAIN` (3) · `RINGS_PROMOTE_TIMEOUT` / `--timeout` (10 s) | 0.21.0 · 0.22.0 | [CHANGELOG 0.22.0](../CHANGELOG.md) |
| `CAP-146` | Esquema de los stores embebidos declarado en la imagen, y regla de migración compatible | labels `vergis.schema` y `vergis.schema.stores`; `SCHEMA_VERSION` por store | 0.22.0 | [CONTRIBUTING.md · «Migraciones del store embebido»](../CONTRIBUTING.md) |
| `CAP-147` | Rechazo al abrir un store cuyo esquema es más nuevo que el código | gate por `PRAGMA user_version` | 0.19.0 | [CHANGELOG 0.19.0](../CHANGELOG.md) |

## Contrato operativo

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-148` | El nodo declara **qué recarga en caliente y qué exige reiniciar**, derivado del estado | `GET /contrato` | 0.15.0 (#139) | [arquitectura-multi-reporte.md §6](arquitectura-multi-reporte.md) |
| `CAP-149` | El contrato dice si el archivo que subiste **ya está cargado** o queda pendiente | bloque `artifacts` (sha256 cargado vs disco → `pending`) | 0.15.0 | [arquitectura-multi-reporte.md §6](arquitectura-multi-reporte.md) |
| `CAP-150` | **Delta** entre versiones del contrato, con journal por instancia | `nowReloadable` / `nowBootOnly` | 0.15.0 (#143) | [CHANGELOG 0.15.0](../CHANGELOG.md) |
| `CAP-151` | Bloque `control` del contrato: modo, lease, anillo, lazos y stores con su esquema | `/contrato` → `control` | 0.20.0 | [CHANGELOG 0.20.0](../CHANGELOG.md) |
| `CAP-152` | La imagen lleva su propio CHANGELOG y sus labels OCI | `/app/CHANGELOG.md`; `org.opencontainers.image.description` / `.documentation` | 0.20.1 (#229) | [CHANGELOG 0.20.1](../CHANGELOG.md) |
| `CAP-153` | Fail-closed ante clave raíz ausente en los YAML de instancia, sin opt-out | «declara cero» explícito (`clave: []`) es lo legítimo | 0.14.0 (#117) | [CHANGELOG 0.14.0](../CHANGELOG.md) |
| `CAP-154` | Puerto de credenciales con tres modos | `CredentialProvider`: `secret` · `federated` · `imds` | 0.14.0 (#66) | [CHANGELOG 0.14.0](../CHANGELOG.md) |
| `CAP-155` | Contrato de salida de una Capability validado en la frontera, con timeout por llamada | `{ rows: [...] }`; error `capability-output-invalid`; timeout default 120 s | 0.2.2 | [CHANGELOG 0.2.2](../CHANGELOG.md) |
| `CAP-156` | Dos motores de serving intercambiables | `VERGIS_ENGINE`: `clickhouse` · `fabric` (push-down con `sp_set_session_context`) | ≤0.9 | [arquitectura-multi-reporte.md §4](arquitectura-multi-reporte.md) |
| `CAP-157` | Caché de resultados **por identidad**, nunca compartida entre consumidores | `VERGIS_DATA_CACHE_TTL_MS` (0 = sin caché) | ≤0.9 | [arquitectura-multi-reporte.md §3](arquitectura-multi-reporte.md) |
| `CAP-158` | Auto-chequeo de coherencia del despliegue al arrancar (modo estricto aborta) | `VERGIS_CONFIG_CHECK` (`server/deployment-check.ts`) | ≤0.9 | [arquitectura-multi-reporte.md §5](arquitectura-multi-reporte.md) |
| `CAP-159` | Bitácora de auditoría append-only encadenada por hash, verificable | `$VERGIS_OUT/admin-audit.log`; `verifyChain()` | ≤0.9 | [arquitectura-multi-reporte.md §4](arquitectura-multi-reporte.md) |
| `CAP-160` | Cotejo del corte de versión: lo que el tag trae vs lo que la sección declara | `npm run corte:cotejo` | 0.22.0 | [CHANGELOG · «Antes de cortar: el cotejo»](../CHANGELOG.md) |
| `CAP-161` | Cotejo del **catálogo de capacidades** contra lo declarado en máquina | `npm run capacidades:cotejo` | 0.23.0 | [§¿Qué garantiza el cotejo?](#qué-garantiza-el-cotejo) |

## Hot-reload

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-162` | Specs de PI re-leídos **por request**: subir un spec no exige reiniciar | descubrimiento de specs | ≤0.9 | [arquitectura-multi-reporte.md §6](arquitectura-multi-reporte.md) |
| `CAP-163` | Watch de políticas y de gobierno de dominio: el YAML se toma al escribirlo | `watch:policies`; el arranque declara `[hot-reload] activo · specs=… · policies=N · gobierno-dominio=N` | ≤0.9 | [arquitectura-multi-reporte.md §6](arquitectura-multi-reporte.md) |
| `CAP-164` | Conexiones, dominios e intake recargables, con validate-before-swap por archivo | `VERGIS_CONNECTIONS` (ruta o JSON inline) | 0.4.0 (#50) | [CHANGELOG 0.4.0](../CHANGELOG.md) |
| `CAP-165` | Config recargable por slice, y una señal que fuerza la recarga sin cortar | `VERGIS_NOTIFY` · `VERGIS_PI_OWNERS` · `VERGIS_SOURCES` (y `VERGIS_MENU` desde CAP-194, `VERGIS_STATIC` desde CAP-195); `SIGHUP` | 0.15.0 | [arquitectura-multi-reporte.md §6](arquitectura-multi-reporte.md) |

## Miranda

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-166` | Agente conversacional que autora specs de PI (elicita → compila DSL → QC① → preview → publica) | `@vergis/miranda`; rutas `/miranda*` | 0.11.0 | [miranda.md](miranda.md) |
| `CAP-167` | Apagado por defecto: sin el flag, `/miranda` es un 404 y la superficie es idéntica | `MIRANDA_ENABLED` | 0.11.0 | [miranda.md §¿Variables de entorno?](miranda.md) |
| `CAP-168` | Presupuestos y alcance de una sesión | `MIRANDA_MODEL` · `MIRANDA_MAX_TURNS` · `MIRANDA_TOKEN_BUDGET` · `MIRANDA_SCOPE_GROUP` | 0.11.0 | [miranda.md §¿Variables de entorno?](miranda.md) |
| `CAP-169` | Guardia SQL de las probes: solo `SELECT`, `TOP 500`, allowlist de catálogo | contrato de las tools | 0.11.0 | [miranda.md §¿Guardia SQL de las probes?](miranda.md) |
| `CAP-170` | Preview con **RLS real**, impersonando identidades de un roster declarado y auditando al actor | roster por instancia | 0.15.0 (#145) | [miranda.md](miranda.md) |
| `CAP-171` | Self-check QC① interiorizado, y cross-check de la forma declarada vs las piezas del draft | `crossCheckForma` (divergencia = brecha M) | 0.11.0 | [miranda.md §¿Self-check QC①?](miranda.md) |
| `CAP-172` | Gate de publicación en código: solo desde `autochequeado` y sin brechas B/M | flujo de publish | 0.11.0 | [miranda.md](miranda.md) |
| `CAP-173` | Sesiones como ledger de procedencia | `miranda_session` · `miranda_message` · `miranda_artifact` | 0.11.0 | [miranda.md §¿Máquina de estados?](miranda.md) |
| `CAP-174` | Guard dueño-o-admin en todas las rutas de sesión | `/miranda/s/:id`, `message`, `preview`, `validate-intent`, `publish` | 0.15.0 (#142) | [miranda.md §¿Rutas?](miranda.md) |

## Superficie de estado y healthz

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-175` | Salud del nodo con **fase** y conteos, sin gate y sin filtrar slugs | `GET /healthz` → `{ ok, engine, phase, lets: { total, serving } }` | 0.4.0 (#52) (desde 0.27.0: `lets`) | [superficie-de-estado.md](superficie-de-estado.md) |
| `CAP-176` | Fases que no se colapsan | `starting` → `standby` → `degraded` → `serving` | 0.4.0 · 0.20.0 | [server/routes.ts](../server/routes.ts) |
| `CAP-177` | Predicado canónico de salud, el que usan el conmutador y el poller de cortes | `HTTP 200 ∧ phase=serving ∧ lets.serving == lets.total` | 0.21.0 (desde 0.27.0: `lets`) | [CHANGELOG 0.21.0](../CHANGELOG.md) |
| `CAP-178` | Un nodo en espera rechaza toda mutación con 409, **nombrando al nodo activo** y su época | 409 en admin, config de PI, notas y Miranda | 0.20.0 | [server/routes.ts](../server/routes.ts) |
| `CAP-179` | Healthcheck del despliegue de referencia que juzga por la FASE, no por «responde» | `healthcheck` de `docker-compose.yml` y de `deploy/compose.reference.yml` | 0.22.0 | [CHANGELOG 0.22.0](../CHANGELOG.md) |
| `CAP-180` | Centinela de desenmascarado, con tres estados que no se colapsan | `[<schema>].[vergis_unmask_probe]` (presente / medida ausente / no se pudo medir) | 0.21.0 (#238) | [gobierno-permisos.md §6·bis](gobierno-permisos.md) |
| `CAP-181` | Índice **per-consumidor**: cada identidad ve solo los PIs que puede abrir | `GET /` (con un solo PI visible, se sirve ese PI directamente) | ≤0.9 | [arquitectura-multi-reporte.md §1](arquitectura-multi-reporte.md) |
| `CAP-182` | Consola de administración de plataforma y de dominio | `/admin`, `/admin/…` (gateada por rol dentro del handler) | ≤0.9 | [gestion-de-dominio.md §6](gestion-de-dominio.md) |
| `CAP-183` | Configuración por PI desde la propia plataforma | `/<slug>/config` (gate de rol de PI) | 0.18.0 | [gestion-de-dominio.md §1](gestion-de-dominio.md) |
| `CAP-190` | Secciones de menú declaradas por la INSTANCIA en el avatar (rótulo + enlaces; agrega, no reemplaza) | `VERGIS_MENU` → `menu: [{ title, links: [{ label, href, description?, newTab? }] }]` | 0.28.0 | [arquitectura-multi-reporte.md §Config declarativa](arquitectura-multi-reporte.md) |
| `CAP-194` | **Las secciones de menú de la instancia se recargan en caliente**; una recarga inválida conserva lo vigente y el nodo sigue sirviendo | `VERGIS_MENU` entra en `RELOADABLE_SLICES` — el watch de config de instancia y `SIGHUP` la recargan | 0.30.0 | [arquitectura-multi-reporte.md §Config declarativa](arquitectura-multi-reporte.md) |
| `CAP-195` | **El nodo sirve las colecciones de archivos estáticos declaradas por la instancia**, bajo la misma autorización del catálogo: publicar una página deja de exigir un bloque en el borde. Prefijo validado al cargar (un Let con el mismo slug gana), contención de ruta verificada léxica y realmente (`..`, `%2e%2e%2f` y symlink que escapa ⇒ 403), `Content-Type` por lista blanca + `nosniff`, lectura por request (sin caché) y recarga en caliente | `VERGIS_STATIC` → `static: [{ path, dir, label? }]`; entra en `RELOADABLE_SLICES` y `GET /contrato` la declara con `exists`/`readable`/`shadowedByLet` | 0.31.0 | [arquitectura-multi-reporte.md §Config declarativa](arquitectura-multi-reporte.md) |
| `CAP-196` | **El nodo publica sus novedades**: el `CHANGELOG.md` que viaja dentro de la imagen, servido como página con el marco de la plataforma y **la misma autorización que el resto del nodo** (sin rol nuevo). La versión que corre encabeza, el historial va debajo con anclas estables, y la sección «Sin publicar» **no se sirve**. El número de versión del pie de la bandeja y del catálogo enlaza a la ruta | `GET /novedades` · `/novedades#<versión>`; sin env nueva (503 si el changelog no viajó en la imagen) | 0.32.0 | [CHANGELOG · Sin publicar](../CHANGELOG.md) |
| `CAP-197` | **El nodo GENERA y sirve el Datadoc**: el catálogo del esquema de datos de la instancia —qué existe en cada conexión, qué significa, quién lo escribe, quién lo lee, con qué frescura y bajo qué gobierno—, medido por conexión en modo estrictamente de solo lectura, cacheado en disco con sello por conexión, con builds inmutables y puntero atómico, y servido en `/datadoc/` por la misma vía que `CAP-195`. Una conexión que no responde conserva su medición anterior y el sitio la marca. **Los conteos de filas solo se piden donde la RLS no filtra** (clasificación por la forma COMPLETA del predicado, jamás por substring), y un build marcado rancio por una recarga de gobierno los retira | `VERGIS_DATADOC=1` (exige `VERGIS_ENGINE=fabric`) · `VERGIS_WRITERS` · `VERGIS_SEMANTICA` (ambos en `RELOADABLE_SLICES`) · `domains[].connections` · `GET /datadoc/` · `/admin/datadoc` (estado, generar, schedule y política de conteos) · lazo `datadoc` · sección en `GET /contrato` | 0.33.0 | [arquitectura-multi-reporte.md §El nodo genera el catálogo del esquema](arquitectura-multi-reporte.md) |

## Operación de una instalación (plugins `vergis`, `custos` y `mira`)

| ID | Capacidad | Cómo se llama / se declara | Desde | Dónde se explica |
|--|--|--|--|--|
| `CAP-209` | **Plugin `vergis` de Claude Code para operar la plataforma de cualquier instalación y su contenido**, distribuido desde este repo en un marketplace de tres plugins y fijado al tag de la versión (lockstep con `package.json`); trae el CLI `vergis-ops`, que su `bin/` pone en el `PATH` de la herramienta Bash (macOS/Linux; en Windows, sin equivalente según anthropics/claude-code#68896, no medido) | `claude plugin marketplace add Gegolabs/vergis --sparse .claude-plugin plugins` · `claude plugin install vergis@vergis`; skills `vergis:setup` · `vergis:connect` · `vergis:publish` · `vergis:rollout` · `vergis:verify`. Nombres anteriores: `vergis:ops` (0.40.0–0.41.0; se reparte entre `setup`, `connect`, `publish`, `custos:enforce`, `mira:specialize` y `mira:specify`; #387) · `vergis:upgrade` (0.41.0; #382) y `vergis:rollout` (0.40.0) → `vergis:rollout` (#387) | 0.40.0 (#366) · 0.42.0 (#387: tres plugins) | [deploy/rollout/README.md · «¿Operas la instancia con Claude Code?»](../deploy/rollout/README.md) |
| `CAP-210` | **Declaración de la instalación** en el repo del operador, con JSON Schema publicado: el plugin no trae hechos de ninguna instalación (una prueba lo garantiza) | `vergis-ops.json` (obligatorio mínimo: `id`, `transport`, `host.root`, `rings`) · [`plugins/vergis/schema/vergis-ops.schema.json`](../plugins/vergis/schema/vergis-ops.schema.json) · `vergis-ops check` | 0.40.0 (#366) | [esquema](../plugins/vergis/schema/vergis-ops.schema.json) |
| `CAP-211` | **CLI `vergis-ops`** (Node ≥ 22, sin dependencias): salud por el borde con el predicado canónico, contrato, smoke de todas las vistas con needles y RLS, marcas de dato con corrida discriminante, paridad espejo↔host con guardia de montajes, poller de corte con su control negativo, publicación y actos gobernados | `check` · `recon` · `health` · `contract` · `smoke` · `marks` · `parity` · `poller` · `publish` · `exec` | 0.40.0 (#366) | [plugins/vergis/bin/vergis-ops.mjs](../plugins/vergis/bin/vergis-ops.mjs) |
| `CAP-212` | **Clasificación de cada acto contra el contrato vivo** y gate por clase declarado por la instalación; la promoción se niega sin poller, línea base y CN-1 | clases `read` · `content` · `version` · `boot` · `service` · `service-interrupting` · `destructive`; gates `free` · `operator` · `window` · `approval` (`governance.gates`); clase sin gate = `approval` | 0.40.0 (#366) | [esquema · `governance`](../plugins/vergis/schema/vergis-ops.schema.json) |
| `CAP-213` | **Transporte con contrato cerrado**, centinela apareado por corrida y vocabulario de salida único (0 medí · 1 hallazgo · 2 no corrí · 3 respuesta cruzada · 4 ocupado · 5 mudo · 6 transporte · 7 a medias); candado por instalación | `transport.kind`: `local` · `ssh` · `az-run-command` | 0.40.0 (#366) | [plugins/vergis/lib/transport.mjs](../plugins/vergis/lib/transport.mjs) |
| `CAP-214` | **La herramienta de anillos viaja en la imagen de su versión**, con el sha256 de cada archivo declarado en un label | `/app/deploy/rollout/{botler-rollout,vergis-rollout,ring-args-from-compose.mjs}` · label `vergis.rollout.sha256` · `vergis-ops exec rollout tool <v>` | 0.40.0 (#366) | [deploy/rollout/README.md](../deploy/rollout/README.md) |
| `CAP-215` | **`ring.args` derivado del compose vivo**, en vez de espejo manual | `deploy/rollout/ring-args-from-compose.mjs --host-root <raíz>` · `vergis-ops exec rollout ring-args [--apply]` | 0.40.0 (#366) | [cabecera del generador](../deploy/rollout/ring-args-from-compose.mjs) |
| `CAP-217` | **Plugin `custos` de Claude Code para gobernar el dato de una instalación** (acceso, identidad y dueños): compilar las políticas al DDL de RLS, validarlas antes de aplicarlas, hacerlas valer en el nodo y en la fuente, y verificar quién ve qué por identidad; depende de `vergis`. Mientras el Producto no tenga las herramientas de Custos (#390), `compile`, `validate` y la aplicación en la fuente responden «no pude…» | `claude plugin install custos@vergis`; skills `custos:compile` · `custos:validate` · `custos:enforce` · `custos:verify` | 0.42.0 (#387) | [plugins/custos/](../plugins/custos/) |
| `CAP-218` | **Plugin `mira` de Claude Code para el ciclo del spec de un Producto de Información del Botlet Mira**: compilar una especificación o especificarla con Miranda, validarla (acepta · rechaza · no pude medir), especializar el Botlet del PI con un sha aceptado y ver cómo se ve por identidad; depende de `vergis`. Mientras falte el soporte del Producto, `validate` valida en local y sella el veredicto en `mira-veredictos.jsonl` (#388), `compile` responde «no disponible» (#389) y `activate`/`deactivate`/`retire` también (#392) | `claude plugin install mira@vergis`; skills `mira:compile` · `mira:specify` · `mira:validate` · `mira:specialize` · `mira:status` | 0.42.0 (#387) | [plugins/mira/](../plugins/mira/) |
| `CAP-233` | **Las sondas del plugin `vergis` entran con una identidad de servicio**: `smoke`, `marks ruta`, `contract` y el verbo `leer` por el borde público (por omisión) o dentro de un anillo nombrado, con el token leído de un archivo cuya ruta viene en una variable (nunca en argv); ninguna sonda firma como otro; 401 y 403 se reportan como credencial rechazada y fuera de alcance | `vergis-ops leer <ruta>`; `--anillo <contenedor>`; `probe_identities[].servicio` · `item` · `token_env`; `contract_identity`; `public_url`; `probe_specs`; `MIRA_TOKEN_FILE` | 0.51.0 | [plugins/vergis/CHANGELOG.md](../plugins/vergis/CHANGELOG.md) |

## Capacidades retiradas

Un número retirado **conserva su fila**: la cita vieja tiene que poder resolverse a «esto existió y
ya no».

| ID | Capacidad | Estado | Qué la reemplaza |
|--|--|--|--|
| `CAP-79` | Comentario anclado a un registro por su llave de negocio (`anchor`), unificado entre PIs, con marcador por fila | retirada | `CAP-236` — el comentario es del PI; para dejar constancia sobre una fila se crea un reporte y se anota (`CAP-78`). Lo escrito antes queda como legado en `/admin/plataforma` |
| `CAP-84` | El gate del comentario por registro se verifica contra el dato, con el ctx efectivo del PI | retirada | `CAP-236` — el hilo del PI se autoriza con el gate del PI y no consulta el dato |

---

## ¿Qué garantiza el cotejo?

`npm run capacidades:cotejo` (y el test `tests/capacidades-catalogo.test.ts`, que corre en CI)
verifica dos cosas y **solo** dos:

1. **La numeración.** IDs con formato `CAP-NN`, sin duplicados y sin huecos hacia atrás — un hueco
   solo es válido si ese número aparece en §Capacidades retiradas.
2. **La cobertura de lo declarado en máquina.** Deriva del schema y del código los conjuntos
   **cerrados** de la superficie del DSL —tipos de pieza, tokens de formato, tokens de `sort`,
   claves de `interactions`, claves de `controls[]` y de `filters[]`, clasificaciones— y exige que
   cada uno esté citado en alguna fila.

**Lo que el cotejo NO puede decir es que el catálogo esté completo.** Todo lo demás —endpoints,
gobierno, plano de control, frescura, ingesta, Miranda— se barrió **a mano** sobre `CHANGELOG.md`,
`docs/` y el código, y **puede tener omisiones**. Un verde dice «lo que la máquina declara está
citado», nunca «no falta nada».

Si el código se reorganiza y una derivación pierde su ancla, el cotejo **falla ruidoso** nombrando
el ancla que no encontró, en vez de derivar una lista vacía y aprobar por omisión.

---

• *Generado con Wingworking*
