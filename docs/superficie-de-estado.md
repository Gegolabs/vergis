# Superficie de estado — cómo un PI expone su alcance, sus filtros y su maquinaria

> **Documentación canónica del Producto** (TX-11). Define la convención de superficie de todo PI:
> qué se ve en la **cara**, qué vive en la **bandeja** y qué se lleva el **print**.
> Comportamiento **genérico**, 100 % de presentación: no toca el DSL, los specs, el camino de datos
> ni la semántica de URL. Es también el contrato de superficie que consume el PDF server-side (TX-09).

## 1 · La convención en una línea

**cara = estado · bandeja = maquinaria · barra = alcance + hasta dos filtros fijados por el dueño ·
print = estado como texto.**

- La **cara** muestra el estado del documento: qué alcance se está viendo (los sellos), qué filtros
  están activos (los fijados con su valor y los chips) y cuántas filas rinde cada tabla (el pie de
  contador).
- La **bandeja** guarda la **maquinaria**: los pickers de filtro, la búsqueda, el
  agrupar-por, la descarga CSV, los guardados y la config. Nada de esto se imprime. Todo filtro está
  siempre en la bandeja, en todos los PI.
- El **dueño del PI** puede **fijar hasta dos filtros** de la bandeja en la barra superior (§3·ter):
  ahí se ven con su valor y se operan, y siguen en la bandeja, porque son el mismo filtro.
- El **print** conserva solo el estado, como texto plano: el sello impreso es «OC 17400358», los
  filtros activos son letra chica («Filtros: …»), la maquinaria desaparece.

## 2 · Taxonomía: alcance ≠ filtro

| | **Selector de alcance** | **Filtro** |
|---|---|---|
| Qué hace | elige QUÉ documento se ve (`:ctx.*` en las queries; re-ancla los KPIs) | acota las filas ya traídas |
| Puede estar vacío | **no** (siempre hay un alcance vigente) | **sí** (default = sin efecto = documento completo) |
| Test | si «limpiar» no puede quedar vacío → alcance | si «limpiar» devuelve un superconjunto → filtro |
| Superficie | **sello** siempre visible y clickeable en la banda | **maquinaria** en la bandeja; su estado activo, como chip en la cara |
| En print | texto plano | letra chica sin la ✕ (si está activo); si no, sin rastro |

## 3 · El sello de alcance (la banda de contexto)

Todo PI con `controls:` muestra una **banda estándar** (sticky, arriba) con un sello por control. El
sello **es** el control (una cosa, un lugar — no se duplica en la bandeja):

- **single** → un `<select>` nativo estilizado como sello (accesible por teclado sin reinventar el
  widget). Su `onchange` navega fijando `?ctx.<id>=<valor>` y preservando `page` + el resto del
  contexto — la MISMA mecánica del control histórico de la bandeja.
- **multi** → un `<details>` cuyo *summary* muestra el valor unido («Semana: 27, 28») y cuyo popover
  reúne los checkboxes; cada cambio repite `?ctx.<id>=…` por valor.

Por cada ítem se emiten dos representaciones: `.vctx-screen` (el widget) y `.vctx-print` (el texto).
El CSS `@media print` oculta el widget y deja el texto.

## 3·ter · El filtro fijado (CAP-234)

El dueño de un PI puede fijar **hasta dos** filtros de servidor (`filters:`) en la barra superior. Es
el **mismo** filtro de la bandeja, no una copia: su estado es uno solo, el `flt.<id>` de la URL, y el
fijado y la sección de la bandeja emiten los mismos enlaces. No hay nada que sincronizar.

- **Dónde se declara:** en el **gobierno del PI** (tabla `pi_pinned_filter` del store de gobierno), no
  en la spec. Dónde se ve un filtro es forma, y la forma no se escribe en el contrato. Cambiarlo no
  exige un ciclo de spec: el dueño fija, mira y deshace en el momento.
- **Quién lo cambia:** solo el **dueño** del PI (y el admin de plataforma, dueño por override). Cambia
  lo que ven todos los lectores del PI, como el nombre visible y la visibilidad.
- **Desde dónde:** desde la **bandeja** del propio PI. El título de cada filtro de servidor lleva un
  alfiler («fijar» / «fijado») que solo ve el dueño, y que solo existe si el nodo tiene store de
  gobierno: sin store, todos «son dueños» y un alfiler sin dónde guardar sería una afordancia que
  falla. Quién es dueño se **lee** del gobierno del PI sin escribirlo: mirar un PI no crea su
  gobierno, así que en un PI que nadie gestionó todavía el alfiler solo lo ve el admin de plataforma
  hasta que el gobierno exista. Es un formulario `POST /<slug>/config/fijados` con el CSRF de `/config` que vuelve a la misma
  vista. En `/<slug>/config`, la sección «Filtros fijados en la cabecera» muestra el estado completo,
  incluidos los **huérfanos**, y permite quitarlos. Cada cambio deja el evento `pi-config-pin`.
- **Cómo se ve:** después de los sellos, separados por un borde. Rótulo en versalitas con el alfiler y
  el valor en peso normal con borde punteado (se lee como filtro, no como documento): «Sin filtrar»,
  el rótulo de su único valor, o «2 de 31». Al abrirlo, la misma lista que la bandeja, con su buscador
  y su plegado; sin JavaScript funciona igual. Activo, el borde pasa a sólido con el color de acento.
- **Sin chip doble:** un filtro fijado no emite chip; su estado ya está en la barra. Sí entra en la
  línea de papel «Filtros — …». Si el único filtro activo es fijado, la franja de chips existe solo
  para el papel.
- **Papel:** idéntico con y sin fijados. El fijado es comodidad de pantalla; su estado se imprime como
  el de cualquier filtro activo.
- **Móvil (< 640 px):** la barra con fijados deja de ser `sticky`, cada ítem apila su rótulo sobre el
  valor para que quepan más por fila, y el popover se abre a lo ancho de la barra. Medido a 375 px con
  dos sellos y dos fijados: dos filas, sin desborde (`scripts/fijados-navegador.ts`).
- **Bordes:** el tope es de plataforma (`PI_PINNED_FILTERS_MAX = 2`); un tercero se rechaza con el
  mensaje y no guarda nada. Un fijado cuyo filtro la spec retiró es **huérfano**: no se pinta, el
  render registra `mira-pin-missing`, `/config` lo muestra, y **no se borra solo** — si la spec vuelve
  a declararlo, reaparece. Un filtro que la vista no resuelve (su catálogo no participa de la página)
  no se pinta, igual que en la bandeja. Si el store de gobierno no responde, el PI se sirve sin
  fijados y el nodo registra `mira-pin-store-error`.
- **Lo que no fija esta entrega:** las facetas client-side (`interactions.filters`) y las columnas de
  tabla con `filter: true`. Su referencia ya tiene nombre (`faceta:<field>`, `col:<page>.<field>`) y el
  almacenamiento no cambia cuando se sumen (fase 2, #481).

## 3·bis · El contexto del drill, el camino de regreso y el estado de la tabla

Una vista de detalle alcanzada por drill-through **dice qué está filtrando, tiene camino de vuelta, y
la tabla de origen se reencuentra como se dejó** (#422).

- **Sellos del drill.** Cada clave de `context` con valor se muestra en la banda de contexto, después
  de los controles, como sello de **solo lectura** (la clave la fija el drill, no se elige ahí). En
  papel sale como texto. `context` admite la forma objeto, con la misma semántica que
  `controls[].display`:

  ```yaml
  - id: detalle-cliente
    title: "Detalle por Cliente"
    context:
      - { key: empresa_codigo, label: "Empresa", display: empresa_nombre }
      - { key: linea, label: "Línea" }
  ```

  `key` se bindea, `label` rotula y `display` es un campo del dato **de la vista destino**: se toma de
  la primera fila de un dataset de la vista que lo traiga, nunca de la URL, así que un rótulo no se
  puede forjar. Si el campo no viene, el sello muestra el valor de la clave (nunca vacío) y el nodo
  registra `mira-context-display-missing`. `context: [a, b]` sigue valiendo: el sello rotula con la
  clave y muestra el valor.
- **Regreso con su ruta.** Cada drill lleva `from=<query de la vista de origen>` (la página, el ctx
  efectivo —incluidos los defaults resueltos—, los filtros de bandeja y su propio `from`). La vista
  destino pinta `← <vista de origen>` y, con más niveles, la cadena desde la más antigua, cada eslabón
  con el ctx y los filtros que tenía. El título sale del spec por el id de página; un `from` hacia una
  página que no existe no pinta nada. La cadena se poda a 3 eslabones. Sin `from` (entrada directa) no
  hay migas.
- **El estado de la tabla sobrevive al ir y volver.** Orden, facetas, filtros de número y fecha,
  búsqueda, agrupación y posición del scroll se guardan en `sessionStorage` al salir de la página,
  bajo una llave de la **vista** que calcula el servidor (página + ctx efectivo + filtros). Se
  restituyen solo al volver: con el «atrás» del navegador o por una miga (que agrega `vret=1`). Una
  entrada nueva (pestaña, enlace, recarga) parte limpia. Es el mismo snapshot que «Vistas guardadas»,
  pero no se escribe en la URL compartible.

## 4 · Los chips de filtro activo

Los filtros y la búsqueda aplicados aparecen como **chips removibles** en la cara, solo cuando están
activos (silencio = default = documento completo). En print, los chips se imprimen como **letra
chica** («Filtros: Clasificación: X · buscar: rosas»), ocultando solo la acción (la ✕, envuelta en
`.vt-chip-x`). **Agrupar-por no imprime chips**: su estado ya es autoevidente en la estructura de la
tabla renderizada.

## 4·bis · Los dos motores de filtro (y cuándo usar cada uno)

Hay **dos** mecanismos de filtro, con la misma superficie y distinto motor. La regla de elección es
una sola: **¿el documento tiene charts?**

| | `interactions.filters` (client-side) | **`filters:` (server-side, `:flt.*`)** |
|---|---|---|
| Cómo re-ancla | recompute JS sobre datasets materializados en el HTML | **navegación + re-render server-side** |
| Qué alcanza a re-anclar | KPIs, semáforo y tabla | **todo: charts, KPIs, semáforo y tabla** |
| Costo | los datasets viajan completos al HTML | solo las opciones visibles viajan; el catálogo queda server-side |
| Cascada de opciones | no | **sí** (`depends_on`) |
| Cuándo usarlo | reportes tabulares sin gráficos: es el camino barato | **dashboards con charts** |

Los charts son **SVG horneado server-side** (así imprimen gratis, TX-09). Ningún JS de recompute
puede re-dibujarlos sin re-ejecutar Vega en el browser, que es justo lo que el contrato del motor no
hace. Por eso `filters:` re-ancla por re-render, no por recompute. Los dos mecanismos **coexisten**:
un spec puede declarar ambos, y el client-side opera sobre lo que el server ya recortó.

### El bloque `filters:` en el DSL

```yaml
filters:
  - id: familia
    label: Familia
    source: data.catalogo.familia    # catálogo de opciones (un SELECT DISTINCT, bajo la misma RLS)
  - id: tipo
    label: Tipo
    source: data.catalogo.tipo
    multi: true
    depends_on: familia              # cascada: las opciones se condicionan por la selección del padre

data:
  hechos:
    params:
      sql: "SELECT … FROM dbo.hechos WHERE 1=1 AND :flt.familia AND :flt.tipo"
```

- **`:flt.<id>` es un placeholder de PREDICADO**: sin selección se sustituye por `1=1` (ausencia =
  sin efecto = documento completo); con selección, por `<column> IN (@flt_<id>_0, …)`. Los valores del
  usuario viajan **siempre como binds**, jamás interpolados.
- **La granularidad la decide el spec**: los datasets sin `:flt.` no se re-anclan. Así un dashboard
  puede dejar deliberadamente fuera del filtro sus tarjetas de encabezado o una curva de referencia,
  sin ninguna regla especial del motor.
- **`display`** (opcional, `data.<dataset>.<campo>` del mismo catálogo) es el rótulo visible de las
  opciones cuando el valor es un código; el bind sigue sobre el valor. Detalle en
  [catalogo-elementos.md §4·octies](catalogo-elementos.md).
- **`column`** (default: el campo de `source`) es la columna que el predicado filtra; se **interpola**
  en el SQL, así que se valida como identificador — nunca admite una expresión.
- **Correspondencia obligatoria en ambas direcciones**: un `:flt.` sin filtro declarado y un filtro
  que ningún SQL usa son errores de validación, no silencios. El primero sería un filtro que no
  filtra; el segundo, un control en la bandeja que no mueve nada.

### Por qué un placeholder nuevo y no `:ctx.` «expandido»

Reutilizar `:ctx.` expandiendo a todas las opciones cuando no hay selección rompería tres cosas a la
vez: la **semántica de NULL** (las filas con el campo nulo desaparecerían sin que nadie filtrara), el
**tope de parámetros TDS** (~2100 binds con catálogos grandes) y la **nitidez del contrato**
«ausencia = sin efecto».

### Autorización

El filtro es **sustractivo por construcción**: compone dentro de queries que ya corren bajo la RLS
data-anchored, y sus opciones salen del catálogo, que también corrió bajo RLS. Una selección fuera del
catálogo se **descarta** — jamás se bindea. La cascada es post-RLS por construcción, porque opera
in-memory sobre un catálogo ya recortado. Un filtro **nunca** puede producir filas adicionales.

## 5 · Afordancias proporcionales y atribuibles

1. **Tablas display no reciben maquinaria.** Una tabla cuyo dataset es `single_row` o que rinde 1
   fila es presentación pura: sin runtime interactivo, sin iconos de filtro por columna, sin bloque en
   la bandeja. (`interactive: true` explícito y las tablas con **anotación** la conservan — editar
   es su propósito, no filtrar.)
2. **Kit ÚNICO en la bandeja.** Las afordancias (BUSCAR · AGRUPAR POR · DESCARGAR CSV · Limpiar
   todo) aparecen UNA vez. Si una página tiene **≥2 tablas interactivas** (raro tras la regla 1), el
   kit lleva un **selector de objetivo** («Tabla: … ▾», default = la de más filas) — jamás kits
   apilados. *Nota de gobierno:* ≥2 tablas interactivas en una vista es un *smell* del spec (preferir
   multi-vista / drill-through).
3. **El contador de filas es de la cara.** Sale del kit y se vuelve pie discreto de cada tabla
   interactiva («7 filas») — es información del documento, no un control; se imprime (estado honesto).

## 6 · Qué NO cambia

El DSL, los specs, `serve-rls`, `applyCtx`, la resolución de controles y la semántica de URL
(`?ctx.<id>=…` + `page`) quedan **idénticos**: un link compartido antes de esta convención renderiza
igual después. La convención es de superficie; el gate es la versión (**0.8.0**), sin feature flag.

## 7 · Relaciones entre controles (llaves alternativas y cascada)

Un mismo **alcance** puede tener más de una **llave** para elegirlo. En PI-07, una recepción se
identifica por su **OC** *o* por su **Fecha Fin Recepción**: dos campos, un solo alcance. La superficie
lo modela separando roles que en 0.8.0 estaban fundidos en cada entrada de `controls:` — a qué escribe,
qué muestra, y de dónde sale su valor inicial:

| Rol | DSL | Default | Qué controla |
|---|---|---|---|
| **`param`** | `param: <clave>` | el `id` del control | a qué `ctx.<param>` ESCRIBE el sello (la llave de alcance) |
| **`display`** | `display: <campo>` | el campo de `source` | qué campo del MISMO dataset se ve como ETIQUETA de las opciones |
| **`defaultField`** | `defaultField: <campo>` | sin default del dato | qué campo del MISMO dataset DESIGNA la opción por defecto — el default lo elige el DATO, no el spec |

El **valor** de cada opción sale del campo de `source` (la llave que viaja a `ctx`); la **etiqueta**
sale del campo de `display`. Las opciones se construyen como pares `{value, label}` **fila a fila del
mismo dataset**, lo que garantiza el mapeo 1:1 (nunca un par inválido). Sin `param`/`display`, un
control se comporta exactamente como en 0.8.0 (`param = id`, `label = value`).

### 7·1 · (i) Llaves alternativas — dos sellos, un alcance

Dos controles que declaran el **mismo `param`** son **llaves alternativas**: eligen por campos
distintos pero fijan el **mismo `ctx.<param>`**. Al cambiar cualquiera de los dos sellos, el re-render
pinta **ambos coherentes** (elegir la fecha equivale a elegir su OC). Reglas de resolución:

- **Dueño del `param`.** El **primer** control que declara un `param` es su dueño: aplica su default
  —`max`/`min`/`first`, un **valor literal** del dominio (#92) o el que designe el **dato** vía
  `defaultField` (#235, ver §7·3)—. Los demás controles del mismo `param` heredan el valor vigente de
  `ctx.<param>` (no aplican default propio, ni por `default` ni por `defaultField`).
- **Mismo dataset, `single` obligatorio.** Todos los controles de un `param` compartido deben leer del
  **mismo dataset** de `source` y ser `single` (validación con error claro si no; multi-valor + llaves
  alternativas queda fuera de alcance en esta fase).
- **Etiquetas de fecha.** Si el campo `display` es un datetime ISO (`YYYY-MM-DDThh:mm…`), la etiqueta se
  recorta a `YYYY-MM-DD` (regla general de presentación).
- **Colisión de etiqueta.** Si dos values distintos producen la misma etiqueta (dos OCs con igual
  fecha), ambas opciones se desambiguan con `label (value)` — «2026-07-14 (17400358)». Es la
  **limitación declarada de (i)** y el disparador natural de (ii).

La URL no cambia: la llave sigue siendo `?ctx.<param>=…` (p. ej. `?ctx.oc=17400358`), venga la elección
del sello-OC o del sello-fecha.

### 7·2 · (ii) Cascada `narrows:` — un control acota a otro (diseño, no construido)

La colisión de etiquetas de (i) muestra su límite: cuando una llave no es única por sí sola (varias OCs
comparten fecha), no basta con desambiguar el texto — se necesita que **una elección acote las opciones
de la otra**. Ese es el rol de un vocabulario futuro, aún **no implementado**:

```yaml
controls:
  - { id: semana, label: "Semana", source: data.semanas.semana, default: max }
  - { id: oc, label: "OC", source: data.ocs.oc, narrows: semana }   # ← (ii): las OCs se limitan a la semana elegida
```

- **Semántica.** `narrows: <id>` declara que este control **depende** del valor de otro: sus opciones se
  recomputan filtrando su `source` por el `ctx.<param>` del control referenciado (un `WHERE` implícito o
  un `source` parametrizado por `:ctx.<param>`). El control referenciado es el «padre» de la cascada; el
  que declara `narrows` es el «hijo». Cambiar el padre invalida y recomputa al hijo.
- **Por qué `param`/`display` es la base común de (i) y (ii).** Ambas semánticas necesitan lo mismo:
  desacoplar *qué se escribe* (la llave, `param`) de *qué se ve* (la etiqueta, `display`), y construir
  las opciones como pares `{value, label}` derivados del dato. (i) hace que **dos controles escriban el
  mismo `param`**; (ii) hace que **un control lea el `param` de otro para acotar sus opciones**. La misma
  primitiva de opciones-como-pares sostiene las dos; (ii) solo agrega la **arista de dependencia**
  (`narrows:`) y la re-derivación del hijo. Por eso (i) se construye ahora y (ii) queda diseñada sobre la
  misma base, sin deuda: cuando llegue, no reescribe la resolución de controles, la extiende.

### 7·3 · El default lo puede designar el DATO (`defaultField`)

Un default puede ser **móvil**: se define por su relación con *hoy* y no por su posición en el dominio.
«La semana siguiente a hoy» es el caso real, y el vocabulario anterior no lo alcanza: el **literal
caduca** (`2026-08-24` es «la siguiente» durante siete días y al octavo apunta al pasado) y `first` no
da acceso al orden del SQL, porque las opciones se ordenan por `value`. El sustituto —acotar el dominio
para que la siguiente sea el `max`— arregla el default rompiendo el requisito: el usuario ya no puede
mirar más allá.

`defaultField` deja que **el mismo SQL que conoce el calendario** designe la opción, marcando una
columna del dataset de `source`:

```yaml
controls:
  - { id: semana, source: data.semanas.semana, display: etiqueta, defaultField: es_default }
```

- **Qué cuenta como verdadero.** Lista **cerrada**: `true`, `1`, `'1'`, `'true'`, `'t'`, `'s'`, `'si'`,
  `'sí'`, `'y'`, `'yes'` (en minúsculas, con `trim`). Todo lo demás —incluidos `false`, `0`, `'0'`,
  `'false'`, `'N'`, `null` y la cadena vacía— es **falso**. No es truthiness de JavaScript: la columna
  llega con el valor **crudo del driver** y `String(false)` es `'false'`, que en JS es *truthy*.
- **Exactamente una.** Si **una sola** opción resuelta trae el flag verdadero, esa es el default y
  **gana sobre `default`**. Si **ninguna** o **más de una** lo traen, `defaultField` no resuelve: se
  evalúa `default` si está declarado, y si tampoco resuelve se cae al comportamiento sin default, que
  es **`max`**. Es **fail-safe**, no fail-closed: el conteo depende del dato, y un SQL que un día marca
  dos filas no debe dejar el PI caído.
- **El conteo es sobre OPCIONES, no sobre filas** — después del dedup por `value` y del descarte del
  `value` vacío. Dos filas del mismo `value` son **una** opción (gana el flag de la primera aparición,
  la misma regla de desempate que la etiqueta), y una fila marcada con `value` vacío no es una opción.
- **La URL gana siempre.** Un `?ctx.<param>=…` dentro del dominio se sirve sin mirar ningún default.
- **Solo el dueño del `param`** lo aplica (§7·1); las llaves alternativas heredan el valor vigente.
- **El campo colgante es error de spec**, ruidoso y estático: un `defaultField` que no está en
  `shape.fields` del dataset se rechaza en la validación (`control-default-field-dangling`). Un typo
  mudo dejaría el PI abriendo en la opción equivocada sin que nadie supiera por qué.
- **Y cuando no resuelve, se ve.** Se emite `mira-control-default-field` con el control, el dataset, el
  campo, cuántas opciones quedaron marcadas y el fallback que se aplicó, distinguiendo «ninguna» de
  «más de una». Es lo que separa un fail-safe de un silencio.
