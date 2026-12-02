# Comentarios y anotaciones

> **Documentación canónica del Producto.** Define cómo Mira/Vergis guarda **lo que una persona dice
> sobre lo que ve**, para las personas que lo operan y para los **agentes** que usan este Botlet.
> Comportamiento genérico, independiente de instancia. Complementa
> [`gobierno-permisos.md`](gobierno-permisos.md).

## 1 · ¿Qué problema resuelve?

Un Producto de Información responde una pregunta con datos, pero el trabajo no termina ahí: alguien
mira la vista y sabe algo que el dato no dice. Ese conocimiento tiene dos formas que no se parecen, y
confundirlas produce un sistema que no sirve para ninguna:

- **La conversación sobre el PI**, entre todos los que lo usan, para hacerlo evolucionar: «el total
  de la semana no incluye las notas de crédito», «¿podemos sumar una columna de margen?».
- **La constancia de lo que uno vio**, sobre una foto fija de la vista: «en este corte, el folio 762
  no cuadra». Es la hoja impresa en la mano, con lo escrito al margen.

## 2 · ¿Cuál es la tesis?

| | **Comentar** | **Anotar** |
|--|--|--|
| Instrumento | El **PI**, completo | Un **reporte**, en lo concreto que contiene: una celda, una fila, un agregado o la vista entera |
| ¿El objeto cambia? | Sí: el PI es vivo | No: el reporte está congelado con su fecha del dato y la versión de su spec |
| ¿Para quién? | **Colaborativo** por estructura: lo lee quien puede abrir el PI | **Para uno mismo**; se comparte como acto del dueño, revocable |
| ¿Para qué? | Hacer **evolucionar el PI** entre todos | Dejar constancia de lo que uno vio y pensó |
| Imagen | La conversación alrededor de un documento de trabajo | El reporte impreso en la mano, con las notas al margen que te acompañan |

**El verbo implica el instrumento.** No existe «anotar un PI» ni «comentar un reporte», ni en la
interfaz, ni en la API, ni en esta documentación. Un **comentario** vive en un PI y una
**anotación** vive en un reporte.

La consecuencia práctica: no se comenta «el folio 762», porque el PI que lo muestra puede cambiar en
cualquier momento. Se **anota** el folio 762 en un reporte, o se **comenta** el PI de folios.

## 3 · El reporte

Un **reporte** es lo que viste, congelado tal como lo viste: las filas, la forma, el recorte (vista y
parámetros de navegación), la fecha del dato (`watermark`), la versión del spec y quién lo creó. No
es un enlace a una vista: es un documento. Abrirlo mañana muestra lo de ayer, que es exactamente lo
que hace que anotarlo signifique algo.

Nace **solo** de **«Crear reporte»**, en el tab **Vista** de la bandeja del PI, sección «Sacar una
copia», junto a las descargas del momento (PDF y CSV). Crear dos veces la misma vista son dos
reportes: es un acto deliberado, no una reutilización.

El reporte congela dato **ya filtrado por la RLS de su dueño**: nació de un render bajo su identidad,
así que anotarlo no vuelve a preguntar nada. Se ve **en solo lectura y sin drills**: navegar desde un
reporte a una vista viva llevaría a dato de hoy dentro del marco de un dato de ayer.

### ¿Cómo se llama un reporte?

**Un solo nombre**, el mismo en «Mis reportes» (y su búsqueda), «Compartidos conmigo», la vista del
reporte (`<h1>`, `<title>` y la barra) y la cabecera y el pie del PDF (`nombreReporte`). Por omisión:
`<PI> · <vista> · dato del <DD-MM-AAAA>` («Documentos de compra · Cruce · dato del 30-11-2026»). La
vista es su título, que el reporte congela desde 0.54.0; un reporte anterior usa el id de la vista, y
un PI de una sola vista no lleva ese segmento. Sin fecha del dato: «sin fecha del dato».

**El autor le pone o le cambia el nombre** con el ✎, desde la vista del reporte o desde «Mis
reportes» (`POST /reportes/<id>/renombrar`, formulario con CSRF): de 1 a 120 caracteres; vacío vuelve
al nombre de omisión. El contenido del reporte no cambia. Quien lo recibe compartido ve el nombre que
puso el autor y no lo cambia (`403`; un tercero, `404`). Queda en la auditoría como
`reporte-renombrar`, con el nombre de antes y el de después. El archivo que se descarga conserva su
nombre estable (`reporte-<slug>-<fecha>-<id8>`).

### ¿Cómo se ve un reporte en pantalla?

La vista de trabajo es **una página de la plataforma** (CAP-239), no un documento dentro de otro:

- **La barra de la plataforma** (CAP-238): la marca → el catálogo; `<código> · <PI>` → el PI vivo
  (el único enlace a dato de hoy, fuera del cuerpo); la vista `Reportes › <nombre>`; el botón
  **«Anotaciones N»**, que abre la bandeja del reporte; el avatar; la marca de la organización.
- **La identificación**: el nombre (con ✎ para el autor), el PI y la vista de origen, la fecha del
  dato, el autor y la fecha de creación, y «congelado, solo lectura». A la derecha, **PDF**, **CSV**
  (uno por tabla) y **Compartir** (solo el dueño).
- **La franja «Sobre el reporte completo»**, arriba del cuerpo, con esas anotaciones y el botón
  **«Anotar el reporte completo»**.
- **El cuerpo congelado**, con el theme del PI que lo produjo: el reporte lo congela desde 0.54.0; uno
  anterior toma el que hoy resuelve el PI y, si el PI ya no existe, el default.
- **La bandeja del reporte**: **Anotaciones** (el índice), **Controles** (búsqueda y facetas, que no
  consultan dato) y **Config** (apariencia). Comentarios, vistas guardadas y «Crear reporte» son del
  PI vivo y no están.

No van la cabecera del theme, «Inicio» ni «Catálogo».

### ¿Dónde se ven las anotaciones?

**Junto a lo que anotan.** Se anota, con respuestas, en la vista del reporte; quien lo recibe
compartido también anota.

| Lo anotado | Dónde se ve | Cómo se anota |
|--|--|--|
| El reporte completo | En la franja de arriba del cuerpo | «Anotar el reporte completo» |
| Una fila | **Al final de la fila**: una marca con el ícono y cuántas anotaciones tiene esa fila | Clic en la fila: se abre un globo ahí mismo con el campo |
| Una celda | Una esquina de color en la celda; la marca de su fila la suma | Clic en la celda y «la celda» en el globo |
| El total de una columna | Una esquina en el total y la marca al final del pie | Clic en el total |
| Un indicador | Una marca en su esquina | Clic en el indicador |
| **Varias filas** (#77) | Una marca en cada fila: «1 · 3 filas» | Clic en una fila, **Shift + clic** suma el rango, **Ctrl/⌘ + clic** suma o quita una; o «Seleccionar filas» y las casillas. Una barra dice «N filas seleccionadas · Anotar» |

**Pasar sobre una marca** muestra un adelanto; **clic** abre el **globo** con el hilo completo: cada
anotación con su autor, su fecha, sus respuestas, «Responder», y «Editar» y «Borrar» para su autor.
Varias anotaciones sobre la misma fila se apilan en el mismo globo. Sobre una anotación de varias
filas, pasar sobre su marca **ilumina todas sus filas**, aunque el orden en pantalla las haya
separado, y el globo dice cuáles son («facturas 800, 801, 802 · ver las 3»).

El **índice** vive en la pestaña «Anotaciones» de la bandeja, **en el orden del documento**: el
reporte completo; después tabla por tabla y fila por fila; después los totales y los indicadores.
Clic en una entrada lleva a lo anotado y abre su globo. Una anotación que no se puede ubicar en el
reporte (de una versión anterior) no desaparece: va en la franja, dicha como tal.

**Una fila se identifica por su posición en el congelado.** El reporte es inmutable: sus filas se
guardaron una vez, en el orden en que se sirvieron, y la posición de cada una no cambia nunca, ni al
ordenar, filtrar o agrupar la tabla en pantalla; por eso las marcas siguen a su fila. No hace falta
ninguna llave de negocio. La tabla se identifica por su orden en el documento y el indicador, por el
suyo entre los indicadores. Un objetivo que el reporte no tiene (una fila, una columna o un indicador
inexistentes) se rechaza con `400`.

**Una anotación de varias filas** vive en una sola tabla y ancla hasta **500** filas; más que eso es
una nota a la tabla. Se guarda como una anotación de fila con la lista (`{tipo:'fila', tabla, fila,
filas}`: las repetidas se colapsan, quedan ordenadas y `fila` es la primera), sin cambiar el esquema.
**Editar y borrar son de la anotación entera**: editar cambia el texto en todas sus filas y borrar la
quita de todas (`POST /reportes/<id>/anotaciones/<nid>/editar` · `/borrar`, solo su autor; una con
respuestas se vacía en vez de borrarse). No se quita una fila de una anotación: se borra y se vuelve
a anotar.

### Descargar el reporte: PDF y CSV

La identificación del reporte trae **PDF** y **CSV**. Los dos salen **del
congelado**, nunca del dato vivo: descargar mañana un reporte de ayer da lo de ayer, igual que verlo.

| Descarga | Ruta | Qué trae |
|--|--|--|
| PDF | `GET /reportes/<id>/pdf` | El reporte hecho **documento**, en papel (sin barra, sin bandeja, sin scripts, con la paleta de impresión), por el mismo sidecar HTML→PDF que `/<slug>/pdf`. Lleva la **cabecera de documento** —nombre; PI y vista; fecha del dato; autor y fecha de creación; id corto— y en cada hoja un **pie** con el nombre y «Página N de M». Sin `VERGIS_PDF_SERVICE_URL` la ruta responde `404` y la vista no ofrece el botón |
| CSV | `GET /reportes/<id>/csv[?tabla=t<k>]` | Una tabla del congelado con la misma regla que el CSV del PI: encabezados = rótulos, valores crudos, BOM UTF-8. Por omisión la primera tabla; con varias, `?tabla=t0`, `t1`, … en el orden del documento, y la vista ofrece un CSV por tabla. Un reporte sin tablas responde `404` «Este reporte no tiene tablas» |

**Se autorizan exactamente como la vista**: el dueño o quien lo tiene compartido y vigente. Quien no
puede verlo (sin compartición, con la compartición revocada, sin identidad) recibe `404` en las dos,
el mismo que un id inexistente: la descarga no distingue un reporte vedado de uno que no existe (la
vista, `GET /reportes/<id>`, sí lo distingue: responde `403` al vedado). No se re-consulta el
dato: el congelado ya nació filtrado por la RLS del dueño. Las **anotaciones no viajan** en ninguna de
las dos (son personales). El archivo se llama `reporte-<slug>-<fecha del dato>-<id8>.pdf|csv` (con
`-t<k>` cuando el reporte tiene varias tablas). Cada descarga deja un evento `reporte-descargar`; un
`HEAD` autoriza igual y responde las mismas cabeceras, pero no convierte ni audita: no es una descarga.

## 4 · El comentario del PI

Cada PI tiene **un hilo**: la conversación de todos sobre ese PI, con respuestas. Vive en su propio
tab de la bandeja, **Comentarios**, con el número de comentarios en la pestaña, y se lee la primera vez
que se abre el tab.

- **Autorización.** Lee y escribe el hilo quien puede abrir el PI (el gate de artefacto, `canAccess`).
  Quien no puede recibe `404`, al leer y al escribir, igual que si el PI no existiera. No se consulta
  el dato, y el hilo no expone filas.
- **Contexto de lectura.** Cada comentario guarda la vista (`page`) y la fecha del dato (`watermark`)
  del momento en que se escribió. No son un ancla: el PI pudo cambiar después, y el hilo lo dice
  («escrito sobre el dato del 30-11»).
- **Edición.** El autor edita o borra lo suyo. Un comentario con respuestas se vacía en vez de
  borrarse, para que el hilo no se rompa.
- **El correo del autor es de la persona, no del PI.** Quien lee el hilo con identidad ve el correo y
  el nombre visible de cada autor. Sin identidad —un PI de política pública, abierto a cualquiera— ve
  solo el nombre visible y nunca el correo. El nombre visible sale de la parte local del correo
  (`ana.perez@…` → «Ana Perez»), sin el dominio: la plataforma no guarda otro nombre de las personas.
  Sin identidad no se escribe.

En la tabla del PI no hay marcador por fila ni acción por registro: el comentario es del PI.

### `anchor` es un campo obsoleto

`data.<ds>.anchor` declara la llave de negocio de un dataset y no tiene efecto: el comentario es del
PI y una fila del reporte se identifica por su posición. El esquema lo acepta —y lo valida, para que
ningún spec cambie de veredicto— y la carga del spec emite un aviso de campo obsoleto, una vez por spec
cargado. Se puede retirar del spec sin consecuencia.

### Los comentarios por registro (legado)

Un comentario escrito sobre un registro, sin PI, **no se borra ni se mueve a un PI**: no consta en qué
PI se escribió, y ponerlo en uno sería inventar el lugar. Esos comentarios quedan marcados como **legado**: no aparecen en ningún hilo, y
`/admin/plataforma` los lista con su entidad, su llave, su autor y su texto para que el operador
decida qué hacer con cada uno. El arranque avisa en el log cuántos hay.

## 5 · Compartir un reporte

Compartir un reporte es un **acto gobernado**: solo el dueño, con registro de quién y cuándo, y
revocable. El receptor ve exactamente lo que el dueño vio (modelo documento, no modelo enlace).

La revocación es **hacia adelante**: el receptor pierde el acceso, pero las anotaciones que ya
escribió persisten. El trabajo humano no se borra por un cambio de permiso.

El registro de compartición **es** la fuente de «Compartidos conmigo»: el control y la funcionalidad
son la misma pieza, así que no pueden desincronizarse.

El hilo del PI no se comparte: lo lee quien puede abrir el PI, y eso lo decide el gobierno del PI.

## 6 · «Mis reportes»

Superficie de plataforma, accesible desde el menú del avatar. Dos zonas: **míos** y **compartidos
conmigo** (con quién lo envió y cuándo). Filtros por PI, fecha y presencia de anotaciones.

Está en el menú a propósito: una capacidad que no se ve no existe.

Los comentarios **no** viven aquí: viven en el hilo de su PI.

## 7 · ¿Qué no hace nunca el motor?

**El motor jamás lee un comentario ni una anotación.** Ninguna query, filtro, KPI, cruce ni orden
depende de este almacén. La bandeja solo recibe el número de comentarios del hilo para su insignia, y
si el almacén falla el PI se sirve igual. Lo que la gente dice decora lo que el dato dijo; no
participa en decirlo.

Corolario operativo: **ni los comentarios ni las anotaciones viajan en el export CSV**, ni en el PDF.
Son la conversación sobre el dato, no el dato.

## 8 · Configuración

| Setting (`/admin/plataforma` → Reportes y comentarios) | Default | Estado |
|--|--|--|
| `notas_retencion_impresiones` | `P12M` | **Se aplica** a los reportes: purga al arranque y cada 24 h |
| `notas_max_schedules_usuario` | `10` | Declarado; se aplica con los envíos programados |
| `notas_anti_cementerio` | `on` | Declarado; se aplica con los envíos programados |

La retención se mide desde la **última actividad**: anotar un reporte viejo lo mantiene vivo. Al
vencer, se borra con sus anotaciones y comparticiones, y lo purgado se loguea. Los comentarios del PI
no vencen: son la conversación del PI.

La retención se valida con el mismo parser que la consume (duraciones ISO-8601: `P6M`, `P12M`,
`P2Y`, `P1W1D`), no con un regex propio.

| Variable de entorno | Qué hace |
|--|--|
| `VERGIS_NOTES_DB` | Archivo SQLite de comentarios y anotaciones. Default: `<VERGIS_OUT>/notas.sqlite` |
| `VERGIS_CSRF_SECRET` | Secreto HMAC de los tokens CSRF de las superficies de gestión. Sin él se genera uno por arranque (los formularios abiertos no sobreviven un restart ni se comparten entre réplicas) |

**Envs retirados.** `VERGIS_ANNOTATION_SECRET`, `VERGIS_ANNOTATIONS_DB` y `VERGIS_ANNOTATIONS_URL`
se ignoran y emiten un aviso al arranque (nunca se imprime su valor).

El almacén abre **no-fatal**: si falla, la capacidad queda deshabilitada con log y el nodo sigue
sirviendo sus PIs.

### Almacén

El archivo lleva su versión de esquema (`PRAGMA user_version`); hoy es la **2**. Abrir un archivo del
esquema 1 lo migra en el acto, de forma aditiva: suma a `nota` las columnas `pi_slug`, `page`,
`watermark` y `legado`, y marca `legado = 1` los comentarios que no tienen PI. Ninguna fila se borra
ni se reescribe; antes de migrar queda el respaldo `<archivo>.pre-2.bak`. Una versión que solo
conoce el esquema 1 se niega a abrir en escritura un archivo del esquema 2: volver atrás exige
restaurar ese respaldo, y eso descarta lo escrito después.

0.54.0 suma `impresion.nombre` (el nombre propio del reporte, nulo = el de omisión) **sin subir el
esquema**: la versión anterior opera el archivo migrado, porque lee `impresion` tomando solo las
columnas que conoce e inserta con la lista de columnas explícita. La regla del esquema es esa: se sube
cuando la versión anterior **no puede** operar el archivo migrado. Medido contra el código de 0.53.0
(`scripts/arnes-notas-rollback-053.ts`): 0.53 lee y escribe el archivo migrado; mientras corre, un
reporte renombrado se ve con su nombre de omisión y una anotación de varias filas, en su primera fila,
y al volver a 0.54 todo está completo. Volver a 0.53 no exige restaurar nada. Al adoptar el archivo,
0.54 deja igual el respaldo `<archivo>.pre-054.bak`, una vez, para quien quiera el archivo exacto de
antes.

Los nombres internos de las tablas (`impresion`, `comparticion`) y del setting de retención no
cambian: son la persistencia, no la superficie.

## 9 · Mapa de rutas

| Ruta | Qué hace |
|--|--|
| `POST /<slug>/reporte` | «Crear reporte»: congela la vista actual |
| `POST /<slug>/notas` | `410 Gone`: en el PI se comenta; se anota en un reporte |
| `GET /<slug>/comentarios` | El hilo del PI |
| `POST /<slug>/comentarios` | Comenta el PI, o responde (`parentId`) |
| `POST /<slug>/comentarios/<id>/editar` · `/borrar` | El autor edita o borra su comentario |
| `GET /reportes` | Míos + compartidos conmigo |
| `GET /reportes/<id>` | El reporte congelado, en solo lectura, con la barra de la plataforma y sus anotaciones en el lugar |
| `GET /reportes/<id>/pdf` | El reporte en PDF, desde el congelado (solo con el sidecar; si no, `404`) |
| `GET /reportes/<id>/csv` | Una tabla del congelado en CSV (`?tabla=t<k>`; por omisión, la primera) |
| `POST /reportes/<id>/anotaciones` | Anota o responde sobre un reporte; `objetivo`: `{tipo:'impresion'}` (la vista entera), `{tipo:'fila', tabla, fila}`, `{tipo:'fila', tabla, filas:[…]}` (varias filas, hasta 500), `{tipo:'celda', tabla, fila, campo}`, `{tipo:'agregado', tabla, campo}` (el total de una columna) o `{tipo:'agregado', kpi}` |
| `POST /reportes/<id>/anotaciones/<nid>/editar` · `/borrar` | El autor edita o borra su anotación, entera |
| `POST /reportes/<id>/renombrar` | El dueño le pone o le cambia el nombre (formulario; vacío vuelve al de omisión) |
| `POST /reportes/<id>/compartir` · `/revocar` · `/borrar` | Actos del dueño |
| `/impresiones`, `/impresiones/<id>` y subrutas | `301` a su par bajo `/reportes` |

`reportes` e `impresiones` son segmentos reservados: un slug de PI no puede usarlos (el
descubrimiento avisa el choque).

## 10 · Contrato para agentes

- **El verbo implica el instrumento.** Comenta el PI (`/<slug>/comentarios`); anota un reporte
  (`/reportes/<id>/anotaciones`). Para dejar constancia sobre una fila, crea un reporte y anótala.
- **No escribas `anchor` en un spec nuevo.** Es un campo obsoleto y sin efecto.
- **No leas comentarios ni anotaciones desde el motor.** Si una funcionalidad «necesita» que una query
  cruce este almacén, la funcionalidad está mal planteada.
- **No borres lo que alguien escribió.** Un comentario legado se conserva; una referencia que no
  resuelve se marca.
- **La voz existe en el modelo, no en la función.** `contenido_tipo` y `audio_ref` están en el
  esquema; escribir voz responde 501 hasta que la captura exista.

---

• *Generado con [Wingworking](https://wingworking.org)*
