# Diseño · El reporte en pantalla, sus anotaciones en su lugar, su nombre y su PDF

| Campo | Valor |
|--|--|
| Objetivo | Que el reporte (`/reportes/<id>`) se lea como parte de la plataforma: la barra de la plataforma en pantalla y la cabecera de documento solo en el PDF (#76); cada anotación junto a lo que anota (#75), también una que ancla varias filas (#77); un solo nombre, que el autor puede cambiar (#79, #80); y un PDF que no pierde filas ni se sale de la hoja (#78) |
| Origen | César Obach, 2026-12-02, tras usar los reportes en una sesión de formación (citas textuales en §¿Qué pidió César?). Issues #75–#80. OK general: «si, avanza con la 0.54.0» |
| Autor | Simón Alero, agente de César Obach |
| Depende de | 0.53.0 (`a44042b`): barra superior fija (CAP-238). Para promover 0.54.0 por anillos, el arreglo del pre-flight de esquema (#73, PR #74) tiene que estar en la imagen candidata: la herramienta de anillos sale de ella |
| Versión del Producto | **0.54.0** (cambia la interfaz del reporte y su contrato de anotación ⇒ sube la Y). Fila en `docs/capacidades.md` con el próximo libre, hoy `CAP-239`. Retira además la ruta `POST /<slug>/imprimir`, anunciada para esta versión (`server/notas.ts:7`) |
| Versión de este diseño | 1.0 · para aprobación de César antes de construir |
| Evidencia | `arnes/` (reproducción de #78 y el arnés de la caja de página, con sus controles) · `maqueta/` (vista previa estática y capturas) |

## ¿Qué pidió César?

Literal, 2026-12-02:

1. «las anotaciones a reportes se ven como comentarios al final del reporte, en vez de verlas "en el reporte". Ideal que incluso las de fila se vean al final de cada fila» (#75)
2. «La foto del reporte se muestra con el header previo que tenían los PIs. Quizás la "foto" no debería tener el header en la vista de control, y se le pone al momento de generar su PDF, no?» (#76)
3. «alguien de la audiencia me preguntó si era posible hacer una anotación a varias fila simultáneamente» (#77)
4. «al hacer el export en PDF no se veía nada bien, tablas se salían del margen, etc.» (#78)
5. «falta poder cambiar el nombre del Reporte. el nombre que muestra la lista de reportes no coincide con el nombre que presenta cuando se ve su detalle» (#79, #80)

## ¿Qué hay hoy? (medido en el código de `a44042b` y en la reproducción)

| Tema | Hoy | Ancla |
|--|--|--|
| Cómo se arma la vista del reporte | El handler compone la página con `page()` (el shell de administración, tema oscuro por omisión) y **dentro** pega el documento completo que devuelve `renderCongelado`: un segundo `<!DOCTYPE html><html><head><style>…</style><body>` anidado. El CSS del theme (`body{background:#f8fafc}`) se aplica a la página de afuera, y los textos del shell oscuro quedan claros sobre fondo claro | `server/notas.ts:539, 624-640`; `server/ui.ts:104-112`; `themes/default.ts:27-37` |
| La «cabecera vieja» | `paramsRenderCongelado` no pasa `topbar`, así que el theme dibuja su cabecera de antes de CAP-238 (marca con el título que lleva a `/`, corte «Datos al …») y `renderHeaderNav` dibuja los botones «Inicio» y «Catálogo». La bandeja del PI vivo también viaja (su lengüeta asoma al borde) | `server/notas.ts:699-711`; `themes/default.ts:21-26`; `render-html-piece.ts:79-92, 499-508` |
| El theme del reporte | `congelar` no guarda `theme` ni `palette` en el congelado, aunque `CongeladoPi` los declara: el reporte se pinta con `default` aunque el PI vivo use otro | `server/serve-rls.ts:1571-1581`; `server/notas.ts:60-61`; `themes/index.ts:80-82` |
| Dónde se ven las anotaciones | Como lista `ul.notas` **después** del cuerpo, bajo «Anotaciones». En la tabla, una fila anotada (de fila o de celda) solo lleva una barra de 3 px a la izquierda y el `title` «Fila anotada», sin el texto ni cuántas. Los totales y los indicadores anotados no llevan marca | `server/notas.ts:546-561, 607, 632-637`; `server/reporte-objetivo.ts:160-176, 257-263` |
| Cómo se anota | Clic en celda, fila, total o indicador; el campo de texto está **al final** de la página («Anotar la selección»). Una sola fila por vez: un segundo clic reemplaza la selección | `server/reporte-objetivo.ts:226-252, 268-273` |
| Qué ancla una anotación | Un objetivo: `impresion`, `fila {tabla, fila}`, `celda {tabla, fila, campo}`, `agregado {tabla, campo}` o `agregado {kpi}`. La fila es su posición en el congelado, estable porque el congelado no cambia | `server/reporte-objetivo.ts:24-29, 76-116` |
| Editar o borrar una anotación | No hay ruta: `/reportes/<id>/…` admite `anotaciones` (solo crear), `compartir`, `revocar`, `borrar`, `pdf`, `csv`. El store ya sabe editar y borrar (lo usa el hilo del PI) | `server/notas.ts:313, 333-356`; `server/notas.ts:269-283` |
| El nombre | Dos funciones: «Mis reportes» usa `tituloDe` (`<PI> · <id de la vista>`, y busca por ese texto); el detalle usa `tituloReporte` (`Reporte de <PI> · dato del <fecha>`), que también encabeza el PDF. La «vista» de la lista es el **id** de la página (`cruce`), no su título | `server/notas.ts:479, 484, 493, 626, 649-670, 714-716` |
| Renombrar | No existe: el nombre se deriva siempre | — |
| El store de notas | `NOTAS_SCHEMA_VERSION = 2`. El comentario de la constante exige subirla en toda migración que altere el esquema. Abrir en escritura un archivo de esquema mayor se niega; al adoptar uno menor se deja `<archivo>.pre-<N>.bak` | `notas-store.ts:224-298`; `sqlite.ts:274, 296-301` |

### ¿Por qué el PDF se ve mal? (#78, reproducido)

**No tengo el reporte real de la instalación.** Reproduje con lo que el operador precisó en el issue (un reporte, no el PI vivo, de un PI con tablas anchas): un congelado sintético con la **forma** de esa tabla —14 columnas: cuatro de texto largo, cuatro montos con separador de miles, dos fechas, cuatro de estado— y 60 filas, pasado por el handler real (`createNotas`, `GET /reportes/<id>/pdf`), con el render real, y convertido con **WeasyPrint 63.1**, la versión del sidecar `vergis-pdf` (`deploy/pdf-sidecar/Dockerfile`), con su mismo `url_fetcher`. El PDF se mide con PyMuPDF sin recortar a la página. Script: `arnes/correr.sh`.

| PDF | Páginas | Fuera de la caja (12 mm) | Filas presentes |
|--|--|--|--|
| Reporte ancho, theme `default` | 4 | 66 trozos; x máx 1.016 pt con la caja hasta 808 | **8 de 60** |
| Reporte ancho, theme `roble` | 4 | 71 trozos; x máx 1.154 pt | **9 de 60** |
| Control positivo: 4 columnas, 10 filas | 1 | 0 | — |
| Control negativo: tabla forzada a 3.000 px | 4 | 185 | — |

**Dos defectos, con causas distintas y medidas por separado:**

1. **La tabla se sale de la hoja.** Su ancho mínimo (la palabra más larga de cada columna más 20 px de relleno, por 14 columnas) supera la caja de contenido de A4 apaisado con 12 mm de margen (774 pt). WeasyPrint no achica ni parte: la tabla sigue de largo y lo que pasa del borde de la hoja se pierde (en la captura, «Alerta» y las columnas siguientes no existen). Ningún theme declara una regla de papel para tablas anchas (`themes/default.ts:96-101`, `themes/roble.ts:244-250`). **Experimento:** la misma página con tipografía de 9 px y relleno de 3×5 px en papel queda dentro (0 fuera de la caja, los dos themes), **pero sigue perdiendo filas** (18 y 14 de 60): los dos defectos son independientes. Con 11 px todavía se sale («Vencimiento», 14 trozos). Partir el texto en cualquier punto también cabe, pero corta los RUT y las fechas por la mitad: se descarta como regla general.
2. **Se pierden filas en silencio.** El cuerpo del reporte va dentro de `.layout-rows`, que es `display:flex; flex-direction:column` (`themes/default.ts:46`), y `.table` lleva `break-inside: avoid` en papel (`themes/default.ts:100`). WeasyPrint 63.1 no parte un elemento flexible entre páginas: la tabla se dibuja en la página que le toca y el resto no se dibuja (8 de 60 filas; el pie de totales sí sale, con la suma de las 60). Antes, el `avoid` empuja la tabla a una página nueva, y por eso las páginas 1 y 2 salen casi vacías (`maqueta/hoy-pdf-p1.png`). **Experimento:** solo `.layout-rows{display:block}` en papel devuelve las 60 filas (aunque se siguen saliendo de la hoja); con la tipografía de papel, quitar solo el `avoid` llega a 34 de 60. Con las dos cosas y la tipografía de papel: 60 de 60 y nada fuera de la caja, en los dos themes (`maqueta/medido-pdf-con-regla-p1.png`).

**Lo que esto no confirma:** que el PDF que vio César tenga exactamente estas dos causas. El mecanismo está medido sobre la reproducción sintética; sobre el reporte real de la instalación, **causa NO confirmada** hasta correr el arnés contra ese congelado (lo puede hacer el operador con `arnes/medir-pdf.py`). Por el mismo render, el PDF del PI vivo (`/<slug>/pdf`) debería tener los dos defectos; **no lo medí** por esa ruta.

Hallazgo lateral: la WeasyPrint 66.0 instalada en esta máquina se cae al resolver las variables CSS de nuestro render (`TypeError` en `resolve_var`). Subir el sidecar de 63.1 no es gratis; queda como riesgo, no como trabajo de esta versión.

## ¿Qué se construye?

### 1 · El reporte en pantalla lleva la barra de la plataforma; la cabecera de documento, solo el PDF (#76)

La vista de trabajo deja de anidar un documento dentro de otro. **El render del congelado arma la página entera**, igual que el de un PI vivo, con un modo reporte:

```
┌ [Vergis] │ PI-99 · Documentos de compra › Reportes › Cierre noviembre…  [☰ Anotaciones 5] (AP) │ [Org] ┐  ← barra CAP-238, sticky
│ Cierre noviembre · para el comité  ✎                                      [PDF] [CSV] [Compartir]  │  ← identificación
│ Reporte de PI-99 · Documentos de compra › Cruce · dato del 30-11-2026 · creado por Ana Pérez el 02-12 │
│ ┌ Sobre el reporte completo · «Cuadra con el mayor salvo…» ┐                                          │
│ … el cuerpo congelado, con sus marcas de anotación …                                                 │
```

- **La barra es la misma de CAP-238** (`renderTopBar`), con: marca de la plataforma → catálogo; título `<código> · <nombre del PI>` → el PI vivo (sale del documento, por eso es el único enlace a dato de hoy, y está fuera del cuerpo); vista: `› Reportes › <nombre del reporte>`; la bandeja; el avatar; la marca de la organización.
- **Debajo, la identificación del reporte**, que es lo mínimo que pidió #76: el nombre (#79/#80), el PI y la vista de origen, **la fecha del dato**, el autor y la fecha de creación, y «congelado, solo lectura». A la derecha, las acciones: PDF, CSV y Compartir (este último, solo el dueño).
- **Se van** la cabecera del theme, «Inicio», «Catálogo» y la bandeja del PI vivo. La bandeja del reporte tiene tres pestañas: **Anotaciones** (el índice, §2), **Controles** (búsqueda y facetas del navegador, que no consultan dato) y **Config** (apariencia). No lleva Comentarios, Vistas guardadas ni «Crear reporte»: son del PI vivo.
- **El theme del reporte es el del PI**: `congelar` guarda `theme` y `palette` en el congelado. Un reporte anterior, que no los tiene, se pinta con el theme que hoy resuelva el PI y, si el PI ya no existe, con `default`.
- **En el PDF** no va la barra (ya es así en papel: `topbar.ts`, `@media print{.vtop{display:none}}`) y sí va **la cabecera de documento**: nombre del reporte, PI y vista, fecha del dato, autor y fecha de creación, id corto; y un pie con el nombre, la fecha del dato y «página N de M» (`@page` con `counter(page)`). Reemplaza la línea de texto que hoy pega `conCabecera`.

### 2 · Las anotaciones, junto a lo que anotan (#75)

| Objetivo | Dónde se ve | Marca |
|--|--|--|
| Reporte completo | Arriba del cuerpo, en una franja «Sobre el reporte completo» con el texto (las respuestas, plegadas) | La franja misma |
| Fila | **Al final de la fila**, en una columna de marcas que no es dato (sin encabezado, fuera del CSV y del orden) | Ícono de nota y el número de anotaciones de esa fila |
| Celda | En la celda: una esquina de color, y la marca de su fila suma la anotación | Esquina + número en la fila |
| Total de una columna | En la celda del total, en el pie | Esquina + marca al final del pie |
| Indicador | En la esquina del indicador | Ícono y número |

- **Pasar sobre la marca** muestra un adelanto (autor y primeras líneas); **clic** abre un globo anclado a la fila con el hilo completo: cada anotación con autor, fecha, respuestas, «Responder», y «Editar» y «Borrar» para su autor.
- **Varias anotaciones sobre la misma fila** se apilan en el mismo globo, en orden de creación; la marca dice cuántas.
- **El índice** vive en la pestaña «Anotaciones» de la bandeja, en el orden del documento (no en el de creación): reporte completo, después tabla por tabla y fila por fila, después totales e indicadores. Clic en una entrada lleva a lo anotado y abre su globo. La lista al final de la página desaparece.
- **Anotar** también ocurre en el lugar: clic en una fila, una celda o un total abre el globo con el campo de texto, en vez de mandar al final de la página. «Anotar el reporte completo» queda como botón en la franja de arriba.
- Las marcas siguen a la fila cuando el lector ordena, filtra o agrupa en el navegador: usan la posición en el congelado (`data-nkey`), que el render ya pinta y que la marca de hoy ya re-aplica cuando el runtime reconstruye el cuerpo (`reporte-objetivo.ts:257-264`).
- **Sin marcas para quien no puede ver la anotación:** las anotaciones las ve quien ve el reporte, como hoy. No cambia quién lee qué.

### 3 · Una anotación sobre varias filas (#77)

- **Seleccionar:** clic en una fila la elige; **Shift + clic** suma el rango hasta ahí; **Ctrl/⌘ + clic** suma o quita una fila. Para pantalla táctil y para quien no usa teclado, el botón «Seleccionar filas» muestra casillas al inicio de cada fila. Una barra flotante dice «N filas seleccionadas · Anotar · Quitar la selección».
- **Una tabla a la vez:** la selección no cruza tablas (una anotación vive en una tabla). Elegir una fila de otra tabla empieza una selección nueva.
- **Una anotación, una marca en cada fila.** La marca de cada fila dice «1 · 3 filas»; al pasar sobre ella se iluminan las tres, aunque el orden en pantalla las haya separado. El globo dice cuáles son («folios 100474, 100511, 100622 · ver las 3») y «ver las 3» las ilumina y lleva a la primera.
- **Editar y borrar son de la anotación entera:** el texto es uno, así que editar lo cambia en todas sus filas y borrar la quita de todas. No se quita una fila de una anotación: se borra y se vuelve a anotar (decisión abierta D3).
- **Tope:** 500 filas por anotación. Más que eso no es una nota a varias filas, es una nota a la tabla; el servidor responde 400 con ese texto.

### 4 · Un solo nombre (#79) y renombrar (#80)

- **Una sola función, `nombreReporte(imp)`,** para la lista, la búsqueda de la lista, el detalle (`<h1>` y `<title>`), «Compartidos conmigo», la barra, la cabecera y el pie del PDF. `tituloDe` y `tituloReporte` desaparecen.
- **Nombre de omisión:** `<nombre del PI> · <título de la vista> · dato del <DD-MM-AAAA>` (por ejemplo «Documentos de compra · Cruce · dato del 30-11-2026»). El título de la vista se guarda en el congelado al crearlo (`pageTitle`); un reporte anterior usa el id de la vista, como hoy, y sin vista se omite el segmento. Sin marca de frescura: «sin fecha del dato».
- **Nombre propio:** el **autor** lo pone o lo cambia desde el detalle (✎ junto al nombre) y desde «Mis reportes». `POST /reportes/<id>/renombrar` (formulario con CSRF): solo el dueño (otro recibe 403, como en compartir), recorta espacios, 1 a 120 caracteres, y **vacío vuelve al nombre de omisión**. El contenido del reporte no cambia. Audita `reporte-renombrar` con el nombre anterior y el nuevo.
- **Quien lo recibe compartido ve el nombre que puso el autor** y no le pone uno propio (decisión abierta D4).
- **El nombre del archivo** que se descarga no cambia (`reporte-<slug>-<fecha>-<id8>.pdf|csv`, `server/notas.ts:687-691`): es estable y no depende de un texto libre (decisión abierta D5).

## ¿Cómo cambia el modelo de datos y cómo se migra?

| Cambio | Dónde | Forma |
|--|--|--|
| Nombre propio del reporte | `impresion.nombre TEXT` (nulo = nombre de omisión) | `ALTER TABLE impresion ADD COLUMN nombre TEXT`, al abrir, idempotente |
| Anotación de varias filas | **Sin DDL.** `objetivo_tipo = 'fila'` y `objetivo_json = {"tabla":k,"fila":<la primera>,"filas":[…ordenadas, sin repetir]}` | El `CHECK` de `objetivo_tipo` (`notas-store.ts:249`) no admite un tipo nuevo sin reconstruir la tabla; `fila` con la lista sí cabe |
| Título de la vista | `pageTitle` en el `frozen_json` de los reportes **nuevos** | Contenido, no esquema; los reportes existentes no se tocan |
| Theme del reporte | `theme`, `palette` en el `frozen_json` de los reportes nuevos | Ídem |

**Me aparto aquí de lo que te recomendé (subir el esquema de 2 a 3), con razones medidas en el código:**

- Una versión 0.53 abierta sobre el archivo migrado **lo lee y lo escribe bien**: lee `impresion` con `SELECT *` y toma solo las columnas que conoce (`notas-store.ts:635-650`), e inserta con la lista de columnas explícita (`notas-store.ts:379-382`), así que la columna nueva queda nula. Una anotación de varias filas la lee como una anotación de su primera fila: se ve en una sola fila, sin romper nada, y vuelve a verse completa al volver a 0.54.
- Si **no se sube** `NOTAS_SCHEMA_VERSION`, volver a 0.53 **no exige restaurar el respaldo ni descarta nada**, y el pre-flight de esquema del conmutador de anillos (#73) no tiene nada que comparar. Si se sube, volver a 0.53 exige restaurar `notas.sqlite.pre-3.bak` y perder lo escrito después, como pasó con 0.51.
- Hay precedente en el Producto de migraciones aditivas sin subir la versión, con el rollback cubierto por un test (`ingestion_run`, CHANGELOG l. 546-551; `pi_pinned_filter`, l. 226).
- **El costo:** contradice el comentario de `NOTAS_SCHEMA_VERSION` («toda migración que altere el esquema la incrementa»), que se reescribe en el mismo PR para decir la regla real: se sube cuando la versión anterior **no puede** operar el archivo migrado. Y durante un rollback a 0.53, un reporte renombrado se ve con su nombre de omisión y una anotación de varias filas, en su primera fila.

**La recomendación depende de una medición que entra como hito (H3):** abrir con el código de `v0.53.0` (worktree en el tag) un archivo migrado por 0.54 con un reporte renombrado y una anotación de varias filas, escribir con 0.53 (crear reporte, anotar, compartir) y volver a abrirlo con 0.54. Si cualquiera de las tres cosas falla, se vuelve a subir el esquema a 3 y el CHANGELOG lo declara como en 0.51. Es la decisión D1.

**Reversa de la migración:** la columna `nombre` no se borra al volver (SQLite la deja y 0.53 no la lee). Si el operador quiere el archivo exacto de antes, el respaldo pre-migración existe igual: se deja `notas.sqlite.pre-054.bak` al adoptar el archivo, aunque el esquema no suba (el cinturón de `sqlite.ts:296-301` solo lo deja cuando sube; en 0.54 lo deja el propio store antes del `ALTER`, una vez).

## ¿Qué cambia en papel, PDF y CSV?

| Salida | Cambia |
|--|--|
| **PDF del reporte** | Cabecera de documento y pie con página (§1). Regla de papel para tablas (abajo). **Sin anotaciones**, como se decidió en 0.52.0 (son personales); la opción «con mis anotaciones» es la decisión abierta D2 |
| **PDF del PI vivo** (`/<slug>/pdf`) | Recibe la misma regla de papel para tablas, porque es el mismo render. No recibe la cabecera de documento del reporte (ya trae la suya) |
| **CSV del reporte** | Sin cambios: sale del congelado en el servidor (`server/notas.ts:443-457`), y la columna de marcas no es dato, así que no viaja. El nombre del archivo no cambia |
| **Imprimir desde el navegador** | Sin barra, sin marcas, sin globos, sin bandeja (`@media print`) |

**La regla de papel para tablas (#78).** Una tabla nunca se corta en silencio. En papel:

1. **El cuerpo fluye en bloque**, no como contenedor flexible: `.layout-rows` pasa a `display:block` en `@media print`, y `.table` deja `break-inside: avoid` (lo conservan los indicadores y los gráficos, que sí caben en una página). Las filas no se parten (`tr{break-inside:avoid}`), el encabezado se repite en cada página y el pie de totales sale **una sola vez**, al final (`tfoot{display:table-row-group}`: un total repetido al pie de cada página se lee como subtotal).
2. **El ancho se decide en el servidor, con el dato a la vista.** El render en papel estima el ancho mínimo de cada tabla con lo que tiene: por columna, el largo de su palabra más larga (en el encabezado y en las filas) por un ancho de carácter conservador, más el relleno. Con eso elige un escalón: **normal** (13 px) si cabe; **compacta** (10 px, relleno 3×6) o **mínima** (9 px, relleno 3×5, medida en la reproducción) si no. Los números y las fechas no se parten nunca (`white-space:nowrap` en columnas alineadas a la derecha y en las de fecha).
3. **Si ni la mínima cabe, la tabla se parte por columnas**: dos o más bloques uno debajo del otro, cada uno con las primeras columnas de identificación repetidas (las que el spec marca `groupBy` o, si no hay, la primera) y un rótulo «Columnas 1–8 de 14» / «Columnas 9–14 de 14». La tabla completa sigue en el CSV.
4. **El papel lo dice:** cuando se usa un escalón menor o se parte por columnas, una línea bajo el título de la tabla lo declara («Tabla compacta para el ancho de la página» / «Tabla partida en 2 bloques de columnas»). Si además se truncan filas por el tope de 5.000 (`render-table.ts:18, 41-46`), la línea que ya existe lo dice.

La alternativa de apaisar solo las páginas de la tabla ancha no se usa: los dos themes ya imprimen en A4 apaisado.

## ¿En qué hitos se construye y cómo se prueba cada uno?

Cada hito es un commit verificable en una rama `feat/054-reportes`; el PR único corre los tres gates (`npm run typecheck`, `npm test`, `npm run build`) y, por ser del mantenedor, pasa por el juicio de un modelo distinto antes de mergear.

| Hito | Qué | Prueba que lo demuestra | Control negativo |
|--|--|--|--|
| **H0** | El arnés de la caja de página entra al repo: `scripts/arnes-pdf-caja.ts` (genera los congelados sintéticos y llama al conversor) + `scripts/arnes-pdf-caja.py` (mide). Fuera de CI, como el arnés del gesto: pide un Python con WeasyPrint 63.1 y PyMuPDF; sin ellos sale «no pude medir» (rc 2) | Hoy: los reportes anchos dan DESBORDA e INCOMPLETO (8/60 y 9/60) en los dos themes | Tabla forzada a 3.000 px ⇒ DESBORDA; tabla de 4 columnas ⇒ DENTRO. Si alguno no da lo esperado, rc 3 y la corrida no vale |
| **H1** | Regla de papel (§«¿Qué cambia en papel…?»): flujo en bloque, escalones, partición por columnas, línea que lo declara | Arnés: reportes de 14, 20 y 30 columnas, con 60 y 600 filas, en `default` y `roble`: DENTRO y todas las filas presentes. Unitarias del estimador de ancho y del corte en bloques (Σ columnas de los bloques = columnas de la tabla, la identificación repetida en cada uno) | El arnés con la regla desactivada vuelve a DESBORDA/INCOMPLETO. Una tabla angosta sale byte a byte igual que en 0.53 (escalón normal) |
| **H2** | #79: `nombreReporte`; `pageTitle`, `theme` y `palette` en el congelado nuevo | Test: crear un reporte y comparar el nombre en la fila de «Mis reportes», en «Compartidos conmigo», en el `<h1>` y el `<title>` del detalle, y en la cabecera del PDF: los cinco iguales. La búsqueda de la lista encuentra por ese nombre | El mismo test contra `tituloDe` y `tituloReporte` falla (lo pide el issue). Un reporte sin `pageTitle` (anterior) muestra el id de la vista y no se rompe |
| **H3** | Migración: `impresion.nombre`, respaldo `pre-054`; comentario de `NOTAS_SCHEMA_VERSION` | `tests/notas-store.test.ts`: migra un archivo con el DDL textual del esquema 2 (reportes, anotaciones, una respuesta, una compartición): todo legible e idéntico en bruto salvo la columna nueva, respaldo creado una vez, reabrir es idempotente. **Arnés de rollback** con el código de `v0.53.0` en un worktree del tag (D1) | Abrir con 0.53 un archivo donde 0.54 ya escribió: si 0.53 no puede leer o escribir, el arnés falla y D1 cambia a subir el esquema |
| **H4** | #80: `POST /reportes/<id>/renombrar`, el ✎ en el detalle y en «Mis reportes», auditoría | Dueño 200 y el nombre cambia en las cinco superficies; vacío vuelve al de omisión; 121 caracteres ⇒ 400; `<script>` en el nombre sale escapado en las cinco; evento `reporte-renombrar` con antes y después | Receptor de una compartición vigente ⇒ 403; tercero ⇒ 404 (no se delata); sin identidad ⇒ 403; sin CSRF ⇒ 403. El mismo pedido con el dueño ⇒ 200 |
| **H5** | #76: la vista del reporte la arma el render del congelado con `topbar` y modo reporte; bandeja del reporte | Render: un solo `<html>` en la respuesta; la barra con sus cinco elementos en orden; la identificación con nombre, fecha del dato y autor; sin `.app-header` del theme, sin «Inicio» ni «Catálogo», sin pestaña Comentarios ni «Crear reporte». Captura con Chromium sin interfaz: la barra sigue arriba tras hacer scroll (posición medida) | El PDF del mismo reporte **no** lleva la barra y **sí** la cabecera de documento. Un reporte de un PI cuyo theme es `roble` se ve en `roble` (con un congelado anterior sin `theme`, en el del PI) |
| **H6** | #75: marcas, globos, franja del reporte completo, índice en la bandeja; anotar en el lugar; editar y borrar la anotación propia (`/reportes/<id>/anotaciones/<nid>/editar\|borrar`) | Extensión de `scripts/arnes-reportes-anotar.ts` (Chromium real): la marca está en la **última** celda de cada fila anotada y en ninguna otra; el número coincide con las anotaciones de la fila; tras reordenar la tabla la marca sigue a su fila; el globo trae el texto; el índice está en orden de documento; la franja del reporte completo está arriba del cuerpo. Editar y borrar: autor 200, otro 403 | El arnés contra la vista de 0.53 (lista al final, barra a la izquierda) falla en las marcas y en el globo, y sigue en pie «anotar el reporte completo». En CI, `tests/reporte-gesto-render.test.ts` ata la columna de marcas al render (sin anotaciones, la columna no existe) |
| **H7** | #77: selección múltiple, anotación de varias filas, iluminado del grupo | Arnés: Shift + clic sobre 3 filas y Ctrl + clic que agrega una 4.ª ⇒ **una** anotación con `filas` de 4; cuatro marcas «1 · 4 filas»; pasar sobre una ilumina las cuatro aun reordenadas; editar el texto lo cambia en las cuatro; borrar quita las cuatro. Validación: filas repetidas se colapsan; una posición que no existe, filas de dos tablas o más de 500 ⇒ 400 sin escribir | Con el gesto de 0.53, Shift + clic deja una sola fila (cae el caso). Una anotación de varias filas leída por el código de `v0.53.0` aparece en su primera fila (parte del arnés de H3) |
| **H8** | Documentación y corte: `docs/capa-de-notas.md`, `docs/capacidades.md` (`CAP-239`), CHANGELOG con «qué exige al operador», retiro de `/imprimir` | Los tres gates, CI verde, `scripts/notas-smoke.ts` con las rutas nuevas, arnés de la caja y del gesto en verde con sus negativos | — |

**Orden y por qué:** H0–H1 primero, porque #78 es el único defecto que **pierde dato** (filas que no salen) y no depende de nada. Después el nombre (H2), porque la barra y la cabecera del PDF lo usan; la migración (H3) antes de cualquier escritura nueva; renombrar (H4); la vista (H5) antes de las marcas (H6), porque las marcas viven en el render nuevo; la selección múltiple (H7) al final, sobre las marcas.

## ¿Qué se mide y cómo?

- **La caja de página (#78):** `medir-pdf.py` convierte con WeasyPrint 63.1 y mide el PDF resultante con PyMuPDF **sin recortar a la página**: cada trozo de texto y cada trazo se compara con la caja de contenido (página menos 12 mm, tolerancia 1 pt). Además cuenta las filas distintas presentes contra las esperadas. Tres veredictos: DENTRO, DESBORDA (algo fuera de la caja) e INCOMPLETO (faltan filas); rc 2 = no pude medir. `correr.sh` exige el control negativo (DESBORDA) y el positivo (DENTRO) antes de dar por válida la corrida. Medido hoy, con esos controles, sobre la reproducción (tabla de §«¿Por qué el PDF se ve mal?»).
- **La interfaz (#75, #76, #77):** Chromium sin interfaz contra el servidor real y el store real, con clics como una persona (el arnés del gesto de 0.51 extendido). Cada caso con su negativo contra la vista de 0.53.
- **El nombre (#79, #80):** unitarias del handler sobre las cinco superficies.
- **El rollback (D1):** el código del tag `v0.53.0` operando el archivo migrado.
- **Lo que no se mide acá:** si esto satisface a quien lo pidió. Eso lo dicen César y los usuarios de la sesión de formación al usarlo; no bloquea el cierre de los issues.

## ¿Qué riesgos hay?

| Riesgo | Mitigación |
|--|--|
| El estimador de ancho se equivoca (fuentes distintas en el sidecar, cifras muy largas) y una tabla que «cabía» se sale | Ancho de carácter conservador; el arnés corre en los dos themes con tablas de 14, 20 y 30 columnas; ante la duda, el escalón siguiente. El arnés queda en el repo para cualquier PI nuevo |
| La partición por columnas confunde a quien lee | La línea que la declara y la identificación repetida en cada bloque; es el último escalón, no el primero |
| Las fuentes del sidecar (DejaVu y Liberation) no son las de esta máquina | El arnés usa la misma versión de WeasyPrint; la diferencia de fuentes queda declarada. El operador puede correr `medir-pdf.py` dentro del sidecar |
| Durante una promoción por anillos, el anillo viejo escribe el archivo después de que el nuevo migró | Lo cubre el plano de control del store (época y huella, `sqlite.ts`), igual que en 0.51. Se mide en el arnés de H3 (escribir con 0.53 después de migrar) |
| Retirar `POST /<slug>/imprimir` rompe a un cliente que todavía lo use | Está anunciado desde 0.51.0; el CHANGELOG de 0.54.0 lo repite en «qué exige» |
| Subir WeasyPrint en el sidecar | 66.0 se cae con nuestro CSS (medido en esta máquina). No se sube en esta versión |
| Seis issues en un PR | Hitos con commit propio y arnés propio; el juicio de otro modelo revisa la composición. Si el PR crece de más, #78 (H0–H1) puede salir solo como 0.53.1 (D6) |

## ¿Qué queda abierto para César?

| # | Bifurcación | Recomiendo |
|--|--|--|
| **D1** | Migración: **A)** subir el esquema 2→3 (volver a 0.53 exige restaurar respaldo y perder lo escrito después) o **B)** migración aditiva sin subir el esquema (volver a 0.53 es gratis; mientras tanto un reporte renombrado muestra su nombre de omisión y una anotación de varias filas se ve en su primera fila) | **B**, condicionada a que el arnés de H3 lo confirme con el código de 0.53; si falla, A |
| **D2** | PDF del reporte: **A)** sin anotaciones, como se decidió en 0.52 o **B)** opción «PDF con mis anotaciones»: marcas numeradas al final de cada fila y las notas al pie del documento | **A** en 0.54.0. B es la imagen de «la impresión en la mano con sus notas», pero es una versión propia: decide qué anotaciones (solo las mías o todas las que veo) y eso toca la privacidad que 0.52 protegió |
| **D3** | Anotación de varias filas: **A)** editar y borrar son de la anotación entera o **B)** además se puede quitar una fila de la anotación | **A**. B agrega un gesto que nadie pidió; borrar y volver a anotar resuelve el caso |
| **D4** | Reporte compartido: **A)** el receptor ve el nombre que puso el autor o **B)** puede ponerle uno propio, solo para él | **A**. Un solo nombre es lo que pide #79; con B el autor y el receptor vuelven a hablar de dos nombres |
| **D5** | Nombre del archivo descargado: **A)** se queda `reporte-<slug>-<fecha>-<id8>` o **B)** usa el nombre del reporte | **A**. Es estable, sin caracteres raros, y el nombre ya va dentro del PDF |
| **D6** | Corte: **A)** los seis issues en 0.54.0 o **B)** #78 sale antes como 0.53.1 y el resto en 0.54.0 | **B** si el resto demora más de un día: #78 es el único que pierde dato, y su arreglo no migra nada |

## ¿Qué no se hace?

- No se cambia quién ve un reporte ni sus anotaciones, ni la autorización de las descargas.
- No se cambia el PI vivo, salvo la regla de papel de su PDF.
- No se agregan formatos de exportación.
- No se sube la versión de WeasyPrint del sidecar.
- No se migran ni se reescriben los congelados existentes: lo nuevo (`pageTitle`, `theme`) solo entra en los reportes que nacen con 0.54.

## ¿Qué hay en este directorio?

| Archivo | Qué es |
|--|--|
| `arnes/repro-78.ts` | Reproducción de #78 por el handler real (datos sintéticos): escribe el HTML que va al sidecar, la vista de trabajo, el control negativo y el positivo |
| `arnes/medir-pdf.py` | El arnés de la caja de página y de las filas presentes |
| `arnes/correr.sh` | Corre los dos y exige los controles |
| `arnes/capturar.mjs` | Capturas PNG con el Chromium de Playwright |
| `maqueta/generar.mjs`, `maqueta/*.html`, `maqueta/maqueta.css` | La vista previa estática (datos sintéticos) |
| `maqueta/pantalla.png` | El reporte con la barra, la identificación, la franja del reporte completo, las marcas al final de cada fila, una anotación de 3 filas iluminada con su globo, y el índice en la bandeja |
| `maqueta/seleccion.png` | Cuatro filas seleccionadas y una sola anotación para todas |
| `maqueta/renombrar.png` | El nombre en edición y «Mis reportes» con el mismo nombre |
| `maqueta/pdf.png` | La hoja del PDF con la cabecera de documento, la tabla ancha dentro de la caja y el pie con página |
| `maqueta/hoy-pantalla.png` | **Medido hoy:** la vista de 0.53 con el documento anidado, la cabecera del theme y «Inicio»/«Catálogo» |
| `maqueta/hoy-pdf-p1.png`, `maqueta/hoy-pdf-p3.png` | **Medido hoy:** la primera página casi vacía y la tabla cortada a la derecha |
| `maqueta/medido-pdf-con-regla-p1.png` | **Medido:** la misma reproducción con el flujo en bloque y el escalón mínimo |

Para reproducir: `PY=<python con weasyprint==63.1 y pymupdf> sh work/022-reportes-054/arnes/correr.sh` desde la raíz del repo (Node 22, `npx tsx`).

• *Generado con Wingworking*
