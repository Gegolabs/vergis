# Catálogo de elementos del DSL — trío `dato` · `distribution` multi-métrica · `series`

> **Documentación canónica del Producto** (0.10.0). Contratos de los tres elementos de pieza con
> demanda real. Todos son **authz-blind** (no declaran autorización; la RLS vive atada al dato) y se
> renderizan a HTML/SVG estático server-side. Los charts (`series`, `distribution`) pasan por el mismo
> pipeline Vega-Lite → Vega → SVG con caché LRU por hash del spec+datos.

## 1 · `dato` — atributo rotulado

Un par etiqueta + valor. Es **contenido/estado**, no una medida: tipografía de texto (NO la
tarjeta grande del `kpi`), sobrio, se imprime tal cual y **jamás es interactivo**.

```yaml
- layout: grid
  columns: 2
  elements:
    - dato: { label: "OC", value: data.encabezado.oc }
    - dato: { label: "Fecha Fin Recepción", value: data.encabezado.fecha_fin_recepcion, format: date }
```

- **`value`** se resuelve con el MISMO mecanismo de path que `kpi.metric` (`data.<dataset>.<campo>`).
- **`format`**: `date` recorta ISO/`Date` a `YYYY-MM-DD` (reusa el helper de 0.9.0); los formatos
  numéricos (`int_0`, `percent_1`, …) y, por defecto, texto.
- **Distinción vs `kpi`** (TX-12): el `kpi` es una medida (número grande, acento, comparación); el
  `dato` es un atributo (OC, fecha, folio). Un dato no lleva `data-attrs` de recompute.

## 2 · `distribution` multi-métrica — barras agrupadas

Extensión **aditiva** del `distribution`: `metrics` (2+ series) reemplaza a `metric` (una serie). El
modo singular queda **intacto** (cero cambios a specs existentes).

```yaml
- distribution:
    dimension: data.cruce.programa_genetico
    metrics:
      - { field: plantas_base,   label: "Base" }
      - { field: plantas_actual, label: "Actual" }
    orientation: horizontal
    title: "Programa Genético — Base vs Actual"
```

- **`metric` (singular)** y **`metrics` (plural)** son mutuamente excluyentes → declarar ambos es
  error de validación (`distribution-metric-metrics-collision`).
- **`dimension`** es una ruta completa `data.<dataset>.<campo>` (como siempre). Las series de
  `metrics` son **campos pelados** del MISMO dataset de `dimension` (formato wide); un campo colgante
  se rechaza (`distribution-metrics-field-dangling`).
- **Render**: `fold` (wide→long) + `color` por serie + `yOffset` (horizontal) / `xOffset` (vertical).
  Paleta categórica del theme (`chartSeries`, con fallback).
- **Cota top-N** (`CHART_MAX_BARS = 30`): colapsa el resto en «(otros)» sumando **cada serie por
  separado** — el total de cada serie se conserva. El criterio de corte es el mismo `sort` de abajo.

### Series desde una COLUMNA (formato largo)

`metrics` es formato **ancho**: una columna por serie, con etiquetas fijas escritas en el YAML. Sirve
cuando las series se conocen al escribir el spec. **No sirve cuando las series salen del dato** — un
año que el usuario elige en runtime, un tipo que aparece o desaparece según el filtro. Para eso está
`series: <campo>`, el formato **largo**: cada fila es `(categoría, serie, valor)`.

```yaml
- distribution:
    dimension: data.cruce.mes          # la categoría
    metric: data.cruce.total           # UNA columna de valor
    series: zona                       # las series salen de los VALORES de esta columna
    stacked: true
    title: "Entregas por zona"
```

- **`series` y `metrics` son mutuamente excluyentes** (`distribution-series-metrics-collision`): son
  dos orígenes de series a la vez. En largo la métrica es una sola y viaja en `metric`.
- **`series` es un campo pelado** del dataset de `dimension`, como las entradas de `metrics`. Un
  campo colgante se rechaza (`distribution-series-field-dangling`): un typo no falla solo — produce
  UNA serie llamada `undefined` con todo el total adentro, o sea un gráfico que se ve bien y miente.
- **El render es el mismo** que el del modo ancho. El pliegue largo→ancho ocurre en `compose`, así
  que apilado, rótulos, cota top-N y `sort` se comportan idéntico en los dos modos por construcción,
  no por dos implementaciones mantenidas de acuerdo.
- **El orden lo manda el SQL** en las dos dimensiones: las categorías y las series salen en orden de
  aparición de las filas. Misma tesis que `chrono` — el calendario lo conoce el `ORDER BY`.
- **Cota de series** (`CHART_MAX_SERIES = 8`): sobre 8 valores distintos, el excedente se colapsa en
  una serie «(otras)» que suma. El techo es el tamaño de la paleta categórica: por encima los colores
  se ciclan y dos series distintas se dibujan iguales, que es peor que agregarlas explícitamente. El
  total de cada categoría se conserva.
- **Celdas ausentes valen 0** y los pares `(categoría, serie)` repetidos se **suman** — un par
  repetido es una agregación incompleta en el SQL, y quedarse con el último perdería filas sin decirlo.
- **`sort: value:<serie>` se acepta pero NO se valida** en modo largo: las series no existen sin los
  datos, así que no hay lista contra la cual verificar el token al validar el spec. Si no matchea
  ninguna serie derivada, el orden cae a `magnitude` — el mismo default de un spec sin `sort`.

### `sort` — orden declarable de las categorías

Vocabulario **cerrado**; el default (ausente) es `magnitude`, que es el contrato histórico: un spec
que no declara `sort` renderiza idéntico.

| Token | Qué ordena |
|--|--|
| `magnitude` | Magnitud descendente. En agrupado, por la **suma** de las series; en mono, por la métrica. |
| `chrono` | **No re-ordena**: manda el orden de llegada de las filas, o sea el `ORDER BY` del SQL. |
| `value:<serie>` | Por **una** serie declarada, descendente. `<serie>` es su `label` o su `field`. |

```yaml
- distribution:
    dimension: data.cruce.periodo
    metrics:
      - { field: plantas_base,   label: "Base" }
      - { field: plantas_actual, label: "Actual" }
    sort: chrono            # ene→dic tal como los ordenó el SQL
```

- **`chrono` NO parsea fechas ni meses.** El calendario lo conoce el `ORDER BY` del SQL, que es quien
  tiene el dato; meter un parser de meses en español dentro del motor sería moverlo al lugar
  equivocado. Es la misma tesis ya vigente en `series`.
- **La cota top-N usa el mismo criterio**: con `chrono` se conservan las primeras N *en orden de
  llegada* (no se re-ordena para cortar); con `value:<serie>` el top-N se rankea por ESA serie. En
  los tres casos «(otros)» sigue sumando cada serie por separado.
- **`value:<serie>` colgante es error de validación** (`distribution-sort-value-dangling`), con la
  lista de series válidas en la remediación — no un orden arbitrario en silencio.
- **Modo mono**: se acepta además el token legacy `-campo` / `campo`, que ordena las filas por ese
  campo. En modo **agrupado** ese token se rechaza (`distribution-sort-unknown`): ahí nunca tuvo
  efecto, y aceptarlo sería prometer un orden que no ocurre.

### Rótulos de valor sobre las marcas

Cada barra (y cada sub-barra del modo agrupado) lleva su valor rotulado. Es **convención de
plataforma**, no un opcional del spec: un gráfico de barras sin cifra obliga a estimar contra el eje.

- El rótulo se **pre-computa server-side** y viaja como un campo del dato; Vega solo lo pinta. El
  formateador es el mismo `vtFormat` de las tablas — no hay una segunda implementación de formato en
  expresiones Vega que pueda divergir.
- **Formato**: el `format` declarado en el `distribution` si lo hay; sin él, `abbr`.
- El rótulo es parte del SVG ⇒ **se imprime**, sin trabajo extra.
- La holgura del dominio cuantitativo (~10 %) evita que el rótulo de la marca más larga se corte
  contra el borde. La anti-colisión fina entre rótulos vecinos (rotar/omitir) es decisión del motor y
  **no se declara por spec**.

#### Total de cada barra apilada (`totals`)

En **apilado** (`stacked: true`) no se rotula cada segmento —caerían dentro de un área que no
controlamos y se fundirían con el vecino; su valor lo dice el tooltip—, y en su lugar cada barra lleva
**un rótulo con su total**: la suma de sus segmentos, sobre la barra en vertical y a su derecha en
horizontal.

```yaml
- distribution:
    dimension: data.cruce.mes
    metric: data.cruce.total
    series: zona
    stacked: true
    totals: false          # opcional: apaga el rótulo del total (por defecto está encendido)
```

- **Total negativo**: el rótulo va igual **fuera** de la barra, del lado de su punta — bajo la punta
  negativa en vertical y a su izquierda en horizontal. Con signos mixtos en una misma barra, se ancla
  en la punta del lado del signo del total.
- **Cuadra con la barra**: el total suma **todos** los segmentos dibujados, incluida la serie
  «(otras)» del colapso de series y la categoría «(otros)» del top-N.
- **Formato**: el mismo de los rótulos de valor — el `format` declarado; sin él, `abbr`.
- **Siempre visible**: el dominio del eje deja aire para el rótulo (su alto en vertical, su ancho en
  horizontal), y en vertical el lienzo se ensancha lo necesario para que los totales quepan al menos
  en dos carriles (misma anti-colisión de los rótulos de valor). Ningún total se oculta.
- **Tooltip**: cada segmento dice además el total de su barra (`Enero · Venta — 1,2M (total 1,7M)`).
- **No es una marca de dato**: es texto. Las barras (`aria-roledescription="bar"`) siguen siendo una
  por segmento, con o sin totales.
- `totals` solo tiene efecto en apilado; en agrupado se ignora. Debe ser booleano
  (`distribution-totals-not-boolean`): una cadena `"false"` lo dejaría encendido en silencio.

### ¿Dónde va la leyenda? (`legend`)

La leyenda de un gráfico multi-serie va **arriba, en filas** por defecto (CV-05): sin título, en una
banda propia sobre el área de datos, partida en tantas columnas como quepan en el ancho del área de
datos (#365). Un spec puede pedirla **a la derecha y vertical**, una serie por fila:

```yaml
- distribution:
    dimension: data.cruce.mes
    metric: data.cruce.total
    series: clasificacion
    stacked: true
    orientation: vertical
    legend: right          # opcional: top (default) | right
```

- **Vocabulario cerrado**: `top` (el default, igual a omitirlo) o `right`. Cualquier otro valor
  rechaza el spec (`distribution-legend-unknown`): un `legend: derecha` no fallaría en el render,
  dejaría la leyenda arriba en silencio.
- **Aplica a los gráficos con leyenda**: `distribution` agrupado o apilado (`metrics` o `series`) y
  `series` (líneas, ver §3). En un `distribution` de una sola métrica no hay leyenda y `legend` no
  tiene efecto.
- **A la derecha los rótulos se cortan más tarde**: hasta 25 caracteres salen enteros (arriba, 19);
  sobre eso, «…». El área de datos no cambia de tamaño; lo que crece es el lienzo, y la leyenda queda
  fuera del área de datos, sin pisarla (#96).
- **El costo**: el ancho de la leyenda se le suma al del gráfico. Cuando el SVG se escala a una
  columna angosta, las barras se dibujan más chicas que con la leyenda arriba (con 9 series de
  ~25 caracteres, el área de datos es ~53 % del ancho a la derecha y ~88 % arriba). Por eso el default
  sigue siendo arriba.

#### Formato `abbr` — magnitud abreviada (es-CL)

| Valor | `abbr` | `int_0` |
|--|--|--|
| `1234567` | `1,2M` | `1.234.567` |
| `340000` | `340K` | `340.000` |
| `2500000000` | `2.500M` | `2.500.000.000` |
| `999` | `999` | `999` |

Escalera de **dos** sufijos a propósito: K (miles) y M (millones). No se usa «B»: en español
«billón» es 10¹², así que 2,5·10⁹ se rotula `2.500M` — millones, la unidad idiomática — en vez de un
`2,5B` que se leería mil veces mayor. Coma decimal y punto de miles como el resto del formateador; un
decimal solo si la mantisa es menor a 100.

## 3 · `series` — líneas de N series sobre un eje

```yaml
- series:
    data: data.acumulado          # dataset; cada fila = un punto del eje x
    x: mes                        # campo del eje (el SQL ya lo ordena/agrega)
    metrics:                      # 1..N series (formato wide: una columna por serie)
      - { field: acumulado_base,   label: "Base" }
      - { field: acumulado_actual, label: "Actual" }
    format: int_0
    title: "Acumulado mensual — Base vs Actual"
```

- **`data`** es el dataset (`data.<dataset>`); cada fila es un punto del eje. **`x`** es el campo del
  eje; **`metrics`** las series (≥1). `x` y los campos de serie se validan contra el shape.
- **Render**: `fold` + `mark: line` con puntos, leyenda arriba (o a la derecha con `legend: right`,
  §2 «¿Dónde va la leyenda?»; un valor fuera del vocabulario es `series-legend-unknown`), paleta del
  theme (`chartSeries`).
- **El eje x respeta el ORDEN DE LLEGADA de las filas** (`sort: null`): el SQL manda el orden y la
  agregación del eje; **no** se re-ordena alfabético.

### Líneas desde una COLUMNA (formato largo) y el nombre sobre cada línea

`metrics[]` fija las series al escribir el spec. Cuando salen del dato —las versiones de presupuesto
que el usuario elige en un control multi (`single: false`) son una línea cada una, y cuántas son lo
decide la selección—, el formato **largo** las deriva de una columna, igual que el `series: <campo>`
del `distribution` (§2):

```yaml
- series:
    data: data.acumulado          # filas (mes, version_etiqueta, acumulado), ya ordenadas por el SQL
    x: mes
    series: version_etiqueta      # una línea por valor distinto de esta columna
    value: acumulado              # la columna del valor de cada punto
    names: true                   # el nombre de la serie sobre su línea (default: apagado)
    format: abbr
```

- **Excluyente con `metrics`** (`series-series-metrics-collision`). `value` solo existe con `series`
  (`series-value-without-series`) y con `series` es obligatorio (`series-value-missing`). `x`, `series`
  y `value` son campos pelados del dataset y se validan contra el shape (`*-dangling`).
- **El pliegue largo→ancho vive en `compose`**, la misma función que el `distribution` (§2): el orden de
  las líneas es el de aparición en las filas (manda el SQL), los pares `(x, serie)` repetidos suman y
  el eje conserva el valor crudo de `x`.
- **La celda ausente es un hueco**, no un 0 (en el `distribution` apilado es 0, porque ahí hueco y cero
  se dibujan igual): una línea que cae a cero porque a su serie le falta un mes miente.
- **Cota de 8 series** (`CHART_MAX_SERIES`, el tamaño de la paleta): el excedente se agrega en
  «(otras)» **sumando**. Eso es lo correcto para series aditivas y engañoso para versiones de una misma
  magnitud (la suma de dos presupuestos no es un presupuesto): con ese dato, mantener la selección
  bajo la cota.
- **La leyenda trae el nombre exacto** de cada serie (el valor de la columna), y `format` rotula cada
  punto (`abbr` por defecto).
- **`names: true`** (también en formato ancho, con el `label` de cada `metrics[]`) escribe el nombre en
  el último punto con dato de cada línea, a la derecha; las alturas se reparten para que dos líneas que
  terminan juntas no se pisen, y un nombre de más de 36 caracteres se trunca con «…» (la leyenda y el
  tooltip conservan el completo). Sin `names` el render es idéntico byte a byte al anterior.

### Desviación declarada vs doc de diseño §4.1 (`006/3`)

`time_field` / `granularity` / `range` **no se implementan**. El eje temporal lo modela la **query**
(principio Gold-in-query): la agregación por mes/semana y el orden salen del SQL, no de un motor de
tiempo en el render. **`x` reemplaza a `time_field`.** El eje es ordinal en el orden de las filas.

## 4 · Tema y color de los charts (no declarable por spec)

El fondo y la paleta son **convención de plataforma**, no algo que un PI declare: el spec dice QUÉ se
grafica, la plataforma decide CÓMO se ve.

- **Todo PI nace con fondo blanco** — reportes y dashboards por igual. La instancia puede revertirlo
  con `VERGIS_THEME_REPORT` / `VERGIS_THEME_DASHBOARD` (formato `theme[@paleta]`).
- **Los colores del chart se hornean en el SVG server-side**, así que un theme con paletas
  conmutables declara un juego de tokens **por paleta** (`Theme.chartTokensByPalette`): lo que
  contrasta sobre fondo oscuro se lava sobre blanco. El render resuelve los tokens de la paleta
  ACTIVA, no los del theme a secas.
- **El selector de Apariencia re-colorea también los gráficos.** Un atributo de presentación de SVG
  (`fill="#…"`) no admite `var()`, así que el render reescribe cada color de token a
  `style="fill:var(--chart-bar,#…)"` —una declaración CSS gana sobre el atributo— y cada paleta
  declara sus `--chart-*`. El hex horneado queda solo como respaldo. **No se re-compila Vega en el
  browser**: el contrato del motor sigue siendo SVG server-side, que imprime gratis.
- **Invariante de los juegos de tokens de un theme**: `chartBar` es el color de la primera serie. Así
  el mapa hex→variable asigna los mismos nombres bajo cualquier paleta activa.

## 4·bis · Color de magnitud en tablas — afordancia del lector

El sombreado de una celda según su magnitud es **preferencia de lectura, no contrato de negocio**:
misma familia que orden, filtro, export y columnas fijas. El spec declara QUÉ dato; la plataforma
decide CÓMO se manipula.

- **Nace apagado.** La celda emite su posición en la rampa (`--mag`, 0..1) y el color solo se pinta
  con `data-magnitude="on"` en el documento. El interruptor vive en la bandeja, junto a la paleta, y
  persiste por reporte en `localStorage` — mismo mecanismo que ya usan paleta y anotaciones.
- **La rampa la fija el theme** (`--mag-h` / `--mag-s`), y **nunca es roja**. En un informe de
  negocio el rojo significa *malo*, no *mucho*; una escala de magnitud tiene que leerse como
  magnitud. Señalar bueno/malo es una escala **divergente** anclada en un punto de referencia — otro
  concepto, y ése sí tendría que declararlo el spec.
- **Qué columnas son candidatas**: las numéricas. `colorscale: true` en una columna **acota** las
  candidatas a las declaradas, así que la intención del autor del spec no se pierde — lo que pierde
  es el poder de **encenderlo**, que pasa al lector.
- **El interruptor no aparece si ninguna columna resultó rampeable.** Un control que no enciende
  nada es peor que su ausencia.

Antecedente: la rampa anterior era `hsl(8, 75%, L%)` —hue 8 es rojo— oscureciendo al crecer el
valor, o sea *la cifra más grande era la más roja*. El cliente lo leyó como negatividad y pidió
retirarlo; la instancia sacó los 44 `colorscale` de sus 7 specs.

## 4·ter · Filtro de columna en tablas — lo decide el dato, salvo que la columna lo declare

El ícono embudo del encabezado abre un popover, y **qué ofrece ese popover lo decide el dato de la
columna**, salvo que la columna declare su clase de embudo (`filter: vals | num | date`, más abajo).
Es la misma familia que §4·bis: afordancia del lector.

- **Columna de texto → la lista de valores distintos** (checklist con buscador y conteos). Es lo que
  sirve cuando los valores se repiten: «Área: Logística».
- **Columna numérica → «Filtros de número»**, al modo de Excel: tres atajos (`Positivos (> 0)`,
  `Negativos (< 0)`, `En cero`) y una fila de operador (`mayor que` · `menor que` · `entre` ·
  `igual a`) con sus valores. **Sin** checklist ni buscador — marcar montos uno a uno no expresa
  «los negativos».
- **Columna de fecha → «Rango de fechas»**: dos campos `Desde` / `Hasta` (inclusivos), tres atajos
  (`Este mes`, `Mes anterior`, `Últimos 30 días`) y `Aplicar` / `Limpiar`. **Sin** checklist: acotar
  «del 1 al 31 de julio» son dos campos, no treinta clics.
- **Lo deciden `vtIsNumericCol` y `vtIsDateCol`**, en ese orden, o sea el dato materializado. Una
  columna es de fecha solo si **todos** sus valores no vacíos son ISO `YYYY-MM-DD` (hora opcional):
  un folio de ocho dígitos es número, un `2026-7-3` es texto.
- **Override por columna (CAP-192)** — la columna puede FIJAR su clase de embudo con
  `filter: vals | num | date`, y esa declaración **prevalece sobre la heurística del dato**:

  ```yaml
  columns:
    - { field: id, label: "ID", filter: vals }
  ```

  Existe por lo que el dato no puede saber: un **identificador numérico** —«Id Persona», un folio, un
  número de documento— es indistinguible de un monto mirando los valores, y recibe «Positivos /
  Negativos / En cero», que sobre un identificador no significan nada. `filter: vals` le devuelve su
  lista de valores. El **booleano** conserva su significado de siempre (`true`/`false` = override del
  auto-on de la faceta) y **no** fija clase; un string implica que la columna sí tiene embudo, y
  gobierna el embudo únicamente: el **orden** de la columna lo sigue decidiendo el dato (un «Id
  Persona» se ordena numéricamente aunque su embudo sea de valores) y la **agrupación** sigue siendo
  `groupBy`.

**Semántica, escrita entera** (vive en `VtNumFilter`): los atajos son estrictos —`> 0` deja fuera el
cero—, `entre a y b` es inclusivo en ambos bordes, y una **celda vacía o no numérica queda fuera**
mientras su columna tenga filtro numérico activo: «los negativos» no incluye «los que no tienen
dato». El estado produce **un** chip por columna (`Deuda Total: < 0`, `Deuda Total: entre 1.000 y
5.000`), removible con un clic, formateado con el `format` de la columna para que el chip lea como
lee la celda. Viaja en las vistas guardadas, lo borra «Limpiar todo» y cuenta para el sufijo
`--filtrado` del CSV.

**Semántica del rango de fechas** (vive en `VtDateFilter`): ambos bordes inclusivos; comparación
lexicográfica sobre los diez primeros caracteres del ISO, sin `Date.parse`; una celda vacía queda
fuera mientras la columna tenga rango activo; un filtro sin bordes no existe. Un chip por columna
(`Fecha Documento: 01-07-2026 → 31-07-2026`, `desde …`, `hasta …`), con las mismas reglas de vistas
guardadas, «Limpiar todo» y `--filtrado`. Antecedente: PI-16, cuya spec pide «Rango de Fechas» y
cuyo embudo listaba los días uno a uno.

Antecedente: en PI-01 la columna «Deuda Total» ofrecía sus montos como valores marcables. Quien
quiso los negativos marcó decenas a mano y terminó con una pared de chips de un monto cada uno.

## 4·quáter · Total al pie de la tabla — opt-in por columna

A diferencia del color de magnitud y del filtro de columna (§4·bis y §4·ter, que los decide el dato),
**el total al pie lo declara el spec**: un total sobre un porcentaje, sobre un promedio o sobre un
stock medido a fechas distintas es una cifra sin significado, y al pie de una tabla nadie la
cuestiona. Por eso no hay auto-detección de columnas numéricas: la columna lo pide.

```yaml
- table:
    data: data.cosecha
    columns:
      - { field: especie, label: "Especie" }
      - { field: cantidad, label: "Cantidad", format: int_0, align: right, total: sum }
      - { field: rendimiento, label: "Rendimiento", format: int_0, align: right, total: avg }
```

- **`total`**: `sum` · `avg` · `count`. `true` es alias de `sum`. Cualquier otro valor **rechaza la
  spec** (`table-column-total-invalid`) — no se degrada a suma en silencio.
- **Qué celdas entran**: las que coaccionan a número finito (un `number`, o un `string` no vacío
  numérico — los drivers SQL entregan los enteros de 64 bits como string). Los `null`, los vacíos y
  los textos se **saltan**: no anulan el total. `avg` divide por los considerados, y con cero
  considerados vale `—`. `count` cuenta los considerados.
- **El pie sigue a los filtros.** En una tabla interactiva el total se recalcula sobre las filas
  visibles tras las facetas, la búsqueda y los filtros de número y de fecha. Con agrupación activa
  el pie sigue siendo el total de **todas** las filas filtradas; el agregado de cada grupo vive en
  su propia fila de cabecera (§4·quinquies).
- **Los tres modos lo traen.** En papel el cuerpo se trunca al techo de filas pero el pie totaliza el
  conjunto; en el primer paint de una tabla grande el pie servido ya es el total del dataset, no el
  de las 500 filas del recorte SSR.
- **Cada celda usa el `format` de su columna**, y el rótulo `Total` va en la primera columna que no
  totaliza (si todas totalizan, no hay rótulo).
- **El CSV no lleva la fila de total**: exporta el dato, no la lectura.

## 4·quinquies · Subtotal por grupo, en la cabecera de cada nivel

Cuando el usuario agrupa la tabla desde la bandeja («agrupar por…», niveles anidables), la fila de
cabecera de cada grupo muestra, **en las columnas que declaran `total`**, el agregado de las filas de
ese grupo — su subárbol completo, no solo sus hojas directas. Es el mismo cálculo del pie, así que la
Σ de los subtotales de un nivel es exactamente el total de la tabla.

El **opt-in es doble y nada es automático**: la columna declara `total` **y** el usuario agrupa. Sin
agrupación no hay subtotales; con agrupación pero sin columnas que totalicen, la cabecera de grupo
queda exactamente como está, con su rótulo `Campo: valor (n)` a todo el ancho.

- El rótulo del grupo ocupa la **primera columna que no totaliza**, con la sangría de su nivel; si
  todas las columnas totalizan, ocupa la primera y su subtotal no se muestra.
- Cada subtotal usa el `format` de su columna; sin celdas consideradas vale `—`.
- **Sigue a los filtros**: el árbol de grupos se construye sobre las filas filtradas.
- Es de la tabla **interactiva**: la agrupación vive en el navegador, así que la tabla estática y el
  papel no la tienen. El CSV exporta el dato, sin subtotales.

## 4·sexies · Rótulo de columna derivado del dato

El `label` de una columna de `table` admite `{{data.<dataset>.<campo>}}`, como `markdown_block`. Se
resuelve **por request** con el `ctx` vigente, así que el nombre de la columna puede seguir al valor
elegido en un control de cabecera:

```yaml
- table:
    data: data.cartera
    columns:
      - { field: cliente, label: "Cliente" }
      - { field: w01, label: "{{data.rotulos.l01}}" }   # con la semana 24 elegida: W25
      - { field: w12p, label: "+{{data.rotulos.l12}}" } # +W36
data:
  rotulos:
    capability: fabric-warehouse
    params: { sql: "SELECT ... AS l01, ... AS l12 WHERE semana = :ctx.semana" }
    shape: { type: single_row, fields: { l01: string, l12: string } }
```

- **El valor sale de la primera fila** del dataset, cualquiera sea su `shape`: un rótulo es un valor,
  no una lista.
- **Nunca un `{{data.…}}` crudo.** Si el valor resuelve vacío (dataset sin filas, campo nulo), queda
  el literal sin llaves (`+`); si no queda nada, el `field`. Solo se interpola `data.`: una llave de
  otra forma (`{{ctx.semana}}`, `{{foo}}`) no se reconoce y pasa tal cual, como en `markdown_block`.
- **El dataset del rótulo es un dataset más**: se recupera por la misma ejecución gobernada que los
  demás, y uno no declarado en `data:` rechaza la spec (`dangling-data-reference`).
- El rótulo interpolado es el que llevan la cabecera, el filtro de columna, la agrupación y el CSV.

**Receta · tabla semanal con la fecha de cada día.** El texto fijo y el valor conviven en el mismo
`label`, y el dataset del rótulo calcula las fechas desde el `ctx` (el control de semana) con la
aritmética de fechas del motor, no la plantilla:

```yaml
- table:
    data: data.plan
    columns:
      - { field: persona, label: "Persona" }
      - { field: lun, label: "lunes {{data.dias.lun}}" }   # lunes 7
      - { field: mar, label: "martes {{data.dias.mar}}" }  # martes 8
data:
  dias:
    capability: fabric-warehouse
    params: { sql: "SELECT DAY(:ctx.semana) AS lun, DAY(DATEADD(day, 1, :ctx.semana)) AS mar" }
    shape: { type: rows, fields: { lun: integer, mar: integer } }
```

- **El dataset del rótulo, con `shape: rows`.** El rótulo toma la primera fila con cualquiera de las dos
  formas, pero difieren cuando la consulta no devuelve filas: con `single_row` la vista entera falla
  (`mira/quality` · `shape-empty`); con `rows` el rótulo cae al texto sin llaves (`lunes`) y la tabla se
  sirve igual.

- Pide el **día como número o texto** en la consulta: una columna `DATE` se interpola entera, en ISO
  (`2026-12-07`), porque el rótulo no formatea.
- La plantilla **no** hace aritmética de fechas ni lee `{{ctx.…}}` directo: lo que se calcula, se
  calcula en el dataset.

## 4·septies · Negativos en rojo — convención de plataforma, con salida por columna

**Toda cifra cuyo valor mostrado es negativo se pinta de rojo**, sin que el spec lo pida: en las celdas
de `table`, el total al pie, los subtotales de grupo y el valor de `kpi` y `dato`. El color solo afecta
el texto (sin fondo) y el signo `-` se conserva, así que el color nunca es la única señal.

- **Decide el valor mostrado, no el crudo.** Un `-0,4` con `int_0` se muestra `0` y no se pinta. Una
  fecha, un guion suelto (`—`) o un texto que empieza con guion no son negativos. La regla es una sola
  función (`vtIsNeg`) que usan el SSR y el runtime del cliente: al filtrar, agrupar u ordenar, la
  tabla hidratada pinta exactamente las mismas celdas que la servida.
- **Salida declarable:** donde el signo no significa «malo» (una desviación en la que negativo es
  favorable, un costo con signo contable), la columna o el elemento declara `negative: plain`. Es el
  único valor que se acepta: cualquier otro rechaza la spec (`negative-invalid`).

```yaml
- table:
    data: data.pyl
    columns:
      - { field: margen, label: "Margen", format: int_0 }                     # rojo si es negativo
      - { field: desviacion, label: "Desv.", format: int_0, negative: plain } # nunca rojo
- kpi: { metric: data.resumen.resultado, label: "Resultado", format: int_0 }
```

- El token es `--neg` en cada paleta del tema, con contraste ≥ 4,5:1 sobre el fondo de la tabla.
- **Convive con el color de magnitud** (§4·bis): la rampa pinta el fondo, nunca en rojo, y `vt-neg` pinta
  el texto. Con las dos encendidas se ven las dos, aunque sobre un fondo de rampa oscuro el rojo
  pierde contraste.
- **Solo cifras:** además del texto mostrado, el valor crudo tiene que ser numérico (número o string
  numérico, como un BIGINT). Una columna de texto con «-5 kg» no se pinta.
- **Fuera de alcance:** los gráficos (las barras negativas ya caen bajo el cero, con el color de su
  serie), la comparación del `kpi`, las tarjetas del `semaforo`, el CSV y el export.

## 4·octies · Rótulo de las opciones de un filtro de bandeja (`filters[].display`)

Un filtro de bandeja (`filters`, `:flt.<id>`; el bloque se explica en
[superficie-de-estado.md §4·bis](superficie-de-estado.md)) ofrece como opción el valor del campo de
`source`. Cuando ese valor es un **código** —un centro de costo, una cuenta, una sucursal—, `display`
declara qué campo de la **misma fila del catálogo** se muestra en su lugar:

```yaml
filters:
  - id: cc
    label: Centro de costo
    source: data.catalogo.cc          # el VALOR: lo que se bindea en :flt.cc y viaja en la URL
    display: data.catalogo.nombre     # el RÓTULO: lo que se ve en la bandeja, el chip y el buscador
data:
  catalogo:
    params: { sql: "SELECT DISTINCT cc, nombre FROM dbo.centros" }
    shape: { type: rows, fields: { cc: string, nombre: string } }
```

- **El rótulo es solo presentación.** El predicado, el saneo de la selección y el `flt.<id>` de la URL
  siguen sobre el valor: seleccionar «Bodega Central» filtra el documento igual que seleccionar `C10`.
  Un rótulo escrito en la URL no es una opción y se descarta, como cualquier valor fuera del catálogo.
- **Las reglas de `controls[].display`.** La primera fila de cada valor fija su rótulo; un rótulo
  vacío o nulo cae al valor; un fecha-hora ISO se recorta a la fecha; y si dos valores distintos
  comparten rótulo, ambos se muestran como « rótulo (valor) ». El orden de las opciones sigue siendo
  el del valor.
- **El chip activo y el buscador** de la bandeja muestran y buscan por el rótulo.
- **Misma forma y mismo rigor que `source`:** `data.<dataset>.<campo>`, del mismo dataset que
  `source` (el rótulo se lee de la fila de la opción) y con el campo declarado en `shape.fields`. Un
  `display` colgante rechaza la spec (`filter-display-dangling` · `filter-display-field-dangling`).
- **Sin `display`, nada cambia:** el rótulo es el valor, sin recorte ni desambiguación, y la bandeja
  se rinde byte a byte como antes.

## 4·nonies · Color de celda por valor categórico (`columns[].tones`)

Una columna de `table` que guarda un **estado** —entregado, en proceso, atrasado— puede declarar el
tono de cada valor. La celda se pinta con el fondo y el texto de ese tono:

```yaml
- table:
    data: data.programas
    columns:
      - { field: programa, label: "Programa" }
      - field: status
        label: "Status"
        tones:
          "Entregado": green
          "En Proceso": blue
          "Atrasado": red
          "Eliminado": neutral
          "Sin Información": yellow
```

- **La comparación no distingue mayúsculas, tildes ni espacios de borde**, ni del lado del dato ni del
  lado del spec: `EN PROCESO`, ` en proceso ` y `En Proceso` toman el mismo tono, y `SIN INFORMACION`
  cae en `"Sin Información"`. Los espacios internos sí cuentan. Decide el valor **crudo** de la celda,
  no el texto formateado. Es una sola función (`vtToneCls`) para el SSR y el runtime del cliente: al
  filtrar, agrupar u ordenar, la tabla hidratada pinta las mismas celdas que la servida.
- **Los tonos son nombres del sistema de diseño, no colores:** `green` · `blue` · `red` · `yellow` ·
  `orange` · `purple` · `gray` · `neutral`. `neutral` declara a propósito «sin color» (un estado que
  se lee en blanco). Cada tono trae su fondo y su texto con contraste AA (≥ 4,5:1) en las paletas
  claras, en la oscura (`gruvbox`) y en papel.
- **El color nunca es la única señal:** el texto del valor sigue en la celda tal como vino.
- **Un valor sin tono declarado queda neutro.** Un tono fuera del vocabulario (`verde`, `"#00ff00"`)
  rechaza la spec (`table-column-tone-unknown`), igual que un `tones` que no es un mapa
  (`table-column-tones-invalid`) o dos valores que se normalizan igual con tonos distintos
  (`table-column-tones-ambiguous`).
- **Convive con lo demás de la columna:** el rojo de negativos (§4·septies) sigue en su columna, y en
  una celda con tono el fondo de magnitud (§4·bis) cede: una celda tiene un solo fondo. La fila
  seleccionada y el hover de drill conservan su resalte.
- **Sin `tones`, nada cambia:** ni el CSS ni el runtime de la tabla llevan un byte de esta capacidad.
- **Fuera de alcance:** las cabeceras y subtotales de grupo, los gráficos, el CSV y el export.

## 4·decies · Grupos que nacen colapsados al agrupar (`group.start`)

Cuando el lector agrupa la tabla desde la bandeja, los grupos nacen **expandidos**. Una tabla que se
lee como drill-down —primero los totales por grupo, después el detalle del que interesa— puede
declarar que nazcan **colapsados**:

```yaml
- table:
    data: data.cartera
    group: { start: collapsed }
    columns:
      - { field: area, label: "Área" }
      - { field: empresa, label: "Empresa" }
      - { field: monto, label: "Monto", format: int_0, total: sum }
```

- **Al agrupar, solo las cabeceras:** cada grupo muestra su rótulo, su conteo y los subtotales de las
  columnas con `total` (§4·quinquies). El total al pie no cambia. Un clic en la cabecera abre su
  detalle y otro lo cierra; con dos niveles, abrir el primero muestra las cabeceras del segundo,
  también colapsadas.
- **El defecto manda sobre los grupos nuevos:** un grupo que aparece después —al quitar un filtro o la
  búsqueda— nace colapsado, no abierto. «Expandir todo» y «Colapsar todo» siguen en la bandeja y
  cambian el defecto vigente hasta que el lector agregue o quite un nivel, que vuelve al declarado.
- **Ir al detalle y volver** (#422) conserva los grupos que el lector tenía abiertos.
- **No agrupa la tabla por sí sola:** la tabla se sirve plana como siempre; agrupar sigue siendo un
  acto del lector, salvo que el spec declare los niveles con `group.by` (§4·terdecies). Tampoco toca las vistas guardadas, que no guardan qué grupos estaban abiertos.
- `start` es `collapsed` o `expanded` (el defecto). Otro valor rechaza la spec
  (`table-group-start-unknown`), igual que un `group` que no es un mapa o trae otra llave
  (`table-group-invalid`; las llaves de `group` son `start`, `by`, `label`, `open` y `subtotal`) y `start: collapsed` en una tabla con `interactive: false`, que no agrupa
  (`table-group-static`). En papel la opción no tiene efecto.
- **Sin `group`, nada cambia:** ni el payload de la tabla ni el runtime llevan un byte de esta
  capacidad.

## 4·undecies · Orden de los grupos por un campo que no se muestra (`columns[].sortBy`)

Al agrupar, los grupos de cada nivel van en el **orden natural de su etiqueta** (alfabético; meses por
calendario, fechas en cronológico, `W2` antes que `W10`). Cuando el orden del informe no es ese —un
estado de resultados: Ingresos, Costo de Ventas, Margen Bruto, Gastos—, la columna que agrupa puede
declarar el **campo de orden** de sus grupos, que no necesita mostrarse:

```yaml
- table:
    data: data.resultado
    columns:
      - { field: nivel1, label: "Nivel 1", groupBy: true, sortBy: nivel1_orden }
      - { field: nivel2, label: "Nivel 2", groupBy: true, sortBy: nivel2_orden }
      - { field: cuenta, label: "Cuenta" }
      - { field: monto, label: "Monto", format: int_0, total: sum }
```

- **El grupo se rotula con `field` y se ordena por `sortBy`.** El campo de orden es un campo del
  dataset: no se declara como columna, así que no aparece en la tabla, en «Agrupar por», en la búsqueda
  ni en el CSV. La etiqueta queda limpia: no hace falta anteponerle un número.
- **Cada nivel por su campo.** Con dos o más niveles, cada uno se ordena por el `sortBy` de su columna,
  dentro del grupo de arriba; un nivel cuya columna no lo declara conserva el orden de su etiqueta. Vale
  igual si el lector agrupa en otro orden, con filtros puestos, al volver del detalle (#422) o desde una
  vista guardada: el orden lo aplica el render del árbol, no quien elige los niveles.
- **Cómo se compara:** numérico si todos los valores de orden del nivel son números (`10` va después de
  `3`), cronológico si todos son fechas, y si no en el orden natural del texto. La llave de un grupo es
  el menor valor de orden de sus filas; un grupo sin valor de orden va al final, y a igual orden manda la
  etiqueta.
- **`sortBy` implica agrupable:** la columna entra a «Agrupar por» aunque no declare `groupBy` y la
  heurística de cardinalidad no la eligiera, igual que un `filter` de texto implica embudo.
- Un `sortBy` que no es un nombre de campo rechaza la spec (`table-column-sortby-invalid`), igual que
  `sortBy` con `groupBy: false` (`table-column-sortby-ungroupable`), en una tabla con
  `interactive: false`, que no agrupa (`table-column-sortby-static`), y —si el dataset declara
  `shape.fields`— un campo que no está ahí (`table-column-sortby-unknown`). En papel no tiene efecto.
- **Sin `sortBy`, nada cambia:** ni el payload de la tabla ni el runtime llevan un byte de esta
  capacidad.

## 4·duodecies · Filtro fijado en la barra superior — lo decide el dueño del PI, no la spec

Un filtro de bandeja (`filters`, `:flt.<id>`) puede verse **además** en la barra superior, con su
valor, si el **dueño del PI** lo fija desde la bandeja (hasta dos por PI). No es un elemento del spec
ni se declara en él: dónde se ve un filtro es forma, y la decide el dueño en el gobierno del PI. La
bandeja sigue teniendo todos los filtros, y el fijado es el mismo filtro (un solo estado en la URL).
Mecánica, bordes y móvil: [`superficie-de-estado.md` §3·ter](superficie-de-estado.md). `CAP-234`.

## 4·terdecies · Tabla jerárquica declarada en el spec (`group.by` · `label` · `open` · `subtotal`)

Una tabla puede **abrir ya agrupada**, con la forma de un estado de resultados: una sola columna de
rótulos con sangría, cada subtotal arriba (o abajo) de su detalle y cada nivel colapsable. El spec lo
declara; el lector no lo arma. `CAP-235`.

```yaml
- table:
    data: data.eerr
    group:
      by: [nivel1, nivel2, subgrupo]   # niveles con que abre, en orden de anidamiento
      label: cuenta                    # una sola columna de rótulos
      open: 1                          # abre el primer nivel; el resto nace cerrado
      subtotal: head                   # head (defecto) | foot
    columns:
      - { field: nivel1, label: "Nivel 1", sortBy: nivel1_orden }
      - { field: nivel2, label: "Nivel 2", sortBy: nivel2_orden }
      - { field: subgrupo, label: "Subgrupo", sortBy: subgrupo_orden }
      - { field: cuenta, label: "Cuenta" }
      - { field: real_mes, label: "Real", format: int_0, align: right, total: sum }
      - { field: ppto_mes, label: "Ppto", format: int_0, align: right, total: sum }
      - { field: desv_mes, label: "Desv", format: int_0, align: right, total: sum }
    drillthrough:
      - { to: movimientos, by: codigo_cuenta, label: "Movimientos" }
```

Con ese spec la tabla abre así (cifras ilustrativas; los subtotales son la suma de sus cuentas, así que
el signo tiene que venir en el dato):

```
Cuenta                              Real    Ppto   Desv
▾ Margen Bruto                       420     510    −90
   ▸ Ingresos por Ventas           1.900   2.000   −100
   ▸ Costo de Ventas              −1.480  −1.490     10
▾ Gastos Operacionales              −800    −760    −40
   ▸ Administración                 −800    −760    −40
Total                               −380    −250   −130
```

- **`by`: la tabla abre agrupada** por esos campos, en ese orden y con los subtotales de las columnas
  que declaran `total` (§ subtotal por grupo, `CAP-193`). El lector puede cambiar o quitar niveles en
  la bandeja, como siempre, salvo la columna de rótulos, que no se ofrece como nivel. **«Limpiar todo»
  vuelve a lo declarado**, no a plano. Una **vista guardada con niveles** manda sobre lo declarado; una
  **sin niveles restaura los declarados**, así que en una tabla con jerarquía declarada no se puede
  guardar una vista plana (una vista guardada antes de que el spec declarara `by` no la deshace). **El regreso del
  detalle** (#422) restituye los niveles y los grupos abiertos que el lector tenía. Con `sortBy` en las
  columnas de nivel (§4·undecies), la tabla abre en el orden del campo oculto, no en el alfabético. La
  agrupación declarada no cuenta como filtro activo en la uña de la bandeja; sí cuenta si el lector se
  aparta de ella.
- **`label`: una sola columna de rótulos.** Las columnas que son niveles de agrupación se ocultan
  (cabecera, celdas y pie); si el lector quita un nivel, su columna vuelve a verse. La cabecera de cada
  grupo muestra solo el valor —sin «Campo:» ni el conteo «(n)»—, en la columna de rótulos y con la
  sangría de su profundidad, y cada hoja muestra en esa columna su campo `label` con la sangría de la
  suya. El rótulo «Total» del pie va en esa misma columna. **Sin `label`**, la cabecera de grupo es la
  de siempre (`Campo: valor (n)`) y ninguna columna se oculta.
- **`open`: hasta qué profundidad nacen abiertos los grupos.** Los de profundidad menor que `open`
  nacen abiertos y el resto cerrados: `0` es todo cerrado y `'all'` todo abierto (el defecto). Es la
  forma general de `start` (§4·decies): `start: collapsed` equivale a `open: 0` y `start: expanded` a
  `open: 'all'`. Un clic en la cabecera abre o cierra el grupo; «Expandir todo» y «Colapsar todo»
  siguen en la bandeja.
- **`subtotal`: dónde va el número.** `head` (el defecto) lo pone en la cabecera del grupo. `foot`
  deja en la cabecera de un grupo abierto solo el rótulo y agrega, al final de su detalle, una fila de
  cierre con el rótulo y los subtotales; con el grupo cerrado, el número vuelve a la cabecera. Sin
  columnas con `total`, `foot` no agrega filas.
- **El drill sigue saliendo de la hoja**, no de la fila de grupo.
- **Papel, PDF y CSV no cambian:** se imprimen y se exportan planos, con todas sus columnas. La
  jerarquía en papel y en la exportación es otra capacidad.
- **Validación.** Cada campo de `by` es una columna de la tabla, sin repetidos y sin
  `groupBy: false` (`table-group-by-invalid`, `table-group-by-unknown`,
  `table-group-by-ungroupable`). `label` es una columna de la tabla (`table-group-label-invalid`,
  `table-group-label-unknown`), no es un nivel de `by` (`table-group-label-level`) y no declara
  `total` (`table-group-label-total`). `open` es un entero ≥ 0 o `all` (`table-group-open-invalid`),
  y declararlo junto con `start` es ambiguo (`table-group-start-open`). `subtotal` es `head` o `foot`
  (`table-group-subtotal-unknown`). Cualquiera de las cuatro con `interactive: false` rechaza la spec
  (`table-group-static`): la tabla estática no agrupa.
- **Sin estas llaves, nada cambia:** ni el HTML de la tabla, ni su payload, ni el runtime llevan un
  byte de esta capacidad.

## 4·quaterdecies · La tabla en papel: el ancho de la hoja y la columna que identifica la fila (`columns[].rowHeader`)

El PDF sale en A4 apaisado. El conversor no achica ni parte una tabla que no cabe: lo que pasa del
borde de la hoja se pierde. Por eso el servidor decide la forma de cada tabla **antes** de convertir,
con el dato a la vista. Nada de esto cambia la tabla en pantalla.

**1. Primero, todas las columnas en una fila.** El servidor estima el ancho mínimo de la tabla (la
palabra más larga de cada columna; el texto entero en números y fechas, que no se parten; el pie de
totales cuenta) y elige la letra más grande con que cabe:

| Escalón | Letra | Cuándo |
|--|--|--|
| normal | 13 px (9,75 pt) | la tabla de siempre; sale sin ninguna marca |
| compacta | 10 px (7,5 pt) | |
| mínima | 9 px (6,75 pt) | |
| ajustada | 8 px (6 pt) | |
| límite | 7 px (5,25 pt) | el piso: de ahí para abajo no se achica |

Fuera del escalón normal, una línea bajo el título lo declara: «Tabla compacta para el ancho de la
página».

**2. Si ni a 7 px cabe, se parte por columnas.** Bloques uno debajo del otro, cada uno con su rótulo
(«Columnas 1–13 de 21»), su pie de totales y **las columnas que identifican la fila repetidas**, para
que cada bloque se pueda leer solo. La letra de una tabla partida se elige entre 9, 8 y 7 px, en este
orden: la que deja menos bloques fuera de la hoja (un bloque se sale solo si trae una columna que
sola no cabe), la que conserva más columnas de identificación,
la que da menos bloques y, a igualdad, la más grande. La línea bajo el título dice en cuántos bloques
quedó y qué columnas repite.

**Qué columnas se repiten**, en este orden:

1. Las que la spec declara con **`rowHeader: true`**.
2. Si ninguna lo declara, las que declaran `groupBy: true`.
3. Si tampoco, **la primera columna que distingue filas**: la primera con más de un valor entre las
   filas que van al papel. Una primera columna con un solo valor —la deja así, por ejemplo, un filtro—
   no identifica nada, y se salta. La regla no mira qué clase de columna es: si las de texto traen
   todas un solo valor, la elegida puede ser un monto. Para decidirlo, declarar `rowHeader`.

```yaml
- table:
    data: data.saldos
    columns:
      - { field: empresa, label: "Empresa" }
      - { field: cliente, label: "Cliente", rowHeader: true }
      - { field: codigo,  label: "Código",  rowHeader: true }
      - { field: saldo,   label: "Saldo", format: int_0, align: right, total: sum }
      # … y quince columnas más de montos
```

Con esa spec, si la tabla se parte, cada bloque trae «Cliente» y «Código» en su lugar, y la nota dice
«Tabla partida en 2 bloques de columnas para el ancho de la página; cada bloque repite Cliente, Código».

- **`rowHeader`** es booleano. Otro valor **rechaza la spec** (`table-column-rowheader-invalid`).
  `rowHeader: false` equivale a no declararlo: no saca a la columna de las reglas 2 y 3.
- **Solo actúa en una tabla partida.** En pantalla, en el CSV y en una tabla que cabe en la hoja no
  cambia nada.
- **Conviene declarar pocas y angostas.** Cada columna repetida le quita ancho a todos los bloques. Si
  las declaradas no caben junto a cada una de las demás columnas, se repite solo la primera declarada;
  y si ni ella cabe, ninguna.
- **El estimador es conservador a propósito**: ante la duda elige una letra más chica o parte, porque
  equivocarse para el otro lado es una tabla que se sale de la hoja. Una tabla puede salir a 7 px
  aunque a 8 px hubiera cabido.
- **Límite conocido:** el ancho que se estima es el de la hoja entera. Una tabla dentro de una grilla
  de varias columnas (`layout: grid`) tiene menos ancho que el estimado.

## 5 · El resto del catálogo: diseñado, no construido

Estos elementos del catálogo de diseño quedan **especificados pero sin construir**; su disparador de
construcción se documenta aquí para no re-litigarlo:

- **`narrative`** — bloque de texto generado/asistido. **Disparador**: lo definirá **Miranda** (capa
  de composición asistida); no se construye a mano ahora.
- **`alert`** — aviso accionable con umbral. **Disparador**: requiere un subsistema de *delivery*
  (canales, deduplicación, acuse). El **rol visual** de un aviso ya lo cubre `semaforo`.
- **`comparison`** — comparación explícita entre dos medidas. El caso simple ya lo cubre
  `kpi.comparison` (valor + comparación + etiqueta); un elemento propio espera un caso que lo motive.

---

• *Generado con Wingworking*
