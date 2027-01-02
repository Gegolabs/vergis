# Changelog — Vergis

Versionado del Producto (la imagen `ghcr.io/gegolabs/vergis`). La versión vigente se muestra en el
pie del inspector de cada PI (`Mira v<versión>`, de `package.json`).

**Esquema X.Y.Z:**

- **Y** sube con cada conjunto de **capacidades nuevas** del DSL/runtime.
- **Z** sube con **correcciones sin capacidad nueva**. Existe para que un operador pueda tomar un
  arreglo **sin** tragarse funcionalidad que todavía no evaluó — el caso que lo justifica es la
  corrección de algo que induce a operar mal (ver 0.16.1). Precedente: 0.9.1.
- **X** se reserva para el primer release estable.

*La Z del Producto no es la Z de la Norma 3 de la Ley de Wingworking* (que rige **documentos** y
significa «solo cambió la forma»): acá un cambio cosmético del código no se publica solo, y lo que
merece número propio es la corrección que el operador querría adoptar aislada.

## Qué significa cada tag de la imagen

Publicar es un **acto deliberado**: el tag de versión lo mueve un tag de git, no un merge a `main`.

| Tag | Qué es | Para quién |
|--|--|--|
| `0.22.0` | Una versión publicada. **No se reescribe** | Producción — es el pin recomendado |
| `0.22` | Flota al último patch de la serie 0.22 | Producción que quiere correcciones sin capacidades nuevas |
| `latest` | La **última versión publicada** | Lectura y desarrollo local. No para producción |
| `main` | El último commit de `main`. Cambia sin aviso y puede traer trabajo a medio verificar | QA que quiere probar antes de la release |
| `sha-<commit>` | Un commit exacto | Diagnóstico y reproducibilidad |

No se publica el tag `0` (major solo): pre-1.0 el eje de ruptura es la **Y** de este mismo esquema,
así que `:0` prometería una compatibilidad que nadie sostuvo.

**El despliegue es del operador de la instancia, no del Producto.** Acá se publica la versión y se
declara qué trae y qué exige; qué versión corre cada instancia, cuándo entra y bajo qué control de
cambio lo decide quien opera esa instancia.

## Antes de cortar: el cotejo

`npm run corte:cotejo` contrasta las referencias `#NNN` de los commits del rango contra el texto de la
sección del CHANGELOG, en las dos direcciones: lo que el tag traería sin declarar, y lo que la sección
declararía sin que el tag lo traiga.

**Existe porque el corte comparaba lo que el humano recuerda.** La entrada de anillos I7+I8 quedó bajo
«Sin publicar» con su código dentro de `v0.21.0` (#242) y lo encontró una revisión de custodia por
casualidad. Retro-test contra el CHANGELOG **tal como estaba al taggear** —`git show
v0.21.0:CHANGELOG.md`, con `--changelog`—: lo habría atrapado.

**No es un veredicto.** Coteja por número: un cambio que nadie referenció en su mensaje de commit le
es invisible, y por eso su salida termina diciéndolo. Los commits sin ninguna referencia se listan
aparte, para mirarlos a mano.

**El corte exige además `npm run capacidades:cotejo` en verde**, y que cada `###` de capacidad nueva
bajo «Sin publicar» tenga su fila con `CAP-NN` en [`docs/capacidades.md`](docs/capacidades.md). El
catálogo es lo que un frente externo lee para saber si algo ya existe; una capacidad publicada sin
entrar ahí lo vuelve un índice que miente con la autoridad del repo. **No hay gate de CI que lo
exija** —un «este PR toca el CHANGELOG, ¿toca el catálogo?» es heurístico y frágil—: el cotejo verifica
la numeración y que lo declarado en máquina esté citado, y esta línea cubre el resto.

**Y el corte es también la cadencia del arnés de Fabric.** `npm run fab:proof` no puede vivir en un CI
—exige capacidad prendida, credenciales y plata—, así que su cadencia declarada es ésta: se corre
**antes de empujar el tag**, no después. El precedente que la fija es 0.21.0, cuyo centinela se midió
veinte minutos después del tag. Detalle y comandos en [`scripts/README-fabric-lab.md`](scripts/README-fabric-lab.md).

## Sin publicar

## 0.58.0 — 2027-01-02

**Un proceso del dominio se puede ejecutar ahora desde Frescura.** Quien gestiona el dominio ve un botón «Ejecutar ahora» en cada proceso que declara la clave `ejecutar:`, con confirmación del servidor, guarda viva contra el motor, enfriamiento, reserva y registro por pedido. Además, la compuerta interna del lector de buzón exige `CrossTenant-AuthAs: Internal` y el tenant propio. Sin `ejecutar:` declarado y con la compuerta interna apagada, como vienen, nada cambia. Lo que exige al operador está en cada sección de abajo.

### «Ejecutar ahora» un proceso desde Frescura: la clave `ejecutar` (CAP-246, PR #106)

- **Botón «Ejecutar ahora» en la vista de procesos del dominio** (`/admin/dominio/<id>/frescura`), junto a pausar y aplicar cadencia, para un proceso con un solo `engine`. Lanza el item del motor del proceso. Solo aparece, y el servidor solo acepta el pedido, si el proceso declara `ejecutar:` en `VERGIS_SOURCES`. Sin la clave, no hay botón.
- **La clave `ejecutar` del proceso**: `confirmar` (texto de la confirmación, obligatorio), `minIntervalo` (enfriamiento desde el fin de la última corrida lanzada por Mira, obligatorio; `0m` = sin enfriamiento), `reservaMax` (tope de la reserva, obligatorio, mayor que cero y hasta 24h) y `argumentos` (opcional, string). Las duraciones van como `60m`, `2h`, `45s` o ISO `PT1H30M`. Se valida al cargar: una clave desconocida, una duración sin unidad, un campo obligatorio ausente o `ejecutar` en un proceso sin `engine` tumban el arranque nombrando el proceso, y en la recarga se conserva lo vigente. La declaración no se siembra en el store: vive en la config viva, así que quitarla del YAML apaga el botón desde la recarga siguiente.
- **Autoriza el mismo `canMng` del dominio que pausar y aplicar cadencia**, con la pertenencia del proceso al dominio validada en el servidor (fail-closed). El POST lleva CSRF como el resto.
- **La confirmación la muestra el servidor**: el primer POST devuelve una página con el texto de `confirmar` escapado, y solo un segundo POST con `confirmado=si` lanza. No hay `confirm()` de JavaScript.
- **Guarda viva**: antes de lanzar se lee `jobs/instances` del item en el motor, no la proyección. Si hay una corrida `NotStarted` o `InProgress`, si la lectura falla o si el motor informa un estado que no conocemos, no se lanza y la página dice por qué («ya hay una corrida en curso desde las HH:MM (lanzada por <correo> | no la lanzó Mira)»). La lectura de la guarda es `FabricJobStatus.listInstancesVivas`, que conserva el estado crudo. `listInstances` y su `toRunStatus` (desconocido → `NotStarted`) no cambian.
- **Enfriamiento** (`minIntervalo`) desde el fin de la última corrida lanzada desde Mira. La corrida previa se consulta sin ventana: los pedidos rechazados, que también son filas, no la sacan de vista.
- **Reserva por item del motor en el store, con índice único** (`proceso_ejecucion_reserva`), tomada antes del POST. La libera el lazo nuevo `ejecutar-ahora` (cada 30 s, solo en el nodo que tiene el control) al ver la instancia terminada o al cumplirse `reservaMax`; también se libera si el POST falla.
- **Registro**: una fila por pedido en `proceso_ejecucion` (proceso, dominio, correo, instante, instancia, resultado y motivo al cerrar), también los rechazados, y una línea en el registro de actos (`frescura-ejecutar` al pedir, `frescura-ejecutar-cierre` al cerrar). La fila del proceso dice «En curso desde HH:MM · por <correo>», «Terminó · ok» o «Falló · <motivo>», y la página se recarga sola cada 15 s mientras hay una corrida lanzada desde acá sin cerrar. «En curso» exige que el motor haya aceptado el POST: un pedido que quedó a medias sin disparar no se muestra y lo cierra el lazo a la hora («sin-cierre»). Una corrida viva que no casa con un pedido nuestro dice «no la lanzó Mira»; si el store no responde la atribución, el rechazo dice «no se pudo saber quién la lanzó». Los fallos que la vuelta del lazo, la vista y la atribución toleran quedan en el log (`[ejecutar-ahora]`, `[admin] ejecutar-ahora`).
- **`runNow` acepta argumentos y devuelve la instancia.** `FabricJobs.runNow(trigger, target?, { argumentos })` manda cuerpo (`executionData.commandLineArguments`, JSON) **solo** si hay argumentos, y devuelve `{ instanceId, location }` leídos del `Location` del 202 (un `Location` con un escape `%` mal formado no lanza: deja `instanceId` ausente). Sin argumentos, el POST es el de siempre: mismo URL, sin cuerpo, sin content-type, mismo manejo del 202 y de los errores. Así lo siguen llamando la carga por archivo, el reproceso y la reversión, que ignoran el retorno.
- **Esquema del store de gobierno**: dos tablas y tres índices nuevos, aditivos. `SCHEMA_VERSION` sigue en 1 y el label `vergis.schema.stores` no cambia. La 0.57.0 abre y escribe un archivo con las tablas nuevas, así que la vuelta atrás no exige restaurar nada.

**Qué exige al operador:**

1. **Nada para seguir como estaba.** Sin `ejecutar:` en ningún proceso, ningún botón aparece. El lazo `ejecutar-ahora` se declara igual (si hay motor cableado) y, sin pedidos abiertos, no lee nada.
2. **Para ofrecer el botón en un proceso**, en `sources.yaml`:

   ```yaml
   processes:
     - id: carga_saldos
       label: Ingesta de saldos
       sourceId: sap
       engine: { workspaceId: …, itemId: …, jobType: sparkjob }
       ejecutar:
         confirmar: "Vuelve a cargar la semana con lo que SAP tenga ahora."
         minIntervalo: 60m
         reservaMax: 90m
         argumentos: "intake"     # opcional
   ```

   La recarga en caliente de `VERGIS_SOURCES` lo toma.
3. **Quién puede apretarlo**: quien gestiona el dominio (stewards, grupos steward, admins). Es el mismo permiso de pausar, aplicar cadencia y subir por `/cargar`.

**Medido.** `tests/ejecutar-ahora.test.ts` (servicio sobre el store real): la declaración y sus rechazos; el índice único (el segundo pedido sobre el mismo item choca, aun con otra grafía; otro item no); proceso de otro dominio, sin `ejecutar`, desconocido o vacío se niega sin registrar ni lanzar, y desde su dominio lanza; corrida `InProgress` o `NotStarted` ajena, lanzada desde Mira, lectura fallida y estado desconocido no lanzan, y con un estado terminal sí; enfriamiento dentro y fuera de plazo, también tras 51 rechazos, y una corrida ajena no cuenta; dos pedidos simultáneos lanzan uno solo, y sobre items distintos los dos; la reserva se libera al terminar, al fallar el POST y al vencer `reservaMax`, y no antes; registro y actos; `estado()` conserva el «En curso» tras 21 rechazos y no toma un pedido a medias; la vuelta con el motor ilegible y la atribución con el store caído quedan en el log; argumentos presentes y ausentes; el esquema se crea sin subir `user_version` ni dejar respaldo. `tests/admin-ejecutar-ahora.test.ts` (la ruta con el servicio real): botón solo con `ejecutar`; confirmación con apóstrofo, comillas y `<` escapados y sin `confirm(`; sin `confirmado=si` no lanza; 403 a quien no gestiona y al steward de otro dominio; proceso ajeno o sin `ejecutar` forzado por el formulario; CSRF inválido; los estados de la fila y la recarga, sin «En curso» ni recarga para un pedido abierto sin disparo; el store caído deja la vista sin botones y en el log. `tests/run-now-a1.test.ts`: el POST sin argumentos tiene exactamente tres claves, solo el bearer y ningún cuerpo, y la misma aserción falla con argumentos; 200 y 202 son éxito y un 4xx lanza el mismo mensaje; el `Location` del 202, y el mal formado no lanza. Once mutantes (índice no único, sin guarda, estado desconocido aceptado, sin enfriamiento, POST fallido que no suelta, `reservaMax` que no vence, `runNow` siempre con cuerpo, sin confirmación, sin exigir `ejecutar`, sin pertenencia, texto sin escapar) ponen la suite en rojo.

**Contra Fabric.** El argumento por corrida se midió el 30-12: le gana a la definición en el endpoint propio del SJD (`sparkJobDefinitions/<id>/jobs/sparkjob/instances`) y también en el genérico que usa `runNow` (`items/<id>/jobs/instances?jobType=sparkjob`), que aplica `executionData.commandLineArguments`. El `Location` del 202 se midió en el genérico sobre un pipeline (`jobType=Pipeline`, sin cuerpo); sobre un SJD, sin medir. Sin `Location`, el pedido queda abierto hasta `reservaMax` y cierra «sin-cierre».

### Lector de buzón: el correo interno exige `CrossTenant-AuthAs: Internal` y el tenant propio (PR #107)

- **Lo que distingue el origen interno es `X-MS-Exchange-Organization-AuthAs` más `X-MS-Exchange-CrossTenant-AuthAs`.** Medido el 30-12 en la casilla real, leyendo por Graph: el correo interno trae `Internal` en las dos, y los externos traen `Anonymous` en las dos. **Eso prueba el origen solo bajo un supuesto que no se midió**: que Exchange estampa o borra esas cabeceras cuando el correo entra anónimo, de modo que una forjada por el remitente no sobrevive. No se probó con una cabecera forjada. Y `CrossTenant-AuthAs` es redundancia de la misma fuente (Exchange), no una prueba independiente: si el supuesto falla para una, no hay razón medida para creer que vale para la otra. La rama interna de la compuerta de autenticación (`AuthAs: Internal`) exige ahora además **exactamente una** `X-MS-Exchange-CrossTenant-AuthAs`, con valor `Internal` (sin distinguir mayúsculas y sin espacios en los bordes).
- **`X-MS-Exchange-CrossTenant-Id` es coherencia con el tenant, no prueba de origen**: los externos medidos también traen una sola, con el tenant propio. Aun así, la rama interna exige exactamente una y que su valor, sin distinguir mayúsculas y sin espacios en los bordes, sea el tenant de la configuración (`BUZON_TENANT_ID`).
- Ausente, repetida o con otro valor, en cualquiera de las dos ⇒ `cuarentena` y aviso al operador, sin respuesta, con un motivo distinto para cada caso; sin tenant en la configuración no se acepta ningún interno. La rama externa (`AuthAs: Anonymous` + DMARC) no cambia, y quién puede cargar lo sigue decidiendo el nodo.
- **Con la compuerta interna encendida, `BUZON_TENANT_ID` tiene que ser el GUID del tenant**: si no, el lector no arranca. Apagada, sigue aceptando lo que el login de Graph acepte.
- **Medido.** `deploy/buzon-cargas/tests/`, todo con datos ficticios.
  - **Se vieron en rojo al quitar su chequeo** (mutación a mano): `CrossTenant-AuthAs` ausente, repetida (también `Internal` + `Anonymous`) o `Anonymous`; el caso de los tres externos del 30-12 (`Anonymous`, tenant propio, From de un dominio interno) con `AuthAs: Internal` forjado, que lo corta `CrossTenant-AuthAs`; `CrossTenant-Id` ausente, vacía, repetida (también con nombres en distinta caja), de otro tenant o sin tenant en la configuración; las mayúsculas y los espacios en los bordes de las dos cabeceras; en el ciclo del lector, que el tenant que se compara es el de la configuración; y la config que no arranca sin GUID.
  - **Caracterizan, sin haberse visto en rojo** (ya pasaban antes de este cambio): el mismo caso de los tres externos sin forjar nada, que sin un `dmarc=pass` del dominio del From no se autentica y con él va por la rama externa; el camino externo con y sin `CrossTenant-Id`; el dominio no interno y la compuerta apagada con todo lo demás correcto.

**Qué exige al operador:** nada para seguir como estaba: la compuerta interna sigue apagada por omisión. Quien la encienda necesita `BUZON_TENANT_ID` con el GUID del tenant, y tiene que saber que un correo interno sin `CrossTenant-AuthAs: Internal` o con la `CrossTenant-Id` de otro tenant va a cuarentena.

## 0.57.0 — 2026-12-30

**Los avisos pueden salir por Microsoft Graph.** Un destino nuevo de `VERGIS_NOTIFY`, `email-graph`, manda los avisos desde una casilla de Microsoft 365 con la llave de una aplicación, sin cuenta SMTP. Sirve para que el desenlace de una carga por correo salga desde la misma casilla que la recibe. Sin ese destino declarado, nada cambia. Lo que exige al operador está en la sección de abajo.

### Avisos por Microsoft Graph: el destino `email-graph` (CAP-245, PR #104)

- **Tipo de destino nuevo en `VERGIS_NOTIFY`: `email-graph`**, hermano de `email-smtp`. El aviso sale por `POST /users/{from}/sendMail` de Microsoft Graph desde una casilla de Microsoft 365, con la llave de una aplicación (client credentials). Sirve para que el desenlace de una carga por correo salga desde la misma casilla que la recibe, con la aplicación que ya usa el lector de buzón y sin una cuenta SMTP.
- **El secreto se declara por referencia a un archivo** (`graph.clientSecretFile`, ruta absoluta), nunca por valor: un `clientSecret` en el YAML rompe el arranque. Al crear el destino (arranque y recarga) el archivo tiene que existir, ser un archivo regular, tener contenido de una línea y no ser legible por el grupo ni por otros (modo 600 o 400); si no, el arranque se cae nombrando la ruta, y una recarga conserva lo vigente. El archivo se vuelve a leer en cada pedido de token, así que rotarlo no exige reiniciar. Ni el secreto ni el token aparecen en un error ni en el log; de la respuesta de Graph solo entra al mensaje su código (`ErrorAccessDenied`, `invalid_client`) y, en el token, los `error_codes` numéricos de AAD (`AADSTS 7000215`). Los errores de arranque no citan el valor de `tenantId` ni de `clientId`.
- **Token por client credentials con caché** hasta dos minutos antes de su vencimiento. **Un 401 del envío descarta el token y reintenta una sola vez**; un segundo 401 es error. El 401 descarta el token en caché solo si es el que usó ese envío: otro envío pudo haberlo renovado. **Solo un 202 es éxito.** **Ninguna petición sigue una redirección**: un 3xx es error. **429, 5xx, cualquier otro status, la red caída y una respuesta de token que se corta al leerla son errores reportados** (el fan-out los loguea con el destino), sin reintento, igual que el envío por SMTP. Un envío rechazado no gasta cupo del tope.
- **El mensaje va como MIME en base64**, con `Auto-Submitted: auto-generated` y `X-Auto-Response-Suppress: All`, y con `In-Reply-To`/`References` **sin plegar**. No se pliegan por prudencia, como hace el lector de buzón; que plegarlas rompa el hilo no está medido. Un Message-ID de más de 900 caracteres no cabe sin plegar y el aviso sale suelto. `buildMime` gana las opciones `plegarHilo` y `autoGenerado`; por omisión arma el mismo MIME de antes, así que el envío por SMTP no cambia.
- **Todo lo demás es lo de `email-smtp`, con el mismo código**: `to` con `$uploader`, `replyTo`, `uploaderMaxPerHour` y las validaciones cruzadas del arranque; el hilo por el Message-ID del `acto_ref`; el éxito solo a quien cargó; el tope por persona con cupos separados para éxito y falla; `esDestinatarioValido`. `from` tiene que ser una sola dirección (es la casilla de la ruta de Graph), y cada dirección literal del `to` tiene que ser una dirección desnuda (`a@b`, sin nombre), con la misma regla que se aplica al enviar, así que un `Nombre <a@b>` falla al arrancar; `tenantId` es un GUID o un dominio del tenant, y `clientId` un GUID. Al enviar, todo destinatario tiene que ser una dirección desnuda (`a@b`, sin nombre ni espacios): si no, el aviso se rechaza en la fase `mime` sin tocar Graph. `esDestinatarioValido` no cambia, así que `email-smtp` sigue igual.

**Qué exige al operador:**

1. **Nada para seguir como estaba.** Sin un destino `email-graph`, el nodo envía igual que antes.
2. **Para que el aviso salga por Graph**, en el YAML de `VERGIS_NOTIFY`, en lugar del destino `email-smtp` de `cargas-usuario`:

   ```yaml
   destinations:
     - id: aviso-usuario
       type: email-graph
       events: [cargas-usuario]
       graph:
         tenantId: 00000000-0000-0000-0000-000000000000   # el tenant de Microsoft 365
         clientId: 00000000-0000-0000-0000-000000000000   # la aplicación (la misma del lector de buzón)
         clientSecretFile: /run/secrets/notify-graph      # ruta DENTRO del contenedor vergis
       from: cargas@cliente.example                       # la casilla que envía (la misma que recibe)
       to: ['$uploader']
       replyTo: cargas@cliente.example
       uploaderMaxPerHour: 20
   ```

   La aplicación necesita el permiso de aplicación `Mail.Send` sobre esa casilla. Si es la misma aplicación y la misma casilla del lector de buzón, ya lo tiene.
3. **Montar el archivo del secreto en el contenedor `vergis`**, de solo lectura, con dueño el usuario del contenedor (`node`, uid 1000) y modo 600. El archivo del lector de buzón no sirve tal cual si su dueño es otro usuario: hay que copiarlo.

   ```sh
   install -m 600 -o 1000 -g 1000 /ruta/del/secreto-del-lector /srv/vergis/secrets/notify-graph
   ```

   ```yaml
   services:
     vergis:
       volumes:
         - /srv/vergis/secrets/notify-graph:/run/secrets/notify-graph:ro
   ```
4. **El orden hacia adelante:** primero se promueve esta versión por anillos (`install` + `promote`, sin corte), con el montaje del archivo del secreto y con el destino como está (`email-smtp`). El montaje es configuración de arranque del contenedor, así que entra con el anillo nuevo y no con la recarga. Después, con el anillo nuevo sirviendo, se cambia el YAML de `VERGIS_NOTIFY` a `email-graph`, y la recarga en caliente lo toma. Si el destino nuevo no se puede crear, la recarga conserva lo vigente y lo dice en el log.
5. **Una carga de prueba después del cambio, mirando el log del nodo.** La credencial no se valida al arrancar: el arranque solo comprueba el archivo del secreto, y el token se pide recién en el primer envío. Un `tenantId`, un `clientId` o un secreto equivocados, o una aplicación sin `Mail.Send` sobre la casilla, aparecen como `notify[aviso-usuario]: token de Graph rechazado …` o `Graph sendMail → 403 …` en ese primer aviso, no antes.
6. **La vuelta atrás:** antes de volver a una versión anterior, el destino vuelve a `email-smtp` o se quita, y se espera la recarga. Una versión anterior no conoce `email-graph` y no arranca con él declarado.

**Medido.** `tests/notify-graph.test.ts`, contra un Graph simulado: la declaración y sus rechazos (el secreto por valor, la ruta relativa, ids inválidos, un `from` con dos direcciones, las reglas cruzadas de `$uploader`); el archivo del secreto ausente, vacío, de dos líneas, legible por otros (644, 640) o un directorio tumba la creación del destino, y con 600 o 400 no; ningún error lleva el secreto; el secreto rotado se usa en el siguiente token; el token se reusa y se renueva al entrar al margen; un 401 renueva una vez y dos 401 son error sin tercer intento; un 302 no se sigue ni en el token ni en el envío; 429, 500 y 503 son errores sin reintento y el fan-out los loguea; la red caída es error con su fase; ni el token ni el secreto que Graph devuelva en el cuerpo entran al error; un envío rechazado no gasta cupo; el éxito va solo a quien cargó y la falla suelta también a las copias; en el hilo, `In-Reply-To` y `References` en una sola línea con un id de más de 700 caracteres (y, como control, el MIME del relay SMTP sigue plegando); un id de más de 900 sale suelto; `References` se acota descartando ids enteros; un `uploadedBy` con coma o salto de línea no toca Graph; un 200 de `sendMail` es error y el 202 no; un destinatario con nombre, coma, espacio o salto de línea se rechaza en la fase `mime` sin tocar Graph; un `to` literal con dos direcciones o con nombre (`Ops <a@b>`) rompe el arranque; los errores de arranque no citan `tenantId` ni `clientId`; los `error_codes` de AAD entran al diagnóstico y el cuerpo no; una respuesta de token cortada es error de fase `token`; dos envíos en paralelo con 401 piden dos tokens y no tres (con el descarte incondicional serían tres).

**Contra Graph real.** El transporte es el del lector de buzón 0.56.0, que ya envió por Graph `sendMail` en MIME contra Graph real en producción el 2026-12-29: dos correos, a las 18:32Z y a las 18:54Z, y los dos llegaron. Este destino no se ha corrido contra Graph real. Lo que sigue sin medir es el asunto codificado largo de los avisos de Mira (una palabra RFC 2047 en una sola línea).

## 0.56.0 — 2026-12-29

**La carga de archivos por correo.** Quien puede cargar un tipo de archivo por la pantalla puede mandarlo como adjunto a un buzón de la instalación: un contenedor nuevo y opcional, el lector de buzón, autentica el correo y lo entrega al nodo por una identidad de servicio en modo escritura. La carga queda en la misma historia de `/cargar`, con el canal a la vista, y quien la mandó recibe el acuse y el desenlace en el hilo de su correo. Además, toda carga que termina bien avisa «cargado» a quien la subió, también por la pantalla.

**Qué exige al operador, en una mirada:**

1. **Nada para seguir como estaba.** Sin `mail:` en ningún slot, sin identidades en escritura y sin el contenedor `buzon-cargas`, el nodo es el de antes. Sin migración ni cambio de esquema: `intake_upload` gana la columna `acto_ref` por la vía aditiva.
2. **Revisar si algún slot se llama `servicio`.** Pasa a ser un id reservado (es la ruta del canal, `/cargar/servicio`): una instancia con un slot así no arranca hasta renombrarlo.
3. **El aviso de éxito empieza a salir.** Una instancia con un destino de `cargas-usuario` que lleva `$uploader` empieza a mandarle «cargado» a quien subió; las copias operativas siguen recibiendo solo las fallas. El tope por persona es `uploaderMaxPerHour` (por omisión, 20).
4. **Para abrir el canal de correo:** `mail: true` en cada slot que se abra; una identidad de servicio en escritura con sus `cargar:<slot>`; el servicio de compose `buzon-cargas` con sus dos archivos de secreto (imagen `ghcr.io/gegolabs/vergis-buzon-cargas`, en la misma versión que `vergis`); y `replyTo` con el buzón en el destino de `cargas-usuario`. El detalle está en cada sección de abajo.
5. **Volver a 0.55.2** no exige restaurar nada: la columna `acto_ref` queda y la versión anterior no la lee. Las filas con origen `correo` se leen como `upload`, y una versión anterior ignora la clave `mail:` del slot. Antes de volver hay que detener `buzon-cargas`, porque su ruta deja de existir (el lector se detiene solo ante el 404).
6. **La herramienta de anillos** es la de 0.56.0 (`vergis-ops exec rollout tool 0.56.0`), como siempre; no cambió.

**Sin corroborar contra una instancia.**

### Origen «correo» de primera clase en el registro de cargas (carga por correo, P2 · CAP-242, PR #99)

- **`intake_upload.origen` admite `correo`.** El tipo, el insert y el lector lo conservan; antes cualquier valor que no fuera `retro` se leía `upload`. El escritor (`recordUpload`) rechaza con error un origen fuera de `upload`, `correo` y `retro`; el lector sigue leyendo `upload` un valor desconocido que ya esté en la columna. Sin migración ni cambio de esquema: la columna ya era texto libre.
- **Toda carga que no es `retro` es una carga vivida.** Los filtros que pedían `origen = 'upload'` —cargas no finales del vigilante, nombre ya recibido, conteo de códigos de desenlace, historia de `/cargar`, predicción del landing, cargas en espera, disjunción de patrones y reemplazos del resolvedor— pasan a «no es `retro`», con un solo predicado (`esCargaVivida`). Una carga por correo llega a su desenlace, avisa y aparece en la historia igual que una de la pantalla.
- **El evento `intake` del audit lleva `origen`**, y la reconstrucción del historial desde el audit lo usa; un evento anterior, sin el campo, se lee `upload`. La pantalla sigue registrando `upload`.
- La historia que sirve el nodo, la predicción del landing y las cargas en espera dejan de ser cierres dentro del arranque del servidor: son funciones de `server/cargar.ts` (`historiaDeCargas`, `cargasParaElLanding`, `nombresEnEspera`), las mismas que el arranque llama, y así se prueban.
- **La historia de `/cargar` dice el canal** de una carga por correo («· por correo»); la de la pantalla queda como estaba.
- Ningún camino del Producto crea todavía filas `correo`: lo hará la ruta de carga por correo (P1).

**Medido.** `tests/governance-store.test.ts`, `tests/intake-resolver.test.ts`, `tests/intake-estado-269.test.ts` y `tests/cargar-269-p2.test.ts`, 13 pruebas nuevas: una fila `correo` sobrevive a insert, lectura y reinicio, y el escritor rechaza un origen desconocido; queda `fallida` con el mismo motivo y aviso que una `upload`, o `procesada`; una re-subida por correo cierra la anterior (`reemplazada`) y su nombre cuenta en la disjunción; sale en la historia de `/cargar` con su canal, y en la historia, el landing y las cargas en espera del nodo; el audit la reconstruye `correo`. Control negativo: una fila `retro` sigue sin desenlace, sin aviso y fuera de la historia, el landing, las cargas en espera, los reemplazos y la disjunción. Corridas de control: con el filtro anterior en cada sitio cae la prueba de ese sitio (11 de las 13 cayeron en una corrida de control; de las otras dos, la de control `retro` del resolvedor pasa igual por construcción, y la de supervivencia de `correo` no tuvo corrida de control). **Sin prueba propia:** la ruta de la migración dentro del arranque (`migrarCargasDesdeAuditLog`) solo se cubre a través de `filaDeEventoDeCarga`, y el cableado del arranque que llama a las tres funciones no se ejerce en pruebas.

### El aviso de desenlace: «cargado», en el hilo del correo y con tope (carga por correo, P4 · CAP-243, PR #100)

- **`procesada` avisa a quien subió** («Tu archivo «x» quedó cargado», severidad `ok`), por el flujo `cargas-usuario`, venga la carga por correo o por la pantalla. **El éxito va solo a quien subió:** las copias operativas del `to` siguen recibiendo solo las fallas, como antes. Las fallas (`fallida`, `sin-informe`) siguen avisando con su motivo; `saltada` sigue sin correo. El «cargado» que infiere el puente histórico (`contrato_desde`) no avisa.
- **Una dirección de quien subió que no sea una sola dirección desnuda** (con espacios, coma o salto de línea) no se usa como destinatario: no se avisa y el nodo lo deja en su log.
- **Una carga por correo recibe el aviso en el hilo de su correo:** el Message-ID sale del `acto_ref` de la fila (lo escribe la ruta de carga por correo, P1) y va en `In-Reply-To` y `References`, solo a quien mandó el correo; las copias operativas del destino no entran al hilo. Sin un Message-ID legible en el acto, el aviso sale suelto y el nodo lo dice en su log.
- **`MailMessage` gana `replyTo`, `inReplyTo` y `references`.** El MIME se arma antes de conectar y rechaza con `SmtpError` de fase `mime` un valor con saltos de línea o sin forma: no abre sesión con el relay.
- **Claves nuevas del destino `email-smtp` en `VERGIS_NOTIFY`:** `replyTo` (una dirección; sin él, no hay `Reply-To`) y `uploaderMaxPerHour` (entero ≥ 1, solo con `$uploader` en el `to`; por omisión, 20), tope de avisos **de éxito** por persona y por hora. Las fallas llevan un cupo propio, el mayor entre 100 y cinco veces ese valor: un «cargado» de más no calla una falla. Un envío que el relay rechaza no gasta cupo. Las dos claves se validan en el arranque. Pasado el tope, el aviso no sale y el fan-out lo loguea con el destino.

**Qué exige al operador:** nada para seguir como estaba. Quien suba un archivo a una instancia con un destino suscrito a `cargas-usuario` empieza a recibir también el aviso de éxito; las copias operativas, no. Para la carga por correo, declarar `replyTo` con el buzón de cargas en ese destino.

**Medido.** `tests/carga-correo-aviso-desenlace.test.ts` y `tests/smtp.test.ts`: el éxito avisa con su texto y la falla con el suyo; la carga por correo lleva el hilo y la de pantalla no, aunque su fila traiga un acto; sin acto avisa igual, suelta; el puente no avisa y la misma carga declarada `✔` sí; el hilo va solo a quien mandó y el MIME lleva `In-Reply-To`, `References` y `Reply-To`; un `inReplyTo` con CR/LF no entra al correo y no abre sesión con el relay; el tope corta a la misma persona (sin distinguir mayúsculas), no a otra, vuelve pasada la hora y sobrevive a la recarga; 25 éxitos no callan la falla 26; un envío fallido no gasta cupo; el éxito no llega a las copias y la falla sí; un `uploadedBy` con CR/LF o coma no recibe nada. `tests/intake-resolver.test.ts` y `tests/intake-estado-269.test.ts` pasan de «`procesada` no avisa» a «avisa cargado».

### El lector de buzón de la carga por correo (carga por correo, P5 · CAP-244, PR #101)

- **Un contenedor propio, `deploy/buzon-cargas/`, con imagen publicada `ghcr.io/gegolabs/vergis-buzon-cargas`** con los mismos tags que la del nodo. Python con solo la biblioteca estándar, sin dependencias de terceros. El rollout por anillos no lo toca: apunta al conmutador (`caddy:8079`), nunca a un anillo fijo, y no publica puertos.
- **Lee una sola casilla, solo por Microsoft Graph** (client credentials). Cada ~2 min aplica las compuertas en orden:
  1. **Respuestas automáticas y bucles** (`Auto-Submitted`, `Precedence: bulk|list|junk`, rebotes, `From` vacío o igual a la casilla) ⇒ carpeta `procesados`, sin respuesta.
  2. **Autenticación fail-closed.** Exactamente una cabecera `From` con exactamente una dirección (dos parsers que tienen que coincidir); exactamente una `Authentication-Results` **en total**, y que sea de `mx.microsoft.com` (la forma que se midió el 29-12 al leer por Graph un correo externo recibido en la casilla); exactamente un `X-MS-Exchange-Organization-AuthAs`; y la casilla en `To` o `Cc`, para cortar el replay de un correo legítimo firmado por DKIM. Externo = `AuthAs: Anonymous` con un único `dmarc=pass` cuyo `header.from` es el dominio del `From`. **El correo interno (`AuthAs: Internal`) queda deshabilitado** tras `BUZON_INTERNO_HABILITADO`, apagado por omisión, porque su marca todavía no está medida. `Reply-To`, `Sender` y el nombre visible no cuentan. Lo demás ⇒ `cuarentena` y aviso al operador, sin respuesta.
  3. **Remitente no declarado** (lo dice el nodo) ⇒ `cuarentena`, aviso al operador y silencio.
  4. **Adjuntos.** Solo `.xlsx` con firma ZIP, `[Content_Types].xml` de hoja de cálculo y `xl/workbook.xml`; se rechazan `vbaProject`, `.xlsm`, `embeddings`, `externalLink` y `activeX`. Cada entrada se infla en streaming desde su cabecera local con topes de bytes reales, entradas y razón, y el inflado real tiene que calzar con lo declarado y con el CRC; el nombre de la cabecera local tiene que calzar con el del directorio central; ninguna entrada puede declarar un DTD ni entidades, y ninguna parte XML trae NUL ni viene en UTF-16; y las macros se detectan parseando `[Content_Types].xml` (cualquier tipo `macroEnabled` se rechaza). La revisión corre en un subproceso sin entorno que baja a `nobody` y no puede leer los secretos. Los adjuntos se bajan por `/$value`, y las imágenes de firma se ignoran. **El lote es el correo:** un adjunto malo y no se carga ninguno.
  5. **Entrega** de todas las planillas en un solo `POST /cargar/servicio`, con `X-Vergis-A-Nombre-De` (la dirección autenticada) y `X-Vergis-Acto` (Message-ID, dirección y la evidencia de autenticación). La credencial se renueva por `POST /servicio/renovar`: rota en cada uso y la nueva se escribe atómicamente en su archivo 600. Ninguna petición sigue una redirección (seguirla reenviaría `Authorization`), y un 200 del nodo sin un `estado` conocido no cuenta como cargado: va a cuarentena con aviso al operador.
- **El correo se mueve antes de responder** a `procesados` o `cuarentena` (nunca se borra). Si el movimiento falla, queda registrado «respondido» antes de responder y el ciclo siguiente solo reintenta el movimiento. El lector manda solo el acuse y los rechazos de entrada, en el hilo (`In-Reply-To`/`References`) y solo a la dirección autenticada, como MIME por `sendMail` con `Auto-Submitted` y `X-Auto-Response-Suppress: All`; el desenlace de la carga lo manda el nodo. Se contesta solo a quien el nodo declara remitente declarado (`remitente_declarado: true`), también el acuse de `cargado` y el «ya estaba»; quien recibe «no declarado» deja de contar como declarado. El aviso al operador de una cuarentena sale solo cuando el correo de verdad se movió, una vez por correo. `In-Reply-To` y `References` se escriben sin plegar (un id largo plegado rompe el hilo), solo con ids ASCII de forma `<…@…>`, y `References` se acota descartando ids enteros desde el más viejo; si el id no sirve, la respuesta sale sin hilo. La bandeja y los adjuntos se paginan, sin seguir un `nextLink` fuera de la base de Graph. Un correo que falla cinco veces seguidas no tapa la fila: si la falla es de Graph (5xx, timeout) se aparta con espera creciente, y si es propia sale a cuarentena. Tope de respuestas por remitente y por hora, y de avisos al operador por hora.
- **Ante 409, cualquier 5xx o un corte**, reintenta el mismo acto con una espera de 120 s en adelante (más que la retención del conmutador), sin dar el correo por procesado. **Un 404 de la ruta, o una renovación rechazada, detiene el lector** y avisa al operador, sin rechazar el correo; la pantalla sigue. Se reanuda con `docker compose exec buzon-cargas python -m buzon reanudar`.
- **Depende de las rutas de escritura de servicio del nodo** (`POST /cargar/servicio` y `POST /servicio/renovar`, P1). El contrato está escrito y aislado en `deploy/buzon-cargas/buzon/nodo.py`.

**Qué exige al operador.** Nada, si no se usa la carga por correo. Para usarla:

1. **El servicio de compose `buzon-cargas`**, con el bloque de `deploy/compose.reference.yml`: la imagen en la misma versión que `vergis`, `read_only`, `cap_drop: [ALL]` con `cap_add: [SETUID, SETGID]` y `no-new-privileges`. Es un contenedor nuevo y no recrea `vergis`.
2. **Sus dos archivos de secreto**, de dueño root (uid 0) y modo 600; el lector se niega a arrancar si no lo son:
   - el secreto de la app de Graph, montado de solo lectura en `/run/secrets/buzon-graph`. Es una credencial propia de la app, que se crea dentro de la máquina y nunca pasa por la consola;
   - la credencial de renovación inicial (`vgs_…`) de una identidad de servicio en modo escritura, en `renovacion` dentro del directorio de estado (700, montado en `/var/lib/buzon-cargas`). Tiene que ser escribible porque el lector la rota.
3. **Las variables** `BUZON_TENANT_ID`, `BUZON_CLIENT_ID`, `BUZON_CASILLA`, `BUZON_OPERADOR` y `BUZON_NODO_URL`. La app de Graph necesita `Mail.ReadWrite` y `Mail.Send`, restringidos a la casilla por una Application Access Policy.
4. **Reemitir la credencial a mano si se pierde una renovación.** El nodo invalida la credencial usada en el mismo acto en que emite la nueva. Si la respuesta no llega al lector (un corte de red en ese instante, o el contenedor muerto antes de escribirla), la nueva se pierde y la vieja ya no sirve: en el intento siguiente el nodo la rechaza (y, si es una reusada, revoca las dos), y el lector se detiene y avisa. El operador emite entonces una credencial de renovación nueva para `servicio:buzon-cargas` desde la administración del nodo, la escribe dentro de la máquina en `estado/renovacion` (600, dueño root, sin pasar por la consola), y reanuda con `docker compose exec buzon-cargas python -m buzon reanudar`.

**Medido.** `deploy/buzon-cargas/tests/`, en CI y dentro de la imagen, como root y como `nobody`, contra un Graph simulado y un nodo simulado HTTP en 127.0.0.1: cada compuerta con su control negativo (`AuthAs` forjado, `Authentication-Results` duplicada o de otro receptor, casilla fuera de `To`/`Cc`, 200 sin `estado`, redirección no seguida por el nodo ni por Graph, nombre local distinto del central, DTD en una parte XML, `From` múltiple, `Reply-To` distinto que se ignora, `Auto-Submitted`, DMARC en rojo, interno deshabilitado, remitente no declarado en silencio, un `.xlsx` que es otra cosa, macros, `embeddings`, `externalLink`, bomba con tamaño declarado falso, lote con un adjunto malo, correo repetido, archivo repetido, 409 con reintento del mismo acto, 404 que detiene, `move` que falla sin respuesta repetida). El aislamiento del subproceso se mide con su control positivo: el mismo programa lee el archivo 600 sin bajar de usuario y no lo lee con el aislamiento. **Sin medir:** la integración con el nodo real a través de Caddy (necesita P1); las pruebas no corren contra la casilla real; y que Graph conserve `Auto-Submitted` y `X-Auto-Response-Suppress` al enviar un MIME por `sendMail` (la documentación dice que acepta el MIME tal cual; no se ha leído un envío real).

### La escritura de servicio por canal y el bloque `mail:` del slot (carga por correo, P1 + P3 · CAP-241, PR #102)

**Qué exige al operador:** nada para seguir como estaba: sin `mail:` en ningún slot y sin identidades en escritura, el nodo es el de antes. **`servicio` pasa a ser un id de slot reservado** (es la ruta del canal, `/cargar/servicio`): una instancia con un slot llamado así no arranca hasta renombrarlo. Para abrir un tipo al correo, declarar `mail: true` en su slot y una identidad en escritura con su `cargar:<slot>`.

- **Una identidad de servicio puede ser de `escritura`.** Es un canal de carga: solo declara superficies `cargar:<slot>` (ni PIs, ni claims, ni otra superficie), y una de `lectura` no puede declarar ninguna `cargar:`. El modo de una identidad no cambia después del alta. Sus tokens vencen a lo más en 24 h, y el store lo hace cumplir; la identidad sigue con su tope de 90 días. La Administración › Identidades de servicio ofrece el modo al declarar.
- **Lista blanca en el despacho.** Un token de escritura pasa solo por `POST /cargar/servicio` y `POST /servicio/renovar`. Cualquier otra ruta, GET o POST, da 403 en el router, antes de llegar a un handler, y queda en el registro de accesos (`fuera-del-canal`).
- **Renovación con credencial rotada.** Emitir un token de escritura entrega también una credencial de renovación `vgs_<instancia>_r<id>_<secreto>`, que el borde desvía con su matcher de hoy, sin tocar el Caddyfile. Solo vale en `POST /servicio/renovar`, que devuelve un token nuevo de ≤ 24 h y una credencial nueva, e invalida la usada. Revocar un token desde la Administración revoca su cadena entera: las credenciales de renovación y los tokens que salieron de rotarlas. Repetir una credencial ya usada revoca los tokens y credenciales vivos de su cadena y avisa al operador por el flujo `cargas-operador`. La renovación da 409 en standby y queda en el registro de accesos (`renovacion-servicio`). Tabla nueva `service_renewal`, aditiva.
- **`POST /cargar/servicio`.** Cuerpo multipart con los adjuntos en el campo `file`; cabeceras obligatorias `X-Vergis-A-Nombre-De` (una dirección, en minúsculas) y `X-Vergis-Acto` (JSON con `message_id`, `de`, `authentication_results` y `authas`). **Carga por correo quien puede cargar ese tipo por pantalla**, sin lista aparte: la regla es una sola función (`tiposQuePuedeCargar`) que usan `/cargar` y esta ruta (admin, steward de todos los dominios o responsable del dominio por correo o por grupo); el permiso de uso de un PI no cuenta. Enruta por nombre igual que la pantalla, sobre esos tipos. Cada archivo pasa tres compuertas: el tipo tiene `mail: true`, el token tiene `cargar:<tipo>` y la persona puede cargarlo por pantalla; a la persona le llega un solo motivo, y cuál compuerta falló queda en la auditoría. Si la persona no puede cargar por pantalla ningún tipo abierto al correo del canal, responde 403 `remitente-no-declarado`. Si un archivo no enruta o no está autorizado, no se carga ninguno. El mismo acto responde «ya procesado» con lo que dejó, solo a la persona que lo mandó; un acto que quedó a medias (el almacenamiento cayó entre dos adjuntos) se completa con los que faltan. **Un archivo ya aceptado en su tipo no se vuelve a cargar por correo** («ya estaba»): para volver a cargarlo hay que revertir esa carga desde la pantalla `/cargar`. Si el registro de cargas no responde, la ruta da 503 `registro-no-disponible` y no carga nada; si falla el almacenamiento o el pedido de la corrida, 503 `almacenamiento-no-disponible`, y el reintento del mismo correo lo completa. Una carga por correo pide su corrida una sola vez: la fila nace sin disparo y se marca al pedirla, así que reintentar un correo ya cargado no corre de nuevo. La carga entra con `origen = 'correo'`, a nombre de la persona. Responde siempre JSON: `estado`, `archivos` y `mensaje` (el texto para la persona), `remitente_declarado` para que el canal sepa a quién no contestar, y `motivo: remitente-no-declarado` en ese 403. Un cuerpo de más de 60 MB da 413.
- **`intake_upload.acto_ref`** (columna aditiva, `ensureColumns`) guarda el Message-ID del acto, con índice único parcial `(acto_ref, filename)`. El evento `intake` del audit lo lleva, y la reconstrucción desde el audit lo conserva.
- **El bloque `mail: true` del slot** abre ese tipo al correo, y nada más: no declara quién. Es estricto: `false`, un mapa (también `senders:`), un texto o un número tumban el parseo, y también `mail: true` en un tipo sin `domain` (nadie sabría quién lo carga) o sin `accept` (por correo no hay forma de elegir el tipo); para cerrar el tipo se omite la clave. `servicio` pasa a ser un id de slot reservado.

**Pruebas.** `tests/carga-correo-p13.test.ts`, cada caso con su control: token de lectura en POST, token de escritura contra la gestión, notas, Miranda, la consola y un PI, credencial usada como token y token usado como credencial, slot sin `mail:`, slot fuera del canal, persona que no carga nada por pantalla, lector de un PI sin dominio, responsable de otro dominio, admin igual que en pantalla, `senders` rechazado por el parser, lote con un archivo no autorizado, nombre que no enruta, cabeceras faltantes, repetidas o con CRLF, acto repetido, contenido repetido, standby, token de más de 24 h, credencial reusada, credencial adulterada y renovación que cruza anillos. **Sin medir:** el banco del borde (`deploy/rollout/bench/servicio/banco.mjs`) suma los casos de escritura, pero no se corrió en esta entrega.

## 0.55.2 — 2026-12-22

`vergis-ops smoke` por el borde deja de morir con `spawn E2BIG` cuando los specs del espejo pasan de 128 KB. El código del Producto no cambia: cambia el plugin `vergis`.

**Qué exige al operador, en una mirada:**

1. **Nada que configurar.** Sin migración ni cambio de esquema, sin variable de entorno nueva. Volver a 0.55.1 no exige restaurar nada.
2. **El plugin `vergis` de esta versión** (`v0.55.2` en el marketplace). La imagen es la misma que la de 0.55.1 en código; cambia solo su etiqueta.
3. **La herramienta de anillos** es la de 0.55.2 (`vergis-ops exec rollout tool 0.55.2`), como siempre; no cambió desde 0.54.0.

**Sin corroborar contra una instancia.**

### La configuración de la sonda viaja en el programa, no en el entorno (#95, PR #96)

- **`smoke` por el borde corre con cualquier tamaño de espejo.** Por el borde, la configuración de la sonda lleva los specs del espejo, de los que `smoke` deriva las vistas. Viajaba en una variable de entorno (`VO_CFG`), y Linux admite 128 KB por variable: una instalación con 471 KB de specs veía `spawn E2BIG` y `NO CORRÍ`. Ahora va en el texto del programa de la sonda, que en los dos transportes ya viaja por stdin. La configuración de la sonda ya no viaja por el entorno: por él siguen solo la URL del borde, la ruta o el valor del token y, en `health`, `VO_ARGS`.
- **`--anillo` también deja de pasar `VO_CFG`** por `docker exec -e`. Los verbos que usan la sonda (`smoke`, `marks`, `leer`, `contract`) leen la misma constante.

**Medido.** `tests/plugin-instrumentos.test.ts`: un espejo con un spec de 1,6 MB da `0` por el borde. Doce configuraciones hostiles por los dos transportes vuelven idénticas y no ejecutan nada; el script del anillo no lleva `-e VO_CFG` ni el token. **Control negativo:** con la `lib` de 0.55.1 caen exactamente la del borde (`spawn E2BIG`) y la del anillo (`-e VO_CFG`). Revisado por un juez de otro modelo. Queda abierto, ajeno a este cambio: `marks ruta` sale con `2` por un defecto anterior a este cambio (#97).

## 0.55.1 — 2026-12-22

El poller con que se mide un corte deja de presentar como medición de ahora lo que no midió. El código del Producto no cambia: cambian el plugin `vergis` y un guion del laboratorio.

**Qué exige al operador, en una mirada:**

1. **Nada que configurar.** Sin migración ni cambio de esquema, sin variable de entorno nueva. Volver a 0.55.0 no exige restaurar nada.
2. **El plugin `vergis` cambia dos salidas del poller.** `vergis-ops poller count` y `poller stop` salen con `2` ante un poller ya detenido, y con `5` (`NO PUDE MEDIR`) cuando el poller no vive o el host no contesta si vive. Un operador que lea el exit de esos verbos tiene que esperar esos dos.
3. **La herramienta de anillos** es la de 0.55.1 (`vergis-ops exec rollout tool 0.55.1`), como siempre; no cambió desde 0.54.0.

**Sin corroborar contra una instancia** ni en el banco con BusyBox real (#91).

### El poller no presenta como medición de ahora lo que no midió (#86, PR #87)

- **Un registro ya detenido no se recuenta.** `vergis-ops poller count` y `poller stop` sobre un poller que ya se detuvo salen con `2`, dicen de qué tramo es ese registro (arranque y detención) y no repiten su cuenta. Antes releían el log de ese tramo y lo presentaban con `MEDÍ` y una fila del corte fechada hoy.
- **Un poller muerto no da medición.** `count` y `stop` preguntan al host si el proceso del poller vive, con tres respuestas: vive, no vive y no pude preguntar. Si no vive, la cuenta sale como el tramo que alcanzó a muestrear, la fila del corte sale igual pero marcada (`poller NO VIVO al cerrar … tramo sin medir desde su última muestra`) y el veredicto es `NO PUDE MEDIR` (`5`), nunca `MEDÍ`. Si el host no contesta la pregunta, también es `5`, y la fila dice `vida del poller SIN VERIFICAR`: no afirma que esté muerto ni que esté vivo.

**Medido.** `tests/plugin-poller.test.ts`: registro detenido → `2` en `count` y en `stop`, con las dos fechas y sin cuenta ni fila; proceso muerto → `5`, fila marcada y sin `MEDÍ`; pregunta de vida fallida con el proceso vivo → `5`, «SIN VERIFICAR» y nunca «NO VIVO» (escrita por el juez). **Control negativo:** con `poller.mjs` de 0.55.0 caen los dos casos del registro detenido y del proceso muerto, y pasan los otros 22. Revisado por un juez de otro modelo. Mejoras que quedan abiertas: #88 a #93.

### Laboratorio: `fab:sp-login` (PR #73)

`npm run fab:sp-login` repite contra el terreno Fabric propio el inicio de sesión de producción, con principal de servicio, secreto y TLS estricto, y no pisa `fab:proof`. El control negativo (secreto alterado) solo da verde con el rechazo de la credencial, y la cancelación solo con la cancelación pedida: cualquier otro error es «no se midió». Fuera de la imagen y de CI. Revisado por un juez de otro modelo.

## 0.55.0 — 2026-12-21

En el PDF, una tabla ancha sale con todas sus columnas en una fila siempre que quepa con letra de 7 px o más; y cuando hay que partirla, cada bloque repite la columna que identifica la fila, que ahora se puede declarar en la spec.

**Qué exige al operador, en una mirada:**

1. **Nada que configurar.** Sin migración ni cambio de esquema, sin variable de entorno nueva. Volver a 0.54.3 no exige restaurar nada.
2. **Cambia la forma de algunas tablas en el PDF.** Una tabla que en 0.54.3 salía partida en bloques puede salir ahora entera, con letra de 8 o 7 px (6 o 5,25 pt). Una tabla que sigue partida puede traer menos bloques, con letra más chica, y repetir otra columna: si la primera columna trae un solo valor, se repite la primera que distingue filas. La pantalla y el CSV no cambian.
3. **Clave nueva del lenguaje, opcional:** `table.columns[].rowHeader: true` marca las columnas que identifican la fila. Una spec que no la usa sigue siendo válida.
4. **La herramienta de anillos** es la de 0.55.0 (`vergis-ops exec rollout tool 0.55.0`), como siempre; no cambió desde 0.54.0.
5. **Plugins:** sin cambios propios.

**Sin corroborar contra una instancia:** se midió con el motor del sidecar (WeasyPrint 63.1) y solo sus familias de fuentes (DejaVu y Liberation), pero **fuera del contenedor**; y sobre una tabla sintética con la forma de la que motivó el pedido, no sobre esa tabla. La legibilidad a 7 px se juzgó en pantalla y por la altura de la letra, no sobre una hoja impresa.

### La tabla ancha, en una fila; y partida, con la columna que identifica la fila (#84)

Pedido de un cliente: una tabla de 21 columnas salía en el PDF con 18 arriba y un bloque final de 3, y lo que cada bloque repetía era una primera columna con un solo valor.

- **Dos escalones más antes de partir.** A los tres de 0.54.0 (13, 10 y 9 px) se suman **ajustada** (8 px) y **límite** (7 px = 5,25 pt). El piso sale de la medición: con la fuente del sidecar, a 7 px la altura de x es 1,01 mm y la de un dígito 1,37 mm; a 6 px la altura de x baja a 0,87 mm, bajo los 0,9 mm que se usan como mínimo para letra chica impresa.
- **Una tabla partida usa la letra que le conviene.** Entre 9, 8 y 7 px elige, en este orden: la que deja menos bloques fuera de la hoja (un bloque se sale solo si trae una columna que sola no cabe), la que conserva más columnas de identificación, la que da menos bloques y, a igualdad, la más grande.
- **`columns[].rowHeader: true`** declara las columnas que identifican la fila; son las que cada bloque repite. Solo booleano: otro valor rechaza la spec (`table-column-rowheader-invalid`). Sin ninguna declarada valen las `groupBy: true`, como en 0.54.0.
- **Por omisión, la primera columna que distingue filas**, y ya no la primera a secas: una columna con un solo valor entre las filas que van al papel se salta.

CAP-240; el lenguaje, en [`docs/catalogo-elementos.md`](docs/catalogo-elementos.md) §4·quaterdecies.

**Medido.** Con el arnés de la caja de página (`scripts/arnes-pdf-caja.ts` + `.py`, fuera de CI; WeasyPrint 63.1 y PyMuPDF), que suma dos casos por theme y un veredicto nuevo, **OTRA FORMA**, para el caso que declara la forma que su tabla tiene que tener:

- La tabla de 21 columnas con montos de seis cifras y pie de totales: **entera**, dentro de la caja, 60 de 60 filas, letra de 5,25 pt, en `default` y `roble`.
- La misma con montos de nueve cifras: **partida en 2 bloques** a 6,75 pt, y cada bloque repite «Socio» (la primera columna trae un solo valor).
- Los 14 casos de 0.54.0 siguen dentro de la caja y completos. La tabla de 14 columnas, que salía en 2 bloques, sale entera a 6 pt; la de 30, que salía en 3 bloques a 6,75 pt, sale en 2 bloques a 5,25 pt.
- **Control negativo:** el mismo arnés contra el render de 0.54.3 da 4 casos con OTRA FORMA (los dos de 21 columnas, en los dos themes) y rc 1. Los controles del instrumento (una tabla forzada a 3.000 px, DESBORDA; una de 4 columnas, DENTRO) dieron lo esperado en las dos corridas.
- Antes de diseñar se barrió la letra de la tabla entera, de 9 a 5 px: la de montos de seis cifras cabe de verdad a 8 px sin totales y a 7 px con ellos; el estimador, conservador, elige 7 px en los dos casos.

`tests/papel-tabla.test.ts` (en CI): los cinco escalones, la tabla que no cabe a 9 px y sale entera a 8 o a 7, la elección del escalón de una tabla partida, la identificación por omisión, `rowHeader` sobre `groupBy`, la tabla de 21 columnas por el render (una sola tabla con sus 21 encabezados; partida, lo que repite cada bloque) y la validación del lenguaje.

## 0.54.3 — 2026-12-18

El PDF de una vista respeta los filtros de columna que el usuario tiene puestos en la tabla, y el conector a SQL Server sube a una versión que cierra una vulnerabilidad publicada.

**Qué exige al operador, en una mirada:**

1. **Nada que configurar.** Sin migración ni cambio de esquema, sin variable de entorno nueva. Volver a 0.54.2 no exige restaurar nada.
2. **Cambia el conector a SQL Server y las librerías con que se inicia sesión en Fabric** (tedious 20.0.0 → 20.4.4, `@azure/identity` 4.13.1 → 4.14.1, `@azure/msal-node` 7.1.2 → 7.2.4). Lo medimos en nuestro terreno Fabric con principal de servicio y TLS estricto. **Después de actualizar, compruebe que un reporte carga datos; si no conecta, vuelva a la imagen anterior.**
3. **Dos límites conocidos del PDF con filtros:** con cientos de valores marcados en un filtro de columna, el botón PDF puede responder error 431 en vez de descargar (#76); y «crear reporte» desde una vista filtrada todavía no guarda los filtros de columna, así que el reporte trae todas las filas (#81).
4. **La herramienta de anillos** es la de 0.54.3 (`vergis-ops exec rollout tool 0.54.3`), como siempre; no cambió desde 0.54.0.
5. **Plugins:** sin cambios propios.

**Sin corroborar contra una instancia:** el PDF se midió en el HTML que va al conversor, no en un PDF real convertido; el conector se midió contra el Fabric propio (F2), no contra el warehouse de una instancia.

### El PDF respeta los filtros de columna (#65, PR #74)

El estado de filtros de una tabla (facetas, rangos de número y de fecha, búsqueda global y por columna) vive en el navegador; el PDF lo arma el servidor desde la URL del botón, y traía todas las filas. El runtime reescribe el `href` del botón con `?tf=` (clave = posición de la tabla interactiva entre las `.vtable`), el servidor lo sanea (`parseTableFilters`: tope de tamaño, tipos, claves) y el papel lo aplica con `vtApply`, la misma función de pantalla, **sobre las filas que la seguridad por fila ya autorizó**: el filtro solo quita filas. El pie de totales suma lo filtrado, la tabla lleva «Tabla filtrada: N de M filas» y el archivo, `--filtrado`. Sin `tf`, el papel sale como antes.

**Medido.** `tests/pdf-filtros-columna.test.ts` (cada clase de filtro, combinados, vacío, totales, varias tablas, saneo) y `tests/pdf-filtros-cable.test.ts` (el cable entero URL → `runSpec` → Mira → papel, escrito por el juez). Revisado por un juez de otro modelo. **Sin corroborar** en un PDF real ni en un navegador real (el runtime se midió en jsdom, fuera del repositorio).

### Conector a SQL Server: tedious 20.4.4 (GHSA-2mw9-3rwf-qwcg, PR #67)

El aviso (alto, publicado el 2026-12-14) afecta a tedious `<= 20.4.0`: un servidor malicioso o suplantado puede colgar el proceso durante el inicio de sesión. Todos los accesos de producción ya usaban `encrypt: true` y `trustServerCertificate: false`, la mitigación del propio aviso. Se fija `tedious` en 20.4.4 por override, una sola copia en el árbol. **Medido** en el terreno Fabric propio con `fab:sp-login` (#73): conexión con principal de servicio y TLS estricto, `DATE`, `DATETIME2` y `DECIMAL` leídos con su valor, negativo con secreto alterado, cancelación y topes de la consola; y `fab:proof` sin fallos. Revisado por un juez de otro modelo.

### Dependencias: el lock deja de arrastrar vega 6.2.0 anidado (PR #66)

`npm ci` rechazaba el lock desde el 2026-12-18 sin que ningún commit lo cambiara (un cambio externo al repositorio); la imagen tampoco se construía. Se quitan las copias anidadas de vega del workspace; ninguna versión sube.

### Documentación: la tabla semanal con la fecha de cada día (PR #75)

Receta en [`docs/catalogo-elementos.md`](docs/catalogo-elementos.md) §4·sexies para el rótulo de columna derivado del dato (CAP-216, desde 0.40.0): «lunes 7», con el día calculado en el dataset del rótulo, que va con `shape: rows` (con `single_row`, una consulta sin filas hace fallar la vista entera).

## 0.54.2 — 2026-12-08

El mismo Producto que 0.54.1, construido desde el historial del repositorio reescrito el 2026-12-08. Ninguna línea de código cambia.

**Qué exige al operador, en una mirada:**

1. **Nada.** Sin migración ni cambio de esquema, sin variable de entorno nueva. Volver a 0.54.1 no exige restaurar nada.
2. **Por qué existe:** el historial de git se reescribió y los tags se movieron a commits nuevos (`v0.54.1` es hoy `0c078388`). Las imágenes publicadas hasta 0.54.1 declaran en `org.opencontainers.image.revision` un commit que este repositorio ya no tiene, y su `/app/CHANGELOG.md` trae texto que el historial reescrito ya no tiene. 0.54.2 es la primera imagen cuyo commit de origen existe en el repositorio y cuyo CHANGELOG es el del historial reescrito.
3. **La herramienta de anillos** es la de 0.54.2 (`vergis-ops exec rollout tool 0.54.2`), como siempre; no cambió desde 0.54.0.
4. **Plugins:** sin cambios propios.

**Sin corroborar contra una instancia:** la imagen se mide desde fuera (sus capas); ninguna instancia la corre todavía.

## 0.54.1 — 2026-12-02

El CSV que se baja desde una tabla se abre bien en un Excel con coma decimal: los números ya no salen con punto.

**Qué exige al operador, en una mirada:**

1. **Nada.** Sin migración ni cambio de esquema, sin variable de entorno nueva. Volver a 0.54.0 no exige restaurar nada.
2. **Cambia lo que bajan los usuarios:** en el CSV del navegador, las columnas `int_0` llegan redondeadas como se ven en pantalla, y los demás números con coma decimal. El CSV de delivery (`render-csv-piece`) no cambia.
3. **La herramienta de anillos** es la de 0.54.1 (`vergis-ops exec rollout tool 0.54.1`), como siempre; no cambió desde 0.54.0.
4. **Plugins:** sin cambios propios.

**Sin corroborar contra una instancia:** medido con tests en CI; el archivo no se abrió en un Excel real.

### CSV del navegador: coma decimal, y las columnas `int_0` redondeadas como en pantalla (#87, PR #88)

El CSV de la tabla usa `;` como separador porque Excel en configuración regional es-CL usa la coma como separador decimal, pero escribía los números crudos con punto (`1234567.891`). Para esa planilla el punto separa miles: la celda queda como texto o se lee como otra cifra. Se volvía visible en cuanto un PI tenía montos fraccionarios, aunque la columna se declarara `int_0` y en pantalla se viera entera.

`vtCsvNum` (pura, viaja con el runtime de tabla) escribe cada número con coma decimal y sin separador de miles; con `format: int_0` lo redondea con la misma regla que la pantalla (`Math.round`). Un string entero de driver (BIGINT) va tal cual, sin pasar por `Number`. Su salida va directo a la celda, sin la neutralización de fórmulas: un negativo con coma (`-1234,5`) no es un `Number` y recibiría el prefijo `'`. Fechas y textos, como antes.

**Medido.** `tests/table-export.test.ts` (en CI): coma decimal, redondeo `int_0` (también `-0,4` → `0`), BIGINT como string, lo no numérico sigue por `vtCsvCell`, el negativo sin prefijo y que la función viaja en el runtime. Los goldens de la tabla interactiva se recalcularon: diferenciado el runtime de `main` contra la rama, lo único distinto es `vtCsvNum` y la línea de `vtCsv` que la usa. **Sin corroborar en un Excel real.**

## 0.54.0 — 2026-12-02

El reporte se lee como parte de la plataforma: lleva la barra superior, sus **anotaciones se ven junto a lo que anotan** (también una sobre varias filas), tiene **un solo nombre**, que su autor puede cambiar, y su PDF es un documento con cabecera y pie.

**Qué exige al operador, en una mirada** (el detalle está en cada sección):

1. **Migración aditiva del store de notas, sin subir el esquema** (sigue en 2): al abrir, `impresion` suma la columna `nombre` y queda el respaldo `notas.sqlite.pre-054.bak`, una vez. **Volver a 0.53.x no exige restaurar nada**: 0.53 opera el archivo migrado (medido contra el código de `v0.53.0`); mientras tanto, un reporte renombrado se ve con su nombre de omisión y una anotación de varias filas, en su primera fila. El pre-flight de esquema de los anillos no tiene nada que comparar.
2. **Se retira `POST /<slug>/imprimir`**, anunciado desde 0.51.0: responde `404`. `POST /<slug>/reporte` es la ruta.
3. **Cambia lo que ven los usuarios:** la vista de un reporte lleva la barra de la plataforma y no la cabecera del theme; las anotaciones dejan la lista al final y pasan a marcas, globos, una franja arriba y un índice en la bandeja; el nombre de un reporte es otro en «Mis reportes» y en su detalle (ahora es el mismo). Conviene avisarlo a quien use la instancia.
4. **El PDF del reporte cambia de cabecera** (de documento, con pie «Página N de M»). Sigue sin anotaciones. El nombre del archivo descargado no cambia. El PDF del PI vivo no cambia.
5. **Sin configuración nueva.** Plugin `vergis`: sin cambios propios.

**Sin corroborar contra una instancia:** lo medido corrió en CI, en un arnés de navegador (Chromium real) y en el arnés de rollback contra el código de 0.53.0; no en una instancia viva.

### Reporte: la vista es un documento de la plataforma; la cabecera de documento va en el PDF (CAP-239, #76)

La vista de un reporte (`/reportes/<id>`) deja de anidar un documento dentro del shell de administración: es **una sola página**, armada por el render del congelado en modo reporte.

- **La barra de la plataforma** (CAP-238): la marca → el catálogo; `<código> · <nombre del PI>` → el PI vivo (el único enlace a dato de hoy, fuera del cuerpo); la vista `› Reportes › <nombre del reporte>`; el botón **«Anotaciones N»**, que abre la bandeja del reporte; el avatar (el mismo menú del catálogo); la marca de la organización.
- **La identificación del reporte**, bajo la barra: su nombre (con ✎ para el autor), el PI y la vista de origen, **la fecha del dato**, el autor y la fecha de creación, y «congelado, solo lectura». A la derecha, **PDF**, **CSV** (uno por tabla) y **Compartir** (solo el dueño).
- **Se van** la cabecera del theme, «Inicio», «Catálogo» y la bandeja del PI vivo. La **bandeja del reporte** tiene **Anotaciones** (abierta por omisión), **Controles** (búsqueda y facetas, que no consultan dato) y **Config** (apariencia).
- **El reporte se ve con el theme del PI que lo produjo**: el congelado guarda `theme` y `palette` desde esta versión. Uno anterior toma el theme que hoy resuelve su PI y, si el PI ya no existe, el default.
- **El PDF del reporte** es el reporte hecho documento: sin barra ni bandeja, con **cabecera de documento** (nombre; PI y vista; fecha del dato; autor y fecha de creación; id corto) y, en cada hoja, un **pie** con el nombre y «Página N de M». Reemplaza la línea de texto de antes. **Sin anotaciones**, como desde 0.52.0.
- `/reportes` y la vista de un reporte usan el mismo menú del avatar que el catálogo y cada PI.

**Medido.** `tests/reporte-vista.test.ts` (en CI): un solo `<html>`; la barra con sus elementos en orden y sus destinos; la identificación antes del cuerpo; sin cabecera del theme, sin «Inicio»/«Catálogo», sin Comentarios ni «Crear reporte»; tres tabs. **Control negativo:** el PDF del mismo reporte no lleva la barra y sí la cabecera de documento; con el código anterior la prueba falla (7 de 9). El theme: un congelado en `roble` se ve en `roble`; uno sin theme toma el del PI (`conThemeDelPi`). `scripts/arnes-reportes-anotar.ts` (Chromium real): la barra sigue en `top: 0` tras bajar y la identificación, que no es fija, se va. `scripts/arnes-pdf-caja.ts` (WeasyPrint 63.1, el del sidecar), con la cabecera y el pie nuevos sobre la regla de papel de 0.53.2: los 12 reportes (14, 20 y 30 columnas; 60 y 600 filas; `default` y `roble`) y los 2 PI vivos, DENTRO de la caja y con todas sus filas; el pie, exactamente dos trozos por hoja (nombre y «Página N de M»), en el margen inferior. El arnés aprende a reconocer ese pie —solo el texto que declara el `@bottom-left` del documento o «Página N de M», en la franja del margen inferior— y lo informa aparte; cualquier otro texto ahí sigue siendo DESBORDA. Controles válidos (negativo DESBORDA, positivo DENTRO).

### Reporte: las anotaciones se ven junto a lo que anotan (#75)

- **Fila:** al final de la fila, una marca con el ícono y **cuántas anotaciones** tiene (una columna de marcas que no es dato: sin encabezado, fuera del CSV y del orden). **Celda:** una esquina de color, y la marca de su fila la suma. **Total de una columna:** una esquina y la marca al final del pie. **Indicador:** su marca. **Reporte completo:** en una franja «Sobre el reporte completo» arriba del cuerpo, con las respuestas plegadas.
- **Pasar sobre la marca** muestra un adelanto; **clic** abre un **globo** anclado ahí, con el hilo completo (autor, fecha, respuestas, «Responder»; «Editar» y «Borrar» para su autor). Varias anotaciones sobre la misma fila se apilan en el mismo globo.
- **Anotar ocurre en el lugar:** clic en una fila, una celda, un total o un indicador abre el globo con el campo. «Anotar el reporte completo» está en la franja de arriba.
- **El índice** vive en la pestaña «Anotaciones» de la bandeja, **en el orden del documento**; clic en una entrada lleva a lo anotado y abre su globo. **La lista al final de la página desaparece.**
- Las marcas siguen a su fila cuando el lector ordena, filtra o agrupa en el navegador: usan la posición en el congelado.
- **Rutas nuevas:** `POST /reportes/<id>/anotaciones/<nid>/editar` · `/borrar` (JSON con CSRF): solo su autor (otro que ve el reporte, `403`; de otro reporte, `404`); una con respuestas se vacía en vez de borrarse. Eventos `reporte-anotacion-editar` y `reporte-anotacion-borrar`.
- No cambia quién ve qué: las anotaciones las ve quien ve el reporte.

**Medido.** `tests/reporte-anotaciones-lugar.test.ts` (en CI): la franja arriba del cuerpo y sin la lista de antes; el índice en orden de documento (creadas en desorden); editar y borrar con su autorización y su control negativo. Fallan 5 de 5 con el código anterior. `scripts/arnes-reportes-anotar.ts` (Chromium real), **38/38**: el globo anclado a la fila; la marca en la **última** celda de la fila anotada y en ninguna otra; el número; la marca que sigue a su fila al reordenar dos veces; la esquina de la celda y del total; la marca del indicador; el índice en orden y su clic; editar y borrar desde el globo. **Control negativo:** la misma vista con el gesto de `v0.53.0` falla 12 de 16.

### Reporte: una anotación sobre varias filas (#77)

- **Clic** elige una fila; **Shift + clic** suma el rango hasta ahí; **Ctrl/⌘ + clic** suma o quita una. **«Seleccionar filas»** pone casillas al inicio de cada fila, para pantalla táctil o sin teclado. Una barra flotante dice «N filas seleccionadas · Anotar · Quitar la selección». La selección no cruza tablas.
- **Una anotación, una marca en cada fila** («1 · 3 filas»); pasar sobre ella **ilumina todas sus filas**, aunque el orden las haya separado. El globo dice cuáles son («facturas 100474, 100511, 100622 · ver las 3»).
- **Editar y borrar son de la anotación entera.** No se quita una fila de una anotación: se borra y se vuelve a anotar.
- Se guarda **sin DDL**, como anotación de fila con la lista: `{tipo:'fila', tabla, fila, filas}` (las repetidas se colapsan, quedan ordenadas, `fila` es la primera). Una posición que no existe, filas de dos tablas o **más de 500** ⇒ `400`, sin escribir.

**Medido.** `tests/reporte-varias-filas.test.ts` (en CI): colapsar y ordenar; los cinco rechazos y el tope, con su control (500 justas pasan); el nombre «3 filas · folios …» en el índice; editar y borrar enteras. `scripts/arnes-reportes-anotar.ts`: Shift + clic sobre 3 filas y Ctrl + clic sobre una 4.ª ⇒ una anotación de 4 filas; cuatro marcas «1 · 4 filas»; el iluminado con la tabla reordenada; editar cambia el texto en las cuatro; borrar las quita de las cuatro; con casillas, una de 2 filas. **Control negativo:** con el gesto de `v0.53.0`, Shift + clic no selecciona. **Rollback:** el código de `v0.53.0` lee la anotación de varias filas en su primera fila (`scripts/arnes-notas-rollback-053.ts`).

### Reporte: un solo nombre, que el autor puede cambiar (#79, #80)

- **`nombreReporte`** reemplaza a las dos funciones de antes (`tituloDe` en la lista, `tituloReporte` en el detalle): el mismo nombre en «Mis reportes» y su búsqueda, «Compartidos conmigo», el `<h1>` y el `<title>` del detalle, la barra, y la cabecera y el pie del PDF. **Nombre de omisión:** `<PI> · <vista> · dato del <DD-MM-AAAA>`. El título de la vista se congela desde esta versión; un reporte anterior usa el id de la vista y, sin vista, el segmento no va.
- **El autor le pone o le cambia el nombre** con el ✎, desde el detalle y desde «Mis reportes»: `POST /reportes/<id>/renombrar` (formulario con CSRF), de 1 a 120 caracteres; vacío vuelve al de omisión. El contenido no cambia. Quien lo recibe compartido ve el nombre del autor y no lo cambia (`403`); un tercero, `404`. Evento `reporte-renombrar` con el nombre de antes y el de después.
- El nombre del archivo descargado no cambia (`reporte-<slug>-<fecha>-<id8>`).
- **Store de notas:** `impresion.nombre` (nula = el de omisión), por migración aditiva **sin subir `NOTAS_SCHEMA_VERSION`**; respaldo `notas.sqlite.pre-054.bak`. El comentario de la constante dice ahora la regla real: se sube cuando la versión anterior **no puede** operar el archivo migrado.

**Medido.** `tests/reporte-nombre.test.ts` (en CI): las cinco superficies iguales y la búsqueda por el nombre; **falla 4 de 4 con las dos funciones de antes**. `tests/reporte-renombrar.test.ts`: el dueño renombra y cambian las cinco; vacío vuelve al de omisión; 120 caracteres pasan y 121 ⇒ `400`; `<script>` sale escapado en las cinco; la auditoría; receptor `403`, tercero `404`, sin identidad o sin CSRF `403`, y el mismo pedido con el dueño pasa. `tests/notas-store.test.ts`: el DDL textual del esquema 2 migra sin pérdida (todo idéntico en bruto salvo la columna nueva), respaldo una vez, reabrir idempotente. **`scripts/arnes-notas-rollback-053.ts`**, con el código del tag `v0.53.0` sobre el mismo archivo: 0.53 lo crea; 0.54 lo migra, renombra y anota tres filas; 0.53 lo vuelve a abrir en escritura, lo lee y escribe (crea, anota, responde, edita, comparte); 0.54 lo abre intacto — 14/14. **Control negativo:** el mismo archivo marcado en esquema 3 ⇒ 0.53 se niega a abrirlo.

### Retiro: `POST /<slug>/imprimir`

La ruta de transición de 0.51.0 (`imprimir` → `reporte`), anunciada para esta versión, se retira: el handler ya no la atiende (`404`). `scripts/notas-smoke.ts` lo verifica, junto con las rutas nuevas.

## 0.53.3 — 2026-12-02

Dos cambios chicos en la portada y la barra: «Cargar archivos» deja el cuerpo del catálogo y vive en el menú del avatar, y la marca de la organización se puede declarar a la izquierda.

**Qué exige al operador, en una mirada:**

1. **Nada obligatorio.** Sin migración ni cambio de esquema, sin variable de entorno nueva. Volver a 0.53.2 no exige restaurar nada: esa versión no lee `organizacion.lado`, y con él declarado arranca igual, con la marca de la organización a la derecha.
2. **Opcional:** `organizacion.lado: izquierda` en el YAML de `VERGIS_BRAND` pone la marca de la organización a la izquierda de la de la plataforma. Se recarga en caliente, sin corte. Omitido, la barra es la de siempre.
3. **Cambia lo que ven los usuarios:** el catálogo ya no muestra el botón «Cargar archivos»; quien puede cargar lo encuentra en el menú del avatar, junto a «Gestión». El gestor de un dominio que no es admin ve ahora «Gestión» y «Cargar archivos» también en `/reportes`, `/novedades` y la Consola SQL. Conviene avisarlo a quien sube archivos.
4. **La herramienta de anillos** es la de 0.53.3 (`vergis-ops exec rollout tool 0.53.3`), como siempre; no cambió desde 0.53.2.
5. **Plugins:** sin cambios propios.

**Sin corroborar contra una instancia:** medido con tests en CI y controles negativos contra 0.53.2; el render con `lado: izquierda` no se miró en un navegador real.

### Catálogo: «Cargar archivos» sale del cuerpo y vive en el menú del avatar, junto a «Gestión» (#82, PR #86)

El catálogo mostraba un botón suelto «Cargar archivos» bajo la barra superior, una acción de gestión en la portada de los PI. Sale del cuerpo del catálogo: queda solo la lista de PIs. La entrada vive en el **menú del avatar**, inmediatamente después de «Gestión», para quien puede usarla —admin con algún tipo de archivo declarado, o gestor de un dominio que lo tiene, directo o por grupo—. La ruta `/cargar` y su gate no cambian.

El menú del avatar es el mismo en todas las superficies que lo pintan: el catálogo, la barra de cada PI vivo, `/reportes`, `/novedades` y la Consola SQL piden el menú a una sola función, y «Gestión» y «Cargar archivos» los decide una sola regla (`server/menu-scope.ts`), la misma de sus puertas. **Antes, en `/reportes`, `/novedades` y la consola, el gestor de un dominio que no es admin no veía ni «Gestión» ni «Cargar archivos»** (ahí el menú se calculaba solo para admin); ahora los ve, igual que en el catálogo. En `/reportes` aparece además «Consola SQL» para quien tiene su scope, que faltaba. `/admin` conserva su propio cálculo, sobre los dominios que ya resolvió para esa página; no se tocó.

**Medido.** `tests/cargar-menu-y-lado-marca-82.test.ts` (en CI): el catálogo sin el botón para admin y para gestor, aunque el llamador le pase `cargar`; la entrada inmediatamente después de «Gestión»; el permiso (admin y gestor de un dominio con tipos de archivo sí; gestor sin tipos, usuario sin dominio y sin gobierno no; el default-steward-group sí); y que `serve-rls.ts` tenga una sola llamada a `avatarMenu`, dentro de la función compartida. **Controles negativos:** con el `catalog.ts` de 0.53.2 falla el del botón; con el `ui.ts` de 0.53.2, el de la posición; con el `serve-rls.ts` de 0.53.2, el de las superficies. **Sin corroborar en una instancia.**

### Barra superior: la marca de la organización se puede declarar a la izquierda (#85, PR #86)

`VERGIS_BRAND` admite `organizacion.lado: izquierda | derecha`. Con `izquierda`, la marca de la organización va **a la izquierda de la de la plataforma**: organización, plataforma, título del PI, vista, bandeja, avatar. Omitido o `derecha` es la barra de siempre, **byte a byte la de 0.53.2** (barra y hoja de estilo). En el teléfono se sigue ocultando la marca de la organización, en los dos lados. Se recarga en caliente como el resto del archivo. Un `lado` fuera del vocabulario, o declarado en `plataforma`, tumba el arranque nombrando la clave, y en una recarga se rechaza conservando lo vigente.

```yaml
organizacion:
  nombre: Mi organización
  logo: organizacion.svg
  lado: izquierda   # izquierda | derecha (omitido ⇒ derecha)
```

**Medido.** Mismo archivo de tests (en CI): el orden con `izquierda` en la barra de un PI y en la del catálogo; `derecha`, omitido y vacío con el mismo sha256 que la barra y el `TOPBAR_CSS` de `v0.53.2` en los mismos casos; el parser y la carga del archivo rechazando `arriba`, `izq`, `Izquierda`, valores no texto y `plataforma.lado`. **Control negativo:** con el `topbar.ts` o el `brand-config.ts` de 0.53.2 fallan los de orden y vocabulario, y `izquierda` no coincide con el hash de 0.53.2. **No medido:** el render en un navegador real (el separador se dibuja con un `style` en línea, para no tocar la hoja de estilo); sin corroborar en una instancia.

## 0.53.2 — 2026-12-02

Corrige el PDF de reportes y de PIs con tablas anchas: dejan de perder filas y caben en la hoja.

**Qué exige al operador, en una mirada:**

1. **Nada obligatorio.** Sin migración ni cambio de esquema; el sidecar `vergis-pdf` no cambia. Volver a 0.53.1 no exige restaurar nada.
2. **Cambia lo que ven los usuarios en el PDF:** las tablas anchas salen con letra menor o en bloques de columnas, con una línea que lo dice, y toda tabla puede empezar en la página donde termina lo anterior. Conviene avisarlo a quien descargue PDF.
3. **La herramienta de anillos** es la de 0.53.2 (`vergis-ops exec rollout tool 0.53.2`), como siempre; no cambió desde 0.53.1.
4. **Plugins:** sin cambios propios.

**Sin corroborar contra una instancia:** medido con WeasyPrint 63.1 fuera del contenedor, sobre reproducciones sintéticas; no sobre el reporte que motivó el issue.

### PDF: las tablas anchas caben en la hoja y ninguna fila se pierde (#78, PR #83)

El PDF de un reporte (`/reportes/<id>/pdf`) y el del PI vivo (`/<slug>/pdf`) tenían dos defectos independientes con una tabla ancha y larga, medidos con WeasyPrint 63.1 (la versión del sidecar `vergis-pdf`):

1. **La tabla se salía de la hoja.** Su ancho mínimo superaba la caja de A4 apaisado con 12 mm de margen, el conversor no la achica ni la parte, y lo que pasaba del borde no se imprimía.
2. **Se perdían filas sin aviso.** El cuerpo va en un contenedor flexible (`.layout-rows`), que WeasyPrint 63.1 no parte entre páginas: la tabla se dibujaba en la página que le tocaba y el resto de sus filas no salía (8 de 60 en `default`, 9 de 60 en `roble`). La regla `break-inside: avoid` de `.table` además la empujaba a una página nueva y dejaba la anterior casi vacía.

**La regla de papel**, solo en el PDF y solo si el documento trae una tabla:

- **El cuerpo fluye en bloque** y la tabla se corta entre filas, nunca dentro de una. El encabezado se repite en cada página; el pie de totales sale una vez, al final. Los indicadores y los gráficos siguen sin cortarse.
- **El tamaño lo decide el servidor con el dato a la vista:** estima el ancho mínimo de cada tabla (la palabra más larga de cada columna, el texto entero en números y fechas, con un ancho de carácter conservador) y elige el mayor escalón en que cabe: **normal** (13 px, la tabla de siempre), **compacta** (10 px) o **mínima** (9 px). Números y fechas no se parten.
- **Si ni la mínima cabe, la tabla se parte por columnas:** bloques uno debajo del otro, cada uno con las columnas de identificación repetidas (las que el spec declara `groupBy: true`; si ninguna, la primera), su rótulo («Columnas 1–14 de 20») y su pie de totales.
- **El papel lo dice:** una línea bajo el título declara la tabla compacta o partida. Una tabla que cabe en el escalón normal conserva su marcado, pero ahora también puede cortarse entre páginas en vez de saltar entera a la siguiente.
- **El estimador cuenta el pie de totales**, que suele ser más largo que cualquier sumando.

**Medido.** `scripts/arnes-pdf-caja.ts` + `scripts/arnes-pdf-caja.py` (fuera de CI: piden WeasyPrint 63.1 y PyMuPDF; sin ellos, «no pude medir», rc 2): convierten con el motor del sidecar y miden el PDF sin recortar a la página. Reportes de 14, 20 y 30 columnas con 60 y 600 filas, y el PI vivo de 14 columnas, en `default` y `roble`: con 0.53.1, los 14 casos fuera de la caja y los 12 de reporte con filas perdidas (8 o 9 de 60, 8 o 9 de 600); con esta versión, los 14 dentro de la caja y con todas sus filas, en bloques de columnas (2 para 14 y 20 columnas, 3 para 30). El estimador es conservador a propósito: la tabla de 14 columnas cabía entera a 9 px (medido), pero su estimación con el pie de totales pasa el ancho útil y se parte; ante la duda, el escalón siguiente. El instrumento lleva sus controles: una tabla forzada a 3.000 px tiene que dar DESBORDA y una de 4 columnas DENTRO, o la corrida no vale (rc 3). `tests/papel-tabla.test.ts` (en CI): el estimador, el escalón, la partición (las columnas propias de los bloques suman las de la tabla, sin repetirse, y cada bloque repite la identificación) y lo que emite el render. **Control negativo:** con el render de 0.53.1 el arnés vuelve a DESBORDA/INCOMPLETO; una tabla angosta sale con su sección byte a byte igual que en 0.53.1. Los dos goldens de papel (`table-grupos-colapsados`, `table-jerarquia-declarada`) cambian solo por la hoja nueva: quitándola del HTML, el hash es el de antes.

**Sin corroborar contra el reporte que motivó el issue:** la causa está medida sobre una reproducción sintética con la forma de esa tabla; sobre el congelado real de la instalación, **causa NO confirmada** hasta correr el arnés con él. Las fuentes del sidecar (DejaVu y Liberation) son las de la máquina donde se midió, pero no se midió dentro del contenedor. Una tabla dentro de una grilla de varias columnas (`layout: grid`) tiene menos ancho que el que estima el servidor; no se midió.

**Qué exige al operador:** nada. Sin migración ni cambio de esquema; volver a 0.53.1 no exige restaurar nada. Los PDF con tablas cambian de aspecto: las anchas salen con letra menor o en bloques de columnas, y toda tabla puede empezar en la página donde termina lo anterior en vez de saltar a una nueva. Conviene avisarlo a quien los use. Una tabla partida repite sus filas en cada bloque: con miles de filas y muchos bloques, el PDF crece en proporción (no hay tope propio; rige el de 5.000 filas).

## 0.53.1 — 2026-12-02

Corrige el pre-flight de esquema de la herramienta de anillos: negaba promociones y rollbacks compatibles en cuanto dos stores estaban en esquemas distintos.

**Qué exige al operador, en una mirada:**

1. **Nada obligatorio.** Sin migración ni cambio de esquema; el nodo es el mismo de 0.53.0. Volver a 0.53.0 no exige restaurar nada.
2. **La herramienta de anillos cambia:** `vergis-ops exec rollout tool 0.53.1` (o `botler-rollout` del tag) antes de instalar, como siempre. Con la herramienta de 0.53.0 o anterior, una instancia con gobierno en esquema 1 y notas en 2 —toda instancia que pasó por 0.51.0— no puede promover ni hacer rollback por anillos sin `--no-schema-gate`.
3. **Plugin `vergis`:** sin cambios propios.

### Rollout: el pre-flight de esquema compara cada store consigo mismo (#73, PR #74)

`schema_gate` de `deploy/rollout/botler-rollout` tomaba el menor `schemaSupported` y el mayor `fileVersion` **entre stores distintos**. Con gobierno 1/1 y notas 2/2 respondía «el candidato soporta esquema 1 y el archivo del store está en 2» y negaba, aunque cada store era compatible. Ahora cada store se compara con su propio archivo; basta uno incompatible para negar, y el mensaje lo nombra (`el store 'notas': el candidato soporta esquema 2 y el archivo está en 3`). La línea de éxito lista cada store (`gobierno 1/1 · notas 2/2 → compatible`). El gate sigue fallando cerrado: sin `/contrato` o sin stores declarados, aborta.

**Medido.** Visto en producción el 2026-12-02: un candidato con el mismo digest que el activo, negado con gobierno 1/1 y notas 2/2 en su `/contrato`. `tests/deploy-anillos.test.ts` (en CI), con el `docker` falso que ahora modela varios stores: dos stores compatibles en esquemas distintos promueven; uno incompatible niega, lo nombra y no toca el borde ni el plano de control. **Control negativo:** los dos tests fallan con el `botler-rollout` de 0.53.0.

**Qué exige al operador:** la herramienta de 0.53.1. Nada más.

## 0.53.0 — 2026-12-01

Todo PI vivo y el catálogo llevan la misma **barra superior fija**, y la **bandeja** se ordena en cuatro tabs por intención: Controles, Vista, Comentarios y Config.

**Qué exige al operador, en una mirada** (el detalle está en su sección):

1. **Nada obligatorio.** Sin migración y sin cambio de esquema en ningún store: volver a 0.52.x no exige restaurar nada.
2. **Configuración nueva, opcional: `VERGIS_BRAND`**, un YAML con las marcas de la plataforma y de la organización (montar el archivo y sus logos). Sin ella, la plataforma cae a `VERGIS_INDEX_TITLE` / `VERGIS_INDEX_LOGO` y no hay marca de organización. **Si se declara, un archivo mal formado tumba el arranque**; en una recarga en caliente se rechaza y queda lo vigente.
3. **Cambia lo que ven los usuarios:** la barra reemplaza la cabecera del theme; «Inicio» y «Catálogo» salen de la cabecera de navegación (los reemplazan el título del PI y la marca de la plataforma); la uña del borde derecho pasa a ser el botón «Bandeja»; «Crear reporte», PDF y CSV pasan al tab Vista, bajo «Sacar una copia», y el hilo del PI a su propio tab Comentarios. Conviene avisarlo a quien use la instancia. **El papel, el PDF y el reporte congelado no cambian.**
4. **Ruta nueva:** `/?catalogo` sirve el catálogo aunque la identidad vea un solo PI. `/` sigue llevando a ese PI.
5. **Plugin `vergis`:** sin cambios propios. El `vergis-ops.json` tiene la misma forma que en 0.51.0.
6. **La ruta de transición `POST /<slug>/imprimir` sigue respondiendo igual que `/reporte` durante 0.53.x.** 0.52.0 corrió su retiro a 0.53.0, y esta versión no la retira: el retiro pasa a 0.54.0. Un cliente que todavía la use no pierde nada con esta versión.

**Sin corroborar contra una instancia:** la barra y la bandeja se midieron con pruebas en CI y con un arnés en Chromium real en los dos themes, no en una instancia viva.

### Plataforma: barra superior fija y bandeja ordenada por intención (CAP-238, PR #72)

Todo PI vivo y el catálogo se identifican y se navegan igual: una **barra superior fija**, la misma en los dos themes, y una **bandeja con cuatro tabs por intención**. El theme pone colores y tipografía; la estructura es del Producto.

- **La barra** (`position: sticky`, arriba de todo, también en el catálogo) trae, en este orden: la **marca de la plataforma** (clic → el catálogo), el **título del PI** como `<código> · <nombre>` (clic → su vista de entrada, sin drill ni parámetros), la **vista actual** (`› <vista>`, solo indica), el botón **Bandeja**, el **avatar** (el mismo menú del catálogo, con la identidad con que se está mostrando el dato) y la **marca de la organización** (clic → el destino que declare la instancia; **sin destino, el logo no enlaza**). Reemplaza la cabecera del theme: el logo fijo de `roble` y el título enlazado de `default` salen. De la cabecera de navegación se retiran «Inicio» y «Catálogo» (los reemplazan el título y la marca); quedan «← Volver» y la ruta del drill. La uña fija del borde derecho pasa a ser el botón de la barra. La banda de contexto, que también es fija, queda apilada **debajo** de la barra al bajar.
- **En papel, en el PDF y en el reporte congelado no hay barra**: son documentos, no navegación, y su cabecera es la de siempre. **El papel sale byte a byte igual que en 0.52.0.**
- **Teléfono:** se ocultan, en este orden, la vista actual, el nombre de la plataforma (queda su logo) y la marca de la organización. El título, la bandeja y el avatar no se ocultan.
- **`/?catalogo`** sirve el catálogo aunque la identidad vea un solo PI (`/` sigue resolviéndose a ese PI): es el destino de la marca de la plataforma, y la entrada «Catálogo de PIs» del avatar apunta ahí.
- **La bandeja:** **Controles** (solo filtrar: filtros, facetas, buscar, agrupar, el selector de tabla) · **Vista** (las vistas guardadas y, abajo, **«Sacar una copia»**: «Crear reporte», «PDF» y «CSV» juntos, cada uno con la línea que lo distingue: el reporte queda congelado en Vergis y se anota; PDF y CSV son una descarga del momento) · **Comentarios** (el hilo del PI, con el número de comentarios en la pestaña; se lee al abrir el tab) · **Config** (apariencia y color de magnitud). Abre en Controles si hay qué filtrar; si no, en Vista. Con varias tablas, el CSV dice «CSV de <tabla>» y sigue al selector de Controles. «Imprimir» queda solo donde no hay PDF del servidor. Sin identidad o sin almacén de notas no hay tab Comentarios ni «Crear reporte».
- **Configuración nueva, opcional: `VERGIS_BRAND`**, un YAML con `plataforma: { nombre, logo }` y `organizacion: { nombre, logo, url }` (logos relativos a la carpeta del archivo; svg, png, jpg o webp, embebidos en la página). **Se recarga en caliente** (entra en `RELOADABLE_SLICES` y en el watch de instancia): declarar después la URL de la organización entra sin reiniciar. Sin `VERGIS_BRAND`, la plataforma cae al título y al logo del catálogo de siempre (`VERGIS_INDEX_TITLE` / `VERGIS_INDEX_LOGO`) y no hay marca de organización. Un archivo declarado sin `plataforma:` ni `organizacion:`, una marca sin `nombre` o un `url` que no sea `http(s)://` ni una ruta del nodo tumban el arranque (y en una recarga se rechazan conservando lo vigente); un logo ilegible no: la marca cae a su nombre y queda el aviso en el log.

**Medido.** `tests/barra-bandeja.test.ts` (en CI): la barra en dashboard, solo tabla, varias vistas y drill profundo, en los dos themes, con sus cinco elementos en orden; los destinos de cada clic; la organización sin URL sin `href` y con URL con ese `href`; el avatar; los cuatro tabs en orden con el contador; «Crear reporte», PDF y CSV en Vista y ninguno en Controles; sin notas, ni tab ni reporte; el router sirviendo el catálogo en `/?catalogo` con un solo PI; el catálogo con la misma barra. **Control negativo:** en papel y sin barra pedida (congelado, vistas previas) la barra no existe y la cabecera del theme es la de siempre. `tests/brand-config.test.ts`: el parser, los logos, el respaldo, y la recarga en caliente (declarar la URL cambia el `href` del siguiente render; un archivo roto lanza). Los goldens de tabla se recalcularon después de diferenciar el HTML contra `main`: lo único distinto es la bandeja; **los de papel no cambiaron**. `scripts/arnes-barra-bandeja.ts` (fuera de CI: usa el Playwright que se le indique), Chromium real en los dos themes, 26/26: la barra sigue en `top: 0` tras bajar 2 000 px, la banda de contexto queda visible justo debajo de ella, los cinco elementos en orden a 1 280 px, a 390 px título, bandeja y avatar visibles sin scroll horizontal, la bandeja que abre desde la barra, el CSV que nombra y descarga la tabla elegida en Controles, y el hilo que se lee al abrir su tab. **Control negativo:** con la barra sin `sticky`, la medida de la barra cae (`top=-2000`); con la banda pegada en `top: 0`, la barra la tapa y su medida cae. **Sin corroborar en una instancia.**

**Qué exige al operador:** nada obligatorio. Sin migración ni cambio de esquema; volver a 0.52.x no exige restaurar nada. Para las marcas, declarar `VERGIS_BRAND` (y montar el archivo y sus logos). Un enlace guardado a `/` sigue llevando al único PI visible, como antes.

## 0.52.0 — 2026-12-01

El reporte se **descarga en PDF y en CSV** desde su vista, los dos desde el congelado. Corrige además la cabecera de la vista del reporte, que decía «corte no disponible» aunque el congelado guarda la fecha del dato.

**Qué exige al operador, en una mirada** (el detalle está en su sección):

1. **Nada obligatorio.** Sin env nuevo, sin migración y sin cambio de esquema en ningún store: volver a 0.51.x no exige restaurar nada.
2. **El PDF del reporte usa el sidecar HTML→PDF que ya sirva al PI** (`VERGIS_PDF_SERVICE_URL`). Sin él, `/reportes/<id>/pdf` responde `404` y la vista no ofrece el botón; el CSV no lo necesita.
3. **Auditoría:** un evento nuevo, `reporte-descargar`. Puede sumarse a un filtro de log por nombre de evento.
4. **Plugin `vergis`:** sin cambios propios. El `vergis-ops.json` tiene la misma forma que en 0.51.0.
5. **La ruta de transición `POST /<slug>/imprimir` sigue respondiendo igual que `/reporte` durante 0.52.x.** 0.51.0 anunció que se retiraba en la Y siguiente. El retiro pasa a 0.53.0, y un cliente que todavía la use no pierde nada con esta versión.

**Sin corroborar contra una instancia:** la descarga se midió con pruebas en CI y con un arnés contra un servidor real y el sidecar real, no en una instancia viva.

### Plataforma: el reporte se descarga en PDF y en CSV (CAP-237, PR #71)

La vista de un reporte (`/reportes/<id>`) trae un grupo **«Descargar»** con **PDF** y **CSV**, lo mismo que exporta el PI. Los dos salen **del congelado**: descargar un reporte de ayer da lo de ayer. Doc: [capa-de-notas.md §3](docs/capa-de-notas.md).

- **`GET /reportes/<id>/pdf`**: el reporte en papel por el mismo sidecar HTML→PDF de `/<slug>/pdf`, con la cabecera «Reporte de <PI> · dato del <fecha> · creado por <dueño> el <fecha>». Sin `VERGIS_PDF_SERVICE_URL`, la ruta responde `404` y la vista no ofrece el botón, igual que en el PI. Con el sidecar caído, `503` en español, sin su URL interna.
- **`GET /reportes/<id>/csv`**: una tabla del congelado con la regla del CSV del PI (rótulos, valores crudos, BOM UTF-8). Por omisión, la primera; con varias, `?tabla=t<k>` y un enlace por tabla en la vista. Sin tablas: `404` «Este reporte no tiene tablas».
- **Autorización:** la de ver el reporte (su dueño, o quien lo tiene compartido y vigente). Quien no puede verlo recibe `404` en las dos rutas, el mismo que un id inexistente (la vista sigue respondiendo `403` al vedado). Un `HEAD` autoriza igual y devuelve las cabeceras sin convertir ni auditar. No se re-consulta el dato. **Las anotaciones no viajan** en ninguna de las dos.
- Nombre del archivo: `reporte-<slug>-<fecha del dato>-<id8>.pdf|csv` (`-t<k>` con varias tablas). Evento de auditoría nuevo `reporte-descargar`.
- **Corrección de la vista del reporte:** su cabecera decía «corte no disponible» aunque el congelado guarda la fecha del dato; ahora muestra ese corte, en la vista y en el PDF.

**Medido.** `tests/reportes-exportar.test.ts` (en CI), con el render HTML y el render CSV reales: el PDF y el CSV salen del congelado (se cambia la fuente después de crear el reporte y ninguno cambia; **control:** un reporte creado después del cambio sí trae el dato nuevo), el CSV tiene tantas filas como la tabla congelada, y la matriz de autorización en las dos rutas: dueño `200`, receptor vigente `200`, revocado `404`, tercero `404`, sin identidad `404`, id inexistente `404` con el mismo cuerpo que el vedado. **Controles negativos por mutación:** con la descarga sin `exigirAcceso` caen las dos matrices; con la vista anotada metida en el PDF caen la cabecera y «las anotaciones no viajan». `scripts/arnes-reportes-exportar.ts` (fuera de CI) corre servidor HTTP real, router real y el **sidecar real (WeasyPrint 66)** levantado desde `deploy/pdf-sidecar/app.py`, y lee el PDF con `pdftotext`: 22/22, con el mismo control del reporte posterior. **Sin corroborar en una instancia.**

**Qué exige al operador:** nada. Sin env nuevo ni migración; el PDF usa el sidecar que ya tenga montado para el PI. Un filtro de log por nombre de evento puede sumar `reporte-descargar`.

**Fuera de esta versión:** incluir las anotaciones propias en el PDF («con mis anotaciones»); queda abierto.

## 0.51.0 — 2026-11-30

Cambia la capa de comentarios: **se comenta el PI** y **se anota el reporte**, con el gesto de anotar una fila, una celda o un agregado dentro del reporte. Trae además la tabla jerárquica declarada en el spec, el orden de los grupos por un campo oculto, los filtros fijados en la cabecera y las identidades de servicio para que una máquina lea la plataforma con su propio token.

**Qué exige al operador, en una mirada** (el detalle y la verificación de cada punto están en su sección):

1. **Migración del store de notas (esquema 1 → 2)**, sola al arrancar y aditiva, con respaldo `<VERGIS_OUT>/notas.sqlite.pre-2.bak`. **Volver a 0.50.x deja de ser gratis:** exige restaurar ese respaldo y descarta lo escrito después. Se mide antes de promover, no después.
2. **Para todos, aunque no adopten nada:** una request con `Authorization: Bearer vgs_…`, o con más de una cabecera `Authorization`, recibe `401` en toda ruta, `/healthz` incluido. Un PI cuyo slug sea `reportes` o `impresiones` deja de ser alcanzable. Los eventos de auditoría `[vergis-notas]` cambian de nombre. Los comentarios por registro quedan como legado, listados en `/admin/plataforma`.
3. **Plugin `vergis`:** el `vergis-ops.json` cambia de forma (`probe_identities` con `servicio`, `contract_identity`, `public_url`, `probe_specs`). Con la forma vieja, `vergis-ops check` y los verbos que piden al nodo salen con `2`. Para medir una instancia con el plugin de esta versión hay que declarar antes sus identidades de servicio.
4. **Opcional:** identidades de servicio (`VERGIS_SERVICE_IDENTITIES` y el bloque `>>> servicio` del borde) y G3 (`VERGIS_AGENT_EMAILS`). Las tablas nuevas del store de gobierno (`service_identity`, `service_token`, `pi_pinned_filter`) son aditivas y `SCHEMA_VERSION` no sube.

**Sin corroborar contra una instancia:** el gesto de anotar y la migración de notas se midieron con pruebas, arnés de navegador y smoke sobre un servidor real, no en una instancia viva.

### Plataforma: los reportes se anotan, los PI se comentan (CAP-236, PR #69)

«Impresión» pasa a llamarse **reporte**, y la capa tiene dos instrumentos con dos verbos que no se cruzan: **se comenta el PI** (vivo, colaborativo) y **se anota el reporte** (congelado, personal). No existe anotar un PI ni comentar un reporte, ni en la interfaz ni en la API. Doc: [capa-de-notas.md](docs/capa-de-notas.md), reescrito como «Comentarios y anotaciones».

- **La bandeja del PI vivo** tiene una sección propia con exactamente dos controles: **«Crear reporte»** (congela la vista; es el `POST /<slug>/imprimir` de antes, ahora `POST /<slug>/reporte`) y **«Comentar el PI»**, que abre el hilo del PI con el número de comentarios como insignia. En el PI vivo **no se anota**: se retiran «Anotar» de la bandeja, la materialización perezosa del reporte al anotar, la sesión de trabajo de 12 h y la deduplicación por sustrato. Dos «Crear reporte» de la misma vista son dos reportes.
- **El comentario es del PI.** Un hilo por PI, con respuestas, que lee y escribe quien puede abrir el PI; quien no puede recibe `404` al leer y al escribir. Cada comentario guarda la vista y la fecha del dato en que se escribió como contexto de lectura («escrito sobre el dato del 30-11»), no como ancla. El autor edita o borra lo suyo (`POST /<slug>/comentarios/<id>/editar` · `/borrar`). Quien lee el hilo sin identidad (un PI de política pública) ve el nombre visible de cada autor, derivado de la parte local de su correo, y nunca el correo; sin identidad no se escribe. Se retiran de la tabla el marcador por fila, el popover del hilo por registro y «Comentar el registro», y el comentario ya no re-ejecuta el dataset para autorizarse.
- **El reporte** se abre en `/reportes/<id>` («Reporte de <PI> · dato del <fecha>»), en solo lectura y sin drills, y ahí se **anota**. El gesto primero, siempre a la vista, es **«Anotar el reporte completo»**, la anotación general. Para anotar algo concreto se hace clic sobre ello y aparece **«Anotar la selección»**: una celda del cuerpo anota su **fila** (o, a elección, esa **celda**), y el total del pie de una tabla o un indicador anota ese **agregado** (`POST /reportes/<id>/anotaciones`). Una fila se identifica por su **posición en el congelado**, que no cambia porque el reporte es inmutable, también al ordenar o filtrar la tabla en pantalla: no hace falta llave de negocio, y vale para los reportes creados antes. Un objetivo que el reporte no tiene se rechaza con `400`. El panel dice sobre qué es cada anotación («sobre la fila 2 · 762») y las filas anotadas quedan marcadas. Compartir, revocar y borrar no cambian, bajo `/reportes/<id>/…`. El menú del avatar dice «Mis reportes».
- **`data.<ds>.anchor` queda sin efecto.** El esquema lo sigue aceptando y validando (ningún spec cambia de veredicto) y la carga del spec emite un aviso de campo obsoleto, una vez por spec cargado.
- **Rutas.** `POST /<slug>/imprimir` responde lo mismo que `/reporte` durante 0.51.x y se retira en la Y siguiente. `POST /<slug>/notas` responde `410 Gone`: «En el PI se comenta; se anota en un reporte». `/impresiones`, `/impresiones/<id>` y sus subrutas responden `301` a su par bajo `/reportes` (`/impresiones/<id>/notas` → `/reportes/<id>/anotaciones`). `reportes` se suma a los segmentos reservados del nodo (`impresiones` sigue reservado por la redirección); el descubrimiento avisa si un PI usa uno como slug. En la configuración del render, `impresionesUrl` e `imprimirUrl` pasan a `reportesUrl` y `crearReporteUrl`, y `notasUrl` desaparece.
- **Retirados del catálogo:** `CAP-79` (comentario por registro) y `CAP-84` (su gate contra el dato), reemplazados por `CAP-236`. `CAP-17` (`anchor`) queda como obsoleto.

**Medido.** `tests/notas-store.test.ts` migra un `notas.sqlite` escrito con el DDL textual del esquema 1, con varios reportes, anotaciones (una de ellas respuesta de otra), un comentario por registro y ninguna compartición, más un caso con una compartición: todo reporte y anotación sigue legible, cada fila de `impresion`, `comparticion`, `entrega`, `nota_llave` y las columnas previas de `nota` quedan idénticas en bruto, el comentario por registro queda `legado = 1` fuera de todo hilo, existe el respaldo `.pre-2.bak` y reabrir es idempotente (control negativo: sin la marca de legado, dos casos caen). `tests/notas-handler.test.ts` mide las rutas (crear reporte, `/imprimir`, anotar dentro del reporte, comentar y leer el hilo, `410`, `301`, editar y borrar lo propio) y la autorización del hilo: `404` al leer y al escribir para quien no abre el PI, con el **control negativo** del mismo pedido con una identidad que sí lo abre (`200`). `tests/notas-superficie.test.ts` mide el render: la bandeja trae exactamente «Crear reporte» y «Comentar el PI», y un spec **con** `anchor` sirve la misma tabla y la misma bandeja que el mismo spec sin él (control negativo: con `anchor` emitido otra vez por la composición, dos casos caen). `tests/notas-legado-operador.test.ts` mide lo que ve el operador: `/admin/plataforma` lista cada comentario legado con su entidad, llave, campo, autor y texto escapado (control negativo: sin legado, la sección no existe), y el descubrimiento avisa por log cuando un PI usa como slug `reportes` o `impresiones` (control: `reporte`, en singular, no recibe el aviso). El objetivo de una anotación se mide en `tests/notas-handler.test.ts` (fila, celda, total e indicador se guardan normalizados y se leen con su nombre; ocho objetivos que el reporte no tiene dan `400` sin escribir nada, con el control del válido; la vista lleva en cada fila su posición y el congelado guardado no cambia) y **por la interfaz** con `scripts/arnes-reportes-anotar.ts` (fuera de CI: usa el Playwright que se le indique): Chromium real contra el servidor real. Primero, «Anotar el reporte completo», a la vista sin elegir nada; después, con la tabla reordenada en pantalla, clics sobre la fila, la celda, el total y el indicador (12/12). **Control negativo:** con el script de la vista sin el gesto, caen los tres grupos que dependen de él (fila, celda y agregados) y sigue en pie la anotación del reporte completo. Dentro de CI, `tests/reporte-gesto-render.test.ts` ata el gesto al render real: cada fila sale con su posición y su tabla en la tabla interactiva y en la estática, y el total y el indicador con lo que el gesto busca (control: el mismo árbol sin indexar no pinta ninguna posición). El hilo sin identidad se mide con su control (con identidad, el mismo hilo trae el correo). `scripts/notas-smoke.ts`: servidor HTTP real y router real, 42/42. **Sin corroborar en una instancia.**

**Qué exige al operador:**

1. **Migración del store de notas** (esquema 1 → 2), sola al arrancar: aditiva, sin borrar ni reescribir nada; deja `<VERGIS_OUT>/notas.sqlite.pre-2.bak`. **Volver a 0.50.x** exige restaurar ese respaldo (una versión con el esquema 1 se niega a abrir en escritura el archivo del esquema 2), y restaurarlo descarta lo escrito después. El label `vergis.schema.stores` de la imagen dice `notas=2`.
2. **Los comentarios por registro** que hubiera quedan como **legado**: no se muestran en ningún hilo ni se borran. `/admin/plataforma` los lista («Comentarios por registro (legado)») con su entidad, llave, autor y texto, y el arranque avisa cuántos hay. Revisarlos y decidir qué hacer con cada uno.
3. **Specs con `anchor`:** reciben un aviso en el log; no hay acción obligatoria. Si una instalación acordó con sus usuarios comentar por fila, ese uso pasa a ser «crear un reporte y anotarlo».
4. **Un PI cuyo slug sea `reportes` (o `impresiones`) deja de ser alcanzable**: el nodo despacha esas rutas antes de buscar el PI. El descubrimiento lo avisa en el log nombrando el spec; para recuperarlo, cambiar su `identity.code`.
5. **Enlaces guardados** a `/impresiones…` siguen funcionando por la redirección. Ajustar el material de usuario al vocabulario nuevo: reporte, «Crear reporte», «Mis reportes», «Comentar el PI».

Sin env nuevo. Los nombres internos de las tablas (`impresion`, `comparticion`) y el setting `notas_retencion_impresiones` no cambian. **Los eventos de auditoría `[vergis-notas]` cambian de nombre** (`notas-imprimir` → `reporte-crear`, `notas-anotar` → `reporte-anotar`, `notas-comentar` → `comentario-crear`, `notas-compartir`/`-revocar`/`-borrar-impresion` → `reporte-compartir`/`-revocar`/`-borrar`; nuevos `comentario-editar` y `comentario-borrar`): un filtro de log que los busque por nombre se ajusta.

### Mira: la tabla abre como un estado de resultados — jerarquía declarada en el spec (#45)

Una tabla podía agruparse solo si el lector armaba los niveles en la bandeja, y lo que veía era una agrupación ad hoc: las columnas de nivel repetidas en cada fila y cabeceras del tipo «Nivel 2: Costo de Ventas (14)». Ahora `table.group` declara la jerarquía: `by: [campo, …]` (los niveles con que abre, en orden; con `sortBy` en esas columnas, en el orden del campo oculto), `label: <campo>` (una sola columna de rótulos: las columnas de nivel se ocultan, la cabecera de grupo muestra solo el valor sin «Campo:» ni «(n)» y la hoja muestra su rótulo con la sangría de su profundidad), `open: <n | all>` (los grupos de profundidad menor que `n` abren y el resto nace cerrado; generaliza `start`, que queda como alias) y `subtotal: head | foot` (`head`, el defecto, es la cabecera de siempre; `foot` agrega una fila de cierre bajo el detalle, y con el grupo cerrado el número vuelve a la cabecera). El lector puede cambiar o quitar niveles (la columna de rótulos no se ofrece como nivel); «Limpiar todo» vuelve a lo declarado, una vista guardada con niveles manda sobre lo declarado y el regreso del detalle (#422) restituye los niveles y los grupos abiertos que tenía. **Una vista guardada sin niveles restaura los declarados**: en una tabla con jerarquía declarada no se puede guardar una vista plana (así una vista guardada antes de que el spec declarara `by` no deshace la jerarquía). Doc: [catalogo-elementos.md §4·terdecies](docs/catalogo-elementos.md). `CAP-235`.

**Medido** con `tests/table-jerarquia-declarada.test.ts` (validación de cada llave y cada rechazo, composición, HTML servido, runtime armado, y un golden de siete documentos sin las llaves nuevas —tabla con `sortBy`, plana, con `start: collapsed`, con drill y tonos, estática, papel y un spec completo— cuyos hashes se calcularon con `main` 38c8a57 antes del cambio) La lógica que decide la conducta del runtime —qué fila lleva el número (`vtGroupRowsHtml`), con qué niveles queda una vista guardada (`vtDeclLevels`) y qué columnas nacen ocultas (`labelHiddenOf`)— es pura y se mide en vitest, en CI: tres mutaciones (los totales en la cabecera de un grupo abierto con `foot`, la vista sin niveles que deja la tabla plana, la columna de rótulos oculta) hacen caer la suite. El arnés `scripts/arnes-45-jerarquia.ts` corre además el runtime real en jsdom, fuera de CI: 26 casos, entre ellos la composición con `sortBy` (condición C-1 de #480). Control negativo: con el runtime sin la variante, 20 de los 23 casos de la jerarquía caen (los tres que quedan miden el HTML servido) y siguen en pie los de la tabla sin la opción.

**Qué exige:** nada. Es opt-in por tabla: sin `by`, `label`, `open` ni `subtotal`, el documento es el mismo byte a byte, y no hay env nuevo ni migración. **Fuera de esta versión:** el drill desde una fila de grupo (sigue saliendo de la hoja), la jerarquía en papel, PDF, CSV y Excel (se imprimen y exportan planos), y las filas calculadas que no son suma. Las vistas guardadas siguen sin guardar qué grupos estaban abiertos. **Un documento con una tabla con jerarquía declarada** lleva un solo runtime para todas sus tablas, que también lee `start: collapsed` (#451); una tabla sin `group` de ese documento conserva su conducta, «Colapsar todo» incluido.

### Mira: los grupos de una tabla se ordenan por un campo que no se muestra (#480)

Al agrupar, los grupos iban siempre en el orden natural de su etiqueta, así que un informe cuyo orden no es el alfabético —un estado de resultados: Ingresos, Costo de Ventas, Margen Bruto, Gastos— solo lo conservaba anteponiendo un número al rótulo. La columna que agrupa puede declarar ahora el campo de orden de sus grupos, que no se muestra: `{ field: nivel1, groupBy: true, sortBy: nivel1_orden }`. Cada nivel de una agrupación multinivel se ordena por el suyo, venga la agrupación de la bandeja, de una vista guardada o del regreso del detalle; el orden es numérico si todos los valores son números. Sin `sortBy`, la tabla y su runtime son los de siempre, byte a byte. Medido con `tests/table-grupos-orden.test.ts` y con el arnés `scripts/arnes-480-orden-grupos.ts` en un DOM real (control negativo: con el runtime de siempre caen los cinco casos con `sortBy` y siguen en pie los de la tabla sin la opción). `CAP-230`.

**Qué exige:** nada. Es opt-in por columna: ningún spec cambia, no hay env nuevo ni migración. **Para usarlo**, el dataset de la tabla trae el campo de orden y la columna que agrupa lo nombra en `sortBy`; con eso el número del rótulo sobra. El orden se aplica al pintar el árbol, sea cual sea el origen de los niveles; su composición con la agrupación declarada por el spec (#45, antes #473) la mide el arnés de #45.

### Plataforma: identidades de servicio — una máquina lee la plataforma con su propio token, sin suplantar a nadie (CAP-231)

Hasta acá, un agente que medía una instancia entraba por detrás del borde y escribía a mano `X-Forwarded-Email` con el correo de otro: el nodo confía en esa cabecera porque supone que el proxy está delante. Ahora una máquina tiene una identidad propia, `servicio:<nombre>`, que declara un admin en **Administración → Identidades de servicio** (`/admin/servicio`): sus PI (o `*`), sus superficies (`healthz`, `novedades`, `contrato`, `estatico:<prefijo>`), sus claims de RLS **declarados** (sin claims, cero filas en todo dato gobernado) y su vencimiento (≤ 90 días). Se le emiten tokens `vgs_<instancia>_<id>_<secreto>`: el secreto se muestra una vez y el store guarda su hash; un token se revoca por su id.

El token llega por el **borde público**. Caddy desvía `^Bearer\s+vgs_` al conmutador sin pasar por el SSO y borra toda `X-Forwarded-*` y `X-Gate-Token`. El nodo lo verifica **antes de toda ruta**, `/healthz` incluido: inválido, vencido o revocado da **401**, nunca la caída a las cabeceras. Una request con **más de una** cabecera `Authorization` da **401** en toda ruta, calce o no alguna con el patrón: el matcher del borde desvía si calza **cualquiera** de los valores y Node se queda con el primero, así que `Basic …` + `Bearer vgs_…` entraría sin SSO al camino de cabeceras; el nodo lee todos los valores (`rawHeaders`) para decidir. Esto importa porque `/healthz`, `/novedades`, el estático y el Datadoc no resuelven identidad: su autorización es «el proxy está delante», y el desvío lo saca de delante. Con un token válido: solo lectura (403 a todo lo que no sea GET/HEAD, antes del handler), nunca gestión (`/admin`, `/cargar`, config por PI, Miranda, Consola, notas: 403), alcance por PI y por superficie (403), y un token válido es la otra vía del gate A10. Cada request queda en `servicio-accesos.<anillo>.log` bajo `VERGIS_OUT`, encadenado y uno por anillo, con identidad, token, tarea, ruta, status, bytes, ms e IP del cliente; el secreto no entra nunca. Doc: [gobierno-permisos.md §5·bis](docs/gobierno-permisos.md). Diseño: `work/022-acceso-de-agentes` (PR #479).

**Medido** con `tests/servicio-banco.test.ts` (el router de producción en un servidor HTTP real: P1–P3, C2–C7, C9–C13, el gate A10 con y sin secreto, la capacidad apagada; C12 son dos cabeceras `Authorization` en los dos órdenes, con token válido o no, en seis rutas, con y sin secreto; controles negativos: sin la verificación del despacho, 20 de sus 26 casos se ponen rojos, y sin el rechazo de la cabecera duplicada, los dos de C12) y con `deploy/rollout/bench/servicio/banco.mjs`, que levanta **Caddy 2.10.2 y oauth2-proxy 7.12.0 reales** con el bloque de la referencia leído tal cual (C1, C2, C3, C4, C8, C9, C11, C12, C13, P1–P3 y la IP del cliente) y tres controles negativos que el banco ve: sin el borrado de cabeceras (C2 y C13 rojos), sin el desvío (todo rojo) y sin `trusted_proxies` (la IP rojo). **Sin corroborar en una instancia.**

### Plugin `vergis`: las sondas entran con una identidad de servicio, por el borde (CAP-233)

`smoke`, `marks ruta` y `contract` dejan de pedir al nodo por detrás del borde firmando como otro: entran con una **identidad de servicio** (CAP-231). Por omisión van **por el borde público** (`public_url`) desde la máquina que mide, sin el principal de operador; con `--anillo <contenedor>` entran a ese anillo, que es lo que hace falta para el anillo en espera antes de un `promote`. Verbo nuevo **`vergis-ops leer <ruta>`**: una ruta con la identidad de la corrida (0 sirvió · 1 hallazgo · 5 no pude entrar o 401 · 6 fuera de alcance, 403). Un 401 y un 403 se reportan como lo que son, no como un PI roto. **Medido** con las pruebas del plugin contra un nodo falso que resuelve la identidad por el Bearer, incluido que el token no aparece en la línea de comandos de ningún proceso mientras la sonda pide (con su control), y G1: ningún archivo del plugin nombra la cabecera del proxy (con su control). **No medido:** el banco V10 de Docker (`deploy/rollout/bench/scripts/plugin-e2e.sh`) todavía declara la forma vieja y no corrió con este plugin.

**Qué exige al operador** (rompe la declaración: `vergis-ops check` sale 2 con la forma vieja), en su `vergis-ops.json`:

1. **`probe_identities`**: cada entrada pasa de `{ id, email, groups }` a `{ id, servicio: "servicio:<nombre>", item: "<ítem de la bóveda>", token_env?: "<VARIABLE>" }`. Cada `servicio:<nombre>` lo declara un admin de la instancia en `/admin/servicio` con los PIs, los claims de RLS que la identidad vieja probaba y la superficie `healthz` (la usa `smoke`). Una por cada comprobación de `rls_checks`.
2. **`contract_identity`**: el `id` de una identidad con la superficie `contrato`. `RINGS_ADMIN_EMAIL` deja de usarlo el plugin (la herramienta de anillos del host lo sigue leyendo).
3. **`public_url`**: la URL del borde público, que ahora sí se usa.
4. **`probe_specs`** (o una familia `specs` en el espejo): de dónde `smoke` por el borde deriva las vistas.
5. **La corrida** recibe cada token en un archivo modo 600 con su ruta en `MIRA_TOKEN_FILE` (o en la `token_env` de la identidad); para `--anillo`, el token en `<host.root>/local/servicio-<nombre>.token` del host, modo 600.

**Verificar:** `vergis-ops check` sale 0, y `vergis-ops leer <slug-de-un-pi> --resumen` sale 0 por el borde. **Lo que deja de ver el operador hasta que migre:** nada en silencio: con la forma vieja todos los verbos que piden al nodo salen con 2, no con un verde.

### Plataforma: G3 — el nodo cuenta las cabeceras de agente que le llegan por el gate (CAP-232)

Con `VERGIS_AGENT_EMAILS` (direcciones de agentes que no son usuarios del IdP de la instancia), el nodo cuenta cada request que llega por el camino del proxy con una de ellas en `X-Forwarded-Email`, deja un evento `cabecera-de-agente` en el registro de accesos y publica el conteo en `/contrato.servicio.cabecerasDeAgente`. Mide lo que **llegó** al nodo, incluido un script que no pasa por ningún repositorio. No bloquea.

**Qué exige.** Nada, si la instancia no adopta la capacidad: sin `VERGIS_SERVICE_IDENTITIES` el nodo es el de 0.50.0, **salvo una cosa que cambia para todos**: una request con `Authorization: Bearer vgs_…` recibe ahora 401 en toda ruta, también en `/healthz`. Para adoptarla, en este orden:

1. **El borde.** Copiar a la instancia el bloque `# >>> servicio` … `# <<< servicio` de `deploy/Caddyfile.reference` dentro del sitio público, con el `handle` que envuelve al `reverse_proxy oauth2-proxy:4180`, y el bloque global `servers :8079 { trusted_proxies static private_ranges }`. Recargar Caddy. **Verificar** leyendo la configuración del Caddy **vivo** (`docker exec <caddy> wget -qO- localhost:2019/config/` contiene `header_regexp` con `^Bearer\s+vgs_`), no el archivo.
2. **El nodo.** `VERGIS_SERVICE_IDENTITIES=<instancia>` (minúsculas, dígitos y guiones; un valor mal formado no deja arrancar) en el env del anillo nuevo. **Verificar**: `/contrato.servicio.activa` es `true` y `proyeccion.cargada` es `true`.
3. **Comprobar el desvío desde fuera.** `curl -s -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer vgs_basura' https://<instancia>/healthz` da **401** (con el borde viejo da 302 al login; con el nodo viejo, 200). Y con **dos** cabeceras: `curl -s -o /dev/null -w '%{http_code}' -H 'Authorization: Basic eDp5' -H 'Authorization: Bearer vgs_basura' https://<instancia>/healthz` da **401**. Si tu `VERGIS_GATE_CLAIMS` mapea un claim a una cabecera que no empieza por `X-Forwarded-`, agrega su `request_header -<Cabecera>` al bloque `>>> servicio`: el borde solo borra lo que nombra.
4. **Emitir** las identidades en `/admin/servicio` y llevar cada token a la bóveda de secretos. El token se entrega a una corrida por archivo (modo 600) y variable de entorno con la **ruta**, nunca en argv.
5. **G3** (opcional): `VERGIS_AGENT_EMAILS=<a@…,b@…>` solo con direcciones que **no** sean usuarias ni invitadas del tenant. Verificar en `/contrato.servicio.cabecerasDeAgente.vigilados`.

**Migración del store de gobierno:** dos tablas nuevas (`service_identity`, `service_token`), aditivas; `SCHEMA_VERSION` no sube y volver a 0.50.0 las ignora. **Lo que cambia para el operador aunque no adopte nada:** con el bloque `trusted_proxies` en el borde, el `X-Forwarded-For` que recibe el nodo por el camino humano pasa a ser la IP del cliente en vez de la de oauth2-proxy (hoy ningún componente del nodo lo lee). **Límite declarado:** una revocación surte efecto en el acto en el nodo donde se escribió y en ≤ 5 s en otro que lea el mismo archivo; un nodo **en espera** verifica contra la copia del store que tomó al arrancar hasta que toma el control. El borde no lo alcanza; `/contrato` lo declara como `caveat`. **No incluido:** la escritura de una identidad de servicio (§5 del diseño) y la emisión de tokens por tarea (fase 2b).

### Mira: el dueño de un PI fija hasta dos filtros de la bandeja en la cabecera

La bandeja sigue siendo la casa de todos los filtros. El **dueño** de un PI (y el admin de plataforma) puede fijar desde la propia bandeja hasta **dos** filtros de servidor (`filters:`), que se ven además en la barra superior, después de los sellos de alcance, con su valor: «Sin filtrar», el rótulo del valor elegido, o «2 de 31». Al abrirlo trae la misma lista que la bandeja, con su buscador y su plegado, y funciona sin JavaScript. Es el **mismo** filtro: un solo `flt.<id>` en la URL, así que barra y bandeja no pueden diferir. Un filtro fijado no emite chip (su estado ya está arriba), pero sí entra en la línea de papel «Filtros — …»: el PDF es idéntico con y sin fijados.

- **Dónde se guarda:** en el gobierno del PI (tabla nueva `pi_pinned_filter` del store de gobierno), no en la spec. Fijar o desfijar se ve en el acto, sin desplegar ni tocar la spec.
- **Cómo se fija:** el título de cada filtro de servidor de la bandeja lleva un alfiler («fijar» / «fijado») que solo ve el dueño, y solo si el nodo tiene store de gobierno. Es un `POST /<slug>/config/fijados` con el CSRF de `/config` que vuelve a la misma vista. Con dos fijados, el alfiler de un tercero aparece deshabilitado y el servidor lo rechaza con el mensaje (409). `/<slug>/config` gana la sección «Filtros fijados en la cabecera», con los fijados, los huérfanos y el botón para quitarlos.
- **Huérfanos:** si la spec retira un filtro fijado, el render no lo pinta y registra `mira-pin-missing`; `/config` lo muestra como «fijado sin filtro en la spec vigente». No se borra solo: si la spec vuelve a declararlo, reaparece.
- **Móvil:** bajo 640 px la barra con fijados deja de ser `sticky`, cada ítem apila su rótulo sobre el valor y el popover se abre a lo ancho de la barra. Medido en Chromium headless (`scripts/fijados-navegador.ts`) con dos sellos y dos fijados: dos filas a 375×812, una a 1280×800, sin desborde y con el popover dentro de la pantalla.
- **Mirar no escribe en el gobierno:** el alfiler se decide **leyendo** el rol del store (admin de plataforma, o el rol que el gobierno del PI ya registra). Renderizar un PI no crea su gobierno, con o sin ACL: un PI que nadie gestionó sigue «sin asignar» en el catálogo y su dueño semilla se aplica cuando el gobierno nazca. Por eso el dueño semilla de un PI sin gobierno ve el alfiler recién cuando ese gobierno existe (por ejemplo, al abrir `/<slug>/config`); el admin de plataforma lo ve siempre.
- **Eventos:** `pi-config-pin` en la auditoría de `/config` (quién, qué PI, lista antes y después); `mira-pin-missing` y `mira-pin-store-error` en el log del operador.
- **Esta entrega fija solo filtros de servidor.** Las facetas client-side (`interactions.filters`) y las columnas con `filter: true` siguen solo en la bandeja; fijarlas es la fase 2 (#481).

`CAP-234`. Diseño: `work/021-filtros-fijados-cabecera/`.

**Qué exige:** nada. Ningún spec cambia y no hay env nuevo. La tabla `pi_pinned_filter` se crea sola al abrir el store de gobierno; es aditiva y la versión del esquema no cambia, así que volver a la imagen anterior no exige migración (la tabla queda y no se lee).

**Lo que cambia para quien mira:** sin fijados, **nada**: el HTML de quien no es dueño es idéntico byte a byte al de 0.50.0 (medido en 14 renders, pantalla y papel). El dueño ve desde el primer día el alfiler en los títulos de los filtros de su bandeja (si el PI tiene gobierno; si no, desde que lo tenga). Un PI cambia para sus lectores solo cuando su dueño fija algo.

**Para la guía del especificador y el catálogo de convenciones de una instancia:** la convención CV-01 de `rubric/convenciones.md` pasa a nombrar el fijado. Una instancia que mantenga su propia guía la alinea **cuando corra esta versión y haya visto el fijado en su render**, no antes: no se escribe una convención contra una capacidad que todavía no se ve. El texto para la guía, sobre la forma de la plataforma:

> **La forma de la plataforma no se especifica — y la spec no la niega.** Dónde viven los controles, cómo se ve un gráfico, la posición de la leyenda, los colores, el gesto de una interacción: eso lo decide la plataforma, una vez y para todos los PIs por igual. Sobre la forma, la spec calla. **Pedir que un filtro esté arriba no se escribe en la spec, porque no lo decide la spec: lo decide el dueño del PI.** Todos los filtros viven en la bandeja lateral, y el dueño puede fijar hasta dos en la barra superior desde la misma bandeja, sin cambiar la spec. Si tu PI necesita un filtro a la vista, pídeselo a su dueño (o fíjalo, si el dueño eres tú). El período, la semana o la versión que eligen *qué documento* se mira no son filtros: se eligen y se ven siempre en la barra superior, sin pedirlo. Describir lo que la plataforma ya hace es redundante; pedir otra forma no prospera; negar o excluir («los filtros laterales no forman parte de esta especificación») es lo único peligroso, porque puede contradecir otra sección de la propia spec.

## 0.50.0 — 2026-11-10

Lo que pidió la certificación interna de los PI de la instancia CLI (10-11-2026): filtrar en un detalle sin perder el registro, volver y llegar al inicio sin buscar el camino, el catálogo fuera de la bandeja, el panel con su nombre y la tabla que deja ver su final.

### Mira: el filtro de bandeja en una vista alcanzada por drill conserva el registro y su regreso (#458)

Elegir, quitar o limpiar un filtro de bandeja en una vista de detalle perdía las claves del drill y el `from`: la vista caía en la pieza-guía («Selecciona un registro en otra vista…») y el regreso desaparecía. Los enlaces de los filtros conservan ahora el contexto completo de la vista y su `from`. La pieza-guía deja de nombrar parámetros técnicos («falta: empresa_codigo, cliente»); esos nombres van al log del operador como `mira-context-missing`. Medido con `tests/drill-filtro-bandeja.test.ts`, que recorre drill → filtro → quitar siguiendo los `href` servidos (control negativo: en 0.49.0 caen los tres casos).

### Render: «← Volver», «Inicio» y «Catálogo» como botones en la cabecera de toda vista (#459, #460)

Toda vista abre con una cabecera de navegación. «← Volver» lleva a la vista de origen del drill, con su estado (#422); sin origen no aparece. «Inicio» lleva a la primera vista del PI, con el alcance de cabecera. «Catálogo» lleva al listado de PI y deja de ser la primera entrada de la bandeja, que queda para filtros, agrupación y vistas guardadas. Con dos o más niveles de drill, la ruta de migas va debajo de los botones. En papel no se pinta. `CAP-228`.

### Render: el panel lateral se llama «Bandeja» (#461)

El rótulo del panel, la uña que lo abre y su nombre para lectores de pantalla dicen «Bandeja» en lugar de «Inspector», igual que la documentación de la plataforma.

### Render: la caja de la tabla mide hasta el borde inferior de la pantalla (#462)

La caja de una tabla interactiva tenía un alto fijo (`70vh`), así que con cabecera, controles, chips y aviso de frescura encima, la barra horizontal de una tabla ancha y las últimas filas quedaban bajo el pliegue. Ahora el runtime la mide desde donde empieza hasta el borde inferior, descontando su pie, y la recalcula al cambiar el tamaño de la ventana y al abrir o cerrar la bandeja. Si la tabla empieza muy abajo, la caja mide lo que deja la banda de contexto, para caber entera al llegar a ella. Sin JavaScript rige el `70vh` de siempre. Medido en Chromium headless con un documento de 19 columnas y 300 filas, con cabecera, banda de contexto, chips, pestañas y aviso de frescura encima: con este cambio, la caja y su tarjeta quedan dentro en 1280×800, 1366×768, 1920×1080 y 1280×600 (lo repitió el juez con un documento propio). Cuánto quedaba fuera con 0.49.0 depende de cuánto haya encima de la tabla: con ese documento, el fondo de la caja quedaba fuera en las tres primeras; con uno con menos cromo, la caja cabía y quedaba fuera solo el pie de la tarjeta. La medición no vive en el repo todavía (#465). **Límite conocido:** si lo de encima cambia de alto sin recargar (por ejemplo, al buscar), la caja no se recalcula y el pie de la tarjeta puede quedar bajo el pliegue; la barra horizontal sigue visible (#467). `CAP-229`.

**Qué exige:** nada. Ningún spec cambia, no hay env nuevo ni migración. **Lo que cambia para quien mira:** la cabecera de botones aparece en todo PI y el catálogo ya no está en la bandeja.

**Límite conocido de #458 (#464):** el arreglo cubre los enlaces del filtro de bandeja. En una vista alcanzada por drill, **cambiar un control de cabecera** (por ejemplo, el Período) y **«Descargar PDF»** siguen armando su URL solo con el alcance de cabecera: pierden las claves del drill y el `from`, y la vista (o el papel) sale con la pieza-guía. Los midió el juez de #463 y son iguales en 0.49.0; no son regresiones de esta versión.

## 0.49.0 — 2026-11-10

Un pedido de una instalación beta (la instancia CLI, PI-15): al agrupar una tabla, ver los totales por grupo y abrir el detalle con un clic.

### Mira: una tabla puede declarar que sus grupos nacen colapsados al agrupar (`group: { start: collapsed }`) (#451, PR #455)

Al agrupar una tabla desde la bandeja («Agrupar por»), cada grupo nacía expandido; ver solo los totales por grupo exigía un segundo paso («Colapsar todo»). Lo pidió un usuario de la instancia CLI (PI-15) como un drill-down: «al agrupar, ver el total de las agrupaciones y no el detalle; al hacer clic sobre una, que muestre su detalle». Ahora `table.group: { start: collapsed }` hace que todo grupo nazca colapsado —solo su cabecera, con el conteo y los subtotales de las columnas con `total`— y el clic en la cabecera abre su detalle; con dos niveles, abrir el primero muestra las cabeceras del segundo, también colapsadas. El total al pie no cambia. «Expandir todo» y «Colapsar todo» siguen, y un grupo que aparece después (al quitar un filtro o la búsqueda) nace como dice el defecto vigente, no abierto. Al ir al detalle y volver (#422), la tabla conserva los grupos que el lector tenía abiertos. `expanded` es el defecto. Catálogo §4·decies, `CAP-227`.

Validación con nombre: `table-group-start-unknown`, `table-group-invalid`, `table-group-static` (la tabla estática no agrupa).

**Sin `group`, el render es idéntico byte a byte**: sha256 del HTML de cinco tablas (interactiva, con tonos, estática, papel, con drill), calculado con `main` antes del cambio, fijado como golden en `tests/table-grupos-colapsados.test.ts`. La conducta del navegador se mide con `scripts/arnes-451-grupos-colapsados.ts` (jsdom, con control negativo).

**Qué exige:** nada en los specs existentes. **Pero el orden importa:** un spec que declare `table.group: { start: collapsed }` necesita esta versión. Con una imagen anterior el spec **no se rechaza**: el esquema admite llaves extra en el elemento, así que la opción se ignora en silencio y los grupos nacen abiertos, como siempre (medido sobre `v0.48.0` con el validador y el esquema que carga el server). La spec de PI-15 de R.O.B.L.E. la usa: **promueve la imagen antes de publicar la spec**, y comprueba que la instancia corre 0.49.0 antes de leer el resultado.

## 0.48.0 — 2026-11-06

Un pedido de una instalación beta (R.O.B.L.E., PI-38 §2.5): una línea por versión elegida en un control multi.

### Mira: `series` admite formato LARGO (`series: <campo>` + `value: <campo>`) y rotula cada línea con su nombre (`names: true`) (PR #448)

Un `series` (líneas) declara las series con `metrics: [{field,label}]`, o sea fijas al escribir el spec. Cuando salen del dato —el caso de R.O.B.L.E. PI-38: el usuario elige varias versiones de presupuesto en un control multi y el gráfico acumulado dibuja una línea por versión elegida— no había forma de declararlo. Ahora `series: <campo>` deriva una línea por cada valor distinto de esa columna y `value: <campo>` es la columna del valor; cada fila es `(x, serie, valor)`. Es la contraparte para líneas del `series: <campo>` del `distribution` (0.18.0): el pliegue largo→ancho es la misma función de `compose`, y el render de líneas se reutiliza entero. Orden de las series = orden de aparición (manda el SQL); pares repetidos suman; cota de 8 con el excedente en «(otras)». Catálogo §3, `CAP-225`.

`names: true` escribe el nombre de la serie en el último punto con dato de cada línea (formato ancho o largo), con las alturas repartidas para que las líneas que terminan juntas no se pisen. Apagado por defecto. Catálogo §3, `CAP-226`.

Validación con nombre: `series-series-metrics-collision`, `series-value-missing`, `series-value-without-series`, `series-series-not-field`, `series-series-field-dangling`, `series-value-field-dangling`, `series-names-not-boolean`; falta de `x`, `series-x-missing` como siempre.

**Sin `series:`/`names`, el render es idéntico byte a byte**: sha256 del spec de Vega-Lite que recibe `compile` para dos piezas de formato ancho, calculado con `main` antes del cambio y fijado como golden en `tests/series-largo.test.ts` (el spec, no el SVG: las coordenadas del SVG dependen de la medición de texto y difieren entre máquinas).

**Dos decisiones a mirar:** la celda ausente es un **hueco** (no 0, a diferencia del `distribution` apilado); y el excedente sobre 8 se **suma** en «(otras)», que para versiones de una misma magnitud no es una cifra con sentido — mantener la selección bajo la cota.

**Qué exige:** nada en los specs existentes. **Pero el orden importa:** un spec que use `series:` o `names:` necesita esta versión. Con una imagen anterior, el spec se rechaza al validar (`series-metrics-missing`) y la línea en formato largo no se dibuja; no se degrada en silencio. La spec de PI-38 de R.O.B.L.E. lo usa: **promueve la imagen antes de publicar la spec.**

**Sin medir:** el render en un navegador real; la suite mide el SVG servido y su estructura.

## 0.47.0 — 2026-10-28

Un pedido de una instalación beta (R.O.B.L.E., PI-38) y una corrección de seguridad en una dependencia transitiva.

### Mira: color de celda por valor categórico en `table` (`columns[].tones`) (#441, PR #442)

Una columna de `table` declara `tones: {<valor>: <tono>}`, y la celda se pinta con el fondo y el texto de ese tono. El valor **crudo** se compara sin mayúsculas, tildes ni espacios de borde, de los dos lados. Los tonos son del sistema de diseño (`green · blue · red · yellow · orange · purple · gray · neutral`), con contraste AA en las paletas claras, en `gruvbox` y en papel. El texto del valor sigue en la celda, y un valor sin tono queda neutro. Una sola función (`vtToneCls`) decide en el SSR y en el runtime del cliente. Un tono fuera del vocabulario rechaza el spec (`table-column-tone-unknown`), igual que un `tones` que no es mapa (`table-column-tones-invalid`) o dos llaves que se normalizan igual con tonos distintos (`table-column-tones-ambiguous`). En una celda con tono, el fondo de magnitud cede. Catálogo §4·nonies, `CAP-224`.

**Sin `tones`, el render es idéntico byte a byte**: ni el CSS ni el runtime de la tabla llevan nada de esta capacidad. Medido con arnés sobre las 53 tablas de las 11 specs de una instancia.

**Qué exige:** nada en los specs existentes. **Pero el orden importa:** la spec 0.5 de PI-17 (`vergis-instance` `055636b`) exige la versión que trae `CAP-224`. Con una imagen anterior, `tones` se acepta sin error y el Status sale sin color. **Promueve la imagen antes de publicar la spec.**

**Sin medir:** el color en un navegador real; la suite mide el HTML servido y el contraste calculado.

### Corrección: `@azure/msal-node` fuera del rango de GHSA-xcx6-jx8p-x3h5 (PR #443)

`@azure/msal-node` ≤ 7.0.2 (aviso high sobre el flujo `auth_code`) entraba por `tedious` → `@azure/identity` 4.13.1. Ninguna `@azure/identity` publicada pide msal-node ^7, así que se fuerza con `overrides`. Vergis no usa el flujo vulnerable: en modo `secret`, tedious adquiere con `ClientSecretCredential`. Pero msal sí está en el camino de la autenticación a Azure SQL y Fabric, y los cambios mayores de msal-node 6.0 y 7.0 solo tocan `acquireTokenInteractive`, que identity no usa.

**Qué exige:** nada. **Medido** contra el warehouse del terreno Fabric propio, con un service principal `Viewer`, en un handshake TDS completo de tedious 20.0.0 en modo `azure-active-directory-service-principal-secret` más un `SELECT`. Funciona con msal-node 7.1.2 (esta imagen) y con 5.2.2 (la de 0.46.0, como control). El control negativo con secreto malo no conecta.

**La versión de msal-node es más nueva que el cooldown:** 7.1.2 se publicó el 2026-10-27, y `renovate.json` admite saltar los 14 días ante una alerta de vulnerabilidad. 7.1.0 corrige el mismo aviso y cumple el cooldown; el PR #444 la fija para la próxima versión.

**Cotejo de Fabric:** `fab:sql` da `e265731a…`, igual que en v0.46.0. `fab:proof` corrió antes del tag sobre esta versión y sobre v0.46.0: sin fallos, 26 hallazgos y 0 sin medir en los dos.

## 0.46.0 — 2026-10-21

Cuatro pedidos de la certificación interna de una instalación beta (R.O.B.L.E.), los cuatro transversales: valen para todos los informes, no para uno.

### Mira: los negativos van en rojo por convención de plataforma, con salida `negative: plain` (#421, PR #427)

Toda cifra cuyo valor **mostrado** es negativo se pinta con el token `--neg`: celdas de tabla, total al pie, subtotales de grupo y el valor de `kpi` y `dato`. Lo decide una sola función (`vtIsNeg`) sobre el texto ya formateado, con el valor crudo numérico, en el SSR y en el cliente tras filtrar, agrupar u ordenar. Un `-0,4` con `int_0` se muestra `0` y no se pinta, y una fecha, un guion o un texto como «-5 kg» tampoco. El signo `-` se conserva. Donde el negativo no es malo, la columna o el elemento declara `negative: plain`; cualquier otro valor rechaza el spec (`negative-invalid`). Catálogo §4·septies, `CAP-221`.

**Qué exige:** nada en los specs. **Pero cambia cómo se ven todos los informes con cifras negativas**: avísale a quien esté revisando uno antes de promover.

**Sin medir:** el color en un navegador con el color de magnitud encendido (sobre un fondo de rampa oscuro el rojo pierde contraste). Fuera de alcance: gráficos, comparación del `kpi`, `semaforo`, CSV y export.

### Mira: un filtro de bandeja muestra el rótulo declarado en `display` (#420, PR #428)

`filters[].display` (`data.<dataset>.<campo>`, del mismo dataset que `source`): la bandeja, el chip activo, el resumen de impresión y el buscador muestran el rótulo, y el buscador también encuentra por el valor. El bind, el saneo y la URL siguen sobre el valor. Rótulo vacío → el valor; rótulos repetidos → « rótulo (valor) ». Sin `display`, el render es idéntico byte a byte. Catálogo §4·octies, `CAP-222`.

**Qué exige:** nada.

### Mira: la vista de detalle dice qué filtra, tiene camino de regreso y la tabla conserva su estado al volver (#422, PR #429)

- **Sellos del drill:** cada clave de `context` con valor se muestra en la banda de contexto como sello de solo lectura. `context` admite `{ key, label?, display? }`, y `display` sale del dato de la vista destino, nunca de la URL. Si falta, el sello muestra el valor y queda el evento `mira-context-display-missing`. Una clave que ya es control de cabecera no se repite.
- **Regreso:** cada drill lleva `from=<query de la vista de origen>`, y la vista destino pinta `← origen`, con la cadena de hasta 3 niveles y los títulos del spec.
- **Estado:** orden, facetas, búsqueda, agrupación y scroll (el de la ventana y el de la tabla) se guardan en `sessionStorage` al salir. Se restituyen solo al volver, con el «atrás» del navegador o por una miga (`vret=1`, que se quita de la URL después). La entrada nueva parte limpia. Medido en Chromium headless con este mismo bundle; el detalle está en el PR.

`superficie-de-estado.md` §3·bis, `CAP-223`. **Qué exige:** nada. Un spec con `context: [a, b]` sigue igual, y ahora además pinta los sellos.

### Corrección: el hilo de comentarios se lee aunque el dataset anclado dependa de un control (#425, PR #426)

El `GET` del hilo lleva el mismo ctx que el `POST`. Hasta 0.45.0, en un dataset anclado cuyo SQL usa `:ctx.*`, comentar funcionaba pero el hilo daba 403 («No se pudo leer el hilo»).

**Cotejo de Fabric:** `fab:sql` da `e265731a…`, igual que en v0.45.0: ningún cambio toca el SQL que emite el Producto. `fab:proof` no corrió antes del tag (D-84).

## 0.45.0 — 2026-10-14

### Mira: la leyenda de un gráfico multi-serie puede ir a la derecha (`legend: right`) (#365, PR #418)

Un `distribution` agrupado o apilado y un `series` aceptan **`legend: right`**: la leyenda pasa a la
derecha del área de datos, vertical, con una serie por fila, y los rótulos salen enteros hasta 25
caracteres (arriba se cortan en 19). Lo pidió el especificador de PI-32 para su apilado de 9 series;
César decidió el 2026-10-14 que la posición sea declarable por spec (camino 3 del issue).

**El default no cambia**: sin `legend`, o con `legend: top`, la leyenda sigue arriba y en filas,
como hasta 0.44.0, byte a byte. `legend` admite solo `top` o `right`; cualquier otro valor rechaza el spec
al cargarlo (`distribution-legend-unknown`, `series-legend-unknown`).

**El costo de la derecha**: el ancho de la leyenda se suma al del gráfico, así que en una columna
angosta las barras se ven más chicas que con la leyenda arriba. Con 9 series de hasta 25 caracteres,
el área de datos es el 53 % del ancho del SVG (arriba, el 88 %).

**Qué exige:** nada. Ningún spec existente cambia.

**Sin medir:** el render en un navegador con el ancho real de la columna; la suite mide la geometría
del SVG servido.

## 0.44.0 — 2026-10-14

### Mira: la marca de agua declara el corte aunque el PI no tenga SLA de frescura (#411, PR #412)

Hasta 0.43.0 un PI solo mostraba «Datos al …» por marca de agua si su frescura declaraba `max_age`:
sin él, la declaración se descartaba en silencio y el header caía al corte por ingesta o a «corte no
disponible». Un especificador que pide «la última fecha de actualización de la data» sin un SLA
tenía que inventar un `max_age` que falseaba un SLA inexistente.

Ahora **`quality.freshness` y `data.<ds>.freshness` aceptan `watermark_field` sin `max_age`**: la marca
de agua se resuelve y el header dice «Datos al …» (precedencia 1 del corte as-of, #108), el veredicto
es siempre fresco y **no hay banner** — no se evalúa atraso porque no hay umbral. En la frescura
por-dataset, `max_age` pasa de obligatorio a opcional; `watermark_field` sigue siendo obligatorio.

**Con `max_age` nada cambia**: el atraso se evalúa igual, con el mismo banner y la misma degradación.

**Qué exige:** nada. Dos cosas cambian para quien opera:

- Un spec con `watermark_field` **global** y sin `max_age` que hoy no muestra corte por marca de agua
  pasará a mostrarlo al actualizar. En las instancias conocidas no hay ninguno (cada `watermark_field`
  vivo viene con su `max_age`).
- Ese mismo spec **se valida ahora** como los demás: un `watermark_field` global que nombre un dataset
  o un campo inexistentes rechaza el spec al cargarlo (`mira/spec-invalid`), donde antes se ignoraba.
  Validar los specs de la instancia antes de actualizar lo dice.
- **Qué corte muestra el header cuando el spec tiene varias declaraciones y todas están frescas:** la
  marca de agua **más antigua** (el corte garantizado, la misma regla que el corte por ingesta de
  #108). Antes ganaba la de mayor exceso sobre su SLA, que no es la más antigua cuando los SLA
  difieren, y una declaración sin SLA habría dominado siempre. Si alguna está atrasada, nada cambia:
  gana la de mayor exceso. Afecta solo a specs con más de una declaración de frescura.

**Sin medir:** el render contra un motor vivo; la suite mide `checkFreshness`, la validación y el HTML
del render local.

## 0.43.0 — 2026-10-09

### Corregido: con muchas series, la leyenda se parte en filas y el gráfico deja de achicarse (#365, PR #407)

La leyenda de los gráficos multi-serie va arriba y en una sola fila (CV-05). Con muchas series, esa
fila era más ancha que el área de datos y fijaba el ancho del SVG. Al encajar el SVG en su columna,
el gráfico entero se achicaba. En PI-32, el apilado por Clasificación (9 series) medía 988 px de ancho
con un área de datos de 320. En una rejilla de dos columnas los rótulos quedaban en unos 5 px.

Ahora **la leyenda sigue arriba y se parte en varias filas**, con tantas columnas como quepan en el ancho
del área de datos. El mismo gráfico mide 356 px y se dibuja a tamaño real, sin reducción. Vale para los
tres gráficos con leyenda: barras agrupadas, apiladas y series.

**Una leyenda que el cálculo da por cabida en una fila no cambia:** el spec sale sin `columns` y el HTML
sale byte a byte igual. Se midió con el sha256 de cuatro gráficos de 2 a 4 series, con y sin este cambio.
El cálculo es conservador: puede partir en dos filas una leyenda que justo cabía. Lo contrario no se
encontró en un barrido de 450 renders: ninguna leyenda quedó más ancha que su área de datos.

**Lo que no cambia:** el gráfico de barras **agrupadas** verticales sigue creciendo con categorías × series
(9 series y 6 categorías ⇒ un área de datos de más de 1.400 px). Ahí la leyenda ya cabía. Lo que no
cabe en media columna es el área de datos misma.

**Qué exige:** nada. No hay migración, env nueva ni cambio de contrato.

**Sin medir:** cómo se ve en un navegador real. La suite mide la geometría del SVG emitido, que es la que
se sirve. Las barras no crecen más allá del ancho del área de datos: cuando la columna de la rejilla es más ancha
que el SVG, el gráfico queda a tamaño real y sobra espacio a la derecha.

### Consola SQL: el enlace al Datadoc (#405; PRs #406, #409)

Quien escribe SQL necesita saber qué significa cada tabla y cada columna. La Consola ofrece ahora,
junto al editor, **«¿Qué significa cada tabla y cada columna? Abre el Datadoc ↗»**, que abre en
pestaña nueva con `rel="noopener"`.

**La dirección la declara la instancia**, con la env nueva **`VERGIS_CONSOLA_DATADOC_URL`**: una ruta del
nodo (`/datadoc/`) o una URL `https://`, u `off` para apagar el enlace. Se valida al arrancar, y una
dirección mala (`http://`, `javascript:`, `//otro-host`, `https:host` sin las dos barras, una ruta sin `/`
inicial, una URL con credenciales) **hace fallar el arranque** nombrando la env, como los numéricos de la Consola.

**Sin la env**, el default depende del nodo:

- **Si el nodo sirve su propio Datadoc** (`VERGIS_DATADOC=1`, CAP-197), el enlace apunta a `/datadoc/`.
  Lo sirve el mismo proceso detrás del mismo gate, así que el enlace no puede apuntar a algo que no
  existe.
- **Si no lo sirve**, no hay enlace, y la página es **byte a byte** la de antes de este cambio. Se
  midió: mismo sha256 que la de `main` en `6bb0fd5`.

`/contrato` declara el destino vigente en `consola.datadoc` (`{ url, origen: "env" | "nodo" }`, o
`null` sin enlace).

**Qué exige:** nada para seguir igual. Dos cosas cambian para quien opera:

- **Una instancia con la Consola y `VERGIS_DATADOC=1` encendidos verá el enlace sin configurar nada.**
  Para no mostrarlo: `VERGIS_CONSOLA_DATADOC_URL=off`.
- **Una instancia que sirve su Datadoc desde otro servicio** (otro contenedor detrás del mismo borde)
  tiene que declararlo para que el enlace aparezca, p. ej. `VERGIS_CONSOLA_DATADOC_URL=/datadoc/`. Es
  una env nueva y entra con restart.

**Sin medir:** la conducta en un navegador real (la pestaña nueva, el `noopener`). La suite mide el HTML
que sale, no lo que hace un navegador con él. El enlace va a la portada del Datadoc. El enlace por tabla
queda fuera de esta versión (ver #405).

### Plugin `vergis`: `ring-args` sin versión contra una imagen anterior a 0.40.0 dice qué hacer (#396, PR #401)

Sin versión, `vergis-ops exec rollout ring-args` corre el generador de `ring.args` con la imagen del
**anillo activo**, y el generador viaja en la imagen recién desde 0.40.0 (#366). Contra una activa
anterior salía `GENFAIL` con el stack de Node («Cannot find module …/ring-args-from-compose.mjs»).
Ahora el CLI comprueba **antes** que la imagen elegida traiga el generador y, si no, sale **2** sin
derivar nada, nombrando el anillo y la imagen: pasa la versión destino (`ring-args <versión>`), cuya
imagen sí lo trae. Si la que no lo trae es la versión destino, pide una ≥ 0.40.0. No toca el nodo ni
exige nada a la instancia.

### Corregido: el poller del plugin vive donde el acto no lo toca y mide retención (#376, #367)

**El instrumento corre en un contenedor solo-node (#376).** `poller.sh` exige `sh`, `wget` y `sed`, y el
contenedor de vida larga que una instalación declara para medir un recreate del borde puede ser un relay
de Node que no los trae. El plugin suma su hermano `instruments/poller-node.mjs`: la misma línea por
muestra, el mismo vocabulario y el predicado de `lib/predicate.mjs`, sin ninguna herramienta del
contenedor fuera de `node`. Lo elige una sonda en el host, la que corren `poller start` y `poller cn1`.
Si el contenedor trae las dos cosas, gana `poller.sh`.

**`check` sondea el instrumento antes del acto (#376).** Esa sonda llegaba recién en `poller start`, en
medio del acto. Ahora `vergis-ops check` la corre en el host y sale **2** nombrando lo que falta. Si no
puede sondear, porque falla el transporte o el contenedor no existe o está detenido, sale **7** y no 0.
`--offline` salta la sonda y lo declara, para autorar la declaración antes de que el host exista.
`recon` sigue de largo con un 7 de `check` y se detiene solo con un 2.

**Retención (#367).** El timeout por muestra pasa de 2 s a **10 s** por omisión (`poller start --timeout
s`, entre 1 y 60). Cada muestra lleva su latencia (`ms=`). La cuenta informa la latencia OK máxima y
cuántas OK pasaron de 2 s. **La fila del corte separa** `fuera de predicado` (las `MAL`) de `sin medir`
(las `SINMEDIR`), que antes sumaba en un solo número. De paso, `poller.sh` ya no le lee fase ni conteos
a un cuerpo que no es JSON: la sala de espera le dejaba `phase=serving` en la línea de una muestra `MAL`.

**Qué exige:** nada en la instancia; es plugin, del lado del operador. Tres cosas cambian para quien
opera:

- `check` toca el host: una lectura por instalación.
- Con un timeout de 10 s, un nodo que cuelga los requests deja una muestra cada 10 s en vez de cuatro
  por segundo. La serie sigue sin huecos silenciosos: cada muestra es `SINMEDIR`.
- Un poller arrancado con el plugin anterior se sigue contando, como `sh` y con timeout de 2 s.

**Sin medir:** el refutador de la hipótesis de #367 —que los `SINMEDIR` del banco son retención— exige
el banco con Docker y no se corrió en este cambio. Lo medido es el instrumento: un request retenido
2,5 s sale OK con `ms≥2500` y el mismo request con timeout de 1 s sale `SINMEDIR`, en los dos sabores.
Contra BusyBox real, `poller.sh` no se midió. La prueba usa un `wget` falso con sus mensajes.

### Corregido: una política declarada en dos archivos de `VERGIS_POLICIES` ya no se resuelve por orden (#348)

Dentro de un archivo, un `dataset` duplicado ya se rechazaba (`dataset-duplicate`). Entre archivos ganaba
el último de la lista sin decir nada, y un `grant: all` posterior podía pisar una RLS según la posición
del archivo en el env. Ahora la fusión aplica la misma regla: un dataset en dos archivos lanza
`dataset-duplicate-across-files` nombrando las dos rutas.

- **Al arrancar**, el nodo no arranca.
- **En la recarga en caliente**, la recarga se rechaza (`[hot-reload] recarga de políticas falló`, y el
  contrato la registra `ok: false`) y el nodo sigue sirviendo con el store vigente.
- **Las declaraciones idénticas también lanzan.** Dos copias que hoy coinciden dejan de coincidir con la
  primera edición de una de ellas, y entonces vuelve el last-wins. Dentro de un archivo tampoco se
  toleran.

**Qué exige: cambia el arranque.** Antes de promover, el operador comprueba que ningún dataset aparezca
en dos de los archivos que lista `VERGIS_POLICIES`. Si aparece, la versión no arranca hasta dejar la
política en un solo archivo. Medido sobre R.O.B.L.E. el 2026-10-03 con el cargador de esta versión, contra
los archivos de `vergis-instance/policies` del lab y las listas de `deploy/mira-vm/compose.yml` (8
archivos, 34 datasets) y `deploy/mira-vm-qa/compose.yml` (5 archivos, 29 datasets): **0 colisiones, arranca**.
Agregar `entidades-cartera.yaml`, que no está en la lista, sí la tumbaría (`dbo.fact_saldos` con
`entidades-finanzas.yaml`). **No medido** contra los archivos montados en la VM: la medición usó la copia
del lab.

**Cómo se verifica en la VM, antes de `promote`:** no hay un verbo que cargue las políticas y salga. El
instrumento del operador es el `install` del anillo candidato. Con una colisión, el nodo del candidato
muere al arrancar con `dataset-duplicate-across-files` nombrando las dos rutas (medido: el test de
arranque real de `serve-rls` sale 1 con el código y los dos archivos en su salida). Entonces `install`
avisa que el anillo no llegó a responder y lo deja `instalado`, sin `standby`, y la causa con los dos
archivos está en `docker logs <anillo>`. Un `promote` sobre ese anillo se niega («el candidato no está en
condiciones de promoverse… Nada se tocó»). Esa cadena de `install` y `promote` está leída en
`deploy/rollout/botler-rollout`, no ejecutada contra un nodo.

### Corregido: `ingestion_run` sin fila `NotStarted` fantasma tras la cola (#362)

Es el mismo arreglo que 0.39.0 hizo en `intake_watch_run`, aplicado a la proyección de procesos. La corrida se identifica por su id de
instancia del motor, y no por el instante en que arrancó. Una corrida que pasó por cola ya no deja una
segunda fila `NotStarted` que nunca termina.

**Qué exige:** una migración **aditiva**, sin cambio de `SCHEMA_VERSION`, que corre sola al abrir el store:
`ingestion_run` suma las columnas `instance_id` y `superseded_by` y un índice único parcial
`(process_id, instance_id)`. Las filas legadas se cierran como sustituidas en el primer tick que trae ids,
y no se borra ninguna. La versión anterior sigue escribiendo el archivo migrado, así que el rollback no
exige restaurar (está cubierto por un test).

### Corregido: el rechazo «ningún tipo» de `/cargar` lista la regla corta de cada tipo (#358)

La lista de nombres esperados repetía la ficha entera de cada tipo, y llegaba a unos 1.800 caracteres.
Ahora muestra el patrón de cada tipo, dice una sola vez que no importan las mayúsculas y remite a la
página de cada tipo. El caso «se recibió antes como…», que habla de un solo tipo, conserva la ficha.

**Qué exige:** nada. Cambia un texto de la interfaz.

### Dependencias

- `mssql` ^12.7.0 → **^12.7.2** (#364): patch dentro del mismo minor. Es el driver de los motores SQL
  y viaja en la imagen. La suite pasa igual; no se midió contra un motor vivo.
- Imagen base `node:22-slim` con digest nuevo (#363), el mismo tag `22-slim` reconstruido aguas arriba.
  También cambia el digest de `caddy:2` en `deploy/compose.reference.yml`, que es la referencia y no la
  instancia. Sin cambio de comportamiento observado: el CI construyó la imagen y pasó la suite.

### Otros cambios en el rango que no viajan al operador

`ci(build)` construye la imagen en cada PR sin publicarla (#334, #398). `capacidades:cotejo` gobierna
la columna «Desde» del catálogo (#335, #399). `NEXT.md` y `RESOURCES.md` salen del repo público (#397).

## 0.42.0 — 2026-09-30

### Tres plugins de operación: `vergis`, `custos` y `mira` (`CAP-209`, `CAP-217`, `CAP-218`; #387)

El plugin único se reparte en tres, publicados desde el mismo marketplace y en lockstep con el Producto,
según **quién opera** (diseño `lab/work/288`, aprobado por César el 2026-09-30):

| Plugin | Para quién | Skills |
|--|--|--|
| `vergis` | Operador de la plataforma | `setup` · `connect` · `publish` · `rollout` · `verify` |
| `custos` (depende de `vergis`) | Dueño del gobierno del dato | `compile` · `validate` · `enforce` · `verify` |
| `mira` (depende de `vergis`) | Quien construye Productos de Información | `compile` · `specify` · `validate` · `specialize` · `status` |

- **`vergis:ops` se reparte** por lo que contiene cada acto: infraestructura y servicios → `vergis:setup`;
  conexiones → `vergis:connect`; menú, casillas de carga, data maestra, guías, ayuda y datadoc →
  `vergis:publish`; políticas, grupos, identidad, dominios, fuentes y dueños → `custos:enforce`; specs →
  `mira:specialize`; rúbricas de Miranda → `mira:specify`. `vergis:verify` se reparte igual: la
  plataforma queda en `vergis:verify`, la RLS pasa a `custos:verify` y las vistas, drills y marcas de un
  PI a `mira:status`.
- **`vergis:upgrade` vuelve a llamarse `vergis:rollout`** y suma `retire`, `prune` y los cambios de
  arranque que exigen anillo nuevo (`ring-args`). Lo que motivó sacar el nombre en 0.41.0 —que se
  confundiera con publicar el spec de un PI— queda resuelto: eso es `mira:specialize`.
- **La primera frase de cada descripción** dice el acto y su preposición —se publica **EN** la
  instalación; `rollout` cambia la versión **DE** Vergis— y remite a la skill vecina. En los textos de
  los plugins el objeto es «la instalación»: «Mira» nombra solo al Botlet. Publicar una versión de
  Vergis (tag e imagen) no es de ningún plugin: es del mantenedor.
- **El CLI se invoca como `vergis-ops`** en las skills de los tres plugins: `plugins/vergis/bin/vergis-ops`
  carga el `vergis-ops.mjs` de siempre, y Claude Code pone el `bin/` de un plugin habilitado en el `PATH`
  de su herramienta Bash (documentado por Claude Code; medido en macOS con su control negativo). **macOS o
  Linux**: en Windows con PowerShell no hay equivalente según anthropics/claude-code#68896, no medido.
- **Lo que las skills declaran en vez de simular**, mientras falte el soporte del Producto: la prueba de
  alcance de un Conector (#391: «no pude medir el alcance»), el punto de validación de Mira en el nodo
  (#388: `mira:validate` valida en local y sella el sha aceptado en `mira-veredictos.jsonl`, junto a la
  declaración), Miranda en modo documento (#389: `mira:compile` responde «no disponible»), las
  herramientas de Custos en el Producto (#390: `custos:compile`, `validate` y la aplicación en la fuente
  responden «no pude…») y el ciclo de vida del Botlet de un PI (#392: `activate`, `deactivate` y
  `retire` responden «no disponible»).
- `vergis:connect` **no transporta secretos**: publica un archivo de conexiones solo si ningún perfil
  lleva el valor de una credencial (modos `federated` o `imds`), porque `publish` lleva el contenido
  dentro del script que corre en el host. Los perfiles `secret` quedan fuera de los plugins hasta que
  puedan referenciar su secreto en un almacén (#394).
- El mensaje de `vergis-ops publish` cuando el nodo no toma un archivo dice «Revisa /contrato» (decía
  «Mira /contrato», que se leía como el Botlet).

**Qué exige:** los nombres cambian **sin alias** —quien invocaba `vergis:ops` usa la skill de la tabla de
arriba, y quien invocaba `vergis:upgrade` usa `vergis:rollout`—. El operador instala `custos@vergis` y
`mira@vergis` **si los usa** (cada uno instala `vergis` como dependencia); el `settings.json` compartido de
un repo de operación suma sus entradas. `node` ≥ 22 tiene que ser el del `PATH` de la sesión, porque el
ejecutable arranca con `#!/usr/bin/env node`. Nada cambia en la instancia.

## 0.41.0 — 2026-09-30

### La skill `vergis:rollout` pasa a llamarse `vergis:upgrade` (#382, PR #383)

El acto de cambiar la versión del Producto por anillos (install → CN-1 → promote, con rollback) se
nombra por lo que quiere el operador: **upgrade**. El mecanismo conserva «rollout»: el verbo
`vergis-ops exec rollout …`, `deploy/rollout/` y el label `vergis.rollout.sha256`, que ya viaja dentro
de las imágenes publicadas. **Qué exige:** quien invocaba `vergis:rollout` invoca `vergis:upgrade`. No
hay alias. Nada cambia en la instancia.

## 0.40.0 — 2026-09-30

### Corregido: `vergis-ops` truncaba su propia salida al terminar (PR #381)

El CLI terminaba con `process.exit()`, que descarta lo que sigue en la cola de escritura de stdout.
Cuando el lector no drena al ritmo del CLI, esa cola existe: bajo `spawn` el stdout es un socket que se
llenó hacia los ~18 KB, y la salida llegaba **cortada por la cola y con exit 0**. Se vio en el CI del
corte (la prueba de #369 recibió 171 de 200 líneas), y en node:22 sobre Linux fallaba entre 4 y 7 de
cada 8 corridas según la máquina. Ahora el CLI sale recién cuando stdout y stderr se vaciaron (`salir`
en `lib/util.mjs`), y `tests/plugin-salida-drenada.test.ts` lo fija con un lector tardío y un control
negativo. **El costo, declarado:** el CLI ya no trunca en silencio, sino que **espera a su lector**. Uno
que nunca lee lo deja esperando hasta que cierre el pipe, y entonces sale con el código pedido.
**Qué cambia para el operador:** una medición de `vergis-ops` leída por pipe con una versión sin
publicar anterior a esta pudo ser un verde truncado, y se re-mide. **Qué exige:** nada.
### El rótulo de una columna de tabla puede derivarse del dato (#377)

`table.columns[].label` interpola `{{data.<dataset>.<campo>}}` por request, desde la primera fila del
dataset: el nombre de la columna puede seguir al contexto elegido (el caso de PI-39: con la semana 24
elegida, `W25 … W36` y `+W36`). Resuelto vacío, queda el literal sin llaves o el `field`; nunca un
`{{data.…}}` crudo (una llave que no empieza por `data.` pasa tal cual, como en `markdown_block`). Un rótulo que nombra un dataset no declarado rechaza la spec. Ver
`docs/catalogo-elementos.md` §4·sexies. **Qué exige:** nada — sin migración, sin variable nueva; un
rótulo sin llaves se sirve exactamente como antes.

### El plugin `vergis`: operar cualquier instalación desde Claude Code (#366)

**Qué es.** Un plugin de Claude Code que el Producto distribuye desde este repo como marketplace de un
solo plugin, **fijado al tag de la versión**: el plugin de la versión v conoce el contrato del nodo hasta
v, y lo posterior lo lee del nodo (`/contrato`). Trae cuatro skills —`vergis:ops`, `vergis:rollout`,
`vergis:verify`, `vergis:setup`— y el CLI `vergis-ops` (Node ≥ 22, sin dependencias), con transportes
`local`, `ssh` y `az-run-command`, un centinela por corrida y un vocabulario de salida único que distingue
«medí» de «no pude medir».

**Qué cambia para el operador.** Nada, hasta que lo instale:

```sh
claude plugin marketplace add Gegolabs/vergis --sparse .claude-plugin plugins   # --scope project en los dos
claude plugin install vergis@vergis                                               # comandos si el repo es compartido
```

y declare su instalación en un `vergis-ops.json` en el repo desde el que opera (esquema en
`plugins/vergis/schema/`; lo mínimo es `id`, `transport`, `host.root` y `rings`). El plugin **no trae
ningún hecho de ninguna instalación** —una prueba del suite lo garantiza—, y **se niega a promover** sin
un poller corriendo, sin línea base y sin un control negativo (CN-1) rojo-como-debe contra el anillo
destino: la promoción verificada deja de ser una disciplina y pasa a ser la única forma de promover con
él. Cada acto se clasifica contra el contrato vivo del nodo y lleva el gate que la instalación declara.

### La herramienta de anillos viaja en la imagen de su versión (#366)

La imagen trae `botler-rollout`, `vergis-rollout` y el generador de `ring.args` en `/app/deploy/rollout/`,
con el sha256 de cada uno en el label **`vergis.rollout.sha256`**. **Qué cambia para el operador:** la
herramienta de la versión v ya no tiene que salir de un clon del repo (que puede no estar en el tag v):
sale de la imagen, por digest, y se verifica contra el label antes de instalarla
(`docker create` + `docker cp`, o `vergis-ops exec rollout tool <v>`).

### `ring.args` se deriva del compose vivo (#366)

`deploy/rollout/ring-args-from-compose.mjs` genera `ring.args` desde
`docker compose config --no-env-resolution --format json`; viaja en la imagen, así que el host no
necesita `node`. El README de anillos deja de decir que «nada verifica» `ring.args`: **el diff contra
el vigente es la verificación**. Aborta ante un secreto inlineado o un `VERGIS_OUT` sin montar en
escritura.

### Los tags de versión son `v[0-9]*` (#366)

El workflow de build, el tag `latest` y el cotejo del corte reaccionan solo a tags con un dígito después
de la `v`. Un tag `vergis--vX.Y.Z` (el que crea `claude plugin tag`) ya no dispara el build ni mueve
`latest` (medido en un repo de prueba: `v0.0.1` disparó el workflow; `vergis--v0.0.0`, no).

### El plugin, tras su primera sombra sobre una instalación real (#369, #370, #371, #372)

- **`contract` y `recon` miden por `az-run-command` con un contrato de tamaño real (#369).** `az vm
  run-command` entrega solo los últimos ~4 KB del stdout; un resumen de contrato de 4,1 KB perdía la cabeza
  y salía 7. El transporte ahora vuelca en el host la salida que no cabe y la baja por trozos con su propio
  centinela, cotejando bytes y sha256; vale para todo verbo. Presupuesto explícito: hasta 24 trozos
  (≈ 55 KB); más, sale 7 diciendo cuántos bytes emitió el host.
- **`parity` lista toda exclusión declarada (#371)**, esté o no en el espejo, y `check` advierte la que no
  está: una exclusión sin archivo local silenciaba el host sin decirlo.
- **La memoria de los anillos se declara en el compose (#372).** El generador de `ring.args` exige
  `mem_limit` (o `deploy.resources.limits.memory`) en el servicio plantilla y se niega sin él; no hay más
  default de 1g ni `--memory`. `vergis-ops exec rollout ring-args` lo coteja antes de correr el generador,
  y `check` lo advierte.
- **`check` no marca como tag móvil una imagen que el servicio construye (`build:`) (#370).**

**Qué exige esta versión, en lo de esta sección.** Sin migración, sin variable nueva, sin cambio de
contrato del nodo. No rompe rollback. **Para derivar `ring.args`, el servicio plantilla del compose tiene
que declarar su memoria** (`mem_limit`): sin ella, el generador y `exec rollout ring-args` se niegan.

## 0.39.0 — 2026-09-24

### Corregido: «Cargando» falso de hasta 60 minutos cuando la corrida pasó por cola (frente roble, `work/281` P; PR #361)

**El hueco.** La proyección de corridas del vigilante (`intake_watch_run`) identificaba cada corrida por su `started_at`, y `RunRecord` no llevaba el id de la instancia del motor (`listInstances` lo recibía y lo descartaba). Fabric informa una corrida en cola como `NotStarted` con un `startTimeUtc` y, al sacarla de la cola, con **otro**: la proyección insertaba una fila nueva y la vieja quedaba `NotStarted` para siempre. El resolvedor se detenía en ella hasta cumplir 60 min (`maxEnCursoMs`) y `/cargar` mostraba «Cargando» para una carga cuyo `✔` ya estaba en el log. Medido en producción el 2026-09-24 (cargas de Cross Docking) y en 4 ocurrencias anteriores; ya estaba en 0.38.0 y antes.

**El arreglo.**

- `RunRecord.instanceId` (opcional): el id de la instancia de Fabric. Es la **identidad** de la corrida; `startedAt` pasa a ser un atributo que se actualiza.
- `intake_watch_run` suma `instance_id` y `superseded_by` y un índice único parcial `(slot_id, instance_id)`. Una corrida que el motor reporta con otro `started_at` **actualiza su fila** en vez de crear otra. Una fila del mismo instante sin id (vista por la versión anterior) se **adopta**.
- Las filas legadas sin id que quedaron `NotStarted` se cierran como **sustituidas** (`superseded_by`) y dejan de proyectarse; **nunca se borran**. Criterio: la sustituta es una corrida del mismo slot que ya arrancó, con `started_at` posterior y a lo más 60 min más tarde, emparejadas **uno a uno** en orden de cola; se evalúa después de escribir las corridas del tick, así que una fila legada cuya instancia el motor sigue listando ya fue adoptada y no se cierra. Probado con las 6 fantasma reales de producción.
- `corridasDelSlot` deduplica por id (sin id, por instante, como antes).

**Qué exige.** Nada. La migración es **aditiva** y no sube `SCHEMA_VERSION`: la PK sigue siendo `(slot_id, started_at)`, así que una versión anterior abierta sobre el archivo migrado (rollback) sigue escribiendo sin tropezar; lo único que haría es volver a crear fantasmas.

## 0.38.0 — 2026-09-24

### El total de cada barra apilada, rotulado (`CAP-208`; #359, PR #360)

**El hueco.** Un `distribution` apilado (`stacked: true`) no mostraba ningún rótulo de valor: los
de cada segmento se pisarían, y el motor los apagaba todos. El número que más se pide de un apilado
—cuánto suma cada barra— no se veía; había que estimarlo contra el eje. Lo pidió PI-32 (R.O.B.L.E.).

**Qué trae.**

- **Un rótulo por barra con su total** (la suma de sus segmentos), sobre la barra en vertical y a su
  derecha en horizontal; un total **negativo** va bajo su punta (vertical) o a su izquierda
  (horizontal), siempre fuera de la barra. El total suma **todo** lo dibujado, incluida la serie «(otras)» del colapso
  de series y la categoría «(otros)» del top-N: cuadra con la barra.
- **Formato**: el `format` declarado del chart; sin él, `abbr` — igual que los rótulos de valor.
- **Siempre visible**: el dominio del eje deja aire para el rótulo, y en vertical el lienzo se
  ensancha lo justo para que los totales quepan al menos en dos carriles (#97). Ninguno se oculta ni
  se solapa.
- **Tooltip**: cada segmento dice además el total de su barra — `Enero · Venta — 1,2M (total 1,7M)`.
- **Opt-out**: `totals: false` en el nodo lo apaga y deja el apilado como estaba. `totals` debe ser
  booleano (`distribution-totals-not-boolean`).

**Qué cambia para quien ya tiene apilados.** Aparecen los totales sin tocar el spec (encendido por
defecto). En vertical, un apilado con muchas barras o rótulos largos puede quedar **más ancho** que
antes. En **horizontal**, los rótulos por segmento que se dibujaban hasta ahora —el motor no los
apagaba en esa orientación, y quedaban encima del segmento vecino— **desaparecen**: el único rótulo
es el total. Las marcas de dato no cambian: sigue habiendo un `<path aria-roledescription="bar">`
por segmento, así que un instrumento que las cuente da el mismo número.

## 0.37.0 — 2026-09-24

### Corregido: una lista cuyos elementos traen espacios llega como lista (frente roble, `work/274` C1; PR #354)

**El hueco.** El sufijo `⟦…⟧` solo podía llevar una lista con valores pelados (`faltan=58,88`). Una
lista con espacios (`folio`, `rut receptor`) tenía que ir entre comillas, y un valor entrecomillado es
un escalar: la guía mostraba «folio,rut receptor» en vez de «folio y rut receptor». Y si el job
entrecomillaba cada elemento por separado, el sufijo dejaba de calzar y la línea perdía el código.

**Qué trae.** Una tercera forma de valor en el lector: la **lista entrecomillada**, dos o más
elementos entrecomillados separados por coma y sin espacios (`faltan="folio","rut receptor"`), que se
lee como `string[]` con los elementos textuales. Todo lo que ya se leía se sigue leyendo igual: un solo
par de comillas sigue siendo escalar (`filas="2,65"` → `"2,65"`), la lista pelada no cambia y una lista
mal formada sigue sin sufijo (todo o nada). Contrato: `docs/contrato-ingesta-logs.md` §2.

**Orden de despliegue.** Esta versión va **antes** que cualquier job que emita la forma nueva; un lector
anterior pierde el código entero de esa línea.

### Una familia nueva del Producto: `bloqueado-por-otro` (amplía `CAP-200`; PR #355)

**El hueco.** Un job que procesa varios archivos por corrida y se detiene por uno de ellos deja a los
demás `saltado` sin haberlos mirado. Sin una familia que lo nombre, esas líneas salían sin código y
`/cargar` le decía a quien subió un archivo sano que el proceso «no dijo por qué», que es falso.

**Qué trae.**

- **Familia `bloqueado-por-otro`, actor `nadie`**, con guía genérica: dice que el archivo no tiene
  nada que corregir, nombra al culpable (`{causante}`, siempre lista: «a.xlsx» o «a.xlsx» y «b.xlsx»),
  que se reintenta en cada carga y que vuelve a quedar detenido mientras el culpable siga sin
  resolverse. Son 14 familias del Producto. Una instancia no la puede redeclarar en `guias.familias`
  (lo rechaza la validación, como a cualquier familia del Producto).
- **Un marcador entre comillas con una lista reparte las comillas sobre cada elemento**
  (`interpolarGuia`): «{causante}» con dos archivos se lee «a.xlsx» y «b.xlsx», porque con nombres
  reales (espacios, guiones, una «y» dentro del nombre) un solo par no deja ver dónde termina cada
  uno. Un marcador sin comillas no cambia («58 y 88»).
- **Contrato `_logs/` §2 y §5:** para un escritor que ya emite el sufijo `⟦…⟧`, el código pasa a ser
  obligatorio en toda línea `saltado`/`fallido`. El lector sigue tolerando líneas sin código.

**Qué exige.** Nada: ni migración, ni env, ni ventana. Un job que todavía no emita el código se ve
como hoy. **Orden de despliegue:** primero esta versión, después el job que emite
`bloqueado-por-otro`; con una versión anterior, el código es de familia desconocida y la carga se ve
sin guía, como hoy.

### `/cargar` deja el detalle a un clic bajo la guía, distingue «reemplazado» de «en espera» y cuenta lo que es de quien sube (frente roble, work/274 C3; PR #356)

**El hueco.** Cuando una carga tenía guía, la página de quien sube dibujaba el título, el qué pasó y los
pasos, pero **no el motivo que declaró el proceso**: el motivo solo salía en la rama `fallida` sin guía.
Las guías que dicen «busca los SKU que nombra el detalle» mandaban a un dato que la página no mostraba
(medido en 14 de 14 guías de la instancia R.O.B.L.E.). Además, un archivo desplazado por otro más
reciente se veía «⏸ En espera», aunque no espera nada; y una carga `saltada` cuyo paso es de quien
sube (guía de actor `usuario`) no se contaba en la tarjeta del tipo como «necesita que hagas algo».

**Qué trae.**

- **El motivo, plegado bajo la guía** («ver el detalle»), completo, escapado y con `redactSecrets`, en
  todo estado que dibuja guía: `fallida` y `saltada`, actor `usuario` y `nadie`. Con actor `operador`
  la página sigue sin guía ni motivo (lo dice el chip de la plataforma), y sin guía la rama de siempre
  no cambia.
- **Chip propio para la familia `desplazado`**: «Reemplazado por uno más reciente», sin «Retirar». Las
  demás familias de actor `nadie` siguen en «⏸ En espera».
- **La tarjeta del tipo cuenta la `saltada` de actor `usuario`** mientras se dibuja «⏸ No se cargó»
  (no mientras se está cargando o retirando).
- **`redactSecrets` enmascara más formas de secreto**, porque el motivo llega ahora a la página de
  quien sube: tokens sueltos con prefijo conocido (`sk-…`, `sk-ant-…`, `ghp_`, `gho_`, `ghu_`, `ghs_`,
  `ghr_`, `github_pat_`, `xoxa-`/`xoxb-`/`xoxp-`, `AKIA…`), `Bearer <token>` aunque no sea un JWT, y el
  valor entre llaves de una cadena de conexión (`Pwd={…}`). Lo usan también la consola técnica y el
  correo. Control negativo sobre los logs retenidos de una instancia (79 logs, 1.867 líneas, 306
  motivos): ninguno cambia.

**Qué exige.** Nada: sin cambio de configuración, de esquema ni de entorno.

### `redactSecrets` tapa las formas de secreto que todavía se le escapaban (frente roble, work/274 C3-bis; PR #357)

**El hueco.** El juez de #356 (C3-01) midió que pasaban idénticos `sas_token=…`, `access_token=…` sin JWT, `AZURE_CLIENT_SECRET=…`, `api_key=…` y `apikey: …` (la clave iba pegada a `_` o no estaba en la lista, y `\b` no ve borde entre `_` y la letra), `?sig=…` y `SharedAccessSignature=…` de un SAS, `Authorization: Basic <base64>` y el secreto suelto de un service principal de Azure. Y `password="a b"` se tapaba a medias (C3-04). Todo eso ya se escapaba en 0.36.0; no es regresión de #356.

**El arreglo.** La clave de un par ya no exige `\b` sino que no venga pegada a una letra o un dígito; se suman `sig`, `sharedaccesssignature` y `api_key`/`api-key`/`apikey`. `Basic <base64>` se tapa cuando el valor trae un dígito, `+`, `/` o `=` («Basic information» pasa). El secreto de un SP (tres caracteres, un dígito, `Q~` y el resto) se reconoce suelto. Un valor entre comillas se tapa entero. Un valor sin comillas llega hasta el primer espacio o `;`, así que en una URL con SAS se lleva también los parámetros que siguen a `sig=`: tapar de más es el lado seguro.

**Medido.** Los 11 casos fallan con el `run-logs.ts` de 0.36.0 y pasan con este. Hay un control negativo de texto normal («Basic information», `signal=5`, «API Key» como nombre de columna). En el lab, los 306 motivos reales salen idénticos y el control de mutación tapa los 306.

## 0.36.0 — 2026-09-23

### Una sola puerta para cargar archivos, que se entiende sin manual (`CAP-205`, `CAP-206`, `CAP-207`; PR #353)

**El hueco.** Quien sube tenía que saber en qué casilla va cada archivo, cómo tiene que llamarse, qué
reemplaza y qué subir antes, y eso no estaba escrito en ninguna pantalla: la carga vivía repartida entre
Frescura y la consola de Cargas, con vocabulario de operador, la celda de estado vacía durante minutos
(la página no se refrescaba) y 17 líneas de la interfaz en voseo.

**Qué trae.**

- **`/cargar` — «Cargar archivos».** Una zona de subida general y una tarjeta por tipo de archivo,
  agrupadas por área, con el estado de su última carga. Entradas: el menú del avatar (debajo de
  «Catálogo de PIs»), la cabecera del catálogo y la primera tarjeta del home de cada dominio. Mismo gate
  que la gestión de dominio.
- **El nombre enruta, y la puerta nunca es más estricta que la subida con tipo elegido** (D-222 del lab).
  Un archivo va al único tipo cuyo `accept` calza con su nombre; si calza con dos o más —o con ninguno,
  pero hay tipos sin `accept`—, la página **pide elegir** en vez de rechazar; con el tipo elegido, la
  validación es exactamente la de 0.35.1. Solo se rechaza el nombre que ningún tipo aceptaría, con los
  nombres esperados. Antes de subir, el navegador muestra qué pasará con cada archivo (a qué tipo va, si
  hay que elegir, si ya se subió, qué dato deriva del nombre). Medido con el archivo de intake de la
  primera instancia y sus 150 subidas reales: con tipo elegido acepta las mismas 131 que 0.35.1; sin
  tipo, las 150 van a elegir (sus patrones se pisan) y ninguna se rechaza.
- **La página de cada tipo (`/cargar/<slot>`):** su **ficha** (qué es, de dónde se saca, cómo se llama,
  qué pasa con lo que ya estaba, qué va junto, qué subir antes), su zona de subida con los datos que
  pide y su ayuda, «Cargas de este archivo» con el estado de cada una en palabras de quien sube (los 14
  estados de `work/269` §4.2, con «Retirar este archivo» donde corresponde) y «Problemas frecuentes y
  cómo resolverlos». Las horas van en la zona del navegador.
- **Estado vivo:** la lista se pide cada 10 s mientras haya cargas que todavía puedan cambiar (pausa con
  la pestaña oculta) y lee solo el registro y la proyección del vigilante — ni el almacenamiento ni el
  motor. Tras subir o retirar, el vigilante observa y resuelve **ese** tipo cada 30 s mientras tenga
  cargas no finales de menos de 45 min, bajo el mismo guard anti-solape y solo en el nodo con el control.
- **Vista técnica y Frescura, separadas de la puerta:** la consola de Cargas pasa a «Cargas (vista
  técnica)» y ya no sube (enlaza la página del tipo; acepta `?tipo=`); Frescura no tiene formularios ni
  logs y enlaza **todos** los tipos de archivo que alimentan cada entidad (antes, con un proceso
  compartido, todas las filas subían a la primera casilla). `/admin/dominio/<d>/errores/<slot>` redirige a
  «Problemas frecuentes» de la página del archivo, y el correo a quien subió enlaza esa página.
- **`/contrato` lista los flujos de aviso** (`alerts`, `reports`, `cargas-usuario`, `cargas-operador`) con
  la cantidad de destinos suscritos, sin direcciones: lo que decide, en vivo, si la página puede decir
  «Le avisamos al equipo».
- **Tokens y componentes compartidos** en `server/ui.ts` (`--ok`, `--warn`, `--info`, `--wait` y sus
  fondos; chip, aviso, ficha, zona de subida, fila de carga, pasos, plegado). El catálogo importa los
  tokens en vez de duplicarlos; el amarillo de aviso deja de ser un `--yellow` sin definir.
- **Tuteo en toda la interfaz del Producto:** las 17 líneas de `server/` en voseo que quedaban y una
  del validador del DSL (búsqueda de control sobre `server/` y `packages/*/src`: 18 → 0).

**Qué cambia para quien opera.**

- **El POST de siempre (`/admin/dominio/<d>/intake/<slot>`) lo atiende la misma puerta** y vuelve a la
  página del archivo (`/cargar/<slot>`), no a Frescura ni a la consola. Consecuencia: un archivo cuyo
  nombre calza **solo** con otro tipo del usuario ya no se rechaza en la casilla elegida — **se enruta a
  ese tipo** (`work/269` D2). Lo que calza con la casilla elegida entra en ella, como en 0.35.1.
- **Claves nuevas, opcionales y con recarga en caliente** en el archivo de intake: `ficha:` por slot
  (estricto por dentro: una clave desconocida, un régimen inválido, `acumula` sin `clave` o un `requiere`
  a un slot inexistente se acusan al cargar) y `ayuda:` en un campo de `meta`. 0.35.1 las tolera (no las
  usa): el rollback no exige quitarlas (medido).
- **Ids de slot reservados:** `revisar` y `tarjetas` (subrutas de `/cargar`) se acusan al cargar el
  archivo de intake. Los ids vigentes de la primera instancia no chocan (medido).
- **`cargar` pasa a ser ruta del nodo:** una colección estática de instancia con `path: cargar` deja de
  cargar (se acusa al arrancar, como las demás rutas reservadas).
- **Cero variables de entorno nuevas y sin migración del store.** El rollback a 0.35.1 procede tal cual;
  a 0.34.0, la nota de 0.35.0 (quitar antes `cargas-operador` de `VERGIS_NOTIFY`).

**Qué NO cambia.** La autorización (el gate de la gestión de dominio), la validación con tipo elegido,
el resolvedor de estados y los guards de los jobs. Los textos que ve quien sube son los de la
instancia donde ella los declara: una `description` con jerga de operador se muestra tal cual hasta que
la instancia la reescriba.

## 0.35.1 — 2026-09-23

### 0.35.0 en producción: la puerta rechazaba todo, «CONTRADICE» sobre un landing sano y «VARADO» sobre archivos en espera (PR #352)

**Lo que se vio** (instancia R.O.B.L.E., 2026-09-23, leído en producción y reproducido con el código de
0.35.0): la puerta rechazaba **toda** subida —cinco casillas de la instancia todavía declaran
`accept: "*.xlsx"`, así que cada Excel calzaba con dos o más tipos y la garantía de disjunción, que era
incondicional, lo rechazaba (dos rechazos reales antes del rollback)—; una casilla sin corridas
conservadas por el motor mostraba «CONTRADICE» porque se esperaban en el landing archivos «sin
informe», que justamente salieron de él; y archivos declarados ✖ por su corrida, que esperan en el
landing a reintentarse, salían «⚠ VARADO … sin que ninguna corrida lo tomara».

**Qué cambia.**

- **La subida a una casilla elegida acepta SIEMPRE un nombre que calce con esa casilla**, aunque calce
  también con otras (decisión D-222 del lab): el usuario ya dijo a cuál va y el patrón lo confirma. Que
  calce con otras es un defecto de la configuración, no del archivo: queda en la auditoría
  (`tambienCalza`), en la señal de contrato de la consola («los patrones de estas casillas se pisan: …»)
  y en el log, que dice la transición en los dos sentidos. El rechazo por ambigüedad queda solo para la
  puerta sin casilla (`/cargar`, que llega con la próxima versión), donde el nombre es lo único que
  decide el destino. Por construcción, ninguna configuración de instancia vuelve la subida más estricta
  que en 0.34.0. Medido con el `slots.yaml` de la instancia y sus 150 subidas reales: 0.35.0 aceptaba 0;
  0.35.1 acepta 131, exactamente las que acepta 0.34.0 (las 19 restantes no calzan con el patrón de su
  propia casilla).
- **Solo se espera en el landing** una carga sin estado o declarada ✖/⚠: `sin-informe` nunca implica
  que el archivo siga ahí.
- **«Varado» no es un archivo en espera** (su carga declarada ✖/⚠ por una corrida) **ni el vigente**
  de un slot con `target.processed: false` — tampoco en la alerta al operador.
- La misma corrida guardada con y sin designador de zona (`…6685436` / `…6685436Z`) se lee como una.

**Qué exige al operador:** nada nuevo — sin migración, sin variables de entorno, sin claves nuevas. El
rollback a 0.35.0 es posible (mismo esquema); a 0.34.0 vale la nota de 0.35.0: quitar antes el flujo
`cargas-operador` de `VERGIS_NOTIFY`, que 0.34.0 rechaza al arrancar.

## 0.35.0 — 2026-09-23

### El estado de cada carga dice la verdad: solo lo declarado y lo registrado, y avanza hasta un final (PR #351)

**El hueco.** Medido sobre las 141 cargas aceptadas de la primera instancia (arnés de replay contra su
registro, 79 logs y los listados reales), **70 mostraban un estado falso**, por seis mecanismos:

- **(A)** un archivo procesado terminaba «✕ Falló» porque una corrida **posterior**, que no lo nombraba, falló (11);
- **(B)** el primer rechazo o espera se escribía como definitivo aunque el archivo se cargara después (24);
- **(C)** un retiro no cerraba la carga: solo se entendía una de las tres formas del nombre en `_retirado/` (22);
- **(D)** una re-subida con el mismo nombre tampoco (9);
- **(F)** «salió del landing tras una corrida Completed» se leía como «se cargó», y los dos casos eran archivos apartados sin cargar (2);
- **(G)** «varada» —una edad— se escribía como resultado (2).

A eso se suman dos defectos de lectura: el lector cortaba el nombre en « - » (`20260921 - Recepción….xlsx`
se leía `20260921`) y el resolvedor ignoraba la corrida que ya estaba en curso cuando se subió el archivo.

**Qué trae (`CAP-202`, `CAP-203`, `CAP-204`):**

- **Resolvedor por construcción** (`resolverEstadoDeCarga`, puro): el estado es solo lo que el job
  declaró de ESE archivo (buscado por su nombre conocido, no por el corte del lector) más los actos
  registrados — re-subida, retiro en `_retirado/` en sus tres formas, reversión, «Deshacer». La
  ausencia de declaración nunca es un resultado: en el landing es «sin estado», fuera de él es
  `sin-informe`. Queda **un** puente cerrado para las cargas anteriores al contrato `_logs/`, anclado a
  `contrato_desde` (declarado por slot), nunca a los logs que sobreviven a la poda.
- **El estado avanza hasta uno final** (`procesada`, `retirada`, `reemplazada`, `deshecha`) con
  historia de intentos (tabla nueva `intake_intento`). Un estado final no cambia; uno intermedio cambia
  solo con su intento registrado. Los estados nuevos se muestran en la consola.
- **Lector (`parseRunFileOutcomes`)**: el corte ASCII « - » vale solo si su izquierda termina en una
  extensión de archivo.
- **Consola de Cargas**: «Recibido» y «⏳ Cargando» en vez de una celda vacía; los estados nuevos con
  su fecha; el motivo del **rechazo en la puerta** («No se recibió» + por qué); cada corrida dice qué
  tomó de este tipo de archivo; el `state=[dead]` del motor va plegado; «Vigente» para el slot cuyo
  proceso no archiva; una **señal de contrato** (lo que salió del landing fuera de `_retirado/`, lo
  declarado «no cargado» y archivado igual, la falta de `contacto`, los nombres del registro que calzan
  con dos tipos).
- **Aviso de duplicado veraz**: cita la carga **más reciente** con ese contenido y su estado; dice «no
  cambia nada» solo si esa carga se cargó y ninguna posterior del mismo nombre la pisó.
- **La puerta**: normaliza el nombre a NFC antes de validar, registrar y aterrizar; **rechaza** un
  nombre que calza con dos o más tipos de archivo; y a un nombre que ya se recibió y hoy no calza con
  ninguno le dice que ese archivo cambió de nombre. Tras cada recarga, el lazo mide qué nombres del
  registro calzan con dos o más tipos y lo deja en el log y en la consola.
- **Aviso al operador por carga**: flujo nuevo `cargas-operador` en `VERGIS_NOTIFY` (una notificación
  por carga `sin-informe` o con guía de actor operador, deduplicada). El aviso al usuario dice «Le
  avisamos al equipo» **solo** si hay un destino suscrito; si no, «Avísale a {contacto}»; sin ninguno,
  nada. La línea de actor `operador` de las guías deja de afirmar «el equipo ya fue avisado».
- **`expectedInLanding`** ya no espera archivos de cargas en estado final: un proceso cuyo motor dejó de
  conservar corridas no vuelve a gritar «CONTRADICE» sobre cargas procesadas.

**Qué exige al operador.**

- **Migración aditiva** del store de gobierno: tabla nueva `intake_intento` y cuatro columnas anulables
  en `intake_upload` (`desenlace_final`, `evaluado_hasta`, `operador_avisado_at`, `acto_at`). **No** sube
  `SCHEMA_VERSION` y **no rompe rollback**: 0.34.0 abre y escribe el archivo migrado (medido). Lo que
  0.34.0 escriba durante un rollback vuelve a evaluarse al volver a esta versión.
- **Al estrenar, el lazo reevalúa en silencio** los estados que escribió la versión anterior (sin
  correos): cada uno que cambia queda guardado como intento `registro-v1`.
- **Cero variables de entorno nuevas.** Claves nuevas, todas opcionales y con recarga en caliente, en el
  archivo de intake: `contacto:` (raíz, heredable por slot), `contrato_desde:` y `target.processed:
  <ruta> | false` por slot. Sin `contrato_desde` no hay puente histórico (fail-closed: esas cargas
  quedan `sin-informe`). Flujo nuevo opcional `cargas-operador` en `VERGIS_NOTIFY`.
- **Orden**: esta versión antes de declarar las claves nuevas de la instancia. Una versión anterior
  tolera las claves nuevas del archivo de intake (no las usa), **pero no el flujo `cargas-operador`**:
  0.34.0 rechaza en el arranque un evento de `VERGIS_NOTIFY` que no conoce. En un rollback a < 0.35.0,
  quitar ese flujo primero.

**Qué NO cambia.** Los guards de los jobs, las rutas y la autorización de la consola. `varada` ya
escrito se lee igual; esta versión no lo produce más.

Contrato: [`docs/contrato-ingesta-logs.md`](docs/contrato-ingesta-logs.md) §3, §4 y §5 (puntos 6–8).

## 0.34.0 — 2026-09-23

### Guías de carga: cuando un archivo no entra, el usuario lee qué pasó y qué hacer (issue #346, PR #350)

**El hueco.** La consola de Cargas le mostraba a quien subió un archivo el motivo **técnico** del job,
exacto y útil para el operador, pero sin decirle qué hacer — y recortado a 300 caracteres. En el caso
que abrió el issue (instancia R.O.B.L.E., 2026-09-22), el motivo del maestro de tiendas medía 508 y el
recorte se comía justo lo accionable («Pedir el maestro actualizado»); el usuario reintentó unas 20
corridas y terminó pidiendo una reunión. Y una falla del **proceso** se le presentaba con el mismo tono
que un archivo mal armado.

**Qué trae (`CAP-199`, `CAP-200`, `CAP-201`):**

- **Código estable en el contrato `_logs/`.** La línea de desenlace admite un sufijo opcional al final,
  `⟦<familia>[/<especifico>] clave=valor …⟧`, con los datos del caso (valores pelados, o entre comillas
  si llevan espacios). El lector lo extrae anclado al final, persiste `codigo` + `params` y deja el
  motivo **sin** el sufijo. Un sufijo que no calza entero no existe: la línea se lee como antes.
- **13 familias del Producto con su ACTOR** (usuario · operador · nadie) y una guía genérica cada una.
  El actor vive en la familia y ninguna guía lo cambia: es el dato que tiene que ser verdadero aunque
  el texto esté mal redactado.
- **Catálogo de guías de la instancia** en el bloque raíz `guias:` del **mismo** archivo de intake
  (`VERGIS_INTAKE`): `familias` propias (actor obligatorio) y `entradas` por código, opcionalmente por
  slot. Validado al arrancar y en la recarga en caliente, que conserva las guías vigentes si el bloque
  viene roto. La guía se resuelve **al mostrar**: corregir una guía mejora las cargas pasadas.
- **Lo que se ve:** la celda Desenlace muestra actor, título, qué pasó y qué hacer, con el motivo
  técnico **completo** plegado en «Detalle técnico»; una página **«Errores frecuentes»** por casilla
  (`/admin/dominio/<id>/errores/<slot>`, mismo gate que Cargas) ordenada por frecuencia de 90 días; el
  correo a quien subió usa la guía (con actor `operador` no le pide corregir nada); y una **señal de
  cobertura** por casilla para el operador (desenlaces de 30 días sin código, con la genérica, o de
  familia desconocida).

**Qué NO cambia:** sin código, la celda y el correo son los de siempre — con una sola diferencia
aditiva: si el motivo pasaba de 300 caracteres, ahora el completo queda a un clic. `sin-informe` y
`varada` no cambian. Los guards no se aflojan: el catálogo explica rechazos, no los evita.

**Qué exige al operador:**

- **Migración aditiva** del store de gobierno: dos columnas anulables en `intake_upload`
  (`desenlace_codigo`, `desenlace_params`). Compatible hacia atrás dentro de la ventana de retención;
  **no** sube `SCHEMA_VERSION` y **no rompe rollback**.
- **Cero variables de entorno nuevas**, cero cambios de compose. El bloque `guias:` es opcional.
- **Orden de despliegue: el Producto va antes que los SJDs.** Primero esta versión, **después** los jobs que emitan el sufijo `⟦…⟧` (en R.O.B.L.E., el H4 de TX-21 espera a que 0.34.0 esté activa). Un
  job con sufijo sobre una versión anterior no pierde el desenlace, pero el sufijo se le muestra al
  usuario como texto dentro del motivo.

Contrato: [`docs/contrato-ingesta-logs.md`](docs/contrato-ingesta-logs.md) §2 («El sufijo opcional»),
§3 y §7.

## 0.33.3 — 2026-09-22

### La sonda de `@read_only` del gate de la Consola medía nada: `batch()` no liga parámetros (issue #344, PR #345)

**El hueco.** La condición **(d)** del gate —*¿el motor honra `@read_only`?*— emitía su control
positivo y su ataque con `request.batch(...)` después de cargar los parámetros con `.input(...)`. En
`node-mssql`, **`batch()` no liga parámetros**: el SQL viaja crudo y `@vergis_sc_0` llega al motor sin
declarar, así que el prelude moría con el **15600** antes de medir absolutamente nada. Resultado en
producción el 2026-09-22 (0.33.2): **los ocho Conectores rechazados** con «no se pudo medir si el
motor honra `@read_only`», y ningún log decía por qué. La sonda **nunca había corrido en
producción**: hasta 0.33.2 la condición (b) fallaba antes de llegar a (d).

**Medido bajo el principal de consola real contra `wh_presupuesto`:**

```
M1  batch() + input   =>  ERROR 15600  «An invalid parameter or option was specified for procedure 'sp_set_session_context'»
M2  query() + input   =>  OK           — la MISMA sonda, parametrizada por sp_executesql
M3  query() ataque    =>  ERROR 15664  — @read_only SIGUE honrado bajo sp_executesql
```

El serving y la ejecución real de la Consola ya usaban `query()`; **solo la sonda se había quedado en
`batch()`**.

**Qué cambia.**

1. **`batch()` → `query()`** en el control y en el ataque. Lo demás, igual: conexión propia y
   descartable, control positivo primero, ataque en sesión nueva.
2. **El fallo del instrumento deja de ser mudo.** `sondaReadOnly()` devuelve `{ veredicto, error? }`;
   el gate publica el error en `medido.readOnlyError` y lo **cita en el motivo**: «no se pudo medir si
   el motor honra `@read_only` (15600: …)». *Un instrumento que no sabe reportar su propio fallo
   produce datos con cara de verdad* — éste lo hizo en ocho Conectores.
3. **Un ataque que falla por otra razón ya no se lee como `honra`.** Solo el rechazo por `read_only`
   (15664) prueba que el motor lo honra; cualquier otro fallo es `indeterminado` con su error, porque
   es un ataque que no llegó a correr.

**El hueco de método, cerrado.** La sonda de producción **nunca se había ejercitado contra un
motor**: `lab:proof` C2 mide el *mecanismo* con SQL propio del arnés, y por eso estaba verde mientras
la sonda real moría en su control positivo. La sección nueva **C2b** llama a la función real
(`abrirSesionConsola().sondaReadOnly()`) contra el motor del lab con un perfil `consola`, por un seam
de conexión que solo sustituye la credencial. Es **discriminante**, y las dos corridas están hechas:
con `batch()` da `indeterminado — 15600: An invalid parameter…` (✗ 2 fallos); con `query()` da
`honra` (✓ sin fallos).

Corrección de `CAP-198`; no hay capacidad nueva.

## 0.33.2 — 2026-09-22

### La Consola admite una segunda forma de cobertura: `DENY SELECT` de objeto (issue #342, PR #343)

**El hueco.** La condición (b) del gate exigía que **toda** tabla base del almacén tuviera
`SECURITY POLICY`. Es correcto para el Silver, pero los almacenes tienen tablas que **el pipeline lee
y la Consola no debe ver** —`_migrations`, `_bak_*`, `raw_*`—, y para ésas una política de fila
`deny` es **peligrosa**: la RLS aplica a todos los principales por igual, así que un `deny` sobre
`_migrations` dejaría al runner de migraciones viendo cero filas y **re-aplicando migraciones sobre
producción**. El resultado era un almacén entero sin Consola, o un remedio peor que la enfermedad.

**Qué cambia.** Una tabla base queda cubierta si tiene `SECURITY POLICY` **o** si el principal de
consola **no tiene `SELECT`** sobre ella: *lo que no se puede leer no puede filtrar*. El instrumento
es `DENY SELECT ON <tabla> TO [<principal de consola>]` — de **objeto** y de **un** principal: lo
cumple el motor, y el pipeline ni se entera.

**Medido en producción** el 2026-09-22 sobre `wh_presupuesto`, con premisa y control negativo:

```
PREMISA  consola puede leer _migrations: 1 | serving: 1
DENY     aceptado por Fabric
EFECTO   consola puede leer _migrations: 0 | serving: 1
LECTURA  el MOTOR rechaza el SELECT de la consola (error de permiso, no un parser)
CONTROL  serving sigue leyendo 1 fila
```

Y reproducido en el arnés T-SQL local (`npm run lab:proof`, sección **C4d**) con control positivo y
negativo en la misma corrida: con el `DENY`, el Conector pasa; con el `REVOKE`, vuelve a bloquear.

**Tres detalles que no son decoración.**

1. **Fail-closed sobre la sonda.** La comprobación corre **bajo el principal de consola** —tener o no
   `SELECT` es una propiedad de ése y de ningún otro— con `HAS_PERMS_BY_NAME(<objeto>,'OBJECT',
   'SELECT')`. Si devuelve `NULL` o la consulta falla, la tabla **no** cuenta como cubierta y el
   motivo lo dice («no se pudo medir el permiso»), igual que el `unknown` de #341.
2. **El motivo distingue las tres poblaciones** —`N con política · M excluida(s) por permiso ·
   K sin cobertura`— y **solo K bloquea**. `/contrato.consola` las publica en `medido`, y un Conector
   **ofrecible** que apoya parte de su cobertura en el `DENY` **también** lleva motivo: «se ofrece» y
   «se ofrece porque M tablas están excluidas por permiso» son dos hechos distintos, y el segundo es
   el que un operador tiene que poder auditar.
3. **El árbol de esquema no las lista.** `/consola/<ref>/esquema` filtra las excluidas por permiso: no
   se ofrecen, no se muestran — ofrecer en el árbol lo que la ejecución va a rechazar es una promesa
   que la ejecución no cumple.

**Costo.** **Un RTT por Conector**, y solo cuando hay tablas sin política: los nombres viajan en un
`VALUES` y el motor evalúa la función escalar por fila. Con el terreno entero gobernado la consulta
**no se emite** — cero RTT adicionales sobre 0.33.1.

Extiende `CAP-198`; no es capacidad nueva.

## 0.33.1 — 2026-09-22

### El gate de la Consola no puede ver el gobierno bajo el principal de consola (issue #340, PR #341)

**Qué pasaba.** La condición (b) del gate —«toda tabla base tiene `SECURITY POLICY`»— preguntaba
bajo el **principal de consola**, que por diseño es el de menos permisos. `sys.security_policies`
está **filtrada por permiso**: ese principal lee **cero filas** mientras enumera `sys.tables` con
normalidad. El gate concluía que NINGUNA tabla estaba protegida y rechazaba **todos** los
Conectores, con una razón falsa: en producción, `0/8 ofrecibles` y 68 tablas reportadas como
desgobernadas donde las que de verdad faltaban eran 37 — con **31 políticas habilitadas invisibles**
para el sondeador. No hubo fuga: el gate falló cerrado, que es la dirección correcta.

**Qué cambia, en dos cosas.**

1. **El gobierno se sondea bajo el principal de SERVING.** Es una propiedad del **terreno**, no del
   principal de consola: preguntársela a él era preguntarle a quien no puede saberlo. Lo que sí es
   suyo —que no pueda escribir (a), que no herede `UNMASK` (c), que el motor le honre `@read_only`
   (d)— se queda donde estaba, bajo él. Las dos poblaciones no se mezclan.
2. **La ceguera se volvió detectable, y falla como NO MEDIDO.** Con tablas base presentes y cero
   políticas visibles, el gate ya no concluye «no hay política»: verifica con `HAS_PERMS_BY_NAME`
   que el principal que sondea pueda leer la vista, y si no puede rechaza el Conector diciendo **«no
   se pudo medir el gobierno»**, con la remediación que corresponde —conceder visibilidad de
   metadatos, **no** declarar políticas nuevas—. `/contrato` publica el estado en
   `medido.gobiernoVisible` (`visible` · `blind` · `unknown`). Ver **al menos una** política sigue
   siendo prueba positiva y ahí la guarda no se paga.

**Medido** en el arnés T-SQL local (`scripts/tsql-lab-proof.ts`, sección **C4c**, con control
positivo y control de la guarda en la misma corrida): sobre el mismo terreno gobernado, `sa` ve 6
políticas y el principal de solo lectura ve 0 enumerando 7 tablas; la guarda dice `visible` y `blind`
respectivamente; con `GRANT VIEW DEFINITION` el mismo principal pasa a ver las 6 y el Conector vuelve
a ser ofrecible. **Hallazgo de paso:** el arnés no reproducía el bug porque su principal de consola
tenía `GRANT VIEW DEFINITION` — un laboratorio más privilegiado que la producción mide otra cosa. El
grant se quitó.

El comportamiento fail-closed **no cambia**: un Conector que no se puede medir se sigue rechazando.
Lo que cambia es el motivo, y que ahora es verdadero.

## 0.33.0 — 2026-09-22

### El nodo genera el catálogo del esquema de datos: el Datadoc (`CAP-197`, issue #304, PR #338)

**Opt-in por `VERGIS_DATADOC=1`.** Sin la env, la superficie del nodo es **exactamente** la de
0.32.0: ninguna ruta nueva, ningún lazo, ningún prefijo reservado, ninguna sección en `/admin` ni en
`GET /contrato`. Con la env y un motor que no es `fabric`, el arranque **falla nombrando las dos** —
la introspección que el catálogo necesita es `INFORMATION_SCHEMA` + `sys.*` de un SQL endpoint, y
degradar en silencio dejaría un botón que no puede funcionar.

**Qué hace.** Mide cada conexión de `VERGIS_CONNECTIONS` en modo estrictamente de solo lectura
—qué objetos existen, su forma, su gobierno y su linaje vista→base, que sale de `sys` y no de un
regex sobre la definición—, la cruza con las specs de los PI (quién lee), el registro de fuentes
(de dónde viene y cada cuánto cambia) y dos declaraciones nuevas de instancia, y emite un sitio
estático multi-página con URL estable por entidad. Se sirve en `/datadoc/` por el **mismo**
`resolveStatic` de `CAP-195`: misma contención de ruta, misma lista blanca de tipos, misma
autorización (la del catálogo).

**Frontera con `CAP-195`.** Aquélla sirve lo que la **instancia** declara; ésta sirve lo que el
**nodo produce**. Por eso el Datadoc es una colección propia del nodo y no una entrada de
`VERGIS_STATIC`: el directorio de salida es estado del Producto bajo `VERGIS_OUT`, y si lo declarara
la instancia se rompería el día que ese layout cambie, sin que el Producto pueda avisar. Mientras la
capacidad está encendida, el prefijo `datadoc` queda reservado y una colección de instancia con ese
nombre se omite con aviso.

**Los conteos de filas, que es donde esto podía filtrar.** Un `COUNT(*)` sobre una tabla gobernada
**es** información que la RLS protege. La regla es no preguntar: el `COUNT_BIG` se emite solo sobre
tablas sin política o con política demostradamente allow-all, y a una filtrada o indeterminada **no
se le emite la consulta**. La protección no depende de que la respuesta venga filtrada — si el
Service Principal del nodo estuviera exento del predicado, algo **no verificado** en Fabric, llegaría
completa.

⚠ **La clasificación es por la forma COMPLETA de la definición, jamás por substring.** Medido contra
el compilador (`packages/policy/src/fabric.ts`): el literal `SELECT 1 AS vergis_allowed` se emite en
**las dos** ramas — la allow-all sin `WHERE` y la filtrada con él. Clasificar por substring marcaría
toda tabla con RLS real como abierta y publicaría su conteo. El test que lo mide usa el fixture del
propio compilador y falla si sale `abierta`.

**El build rancio no publica conteos.** El Producto no aplica las políticas —las aplica la
instancia—, así que una tabla puede pasar de abierta a gobernada sin que el nodo se entere y el build
cacheado seguiría publicando el número que calculó cuando todavía era legítimo. Por eso
`reloadGovernance` marca el catálogo como rancio y **lo vuelve a dibujar sin conteos**, desde los
modelos ya medidos y sin tocar la red; la página lo declara y la marca se retira con la próxima
generación.

**Esquemas por LISTA BLANCA** (`dbo` por defecto), no por lista negra. Medido: `wh_finanzas` trae un
esquema `queryinsights` con seis vistas —el historial de consultas de Fabric— que un
`NOT IN ('sys','INFORMATION_SCHEMA')` deja pasar y el catálogo publicaría como entidades.

**Degradación honesta.** Una conexión que no responde conserva su medición anterior y el sitio la
marca «NO medida en esta corrida», con la fecha vieja y el motivo, en la portada, en su dominio y en
cada una de sus entidades. Una conexión declarada y nunca medida aparece igual en el sello: su
ausencia se leería como «no existe». Un sub-error —`sys.security_policies` denegada— no invalida la
conexión: se declara, y todas sus tablas quedan `indeterminada`, por lo tanto sin conteos.

**Nunca se inventa.** Sin `VERGIS_WRITERS`, «escritor no declarado». Sin `VERGIS_SEMANTICA`, «sin
descripción». Sin `domains[].connections`, la conexión se presenta como **dominio técnico** rotulado
por su `database_ref` — no se infiere por parecido de nombre. La clasificación de una entidad sale de
hechos medidos (es vista / tiene lector, escritor vigente o política / nada de lo anterior); las
convenciones de nombre de una instancia no entran al motor y se expresan con `clase:` por entidad.

**Envs y superficie nuevas:**

| Qué | Dónde |
|--|--|
| `VERGIS_DATADOC=1` | Enciende la capacidad. Exige `VERGIS_ENGINE=fabric` |
| `VERGIS_WRITERS` | `writers: [{ id, conexion, tipo, estado, disparo, tablas[], proceso?, lee?, notas? }]`. En `RELOADABLE_SLICES` |
| `VERGIS_SEMANTICA` | `semantica: { portada?, seguridad?, conexiones: [{ conexion, intro?, joins?, entidades? }] }`. En `RELOADABLE_SLICES`. **Texto plano**: se escapa todo y solo se admite el acento grave |
| `domains[].connections` | Qué conexiones realizan el dominio. Una conexión pertenece a lo sumo a un dominio (dos que la reclamen es error fatal del archivo) |
| `GET /datadoc/` | El sitio. Sin build todavía, una página del nodo que dice «aún no generado» en vez de un 404 pelado |
| `/admin/datadoc` | Estado (build servido, sello por conexión, avisos), **Generar** (todo o una conexión, con CSRF, single-flight, 409 sin control) y ajustes (schedule y política de conteos, en el store de settings) |
| lazo `datadoc` | Cadencia de chequeo de 5 min; se arma solo con el plano de control. La generación escribe en `VERGIS_OUT`, que es sustrato compartido |
| `GET /contrato` | Sección `datadoc` con el build vigente, el sello por conexión, el schedule y la marca de rancio |

**Caché en disco:** `modelo/<ref>.json` por conexión, `sello.json`, `build-<ts>/` inmutables y
`current` como symlink relativo que se mueve con `rename(2)`. La atomicidad de ese swap se **mide**:
un lector en bucle sobre `realpathSync(current)` durante 200 publicaciones no ve un solo `ENOENT`.
Se conservan los dos últimos builds, y la poda nunca toca nada fuera de `build-*` ni el que `current`
está sirviendo.

**Lo que NO hace:** no cambia `resolveStatic`, `parseStaticConfig` ni `RUTAS_DEL_NODO`; no cachea el
sitio en memoria; no agrega la entrada al menú del avatar (eso lo declara la instancia con
`VERGIS_MENU`); y no genera en un nodo sin el plano de control aunque el disparo llegue por el lazo.

Ejemplos de los dos YAML: `examples/instance/writers.yaml` y `examples/instance/semantica.yaml`.

### Consola SQL: T-SQL libre sobre un Conector, acotado por la misma RLS que un PI

**Qué trae (issue #306, PR #337, `CAP-198`):** una superficie de Ingeniería —`GET /consola`, tras el flag
`VERGIS_CONSOLA_ENABLED` y un scope de grupo— donde se elige un Conector registrado, se escribe T-SQL
y se ve el resultset **viendo exactamente las filas que un PI le mostraría a esa persona**. Ejecuta
bajo un **principal de consola propio de cada Conector** (sub-perfil `consola` de
`VERGIS_CONNECTIONS`), con los claims en `SESSION_CONTEXT` marcado `@read_only = 1` y una **conexión
dedicada que se cierra**; jamás bajo el Service Principal del serving, que es Admin de los workspaces
—bajo él un `SELECT` ad-hoc es bypass completo—. Toda ejecución deja entrada en un log append-only
propio, con el actor del **gate** y los nombres de los claims, nunca sus valores.

**Ninguna garantía vive en un parser.** Lo que garantiza que no se escriba son los permisos del
principal, y el nodo los **mide** por Conector al arrancar y tras cada recarga de conexiones,
fail-closed: un Conector se ofrece solo si (a) su principal no puede escribir, (b) toda tabla base
tiene política nativa, (c) no puede desenmascarar y (d) el motor honra `@read_only`. Cualquier
medición que no se pueda hacer apaga el Conector, y `GET /contrato` publica el veredicto **con su
motivo, por Conector**.

**Un Conector con reglas de columna NO se ofrece, y está medido por qué:** bajo SQL libre el predicado
se evalúa contra el **valor real**, así que una columna enmascarada se infiere sin verse nunca
(`WHERE rut LIKE '33.%'`, `BETWEEN`, `ORDER BY`; arnés `lab:proof` sección C3, con control de premisa,
positivo y negativo). Es un límite del DDM que ninguna doctrina de `UNMASK` toca. No se ofrece «con
advertencia»: una advertencia sobre una fuga es una fuga con cartel.

**Límites:** `VERGIS_CONSOLA_MAX_ROWS` (5000, corte por streaming — nunca envolviendo el SQL),
`VERGIS_CONSOLA_TIMEOUT_MS` (60 s), una consulta en vuelo por identidad, y
`VERGIS_CONSOLA_MAX_CONCURRENTES` con default **1: una consulta a la vez en el nodo**, porque la
Consola compite por la misma capacidad que está sirviendo los PIs. Export CSV · JSON · XLSX
**client-side** sobre lo que se vio (el XLSX es un escritor propio de ~120 líneas, sin dependencia y
sin compresión: un ZIP `stored`, para no apoyarse en `CompressionStream` sin haberlo medido).

**Solo `engine=fabric`.** ClickHouse queda fuera **por alcance, no por límite del motor**: sus claims
viajan por el mismo canal que el usuario puede tocar, y el canal exclusivo del nodo existe pero exige
rediseñar el transporte.

**Apagada —el default— la superficie es cero:** ni rutas, ni entrada de menú, ni sección de contrato
más allá de `{enabled:false}`.

### Verificación offline de las cadenas de auditoría

**Qué trae (#306 · I9):** `verifyChainLines(lines)` en `@vergis/botler` y
`scripts/verify-audit-chain.ts`. Los logs longevos corren en modo `retain:false`, así que
`AppendOnlyLog.verifyChain()` no tiene nada que recorrer y la cadena vive en el ARCHIVO: hasta ahora
nadie la verificaba, ni la del admin. Un archivo ausente no es un fallo y se dice; uno ilegible sí, y
se distingue —«no pude leer» no se colapsa con «leí y está bien»—.

### `sessionContextPrelude` acepta `@read_only` (aditivo)

**Qué trae (#306):** una opción `{ readOnly: true }` que emite `@read_only = 1`. El prelude del
**serving** no cambia ni un byte con el default, y hay un test que lo afirma: lo comparten todos los
PIs de la instancia y una superficie nueva.

## 0.32.0 — 2026-09-21

### El guard de escritura concurrente del store mira el CONTENIDO, y un store degradado sale en `/healthz`

**Qué cambia (#299):** el fencing de los stores embebidos ya no declara escritura ajena por un cambio
de **inodo**. La huella que compara sigue teniendo inodo, tamaño y `mtime`, pero ahora como **vía
rápida**: si los tres coinciden, nada se movió y no se lee nada; si el tamaño cambió, hay bytes
distintos y aborta sin leer; y si el tamaño es el mismo pero el inodo o el `mtime` se movieron, el
veredicto lo da el **sha256 de los bytes del archivo**, no el metadato. Además, un store degradado
—condición **terminal**: el nodo no vuelve a escribir hasta reiniciarse— pasa a verse en `GET
/healthz`: `ok:false`, `phase:"degraded"` y el bloque de conteo `stores: { degraded: N }`, que solo
aparece cuando `N > 0`.

**Por qué:** medido con control de dos brazos (`deploy/carga/CORRIDAS.md` §3). Con `VERGIS_OUT` en un
**bind-mount de macOS**, el `statSync` posterior al propio `rename` del nodo devuelve un inodo
distinto con el **mismo tamaño y el mismo `mtime` al microsegundo**: el guard se declaraba ajeno a su
propia escritura y la siembra de 5.000 `POST` murió a los 819, con el nodo devolviendo 500 para
siempre. El mismo binario con un **volumen nombrado**: 5.000/5.000, repetido. Y como `/healthz`
seguía diciendo `serving` y `ok:true`, ni el conmutador de anillos ni un balanceador sacaban a ese
nodo de rotación.

**Qué se sigue detectando:** todo escritor ajeno que deje **bytes distintos** de los que este handle
dejó. El único caso que el contenido no distingue es que el otro haya escrito bytes **idénticos**, y
ahí no hay nada suyo que este volcado pueda borrar. El adversario que importa —otro nodo del plano de
control— no puede empatar ni por casualidad: cada persist estampa `control_meta` con su `writer` y su
`written_at`, así que dos volcados distintos difieren en bytes aunque coincidan en tamaño, `mtime` e
inodo. Los tests lo miden en los dos sentidos: el falso positivo del bind-mount (misma huella, mismo
contenido) deja de disparar, y su **control positivo** (misma huella, contenido de un escritor rival)
sigue disparando y conservando lo que el rival escribió.

**Qué exige:** nada en la instancia — ni env, ni migración, ni cambio de esquema del store. **Sí
cambia el predicado del borde**: un nodo con un store degradado pasa de `phase:"serving"` a
`phase:"degraded"`, así que el conmutador de anillos y el poller de cortes lo verán caer. Eso es lo
buscado (antes ese nodo se quedaba en rotación devolviendo 500 en cada escritura), pero conviene
saberlo antes de promover.

**Costo:** cuando los metadatos se mueven sin cambiar el tamaño, el guard **lee el archivo** para
hashearlo — un read del tamaño del store por persist. En un sustrato sano no ocurre nunca; en un
bind-mount que churnea inodos ocurre en cada persist, y es el precio de no degradar el nodo. La
recomendación de operación no cambia: para `VERGIS_OUT` con escritura sostenida, **volumen nombrado,
no bind-mount**.

### El aviso por `VERGIS_INSTRUMENTOS_DIR` solo se emite si el nodo hospeda un Let de Daftar

**Qué trae:** la línea `VERGIS_INSTRUMENTOS_DIR no está definida…` se emitía en **todo** arranque sin
esa env, incluidas las instancias de Mira pura, que no hospedan ni un Let de Daftar y no tienen nada
que hacer al respecto. Ahora el aviso se decide **después** del descubrimiento y contra el padrón: se
emite si —y solo si— falta la env **y** al menos una spec descubierta es de la familia `daftar`, y
entonces nombra la familia, cuántos Lets quedan sin catálogo y con qué slug. El predicado
(`avisoEnvDeFamilia`) es una función pura en `server/proto-registry.ts`, del mismo corte que
`catalogoSinDatosGobernados`. Cierra el issue #297.

**Por qué:** observado en la promoción de R.O.B.L.E. a 0.27.0 (2026-09-06). Un aviso de arranque
existe para que el operador **actúe**; el que se emite cuando no hay nada que hacer entrena a ignorar
la franja de avisos, y el día que aparezca uno real pasará desapercibido. Silenciarlo siempre habría
sido igual de malo con el daño diferido: un nodo de Daftar sin volumen montado sirve un catálogo
vacío y merece la línea entera.

**Qué exige:** nada. Ningún cambio de conducta, de env ni de contrato — solo cambia qué se lee en el
log de arranque. Para una instancia de Mira, una línea menos; para una de Daftar sin la env, la misma
advertencia, mejor nombrada. **Límite declarado:** el padrón se evalúa **al arrancar**, igual que el
predicado de nodo-sin-motor-de-datos, así que una spec de Daftar agregada en caliente a un nodo que
arrancó sin la env no vuelve a disparar el aviso hasta el próximo arranque.
### El ítem «Miranda» del menú del avatar deja de desaparecer en `/admin` y en `/impresiones`

**Corrección, sin capacidad nueva.** Quien tenía el scope de Miranda veía su entrada en el menú de
identidad **solo en el catálogo**: al entrar a `/admin` o a «Mis impresiones» el ítem desaparecía, y
volvía al salir. No era un permiso que se evaluara distinto — era que en esas dos pantallas nadie lo
evaluaba.

La causa no es un prop olvidado: es que el menú de identidad se armaba **una vez por pantalla**. Cada
marco llamaba al componente compartido con los datos que tenía a mano en su propio archivo, así que
una propiedad nacida en uno no llegaba a los otros salvo que alguien la propagara a mano — el mismo
reparto que ya había obligado a que las secciones declaradas por la instancia (`VERGIS_MENU`) se
cablearan tres veces. Ahora la pregunta «¿esta identidad ve Miranda?» tiene **una sola definición**,
resuelta por identidad y en el momento de pintar, que las tres pantallas comparten; una pantalla nueva
la recibe o no pinta avatar. Cierra #307.

Sin efecto sobre quién puede **usar** Miranda: el gate de `/miranda` no cambia, y fuera de la
instancia que la tiene encendida el menú es byte a byte el de antes.
### El nodo publica sus novedades: `/novedades` sirve el CHANGELOG embarcado

**Qué trae:** una ruta `/novedades` que renderiza como página el `CHANGELOG.md` que viaja **dentro de
la imagen** (`/app/CHANGELOG.md`, #229), con el marco de la plataforma —avatar, tema persistido, cero
CDN— y **la misma autorización que el resto del nodo**: el token del gate que ya se verificó arriba, sin
rol nuevo. La **versión que corre** encabeza la página, marcada; el historial va debajo con su índice
de anclas, y `/novedades#<versión>` es ancla estable. El número de versión del **pie del inspector** y
el del **pie del catálogo** dejan de ser texto muerto: enlazan a la ruta. Catálogo: `CAP-196`. Cierra
el contrato del issue #308 (PR #323).

**Por qué:** hasta acá, la única forma declarada de leer ese archivo era `docker run --rm --entrypoint
cat <imagen> /app/CHANGELOG.md` — acceso de **operador con shell**. Un especificador que ve
`Vergis v0.31.0` al pie del inspector no tenía ningún camino desde ese número a «¿qué trae?». En el
inventario de artefactos sin puerta de R.O.B.L.E. (2026-09-07) fue la única fila donde no había nada
que enlazar, porque la puerta era capacidad de Producto, no de instancia.

**Qué exige:** nada. No hay variable de entorno nueva, ni migración, ni cambio de despliegue: el
archivo ya viajaba en la imagen desde 0.20.1. Si por lo que sea **no** viajara, `/novedades` responde
**503 diciendo exactamente eso** y el resto del nodo sigue intacto.

**Qué NO hace:**

- **No sirve «Sin publicar».** Lo que corre es una versión cortada, y mostrar lo no publicado le
  prometería al lector capacidades que su nodo no tiene. El filtro vive en una sola función y tiene
  test propio **con control positivo** (la fixture trae la sección y otro test comprueba que el parseo
  la ve, para que «no aparece» no se confunda con «nunca estuvo»).
- **No publica la prosa de proceso** del documento (el esquema X.Y.Z, la tabla de tags de la imagen,
  el cotejo del corte): es el manual de quien corta versiones, no las novedades de quien la usa.
- **No trae un renderer de markdown.** El HTML lo produce un conversor propio de ~120 líneas acotado a
  lo que este documento escribe (encabezados, párrafos, listas, tablas, citas, reglas, cercas y los
  inline de siempre); una dependencia nueva en la imagen habría comprado sintaxis que el archivo no
  usa. El texto se escapa **antes** del marcado y el destino de cada enlace se valida (`javascript:`
  se cae), así que el CHANGELOG no puede inyectar HTML en la página.
- **No notifica** «hay versión nueva» ni hay changelog por PI: fuera de alcance del issue.
- **No se recarga.** El archivo vive dentro de la imagen y no cambia mientras el proceso vive: se lee
  y se parsea una vez por proceso, y `SIGHUP` no lo toca porque no hay nada que recargar.

**Sin medir:** que la página se vea bien **en un navegador real** contra el CHANGELOG completo (2.245
líneas). Lo medido es el HTML emitido —estructura, orden, anclas, ausencia de «Sin publicar», escape—
por la suite; el render visual no tiene arnés en este repo y se corrobora al desplegar.

**Publicada desde `main@d32d421`.**

## 0.31.0 — 2026-09-21

### El nodo sirve el contenido estático de la instancia (`VERGIS_STATIC`)

**Qué trae:** una instancia declara **colecciones de archivos estáticos** —`static: [{ path, dir,
label? }]`— y el nodo las sirve bajo su propio gate, con la **misma autorización que el catálogo**.
`path` es un prefijo público validado al cargar (minúsculas, dígitos y guiones; no puede tapar
`healthz`, `contrato`, `admin`, `oauth2`, `config`, `miranda` ni `impresiones`), y si choca con el
slug de un Let servido **gana el Let** y la colección se omite nombrando el choque. Servir es de solo
lectura: `GET`/`HEAD` (un `POST` es 405), contención de ruta verificada **léxicamente y sobre el
camino real** —`..`, `%2e%2e%2f` y un symlink que escapa dan **403**—, `index.html` para un
directorio y 404 si no lo tiene (jamás un listado), `Content-Type` por **lista blanca** de extensión
con `application/octet-stream` de default y `X-Content-Type-Options: nosniff` siempre. Los archivos se
leen **por request**. `VERGIS_STATIC` entra en `RELOADABLE_SLICES`: el watch de config de instancia y
`SIGHUP` recargan el conjunto en caliente, y una recarga inválida conserva lo vigente. `GET /contrato`
declara las colecciones con su veredicto de disco (`exists`, `readable`, `shadowedByLet`). Catálogo:
`CAP-195`. Cierra el contrato del issue #319 (PR #320).

**Por qué:** medido el 2026-09-21 en la instancia GH. El portal de ayuda (`/ayuda/`) se publicó como
HTML servido por un contenedor `caddy` aparte, con un bloque nuevo en el Caddyfile del borde, y **dio
404 al usuario**: el `Caddyfile` se monta como bind de **archivo** y el despliegue lo reemplazó con
`mv`, que cambia el inodo — el contenedor siguió sirviendo el archivo anterior y `caddy reload`
releyó el viejo sin avisar. Reparar exigió recrear el borde, con ventana aprobada y **61 ms** de corte
medido. La lección no es «montar por directorio»: es que **publicar una página no debería tocar el
borde**. Cada colección costaba un montaje en el compose, un bloque con su `forward_auth` copiado, una
familia en la sonda de paridad, y el riesgo de que el borde quedara sirviendo algo que nadie declaró.

**Qué exige:** nada. Sin `VERGIS_STATIC` no se intercepta ningún prefijo y la superficie es
exactamente la de antes — sin env, sin migración, sin cambio de contrato. Una instancia que quiera
usarlo monta sus directorios en el contenedor y declara el YAML. Publicada desde `main@f90ea87`.

**Qué NO hace:** **no genera** contenido —el generador del catálogo de esquema (datadoc) es un alcance
separado y sigue abierto—, **no autoriza por grupo** (queda declarada como extensión futura en
`docs/arquitectura-multi-reporte.md`, y no se construye a medias porque media autorización invita a
confiar en ella) y **no cachea en memoria ni hace fingerprinting**: actualizar el contenido es copiar
el archivo, y ésa es justamente la propiedad que se busca.

## 0.30.0 — 2026-09-21

**Qué exige:** nada nuevo — sin env, sin migración, sin cambio de contrato. Lo único que cambia de comportamiento es que `VERGIS_MENU`, si la instancia lo declara, pasa a recargarse en caliente. Publicada desde `main@f60a185`.

### El menú declarado por la instancia se recarga en caliente (`VERGIS_MENU`)

**Qué trae:** `VERGIS_MENU` pasa a ser un slice **recargable** de la config de instancia. El watch de
config de instancia y `SIGHUP` re-parsean el archivo y repueblan las secciones vivas **sin recrear el
proceso**: editar el YAML cambia el menú que sirven el catálogo, `avatarFor` y `/admin`. El contrato
del nodo (`GET /contrato`) deja de clasificar la clave como `bootOnly` — la reclasificación es
derivada del watch registrado, no de una lista aparte. Catálogo: `CAP-194`.

**Por qué:** medido el 2026-09-21 contra `0.29.0` en producción. La instancia CLI reemplazó seis
enlaces del menú por su portal de ayuda (`/ayuda/`), se escribió el `menu.yaml` nuevo y el catálogo
vivo siguió sirviendo los seis enlaces viejos: el watch de instancia no cubría el menú, y el cambio
quedó atrapado hasta la promoción siguiente. El menú se cargaba con su propia puerta (`loadOne`) en
vez de pasar por la tabla que comparten el arranque y la recarga.

**Qué exige:** nada — sin env nueva, sin migración, sin cambio de contrato. Una instancia sin
`VERGIS_MENU` no registra el watch y se comporta idéntico.

**Qué NO hace:** no cambia el **arranque**, donde la clave raíz `menu:` ausente sigue siendo fatal
(contrato de #117); una sección o un enlace inválidos se siguen omitiendo uno por uno con su aviso, y
la recarga los re-emite nombrando que vienen de una recarga. Una recarga inválida **jamás tumba el
nodo**: conserva lo vigente, avisa el motivo y `/contrato` la registra como `ok:false`. No cubre el
resto de la config de instancia (`VERGIS_GROUPS`, plantillas de jobs y lo que arrastra esquema o
superficies cableadas siguen siendo de arranque).

Referencias: #318; origen en la instancia CLI (portal de ayuda `/ayuda/`).

## 0.29.0 — 2026-09-21

**Qué exige:** nada nuevo — sin env obligatorio, sin migración, sin cambio de contrato. Trae dos capacidades de tabla que solo actúan cuando la spec las declara (`columns[].total` ya existente + agrupación; `columns[].filter: vals|num|date`). Publicada desde `main@1406dd0`.

### Subtotal por grupo en la fila de cabecera (columnas con `total`)

Cuando el usuario agrupa una tabla desde la bandeja, la fila de cabecera de cada grupo muestra, en
las columnas que declaran `total`, el agregado de las filas de ese grupo — su subárbol completo. Es
el mismo cálculo del pie (`vtTotals`, una sola implementación), así que la Σ de los subtotales de un
nivel es exactamente el total de la tabla.

- **Opt-in doble, nada automático:** la columna declara `total` (0.28.0) **y** el usuario agrupa.
  Sin agrupación no cambia nada; con agrupación pero sin columnas que totalicen, la cabecera de
  grupo queda exactamente como está.
- **Sigue a los filtros:** el árbol de grupos se construye sobre las filas ya filtradas.
- El rótulo del grupo ocupa la primera columna que no totaliza, con la sangría de su nivel; si todas
  totalizan, ocupa la primera y su subtotal no se muestra. Sin celdas consideradas, `—`.

**Qué exige:** nada — sin env nuevo, sin migración, sin vocabulario nuevo en el DSL: una tabla que ya
declaraba `total` lo hereda al agrupar.

**Qué NO hace:** no lo trae el CSV (exporta el dato, no la lectura), ni la tabla estática ni el papel
—la agrupación es del navegador—, ni aparece en una tabla sin columnas que declaren `total`.

Referencias: #316; origen PI-37 y PI-15 de la instancia CLI (el especificador del cliente, 2026-09-21: «totalizador
a discreción por mes y/o semana y/o especie y/o variedad»). Continúa #314.

### Una columna puede declarar su clase de embudo: `filter: vals | num | date` (#309)

**Cambia lo que ve la persona que lee un PI, en las columnas que lo declaren.** Desde 0.24.0 la clase
de embudo de una columna la decide el **dato**: numérica → filtros de número, fecha ISO → rango de
fechas, resto → lista de valores. Hay un caso que el dato no puede resolver: un **identificador
numérico**. El caso reportado por un beta tester es la columna «Id Persona», que recibe «Positivos /
Negativos / En cero» — atajos que sobre un identificador no significan nada; lo mismo pasará con un
folio o un número de documento. Mirando los valores, un identificador es indistinguible de un monto:
quien lo sabe es el spec, y hasta ahora no tenía cómo decirlo.

Ahora la columna puede **fijar** su clase de embudo, y esa declaración **prevalece sobre la
heurística**:

```yaml
columns:
  - { field: id_persona, label: "Id Persona", filter: vals }
```

- **`vals`** lista de valores distintos · **`num`** filtros de número · **`date`** rango de fechas.
- **El booleano conserva exactamente lo que hacía**: `filter: true` / `filter: false` siguen siendo el
  override del auto-on de la faceta, y **no** fijan clase. Un string implica además que la columna sí
  tiene embudo.
- **Gobierna el embudo, y solo el embudo.** El **orden** de la columna lo sigue decidiendo el dato —un
  «Id Persona» se ordena numéricamente aunque su embudo sea de valores, porque ordenarlo como texto
  pondría el 10 antes que el 2—, y la **agrupación** sigue siendo `groupBy`. El filtro aplicado es
  coherente de punta a punta: con `filter: vals` sobre ids, marcar valores filtra por **igualdad**
  (faceta), y el chip es el chip de faceta de siempre.
- **Sin declaración, nada cambia**: la heurística del dato sigue mandando en todas las columnas que no
  la declaren, y ningún spec vigente se toca.

**Lo que NO se midió, dicho así:** el DSL **no valida** `columns[].filter` —no lo valida hoy para
ningún override de columna (`sortable`, `searchable`, `groupBy` tampoco)—, así que un string fuera del
vocabulario no es error: **degrada a la heurística del dato**, como si no se hubiera declarado. Hay un
test que fija esa degradación. Tampoco se verificó en un navegador real: la evidencia es sobre las
funciones puras del runtime (las mismas que viajan al cliente vía `toString`) y sobre el HTML emitido.

Catálogo: `CAP-192`. Referencias: #309, #310.

## 0.28.0 — 2026-09-21

**Qué exige:** nada nuevo — sin env obligatorio, sin migración, sin cambio de contrato. `VERGIS_MENU` es opcional (sin él, el menú es idéntico al de 0.27.0). Publicada desde `main@6e0f80c`.

### Total al pie de la tabla por columna (`columns[].total`)

Una tabla podía mostrar su totalizador solo como una fila más del dato, con el riesgo de que se
confunda con un registro o quede perdida en el cuerpo. Ahora el elemento `table` dibuja un `<tfoot>`
con el agregado de **cada columna que lo declare**:

```yaml
- table:
    data: data.cosecha
    columns:
      - { field: especie, label: "Especie" }
      - { field: cantidad, label: "Cantidad", format: int_0, align: right, total: sum }
```

- **Opt-in por columna, nunca automático.** `sum` · `avg` · `count` (`true` es alias de `sum`). Un
  valor desconocido **rechaza la spec** (`table-column-total-invalid`); no se degrada a suma en
  silencio. Un total sobre un porcentaje o sobre un stock a fechas distintas es peor que ninguno,
  porque al pie de una tabla nadie lo cuestiona.
- **El total sigue a los filtros de la bandeja**: en una tabla interactiva se recalcula sobre las
  filas visibles (facetas, búsqueda, filtros de número y de fecha), con el mismo cálculo que corrió
  en el servidor — una sola función, `vtTotals`, servidor y browser.
- **Los tres modos de render lo traen** (interactivo, estático y papel), y siempre sobre TODAS las
  filas del dataset: el recorte SSR de 500 filas y el techo de impresión acotan el cuerpo, no el pie.
- **Qué exige: nada.** Sin env nuevo, sin migración, sin estado. Una tabla que no declara `total` no
  cambia en nada — ni una marca de más en su HTML.
- **Qué NO hace:** el CSV no incluye la fila de total; no hay subtotales por grupo cuando la
  agrupación está activa (el pie es el total de las filas filtradas); la suma es en `Number`, así que
  un `SUM` sobre BIGINT por encima de `Number.MAX_SAFE_INTEGER` perdería dígitos bajos (sin BigInt en
  esta entrega).

Catálogo: `CAP-191`. Referencias: #314; petición de origen en PI-15 de la instancia GH.

### La publicación de data maestra vuelve a llegar a un warehouse de Fabric (VARCHAR, no NVARCHAR)

**Corrección, sin capacidad nueva.** Desde el 2026-07-08 el plan de publicación creaba la tabla
`__replica_new` con columnas `NVARCHAR(400)`, y **Fabric Warehouse no soporta `nvarchar`**: el
`CREATE TABLE` fallaba con *«The data type 'nvarchar(400)' in column 'codigo_socio' is not supported in
this edition of SQL Server»*, la publicación abortaba antes de tocar la réplica viva y la fila quedaba
guardada solo en la autoría. En la instancia CLI ninguna publicación llegó a `wh_finanzas` desde esa
fecha: primero lo tapó un `database_ref` mal nombrado (#262 lo volvió visible el 2026-09-02) y el
2026-09-15 la primera publicación con el destino bien configurado mostró este error al editor.

Las columnas de texto pasan a **`VARCHAR(400)`** en la staging, en el parámetro de la función del
predicado y en el bind del INSERT. Los acentos no se pierden: la collation de Fabric Warehouse es
UTF-8 (`Latin1_General_100_BIN2_UTF8`), así que `VARCHAR` guarda Unicode completo — la razón que había
detrás de `NVARCHAR` no aplica al consumidor para el que existe esta publicación.

Referencias: #313.

### El menú del avatar admite secciones declaradas por la instancia (`VERGIS_MENU`)

Los artefactos que acompañan a una plataforma —un catálogo del esquema de datos, una guía, un manual—
**no son del Producto**: los publica y los hospeda quien opera la instancia, en su dominio y detrás de
su gate. Hasta ahora no había dónde ponerlos: el menú de identidad era una lista cerrada, y el único
camino era cablear el href de una instancia dentro del motor genérico.

Ahora la instancia declara **secciones** en un YAML y el menú las renderiza sin saber qué son:

```yaml
menu:
  - title: Ayuda
    links:
      - label: Catálogo del esquema (datadoc)
        href: /datadoc/
        description: Las entidades y columnas que sirven los PIs.
        newTab: true
```

- **La instancia agrega, no reemplaza.** Los ítems del Producto (Catálogo de PIs, Perfil, Mis
  impresiones, Miranda, Gestión, Configuración, tema, salir) no son configurables y no se mueven: lo
  declarado se renderiza entre los ítems de identidad y el separador del tema, en el orden del archivo.
- **Todos los marcos, o ninguno.** Las tres superficies que arman el avatar —catálogo, `/admin` y la
  vista de impresiones— reciben las mismas secciones: un menú que cambia según la pantalla sería peor
  que no tenerlo.
- **Sin el env, nada cambia.** Cero secciones ⇒ el HTML del menú es idéntico al de antes, y hay un test
  de regresión que lo compara byte a byte.
- **Fail-closed por entrada, sin tumbar el nodo.** La clave raíz ausente sigue siendo fatal como toda
  la config de instancia; una sección sin `title`, un enlace sin `label`/`href`, o un `href` que no sea
  ruta `/…` ni URL `https://` —`javascript:` y `data:` incluidos— se **omiten con aviso nombrado** en
  el log de arranque (`[vergis-rls] VERGIS_MENU: sección 'Ayuda', entrada 'X' omitida: …`). Un ítem de
  menú mal escrito no vale el costo de dejar la plataforma sin servir; una sección que se queda sin
  enlaces válidos no se renderiza, porque un rótulo suelto es peor que su ausencia.
- El conteo entra en la línea de config del arranque: `menu N sección(es) · M enlace(s)`, y
  `VERGIS_MENU` entra al auto-chequeo de despliegue (path declarado pero no montado ⇒ error ruidoso).

Capacidad: `CAP-190`. Referencias: #305.

## 0.27.0 — 2026-09-05

El nodo se vuelve el Botler genérico que el canon describe: hospeda **familias de Lets** por un registro de proto-Botlets, y **Daftar** —el evaluador de instrumentos de estudio— entra como la segunda familia al lado de Mira, con su store embebido `evaluaciones`. Para una instancia Mira **nada cambia en lo que sirve** (medido con el banco de anillos, 9/9 con contenido verificado), pero **esta versión ROMPE el contrato del nodo**: `pis` pasa a `lets` en `/healthz` y `/contrato`, y la herramienta de anillos se llama `botler-rollout`. Léase «Qué exige esta versión» (#290) antes de promoverla: herramienta, healthcheck y poller **en el mismo acto**. Issues #289, #290, #291, #295; diseño rector en `work/013-cluster-botler-generico/`.

**⚠ Esta versión EXIGE algo nuevo de la instancia.** El contrato del nodo cambió de nombre a un campo
que los health checks, los pollers y el conmutador de anillos leen. Léase la sección «Qué exige esta
versión» de la entrada siguiente **antes** de adoptarla: adoptarla sin actualizar la herramienta y el
healthcheck deja el conteo sin medir.

### Daftar entra al catálogo: un segundo proto-Botlet y la puerta de salida genérica del nodo (#295)

**Para una instancia de Mira no cambia nada, y está medido:** el banco de anillos v8 sirvió los 9 PIs
con `invariantesFaltantes: []`, idéntico a antes de este cambio, aunque el render de Mira ahora salga
por la puerta nueva. No hay env nueva que agregar, ni ruta que cambie, ni campo que se mueva.

**Qué trae.** El nodo hospeda una **segunda familia de Lets**, `daftar` (`packages/daftar`): un Let
**evaluador** por instancia que sirve el catálogo de instrumentos del estudiante que entra, aplica el
instrumento con el frontend de Daftar embebido en la imagen, guarda cada intento en el store
`evaluaciones`, corrige, reporta e imprime. Es la prueba ejecutable de que el Botler no tiene subtipos
por familia: Mira y Daftar entran por la MISMA interfaz.

**La puerta de salida es `ProtoBotlet.invoke`** (D-72). El router dejó de saber que `/<slug>` es «la
página de un PI»: parte la URL en slug + resto y le entrega el resto al proto del Let, con una
`LetInvocation` que lleva método, ruta relativa, query, cabeceras, cuerpo, **la identidad que resolvió
el nodo** y **si este nodo tiene el plano de control**. El Let decide qué rutas existen, cuáles
escriben y quién puede verlas; el nodo no entiende una sola clave de dominio.

**Cómo se monta la instancia** (nada de esto afecta a quien no lo declare):

| Env | Qué es |
|--|--|
| `VERGIS_SPECS_DIR` | Donde vive `daftar.yaml` — clave raíz `daftar_version`, `identity.code` (de él sale el slug) y el padrón `estudiantes` |
| `VERGIS_INSTRUMENTOS_DIR` | `<dir>/guides/*.json` · `<dir>/recursos/**` · `<dir>/reports/*.json`. **Publicar un instrumento es copiar el archivo**; el Let lo ve en el request siguiente, sin reiniciar |
| `VERGIS_EVALUACIONES=1` | Abre el store de intentos. **Sin él el catálogo se sirve igual** y solo las rutas de progreso responden 503 con motivo |
| `VERGIS_IDENTITY_MAP` | El claim `student` por email: `["alumno_a"]` ve lo suyo, `["*"]` es admin de Daftar. **Sin claim, 403** — nunca se cae a un estudiante por defecto |

**Tres cosas que un operador de Mira debería saber igual:**

1. **`/healthz` en `clickhouse` puede traer `lets` ahora.** Antes lo omitía siempre en ese motor
   (la servibilidad es global). Lo trae **solo si el nodo tiene Lets que no consumen datos
   gobernados** — una instancia Mira no tiene ninguno y sigue viéndolo omitido, exactamente como
   antes. La razón: el predicado del conmutador (`lets.serving == lets.total`) no puede contar un Let
   que no ve.
2. **Un nodo puede arrancar sin motor de datos.** Si NINGUNA de sus specs consume datos gobernados,
   no exige `VERGIS_DATASETS` ni conexiones ni espera el bootstrap del esquema. El predicado es por
   spec y **conservador**: un catálogo vacío por accidente sigue fallando como siempre. Se evalúa una
   vez, al arrancar, y `/contrato` lo declara como caveat: agregar después una spec de Mira **exige
   reiniciar**.
3. **Un 404 cambió de texto.** Una subruta inexistente bajo un slug que sí existe
   (`/<slug>/lo-que-sea`) responde «Ruta no encontrada» en vez de «Producto de Información no
   encontrado» — el PI existe, la ruta no. Mismo status, mismo no-efecto.

**Qué se midió.**

- **Paridad del port de `report` y `print`** (Python → TypeScript): 38 comparaciones contra el HTML
  que el `server.py` de Daftar produce sobre las **mismas fixtures sintéticas**, un caso por tipo de
  ejercicio (los 8) más un mixto con totales, nota, peor `form`, cronómetro y resumen de confianza.
  El esperado no lo escribió nadie: lo generó el Python (`tests/fixtures/daftar/generar-esperados.py`).
  La primera corrida encontró una diferencia real —el redondeo bancario de `round()` y el `str(float)`
  de Python— y se corrigió hasta 38/38.
- **La superficie del Let, fila por fila y con su brazo negativo:** 403 de la guía ajena, 403 sin
  claim, 403 sin identidad del gate, 409 en standby nombrando al activo, 400 por `guideId` que no
  calza, 403 del progreso bloqueado, 503 sin store, traversal rechazado en los recursos.
- **El 409 del standby, contra un segundo nodo real** (mismo `VERGIS_OUT`, lease en espera): el
  `POST` de progreso responde 409 nombrando al activo y el `GET` sigue en 200.
- **La publicación en caliente**, copiando una guía al directorio de un nodo vivo y pidiendo el
  catálogo sin reiniciar.
- **El banco de anillos v8** (9/9 con invariantes), que es lo que sostiene «para Mira no cambia nada».
- **El control negativo** del 409: neutralizado el corte por control, el test de standby se pone rojo.

**Qué NO se midió, con esas palabras.** La **promoción de dos anillos con un intento a medias** —que
un estudiante escribiendo durante una promoción no pierda su trabajo— **no se midió**: el banco actual
es de Mira y duplicarlo para Daftar dobla el hito sin cambiar el plano de control bajo prueba, que ya
está medido con V-14 (D-74). Queda para H5, cuando exista la instancia con su compose. Tampoco se
midió el **modo foco** de ultraGO: su código se conserva intacto y no hay forma de ejercitarlo sin
ultraGO corriendo.

### El contrato del nodo cuenta Lets, no PIs: `pis` → `lets`, y `vergis-rollout` pasa a `botler-rollout` (#290)

**Por qué.** «PI» es vocabulario de **Mira**, y el nodo dejó de ser el runtime de Mira: desde #289
hospeda **familias de Lets** (proto-Botlets), de las que Mira es la primera. El contrato público del
nodo —lo que un borde, un poller o un conmutador leen para decidir si le rutean tráfico— hablaba el
idioma de una de sus familias. Ahora habla el del canon.

**Qué rompe, exactamente.**

- El bloque `pis` de `GET /healthz` se llama **`lets`**: `{ ok, engine, phase, lets: { total, serving } }`.
- El campo `servablePis` de los eventos de recarga de `GET /contrato` se llama **`servableLets`**.
- La herramienta de anillos se llama **`botler-rollout`** (`deploy/rollout/botler-rollout`). El nombre
  viejo queda como **alias que avisa**: `deploy/rollout/vergis-rollout` imprime por stderr
  `vergis-rollout: nombre retirado; usa botler-rollout (mismo comando, mismos argumentos)` y reenvía
  con los mismos argumentos y el mismo código de salida.

**El daño concreto si no se actualiza:** un poller, healthcheck o predicado de borde que lea `pis`
**deja de ver el conteo**, y según cómo esté escrito el desenlace es uno de dos, los dos malos —
declara **sano a un nodo degradado** (si trata el bloque ausente como «sin servibilidad por Let», que
es la convención de este repo) o **nunca declara sano a uno sano** (si exige el bloque). Ninguno
falla ruidosamente: por eso esto va con aviso y no como nota al pie.

### Qué exige esta versión

Las tres cosas **en el mismo acto**, antes de promover la imagen nueva:

1. **La herramienta de anillos de esta versión.** `git pull` del repo en la VM (o copiar
   `deploy/rollout/botler-rollout` y `deploy/rollout/vergis-rollout`). Su `serving_ok()` ahora lee
   `total`/`serving` **del bloque `lets`** y **rechaza** un cuerpo que traiga los conteos fuera de ese
   bloque: una herramienta vieja contra un nodo nuevo —o al revés— se nota, en vez de pasar en verde.
2. **El healthcheck del compose de la instancia**, si copió el de referencia:
   `(!b.pis||b.pis.total===b.pis.serving)` pasa a `(!b.lets||b.lets.total===b.lets.serving)`. Ya
   actualizados en `docker-compose.yml` y `deploy/compose.reference.yml`.
3. **Cualquier poller propio** que lea el bloque de conteos (el inline del RUNBOOK y
   `deploy/rollout/bench/poller/poller-v14.mjs` ya están actualizados; sus registros pasan de
   `pisTotal`/`pisServing` a `letsTotal`/`letsServing`).

**El `health_body` del `deploy/Caddyfile.reference` NO cambia**: juzga por `"phase":"serving"` y nunca
nombró el bloque de conteos.

**Cómo se adopta sin corte.** La promoción por anillos **es** el acto que trae la herramienta nueva.
El orden es: primero la herramienta (`git pull` o copia del script), después `botler-rollout install
<versión>` y `botler-rollout promote <versión>`. No hay ventana de mantención ni paso manual extra.

**Qué se midió.**

- **La suite de anillos con docker falso** (`tests/deploy-anillos.test.ts`, 23 pruebas) contra la
  herramienta real corrida con `sh`, incluida una prueba nueva del alias retirado (avisa por stderr y
  entrega el mismo stdout que el nombre canónico).
- **El control negativo del renombre**, que es lo que justifica el endurecimiento de `serving_ok()`:
  con la fixture emitiendo el cuerpo **viejo** (`"pis"`), el predicado **anterior** —que buscaba
  `total`/`serving` por expresión regular en cualquier parte del JSON— dejaba pasar las 23 pruebas en
  verde: estaba degenerado a «solo fase» respecto del nombre del bloque. Con el predicado nuevo esa
  misma fixture pone **8 pruebas en rojo**. Es la corrida que habría refutado el mecanismo si fuera
  falso.
- **El banco de anillos e2e local** (Docker, `deploy/rollout/bench`): CN-1 **rojo** como debe
  (649/649 muestras fuera de predicado contra un nodo en espera — el instrumento mide) y una promoción
  9.9.1 → 9.9.2 bajo medición con el predicado nuevo: **0 muestras fuera de predicado**, 68 OK y 1
  SINMEDIR de 69 en la ventana del acto.

**Qué NO se midió, con esas palabras: ninguna instancia real ha promovido esta versión todavía.** El
banco corre con motor `clickhouse`, cuyo `/healthz` **omite** el bloque de conteos, así que el camino
`lets` con conteos lo ejerce la suite de anillos, no el banco.


### El nodo descubre sus specs por un registro de familias, y Mira es la primera (#289)

**Para una instancia no cambia nada.** Mismas rutas, mismo HTML, mismo `/healthz`, mismo catálogo, los
mismos PIs servidos: es refactor del núcleo, no capacidad nueva ni para el operador ni para el
especificador. El descubrimiento dejó de tener el DSL de Mira escrito adentro — ahora pregunta a un
**registro de proto-Botlets** de quién es cada spec, y Mira está registrada como la única familia.

**El único síntoma nuevo posible es una línea de log**, y solo si la instancia tiene specs que no
declaran `mira_version`:

```
[vergis-rls] '<ruta>' no declara `mira_version`: se asume Mira por ser el único proto-Botlet
registrado. Declararlo — con dos familias registradas esta spec quedaría omitida.
```

**Qué hacer con ella.** El PI se sigue sirviendo igual: la línea no reporta una falla, avisa de una
deuda. Se emite **una vez por spec y por proceso** (no se repite en cada hot-reload de gobierno), y se
apaga agregando `mira_version: "1.0"` como clave raíz de esa spec. Mientras Mira sea la única familia
registrada, una spec sin la clave se le atribuye igual; el día que el nodo hospede una segunda familia,
esa misma spec quedaría **omitida** por no poder atribuirse sin adivinar. Por eso el aviso llega antes
que el problema.

`/contrato` gana un campo `protos` con las familias que el proceso cableó — derivado del registro vivo,
no declarado a mano.

### El store embebido `evaluaciones` y el importador de Daftar (#291)

**Para el operador, en una línea: la imagen declara un store más y no se abre.** El label
`vergis.schema.stores` pasa de `gobierno=1,notas=1,data-maestra=1` a
`gobierno=1,notas=1,data-maestra=1,evaluaciones=1`, y el store solo se abre si la instancia declara
`VERGIS_EVALUACIONES=1` o `VERGIS_EVALUACIONES_DB`. Una instancia R.O.B.L.E. que promueva esta imagen
**no ve archivo nuevo, ni bloque nuevo en `/contrato`, ni ruta nueva**: sin la variable, el store no
existe y `control.store[]` sigue listando los tres de siempre. No hay migración y no hay que hacer nada.

Qué trae: el primer store del **evaluador** (doc 013 del cluster «Botler genérico», H2) — instrumento
publicado, intento, respuesta, resultado por sección, revisión y reporte, en SQLite embebido sobre el
mismo guard de esquema/época/fencing que `notas` y `data-maestra`, con `reopen` en el relevo y
`controlStatus` en el bloque `control` de `/contrato`. Dos reglas nacen con el modelo: un
**instrumento es inmutable por id** (re-publicarlo con otro contenido es conflicto estructurado, no
upsert, porque cambiarlo debajo vuelve incomparables los intentos ya rendidos) y el valor de cada
respuesta se guarda **verbatim** — la confianza S·C·A se deriva a columna propia solo cuando el valor
la trae, nunca se infiere.

Y el importador de los JSON de Daftar (`scripts/evaluaciones-importar.ts`), con su inversa
`exportarProgreso` como prueba de que no se pierde nada.

**Qué se midió** (2026-09-05, contra la instancia Daftar real, fuera del repo): 60 instrumentos, 55
progresos y 3 reportes leídos → **54 progresos importados con round-trip idéntico, 0 diferencias**, 1
progreso **huérfano** reportado y no importado (su guía no está en el catálogo), 0 conflictos; la
segunda corrida deja las 54 filas en `sin-cambios` y no escribe. El round-trip sabe reprobar: omitir
`last_reviewed` y `locked` en la reconstrucción pone rojo el test nombrando el progreso.

**Qué NO se midió**: nada consume todavía estas tablas — no hay ruta HTTP, ni HTML, ni Botlet que las
sirva; eso es H3. El store **no se abrió nunca dentro de un nodo corriendo**: el cableado de
`serve-rls.ts` está cubierto por typecheck, build y el guard de labels, no por un arranque real con
`VERGIS_EVALUACIONES=1`. La forma de respuesta con confianza (`{choice, conf}`) está cubierta por
fixtures sintéticas y por el modelo, pero **hoy no existe en los datos reales**: ninguna de las 60
guías declara `confidence`, así que esa rama va sin evidencia de campo.

## 0.26.0 — 2026-09-03

Tres capacidades con demandante en la instancia R.O.B.L.E.: PI-30 (sobre PI-15) pidió el orden y la cascada de las facetas; el caso de Finanzas (PI-01) mostró el schedule que corría sobre nada. Sin migración, sin variable de entorno nueva, sin cambio de contrato: se toma con `install` + `promote`.

### «Aplicar cadencia» vigila —y ya no programa— los procesos que alimenta una carga manual (#279)

**Cambia lo que hace el botón «Aplicar» en la Frescura de un dominio cuando la entidad se alimenta
subiendo un archivo.** Antes, el reconciliador empujaba un schedule del motor a **todo** proceso con
cadencia derivada, sin distinguir el que el motor va a buscar (Buk, SAP HANA: ahí el schedule es la
única forma de refrescar) del que dispara una carga manual (*land-and-trigger*: subir el archivo ya
corre la conversión). En el segundo, el schedule corre sobre nada.

Medido en la instancia R.O.B.L.E. (dominio Finanzas, 2026-09-02): **nueve corridas «Completed» de un
minuto** cada miércoles, y una página de Cargas diciendo «✓ Listo 2026-08-28» mientras el warehouse
seguía en la semana del 20-jul — porque nadie subía el archivo desde julio. El «Listo» corroboraba
que el motor arrancó, no que hubiera dato fresco, y así se leyó en un paneo.

Qué ve ahora quien administra el dominio:

- En la fila de una entidad alimentada por carga manual, en lugar del botón: **«Alimentado por carga
  manual (slot *X*): la cadencia se vigila, no se programa»**. El *slot* nombrado es el archivo a subir.
- Si igual se envía la acción, el plan del reconciliador devuelve `vigilar` (no `noop`, que diría «ya
  está como debe estar») y el feedback lo dice; y si había un schedule residual de un clic anterior, se
  **deshabilita** —reversible, no se borra— y también se dice.
- El lazo de frescura salta esos procesos en su fase de reconciliación, con un aviso **una sola vez**
  por proceso. **La vigilancia queda entera**: se siguen observando sus corridas y sigue avisando
  «atrasada» contra la cadencia requerida — que es justamente lo que se quiere de un dato que depende
  de que alguien lo suba.

Sin slots declarados (instancia sin intake), la conducta es idéntica a la anterior. El control
negativo del PR: contra `main`, el motor fake recibe `setScheduleSeconds` para el proceso manual.

### Las facetas y los grupos de una tabla se ordenan como una persona los escribiría (#285)

**Cambia lo que ve la persona que lee un PI.** El embudo de una columna de texto ordenaba sus valores
con el alfabeto, y a una serie eso la desarma: en PI-15 la faceta `Mes` abría `Abril, Agosto,
Diciembre, Enero…` y la faceta `Week` listaba `W1, W10, W11, …, W2`. Ninguna de las dos es una lista
que se pueda recorrer con el ojo.

Ahora el orden lo decide la **familia del conjunto** de valores —jamás el par, porque un comparador
que cambia de modo par a par es no-transitivo y `Array.sort` devuelve órdenes arbitrarios—: todos
numéricos → por número (`2` antes que `10`); todos fecha ISO → cronológico; todos `prefijo corto +
número` con el mismo prefijo (`W2`, `Q1`, `S-3`) → por el número; todos nombres de mes en español o
inglés, completos o abreviados, sin distinguir mayúsculas ni acentos → por calendario; y si el
conjunto no califica en ninguna, el alfabético de siempre. El vacío va siempre al final. Vale para la
lista del embudo y para las claves de grupo (`vtGroup`, y por herencia el árbol multinivel).

Lo decide el **dato**, no el spec: ninguna spec cambia y no hay vocabulario nuevo del DSL. Medido con
`vtSortValues` y `vtGroup` en `tests/table-natural-order.test.ts` —las cinco familias, los vacíos, los
prefijos distintos que NO son serie y el intruso que rompe la familia numérica—, con control negativo
contra `main` (12 de 13 casos fallan allí; el orden de meses arranca en `Abril`).

### El embudo de una columna lista solo los valores que sobreviven a los demás filtros (#286)

**Cambia lo que ve la persona que lee un PI.** Con `Mes = Marzo` puesto, la faceta `Week` seguía
ofreciendo las 52 semanas del año con el conteo del dataset completo: se marcaba una y la tabla
quedaba vacía, sin que nada avisara por qué. Ahora la lista y los conteos de una faceta se calculan
sobre las filas que pasan **el resto** del estado —las demás facetas, los filtros de número y de
fecha, la búsqueda global y la de columna—, que es la convención del autofiltro de Excel. Es
simétrica, no jerárquica: con `Week = W10` puesto, `Mes` lista solo los meses que tienen W10.

Los valores ya marcados en la propia columna se conservan aunque el resto de los filtros los deje sin
filas, con conteo `0`, para poder quitarlos; y la propia faceta nunca se auto-acota. El embudo se
reconstruye al abrirse cuando el resto del estado cambió desde la última vez (sello `data-built-for`),
así que la lista nunca queda rancia. Las columnas numéricas y de fecha no cambian.

Medido con `vtFacetOptions` en `tests/table-facet-options.test.ts` —dos facetas cruzadas, un filtro de
número activo, el seleccionado sin filas, la búsqueda global— más una verificación sobre la fuente que
viaja al navegador (el embudo ya no arma su lista con `vtDistinct(rows, field)` crudo). Control
negativo contra `main`: la función no existe allí.

## 0.25.1 — 2026-09-03

### Qué exige esta versión

> **Nada del motor, de la base ni del env.** Corrección aislada, sin capacidad nueva: quien corre 0.25.0
> sube por promoción de anillo o por `pull` + recreate. **Conviene tomarla antes de la primera promoción**
> de una instancia con anillos, porque el defecto se dispara justamente en una promoción abortada.

### Un `SIGUSR2` recibido en standby dejaba al nodo sin poder soltar el control nunca más (#282)

**Cambia lo que le pasa a un anillo después de una promoción abortada.** `soltarControl` guardaba su
promesa para no correr dos releases a la vez y la limpiaba en un `finally`; cuando el nodo estaba en
standby («nada que soltar») retornaba sin ningún `await`, la IIFE terminaba de forma síncrona, el
`finally` limpiaba la variable **antes** de que la asignación externa guardara la promesa ya resuelta,
y esa promesa quedaba pegada para siempre: todo `SIGUSR2` posterior era un no-op — «soltando…» en el
log y nada más, con los lazos armados y el lease renovándose.

Y se disparaba solo: `vergis-rollout` manda `USR2` al **candidato** al volver atrás, así que toda
promoción abortada dejaba al candidato con el cerrojo puesto; promovido después, ese anillo no podía
soltar el control en la promoción siguiente ni en un rollback. **Medido en el banco V-16** de la
instancia CLI con el inspector de Node sobre el proceso atascado (`soltando` = promesa resuelta,
`plane.hasControl()` = true, `loops.armed()` = true, `noAspirarHasta` = 0).

Ahora «una sola en vuelo» lo resuelve `singleFlight` (`@vergis/capabilities`): la promesa se guarda
antes de poder asentarse y se limpia desde su propio `finally` comparando identidad. Sin cambio de
conducta cuando sí hay un release en vuelo. El test reproduce el cerrojo con el patrón viejo como
control y lo cierra con el helper.

## 0.25.0 — 2026-09-03

### Qué exige esta versión

> **Nada del motor, de la base ni del env.** Quien corre 0.24.x sube con un `pull` + recreate (o una
> promoción de anillo). Lo que cambia es **conducta visible en toda tabla interactiva** con una columna de
> **fecha**: su embudo ya no lista los días — ofrece un **rango** (`Desde` / `Hasta`). Lo decide el dato
> (`vtIsDateCol`), no el spec. Las vistas guardadas siguen valiendo; las nuevas pueden incluir el rango.

### El embudo de una columna de fecha ofrece un rango, no la lista de días (#280)

**Cambia lo que ve la persona que lee un PI.** Hasta ahora una columna de fechas abría, como cualquier
columna de texto, la lista de valores distintos con casillas: acotar «del 1 al 31 de julio» eran treinta
clics y el resultado no se leía como un rango sino como una pared de chips de día. El caso medido es
PI-16 (Informe Factura), cuya spec pide literalmente «Rango de Fechas (Fecha Documento)» y cuyo
especificador volvió a pedirlo el 2026-09-03.

Ahora el embudo de una columna **de fecha** abre **Rango de fechas**: dos campos `Desde` / `Hasta`
(`<input type="date">`), tres atajos (`Este mes`, `Mes anterior`, `Últimos 30 días`, calculados en la
hora local de quien mira) y `Aplicar` / `Limpiar`. El resultado es **un solo chip legible** —`Fecha
Documento: 01-07-2026 → 31-07-2026`, `desde 01-07-2026`, `hasta 31-07-2026`—, removible con un clic.

**Es convención de plataforma, hermana del filtro de número de 0.24.0**: la decide el **dato**
(`vtIsDateCol`: todos los valores no vacíos son ISO `YYYY-MM-DD`, con hora opcional), evaluada
**después** de `vtIsNumericCol`, así que un folio de ocho dígitos sigue siendo numérico y un `2026-7-3`
sin ceros sigue siendo texto. Ningún spec se toca y ninguna spec puede desactivarlo; una instancia que
quiera el rango entrega la columna en ISO.

Semántica del filtro, dicha entera: ambos bordes son **inclusivos**; la comparación es **lexicográfica
sobre los diez primeros caracteres del ISO**, sin `Date.parse` (el orden léxico del ISO es el
cronológico, y parsear metería husos donde el dato no los tiene); una celda **vacía queda FUERA**
mientras su columna tenga rango activo; un rango al revés se endereza; un filtro sin bordes **no existe**
(se borra del estado, como el numérico). El rango viaja en las **vistas guardadas**, lo borra
**Limpiar todo**, cuenta para la marca `--filtrado` del CSV y suma en el contador de la bandeja. El
orden de la columna no cambia.

**Lo que NO se midió, dicho así:** el popover se verificó por su **HTML generado** y por la suite
(detección, predicado, etiqueta del chip, CSS presente), no en un navegador real; teclado y lector de
pantalla no se probaron. Los atajos dependen del reloj del navegador y no tienen test.

## 0.24.0 — 2026-09-02

### Qué exige esta versión

> **Nada del motor, de la base ni del env.** Quien corre 0.23.x sube con un `pull` + recreate. Lo que
> cambia es **conducta visible en toda tabla interactiva**, sin acción del operador ni del especificador:
> el embudo de una columna **numérica** ya no lista sus valores — ofrece **filtros de número** (positivos ·
> negativos · en cero · mayor que · menor que · entre · igual a), con un chip legible por filtro. Las columnas
> de texto no cambian. **Lo decide el dato** (`vtIsNumericCol`), no el spec: no hay nada que configurar.
> Las **vistas guardadas** de un usuario siguen valiendo; las nuevas pueden incluir filtros de número.

### El embudo de una columna numérica ofrece filtros de número, no la lista de montos (#277)

**Cambia lo que ve la persona que lee un PI.** Hasta ahora el ícono embudo de **cualquier** columna
abría la lista de valores distintos para marcar. Sobre una columna de montos eso no sirve: cada monto
es único. El caso medido es PI-01, columna «Deuda Total» — quien quiso ver *los negativos* marcó
decenas de valores a mano y se quedó con una pared de chips `Deuda Total: -10261752661 ×`.

Ahora el embudo de una columna **numérica** abre **Filtros de número**: tres atajos (`Positivos (> 0)`,
`Negativos (< 0)`, `En cero`) y una fila de operador (`mayor que` · `menor que` · `entre` · `igual a`)
con sus valores. El resultado es **un solo chip legible** —`Deuda Total: < 0`, `Deuda Total: entre
1.000 y 5.000`—, removible con un clic como los demás. Los números del chip se formatean con el
`format` de la columna (o `Intl` es-CL), así que el chip lee como lee la celda.

**Es convención de plataforma, no algo que el spec declare**: lo decide el **dato** (`vtIsNumericCol`),
igual que ya ocurre con el orden numérico y con las candidatas al color de magnitud. Las columnas de
texto **no cambian**: siguen ofreciendo su checklist de valores. Ningún spec se toca y ninguna spec
puede desactivarlo.

Semántica del filtro, dicha entera: los atajos son estrictos (`> 0` deja fuera el cero), `entre` es
inclusivo en ambos bordes, y una celda **vacía o no numérica queda FUERA** mientras su columna tenga
filtro numérico activo — «los negativos» no incluye «los que no tienen dato». El filtro viaja en las
**vistas guardadas**, lo borra **Limpiar todo**, cuenta para la marca `--filtrado` del CSV descargado
y suma en el contador de la bandeja.

**Lo que NO se midió, dicho así:** no se probó en un navegador real con **teclado ni lector de
pantalla** — los atajos son `<button aria-pressed>` y los campos llevan `aria-label`, pero el recorrido
de foco y el anuncio del cambio no se verificaron con asistencia. La verificación visual fue sobre el
**HTML generado**, abierto en Chrome headless y accionado por script (popover numérico, control de la
columna de texto, y el filtro «Negativos» aplicado: 2 filas de 5 con un chip). Tampoco se midió con
una tabla de decenas de miles de filas.


## 0.23.1 — 2026-09-02

### Qué exige esta versión

> **Nada.** Es la Z que existe para esto: una corrección que un operador querría adoptar **sin** tragarse
> capacidades nuevas — y de la familia que la justifica (ver 0.16.1): algo que inducía a operar mal.
> Quien corre 0.23.0 sube sin tocar env, compose ni base. Cambia **una conducta**: con
> `MIRANDA_ENABLED=1`, un roster ilegible o cualquier fallo del arranque de Miranda ya no deja el nodo en
> crashloop — arranca con Miranda apagada y lo declara. Quien contara con ese aborto como aviso, lo lee
> ahora en el log y en `/contrato`.

### Un fallo del ARRANQUE de Miranda ya tampoco tumba el nodo — la segunda mitad de #266

**Cambia lo que ve el operador.** 0.23.0 hizo degradable la **configuración** de Miranda (key, `baseUrl`),
pero el bloque de **arranque** (catálogo, roster de `MIRANDA_PREVIEW_IDENTITIES`, store, schema)
seguía re-lanzando con el flag encendido: con `restart: unless-stopped`, crashloop y todos los PIs
fuera. Ahora ese fallo recorre **el mismo camino** que la config: `[miranda] deshabilitada por
arranque: <razón>` en el log, caveat + sección `miranda` en `/contrato` (`enabled:false`,
`requested:true`, `disabledReason`), y 503 con causa en su ruta, solo para el grupo.

**El roster (#110·1) cambia de clase, y por qué no deroga esa decisión:** lo que #110·1 prohibía era una
impersonación **a medias** sobre una ficción. Apagar Miranda **entera** no es a medias — y tumbar la
instancia por un roster tampoco era lo que protegía. `MIRANDA_PREVIEW_IDENTITIES` pasa de `FATAL_ENVS`
a `DEGRADABLE_ENVS` con ese argumento escrito. `parsePreviewIdentities` sigue lanzando: es ese throw el
que el arranque convierte en apagado con razón.

**Lo que NO se midió, dicho así:** el arranque real del nodo con un roster roto — lo medido es la vista
pura del contrato (`mirandaContractView`) y la clasificación; el catch de `serve-rls.ts` no tiene
arnés propio. Lo corrobora el primer despliegue con esa condición.


## 0.23.0 — 2026-09-02

### Qué exige esta versión

> **Nada nuevo del motor ni de la base.** Quien satisfizo 0.21.0 no concede nada más; y de 0.22.0 sigue
> valiendo lo del procedimiento de anillos para quien los use. Lo que 0.23.0 cambia es **conducta
> observable del nodo y de Administración**, y conviene leerlo antes del `pull`:

- **`MIRANDA_ENABLED=1` sin `ANTHROPIC_API_KEY` ya NO aborta el arranque** (#266). El nodo arranca con
  Miranda apagada y lo declara — en el log (`[miranda] deshabilitada: …`), en `/contrato` (sección
  `miranda` + caveat) y en la ruta de Miranda (503 con causa, solo para el grupo). Quien usara ese aborto
  como aviso, ahora lo lee ahí. La distinción **fatal vs degradable** está escrita en `server/config.ts`
  (`FATAL_ENVS` / `DEGRADABLE_ENVS`): sin specs o con `PORT` inválido sigue sin arrancar.
- **Env nueva, opcional: `MIRANDA_API_BASE_URL`** (#265). URL absoluta `http(s)`; ausente ⇒
  `api.anthropic.com`; inválida ⇒ Miranda apagada con razón, no aborto. El destino efectivo se lee en
  el log de arranque y en `/contrato`.
- **`/contrato` gana la sección `miranda`.** Un lector que compare snapshots entre boots verá ese delta
  la primera vez; no es regresión.
- **Administración de data maestra** (#262): la página de una entidad hace ahora un `SELECT COUNT(*)`
  **por destino al abrirse** (lectura en línea, sin timeout propio: con un warehouse lento el GET lo
  espera; si no se puede leer dice «no se pudo leer», jamás 0). Ruta nueva `POST /admin/e/<id>/republicar`,
  con el mismo CSRF y autorización que las otras escrituras. **El primer despliegue sobre una réplica
  aún inexistente cae por diseño en «no se pudo leer»** — es predicción, no medición.
- **Contrato interno:** `onWrite` pasa de `Promise<void>` a `Promise<PublishTargetResult[]>`. Solo
  afecta a quien embeba el server como librería.
- **Cambia lo que ve el usuario en tres sitios, sin acción del operador:** el realce del rótulo bajo el
  cursor en gráficos (#263), el aviso de vista desconocida bajo la nav (#250) y el tope + buscador en
  las facetas client-side (#255). Ninguno se configura por spec: son convención de plataforma.
- **Dependencias:** `fast-uri` 3.1.7 vía `overrides` (advisories `high`, sin cambio funcional).

**Lo que esta versión NO midió antes de publicarse, dicho con esas palabras:** el arranque de la imagen
real con `MIRANDA_ENABLED=1` y sin key; `Publisher.count()` contra un warehouse Fabric real; ningún
gateway de API real (Foundry llega en 1-2 semanas); lector de pantalla sobre los rótulos ocultos y el
`role="status"` del aviso. **La instancia R.O.B.L.E. corrobora los dos primeros hoy mismo al desplegar.**

### Un `?page=` que el informe no declara ahora se lo dice al usuario, no solo al operador (#250)

**Cambia lo que ve la persona que llega por un enlace guardado.** Un `?page=<id>` que el spec no
declara se sirve —deliberadamente— con la primera vista y HTTP 200, para que renombrar una vista no
rompa los marcadores viejos. El operador ya se enteraba (evento `mira-page-unknown`, con `requested`
y `served`); la persona no: aterrizaba en otra vista sin que nada le dijera que su enlace apuntaba a
algo que ya no existe. Ahora la nav de vistas emite, bajo las pestañas, un aviso discreto —«La vista
«X» no existe en este informe; se muestra «Y»»— con `role="status"` para el lector de pantalla y
**visible en papel**, porque un PDF generado desde ese mismo enlace roto tiene el mismo problema. El
id pedido viene de la URL: se recorta a 60 caracteres y se escapa. **Nada cambia en el status HTTP ni
en el evento** — la salida elegida (D-59) declara el fallback, no lo suprime.

**Lo que NO se midió:** el aviso no se probó con un lector de pantalla real; lo verificado es el
marcado (`role="status"`) y su presencia en pantalla y en `@media print`.
### El catálogo de capacidades: `CAP-NN` estables para que una petición se conteste con una cita (#264)

Nace [`docs/capacidades.md`](docs/capacidades.md), un **índice de superficie** del Producto: qué
existe, cómo se llama, desde qué versión y dónde se explica, con identificadores `CAP-NN` **estables
que jamás se reusan** (una capacidad retirada conserva su número con estado `retirada`). No es un
manual de uso ni el roadmap: lo que no está construido no entra, salvo lo que el propio documento de
diseño declara como diseñado-y-no-construido, marcado como tal.

**Qué defecto cierra.** Desde afuera del repo no hay lista que leer, así que una petición que la
plataforma ya satisface se abre igual como issue. El caso que lo motivó: dos issues del mismo día
pidiendo capacidades que existían hace meses. Ahora se contestan con una URL y un ancla.

**Cómo se hizo, dicho con precisión.** El catálogo se **barrió a mano** sobre `CHANGELOG.md` entero,
`docs/`, el schema y el código. **Lo derivado mecánicamente son solo los tipos de pieza, los tokens de
formato, los tokens de `sort`, las claves de `interactions`, `controls[]` y `filters[]`, y las
clasificaciones — el resto puede tener omisiones.**

**Qué lo sostiene.** `npm run capacidades:cotejo` (y `tests/capacidades-catalogo.test.ts`, que corre en
la suite) verifica dos cosas y solo dos: la numeración —formato, duplicados, huecos no declarados
como retiro— y que **cada** elemento de esos conjuntos cerrados esté citado en alguna fila. Sus
derivaciones están **ancladas** a construcciones concretas del código: si una se mueve, el cotejo
falla nombrando el ancla perdida en vez de derivar una lista vacía y aprobar por omisión. Su control
negativo son fixtures que deben reprobar (ID duplicado, hueco sin retiro, tipo del schema ausente,
catálogo vacío).

**Hallazgo del barrido, de paso:** la tabla §9 de `docs/data-maestra-y-publicacion.md` declara el
mecanismo de publicación y el publish-on-write como «por construir», y el código los tiene
(`master-data-publish.ts`). El catálogo lo dice donde corresponde; corregir ese doc va aparte.
### Una superficie opcional ya no tumba el núcleo, y el destino de la API de Miranda es configurable (#266, #265)

**Cambia el arranque del nodo, y es el motivo para adoptarla.** Con `MIRANDA_ENABLED` encendido y sin
`ANTHROPIC_API_KEY`, `configFromEnv` **lanzaba** y `serve-rls` la invocaba en el top-level del módulo
sin `try/catch`: el proceso moría, `restart: unless-stopped` lo dejaba en **crashloop** y **todos los
PIs de la instancia dejaban de servir** — por una capacidad opcional que usa un grupo. Medido contra
la imagen `0.21.0` en contenedores efímeros, con control negativo (`MIRANDA_ENABLED=0` llega más
lejos y aborta por otra razón), o sea que la validación de Miranda abortaba **antes que todo lo
demás**.

Ahora **una superficie opcional mal configurada se apaga a sí misma y lo dice**; el nodo arranca y
sirve. Degradar no es callar: la razón se declara por tres canales —`[miranda] deshabilitada: <razón>`
en el arranque, la sección `miranda` de `GET /contrato` (`enabled:false`, `requested:true`,
`disabledReason`) más un `caveat`, y un **503** «Miranda no disponible: `<razón>`» en `/miranda*` para
quien tiene el scope (sin scope, el 403 de siempre, y la razón no se filtra).

**Y la distinción fatal vs degradable dejó de ser implícita en el orden de validación**: vive
declarada en `server/config.ts` (`FATAL_ENVS` / `DEGRADABLE_ENVS`), con el porqué y el lugar donde
cada clase se hace efectiva. Lo fatal sigue fatal —sin `VERGIS_SPECS_DIR`/`VERGIS_SPECS` no hay nada
que servir, un `VERGIS_ENGINE` inválido no ejecuta nada, un numérico NaN se propaga al núcleo— y hay
un control en la suite que lo verifica, porque «no lanza nunca» escondería un nodo que sirve mal.
`MIRANDA_PREVIEW_IDENTITIES` **sigue siendo fatal a propósito**: un roster de impersonación ilegible
no debe degradar a una feature a medias (decisión #110·1, que esta versión no deroga).

**Env nueva, opcional: `MIRANDA_API_BASE_URL`** — el destino de la Messages API, para una instancia
cuyo acceso al modelo llega por un gateway compatible (Azure AI Foundry, un proxy corporativo, un
endpoint regional). El transporte ya aceptaba `baseUrl` y nadie se lo pasaba; ahora se lee de la
config y se cablea. Debe ser URL absoluta `http(s)` (el `/` final se recorta); un valor inválido es
**degradable**, no fatal. El destino es **observable**: el log de arranque publica su host
(`destino=foundry.example`) y `/contrato` lo expone. **La key jamás se loguea ni se expone.** Sin la
env, nada cambia: se sigue hablando con `https://api.anthropic.com`.

**Lo que NO se midió, y por qué esta entrada no lo afirma:** no se probó contra un gateway real —el
acceso vía Foundry de la instancia R.O.B.L.E. llega en una o dos semanas—, así que lo verificado es
que el destino **llega al transporte**, no que un gateway responda. Y no se midió el arranque de la
imagen en Docker con el flag encendido y sin key: el mecanismo está medido con arnés propio (config,
contrato, ruta y su control negativo, en la suite), y el arranque del contenedor lo **corrobora** el
despliegue.
### #262 · La publicación de data maestra deja de fallar en silencio

**Cambia lo que ve quien edita data maestra en Administración.** Hasta ahora, guardar una fila
disparaba la publicación de las proyecciones `__replica` y, si esa publicación fallaba, el usuario
veía **exactamente el mismo redirect del éxito**: el fallo vivía solo en el audit log, que él no lee
y cuya existencia no tiene por qué conocer. En la instancia de referencia eso produjo 30 fallos
consecutivos (`database_ref 'cartera' no configurado`, por una conexión renombrada) y un desfase de
**once días** entre la autoría y la réplica, que terminó detectando una persona por conocimiento de
dominio. El defecto del Producto no era la falla — era su silencio.

Cuatro cambios, y ninguno toca la autoría: si la publicación falla, la fila **igual quedó guardada**.

- **El resultado llega a la pantalla, por destino.** `onWrite` deja de ser `Promise<void>` y devuelve
  `{database_ref, ok, error?}[]`. El redirect lleva `?pub=ok|err` y el detalle viaja en un flash de
  proceso por (identidad, entidad), que se consume al mostrarse. La página de la entidad lista cada
  destino como publicado ✓ o falló ✗ **con la causa escapada** — el texto viene de un motor externo.
- **Un destino que falla ya no cancela a los siguientes.** El bucle era
  `for (const t of targets) await publisher.publish(...)`: el primer `throw` abortaba el resto, así
  que con dos consumidores el segundo se quedaba con datos viejos por un problema ajeno. Ahora cada
  destino va en su propio `try` y todos se intentan. Sigue siendo **secuencial a propósito**:
  publicar es DDL + INSERT fila a fila contra un warehouse, y paralelizarlo cambiaría la carga sobre
  el motor sin que nadie la haya medido — lo que faltaba era aislamiento, no concurrencia.
- **El desfase es observable sin salir del producto.** Por destino: «autoría N · réplica M», con M
  leído por un método nuevo `Publisher.count()` que hace `SELECT COUNT(*)` sobre la misma tabla que
  el publicador escribe (el nombre no se duplica afuera). **Si el conteo no se puede leer, la
  pantalla dice «no se pudo leer» con su causa — jamás un 0**, que sería indistinguible de una
  réplica vacía de verdad. Sin la dependencia cableada, la línea no aparece: no se fabrica un conteo
  que nadie midió.
- **Republicación manual**: `POST /admin/e/<id>/republicar` (mismo CSRF y misma autorización que las
  otras escrituras de la entidad) reintenta la publicación con lo ya guardado, sin tener que editar
  una fila cualquiera para provocar un `onWrite`. Audita `master-data-publish` con `manual: true`.

El audit log **no cambió de contrato**: sigue emitiendo `master-data-publish` con `entity`, `by`,
`ok` y `error`; se le agregó el detalle `targets[]` (y `manual` en la republicación).

`docs/data-maestra-y-publicacion.md §9` declaraba «Mecanismo de publicación» y «Publish-on-write»
como **por construir** cuando llevaban meses cableados. Esa afirmación falsa contribuyó a
diagnosticar mal el incidente y queda corregida, con las piezas de este cambio agregadas.

**Qué se midió:** 10 casos en `tests/master-data-publish-visible.test.ts`, cada uno con su contraste
contra `main` — con el `admin.ts` de `main` fallan 7 de los 10, y el del aislamiento entre destinos
falla al restituir el bucle abortivo. Cubren: el segundo destino se publica cuando el primero lanza;
el HTML trae el error escapado (`<b>` ⇒ `&lt;b&gt;`) y no el crudo; el flash se consume; un conteo
no legible produce «no se pudo leer» y **no** «réplica 0»; republicar sin CSRF se rechaza con 403 y
no invoca al publicador, y con CSRF lo invoca una vez, audita `manual: true` y no escribe autoría.

**Qué NO se midió, dicho con esas palabras:** nada de esto se probó contra un warehouse Fabric real
— **solo contra el arnés de tests, con un publicador de mentira**. En particular, `Publisher.count()`
nunca ejecutó su `SELECT COUNT(*)` contra un motor: que la consulta sea válida y que su `recordset`
tenga la forma esperada está razonado desde el resto del módulo, no medido. Tampoco se midió el
comportamiento con una réplica inexistente en el destino (el caso que un despliegue nuevo produce
primero), ni cuánto tarda el GET de la entidad cuando el conteo debe esperar a un warehouse lento:
la lectura se hace en línea y no tiene timeout propio. Y el hallazgo vecino del issue —que
`VERGIS_MASTER_DATA` no está en el contrato de hot-reload, así que corregir un `database_ref` sigue
exigiendo reiniciar el nodo— **no se atendió acá**: sigue abierto.

### `fast-uri` sube a 3.1.7: el advisory que tenía el CI en rojo

**Cambia una dependencia transitiva que viaja en la imagen.** `fast-uri@3.1.5` (vía `ajv`) recibió
cuatro advisories `high` (GHSA-5jgf-p345-68v8, -f65p-4m7j-42xc, -fph4-wmhf-6fwf, -jqff-g426-hqxp:
confusión de host y SSRF por normalización de URIs) posteriores al último verde de `main`, y
`npm audit --audit-level=high` dejó de pasar **antes** de typecheck y suite — con cuatro PRs
abiertos sin señal de CI. El bump es quirúrgico (solo la entrada de `fast-uri` en el lock) y queda
fijado con `overrides` en `package.json`, para que ninguna resolución futura lo baje sin decirlo.
No se tocó ninguna otra dependencia: `npm audit fix` además dedupaba entradas de esbuild, y un
parche de seguridad no lleva pasajeros.
### El rótulo del punto apuntado se realza, y el gráfico gana su segundo gesto estándar (#263)

**Cambia lo que ve quien mira un gráfico en pantalla; en papel no cambia nada.** En una línea con
muchos puntos el rótulo del valor solo se dibuja cada N puntos (anti-colisión de #94), así que la
mayoría de los puntos no dice su valor por ningún medio salvo el tooltip nativo de #208, que hay que
ir a buscar uno por uno. Ahora **todos** los rótulos existen en el SVG —los que el stride no muestra
viajan con `opacity="0"`— y el que está bajo el cursor se revela y se agranda, junto con el de su
punto. Aplica igual a líneas y a barras: es **una decisión de plataforma, no configurable por spec**.

**Cómo funciona, y por qué hay JS:** el `<path>` de la marca y el `<text>` de su rótulo comparten la
llave `aria-label` (el canal `description` de vega-lite la escribe en ambos), pero viven en `<g>`
distintos — capas separadas del layer. **Medido sobre el SVG que emite Vega**: ningún selector CSS
cruza de un grupo al hijo de otro, `:has()` incluido. El emparejamiento lo hace un listener delegado
de ~15 líneas sobre el SVG ya horneado: no hay motor de gráficos en el cliente, no hay runtime de
Vega, no viaja dato y no hay estado que sincronizar. En `print` no viaja nada (#65 · D4), y un
documento sin gráficos no paga ni una línea de CSS.

**Lo que NO se midió, dicho como tal:** no se probó con lector de pantalla que los `<text>` con
`opacity="0"` no se anuncien de más. Si molestara, marcarlos `aria-hidden` es el siguiente paso.
También queda declarado que en táctil no hay realce — no hay hover que capturar, igual que el
tooltip nativo.

### El diagnóstico del smoke deja de leer la fase de un cuerpo que no fue 200 (`phase_reportada()`, #259)

**Cambia `vergis-rollout`, que viaja al operador.** El `warn` del smoke leía la fase con `phase_of()`
sin gate de status: ante un cuerpo de error que contenga el literal `"phase":"serving"` —la familia
que `espera.html` tuvo hasta 0.22.0— el diagnóstico imprimía `fase='serving'` justo cuando alguien
está averiguando qué pasó. El lector nuevo, `phase_reportada()`, exige el `200` antes de leer la fase
y **dice** cuando no lo hubo (`sin-fase(http-503)`). **No sustituye a `phase_of()` donde un no-200 es
legítimo**: `starting` se sirve con 503, y gatear ahí cegaría al que espera un arranque — son dos
lectores porque son dos preguntas. El control negativo vive en la suite (cuerpo envenenado: el lector
sin gate sigue diciendo `serving`, el gateado no), no en una corrida que haya que acordarse de repetir.

*(El resto de esta rama —extensiones del banco `deploy/rollout/bench/` y el registro del arnés
V2–V13— no viaja al operador y no lleva entrada.)*

### Las facetas de un dashboard reciben el tope + buscador de #209, y su hoja deja de viajar solo cuando hay filtros server-side (#255)

**Cambia lo que ve quien usa un PI con facetas de catálogo grande.** El patrón de #209 —tope de
opciones visibles, «Ver las N restantes» y buscador— existía solo en los filtros server-side
(`renderTrayFilters`), pese a que las facetas client-side comparten el mismo `.faceta-options` de
220 px con scroll interno: dentro de un catálogo de 47 valores la opción buscada se encontraba
scrolleando a ciegas, que es exactamente el síntoma que motivó #209.

**Y con él viajaba un defecto que nadie había reportado**: el CSS del patrón y el script del buscador
se inyectaban bajo `if (trayFilters)`, así que un dashboard con **solo** facetas emitía las marcas
(`vflt-extra`, `vflt-search`) sin la hoja que las pliega ni la función que las busca — el «ver más»
quedaba inerte y el tope, invisible. El gate ahora también reconoce las facetas.

**La opción marcada no se pliega, y eso lo resuelve el runtime, no el render.** En los filtros
server-side la selección viaja en la URL y el HTML nace sabiéndola; en las facetas el estado vive en
el DOM y cambia sin re-render, así que `update()` —el único punto por el que pasan el change del
checkbox, el ✕ del chip, «limpiar» y la restauración de una vista guardada— aplica y retira
`vflt-keep`. La precedencia de la hoja es deliberada: `keep` gana a `extra`, `miss` gana a `keep`, de
modo que una búsqueda sin coincidencia oculta también lo marcado, igual que en server-side.

El plegado sigue siendo **CSS-only** aunque acá el filtrado ya dependa de JS: es una sola
implementación del patrón para las dos superficies (cero deriva) y degrada igual en papel, donde el
script no viaja.

**Lo que se midió**: los ocho tests de `tests/facetas-tope-buscador.test.ts`, cada uno con su corrida
de contraste contra el código anterior. **Lo que NO se midió**: el comportamiento en un navegador
real —el `new Function` del test valida sintaxis, no conducta—, así que la interacción efectiva de
`vflt-keep` bajo el cursor de una persona sigue sin verificarse con los ojos.
### La doctrina de gobierno recomienda `GRANT UNMASK` por columna; el rol del workspace queda como alternativa con su costo declarado (#245)

**Cambia documentación que el operador lee para decidir qué privilegio concede.** `docs/gobierno-permisos.md`
presentaba el **rol del workspace** como lo que «decide» `UNMASK`, y eso empuja a conceder privilegio
sobre **todo** el workspace —lectura y escritura de todos sus items— para habilitar la lectura de **una
columna**, con una revocación que **no propagó en más de 20 minutos** y cuyo techo nadie midió. La
sección pasa a nombrar las **dos vías** con su alcance y su reversión, y a poner primero la sentencia
copiable `GRANT UNMASK ON [dbo].[<tabla>]([<columna>]) TO [public]` con su `REVOKE`. La vía del rol se
conserva —hay instancias que ya la usan— diciendo qué concede de más y cuánto tarda en quitarse.
`scripts/README-fabric-lab.md` y el comentario de `scripts/fabric-lab-proof.ts` dejan de decir que el
rol «decide» y dicen lo que es cierto: decide el **privilegio del principal**, y el rol es una de las
dos formas de dárselo.

**Qué se midió y qué no.** Lo medido está en 0.22.0 · E3 y en #245: contra el SKU F2 del terreno propio,
con el principal verificado en el plano de datos antes de tocar nada, el motor **acepta** la sentencia,
**surte efecto** en conexión nueva, la vista **sigue discriminando** por el claim, y el `REVOKE` se
verificó leyendo el dato. **No** se midió en el warehouse de una instancia de cliente, ni con más de un
principal presente en la base —el alcance real de `public` ahí es semántica, no medición—, ni si el
`GRANT` sobrevive a un `ALTER` de la tabla o a re-aplicar la política. Los tres límites viajan escritos
en la doc. Sin cambio de comportamiento del Producto: no se emite `GRANT` alguno, y si el emisor de DDL
debería emitirlo queda escrito en la doc como **decisión abierta**.

## 0.22.0 — 2026-08-26

### Qué exige esta versión

> **Nada nuevo del motor ni de la base**, y conviene decirlo primero: quien ya satisfizo lo que exigía
> 0.21.0 no tiene que conceder nada más. Lo que 0.22.0 exige es del **procedimiento de despliegue**.

- **La herramienta de anillos es la de este repo, no la que ya esté en la VM.** `promote` cambió su
  orden de operaciones y el `rollback` delega en él: correr la herramienta vieja contra un Producto
  nuevo no rompe nada, pero **no obtiene el orden nuevo** — o sea que se paga el tramo (a) igual y la
  medición de V-14 no aplica. Copiar `deploy/rollout/vergis-rollout` es parte de adoptar esta versión.
- **El presupuesto por default de la ventana bajó de 30 s a 10 s** (`RINGS_PROMOTE_TIMEOUT` /
  `--timeout`). Es deliberado —el tráfico se compromete antes de que el candidato tenga el control— y
  es la cota superior de la ventana del intent de handover. Quien tenga el valor fijado por env sigue
  con el suyo: revísenlo.
- **`Caddyfile.reference` baja `health_interval` a 250 ms.** Es **plantilla, no obligación**: recorta la
  cola de latencia, no la correctitud, y su costo está declarado al lado. Un despliegue que no lo adopte
  sigue siendo correcto — más lento en soltar a los retenidos, nada más.
- **Sigue vigente lo de 0.21.0** para quien venga de antes: el principal de serving debe poder leer el
  valor real de las columnas gobernadas, y hay que regenerar y re-aplicar la DDL de la política. **Y su
  recomendación cambió** — ver la corrección de E3 más abajo: `GRANT UNMASK` por columna es mejor vía
  que subir el rol del workspace, y es la que esta versión recomienda.

### Lo que sigue sin medirse, dicho con esas palabras

- **Producción.** Todo lo del conmutador se midió en **banco local** (Docker, 9 PIs, motor
  `clickhouse`), con su control reproduciendo el defecto viejo tres veces. Un despliegue real
  **corrobora**; no es la medición que falta.
- **La dispersión del tramo (a)** —234–762 ms, 9–27 respuestas en el orden viejo— **no está explicada**.
  Se afirma que el tramo existe y quién lo abre y lo cierra; su tamaño no.
- **Qué le hace el `caddy reload` del flip-back a los requests retenidos.**
- **El cierre de #232 es parcial y por diseño**: el intent ordena la fila solo entre quienes pasan por
  `intentarRelevo`. La marca de release **sigue siendo subasta abierta** por cualquier otro camino. Lo
  que esta versión garantiza es que **la promoción orquestada es determinista** — no que soltar el
  control sea una entrega.
- **La ventana del arnés de Fabric se corrió ANTES de este tag** (2026-08-26, 13:12–13:14 UTC): 26
  hallazgos, 0 fallos, 0 sin medir, capacidad devuelta a `Paused`. Es la cadencia declarada, y existe
  porque en 0.21.0 esa misma medición se hizo **veinte minutos después** de empujar el tag.

### La promoción de anillos conmuta el borde ANTES del handover, y el relevo va DIRIGIDO por un intent (#232, parcial)

**Cambia el orden de operaciones de `vergis-rollout promote`** (y del `rollback`, que delega en él):
antes era pre-flight → handover del control → flip del borde; ahora es pre-flight → **intent de
handover** → **flip del borde** → handover → smoke. Desde el flip, ningún request nuevo llega al nodo
que está por soltar el control: los que entran mientras el candidato todavía no sirve quedan
**retenidos** por la sala de espera del borde en vez de responderse por un nodo en espera.

**Qué afirma esta entrada, y con qué alcance — medido, no prometido (V-14, 2026-08-26, arnés local
`deploy/rollout/bench/`, 9 PIs sobre motor clickhouse):** bajo el orden nuevo, **cero respuestas fuera
del predicado** (`200 ∧ phase=serving`) en 3 promociones, 3 rollbacks —medidos aparte, y la corrida
destapó y corrigió que `rollback` descartaba sus flags— y una carrera de **20 promociones seguidas**
(5.604 muestras crudas, 0 `200∧standby`, 0 5xx, 0 sin-medir, 0 warns de carrera del lease). El mismo
instrumento, contra el **orden viejo**, anotó el defecto tres veces (9, 18 y 27 respuestas
`200∧standby`, ventanas de 234–762 ms que abre el release y cierra el health check) — control
negativo del mecanismo, sin el cual esta cifra no valdría. La latencia del acto es **retención, no
error**: p50 4–6 ms, p100 0,5–2,5 s, todos los retenidos terminados en `200∧serving`.
**Qué NO afirma:** nada sobre producción — la medición es del arnés local; el comportamiento del
flip-back sobre requests retenidos (tramo (b)) sigue **sin medir** y su banco (V-15) está pendiente.

**El handover dirigido.** La herramienta escribe `${VERGIS_OUT}/control.handover.json` =
`{successor, expiresAt}` —hermano del archivo de lease, mismo volumen y mismo modelo de confianza—
antes de pedirle al activo que suelte. El nodo nombrado adquiere **de inmediato**, saltándose la
ventana de gracia que se impone a sí mismo quien acaba de soltar; los demás **se abstienen** mientras
el intent esté vigente. El nodo lo consume por un **watch** (la misma infraestructura que el resto de
los watches del proceso, visible en `/contrato`) y, si el evento se pierde, por su poll de relevo, que
ahora también lo lee: un watch perdido enlentece el protocolo, no lo rompe. Un intent **vencido**, o
ilegible, es inexistente — el `expiresAt` es lo que impide que un intent huérfano (la herramienta
murió, o el sucesor nombrado nunca llegó) congele los relevos.

**Lo que queda garantizado y lo que no — cierre PARCIAL de #232, por diseño.** El intent **ordena la
fila; jamás otorga el control**: `acquire()` y el fencing de época no se tocan, y el modo de falla
sigue siendo hacia cero controladores, nunca hacia dos. Consecuencia, dicha con todas sus letras:
`releaseSync()` deja `{holder:'', epoch}` y `#attempt()` concede ese archivo al **primero que llegue
sin mirar quién**, así que el intent ordena la fila **solo entre quienes pasan por `intentarRelevo`**;
la marca de release sigue siendo **subasta abierta** para cualquier camino que no pase por ahí.
Cerrarlo del todo exigiría meter el intent dentro de `acquire()` —convertirlo en autoridad—, que es
justamente lo que este cambio no hace. Hay un test que lo mide como límite, no como bug.

**Costo declarado del orden nuevo.** El tráfico se compromete **antes** de que el candidato tenga el
control: un relevo que no llega deja gente esperando en la sala de espera —latencia, no errores—
hasta la vuelta atrás. Por eso el presupuesto por default de la ventana baja de 30 s a **10 s**
(`RINGS_PROMOTE_TIMEOUT` / `--timeout`), y por eso la vuelta atrás **empieza devolviendo el tráfico**
al anillo anterior, después reescribe el intent nombrándolo a él —para que re-adquiera sin pagar su
ventana de gracia— y solo entonces le pide al candidato que suelte. Qué le hace a los requests
retenidos el `caddy reload` de ese flip-back **no está medido**: se declara, no se supone.

**Para el operador de la instancia.** `Caddyfile.reference` baja `health_interval` de `1s` a `250ms`,
con su costo declarado al lado (4 req/s por upstream contra `/healthz`, un JSON de conteos sin gate):
es recorte de la **cola de latencia** —cuánto tarda la sala de espera en soltar a los retenidos una vez
que el anillo nuevo satisface el predicado—, **no** correctitud; lo que evita rutear a un nodo en
espera sigue siendo el predicado `200 ∧ phase=serving ∧ pis.serving=pis.total`, que no se toca. El
Caddyfile es una plantilla: adoptar el valor es decisión de quien opera. Un despliegue que no use
anillos no cambia en nada.

### La sala de espera del borde ya no envenena a un lector de fase por expresión regular (#256)

`deploy/edge/espera.html` —el cuerpo del **503** que Caddy sirve cuando ningún anillo declara la fase
`serving`— llevaba ese literal escrito en un comentario. Cualquier lector que extraiga la fase del
cuerpo por regexp leía `serving` **de la página que significa justo lo contrario**.

**El veredicto de ruteo NO estaba comprometido** y va dicho para no inflar el hallazgo: `serving_ok`
de `deploy/rollout/vergis-rollout` exige `200` **antes** de mirar la fase, y esta página se sirve con
503. Lo que sí mentía era el **diagnóstico**: el `warn` del smoke llama al extractor sin ese gate, así
que ante un 503 imprimía `fase='serving'` — exactamente cuando alguien está averiguando qué pasó.

Medido con sus dos controles: el extractor real (`sed`) sobre la página anterior devuelve `serving`,
sobre la corregida devuelve vacío, y sobre un `/healthz` de verdad sigue devolviendo `serving` — o sea
que se cortó la trampa sin romper el instrumento. **Se corta en la fuente y no en cada lector**: los
lectores se multiplican, este archivo es uno.

Hallado por el frente `roble` midiendo el banco del conmutador de anillos.

### Lo que se endureció puertas adentro, y el operador no ve (#256)

Nada de esto cambia el comportamiento del Producto: se declara porque **cambia cuánto vale su verde**.

- El `typecheck` del repo **no miraba `scripts/`** — daba verde por ausencia. Al abrirlo aparecieron
  cuatro errores de tipo y **dos arneses rotos**: uno moría al correr, el otro reportaba la falta de su
  insumo con un stack crudo en vez de decir «no pude medir».
- **El pin de shellcheck** vivía en dos archivos atado solo con comentarios cruzados. Ahora lo ata un
  test.
- **El corte de versión no cotejaba nada** contra lo que el tag contiene — esta misma sección se
  verificó con `npm run corte:cotejo` antes de cerrarse, y el procedimiento está arriba.
- El eslabón **renombrar → catálogo servido** (#207) pasó de estar cubierto por lectura a estar medido.
- Los dos arneses que no corrían en ningún gate ya tienen **uno cada uno**: el de T-SQL, un workflow
  con filtro de `paths`; el de Fabric, una **cadencia** — el corte de versión, antes del tag.

Los cinco tenían la misma forma: **un control que no controlaba**, y ninguno se caía. Se dicen acá
porque quien lee un CHANGELOG está decidiendo cuánto confiar en la versión, y eso depende tanto de lo
que trae como de lo que la midió.

### Dependencias

- `tedious` ^19.2.1 → **^19.2.2** (#252) — patch dentro del mismo minor; el salto a v20 sigue
  esperando su propio cooldown de 14 días (ADR-001). Sin cambio de comportamiento observable.

### Las acciones por proceso de Frescura validan la PERTENENCIA del proceso al dominio (#253)

Las tres acciones por proceso de **Frescura** —pausar, reanudar y aplicar cadencia— se autorizaban
**solo por el dominio de la URL** (`canMng`). El proceso sobre el que actúan, en cambio, llega en el
**formulario**, y su pertenencia a ese dominio no se comprobaba en ninguna capa: la autorización cubría
*la página*, no *el objeto sobre el que la página actúa*. Un steward del dominio A podía pausar un
proceso del dominio B fabricando el `process` del form.

**El arreglo replica el mecanismo que ya rige en las rutas hermanas del mismo módulo** —`runLogs.refOf`
y la consola de Cargas—, no inventa un eje de autorización nuevo: la pertenencia **se hereda de la
fuente que ingesta**, que es el mismo criterio con que la vista de Frescura arma su lista. El predicado
es puro y **fail-closed**: proceso desconocido, fuente desconocida o fuente sin dominio ⇒ se niega.

Verificado con control negativo por los dos frentes: neutralizado el predicado —la conducta previa al
arreglo— **5 tests quedan en rojo**, y otros 4 si la ruta deja de entregarle el dominio a las acciones.

**Un steward que opera su propio dominio no nota diferencia**: no cambia el contrato hacia el usuario,
ni la configuración, ni las dependencias.

### Los tres experimentos que 0.21.0 declaró «sin medir» quedaron medidos — y uno cambia la recomendación (#238 · E3/E4/E5)

**0.21.0 exige que el principal de serving pueda leer el valor real de las columnas gobernadas, y dijo
—con esas palabras— que tres experimentos quedaban sin medir.** Dos ya no lo están, y el resultado del
primero **cambia lo que hay que recomendarle a quien opera**.

**E3 · hay `UNMASK` granular por COLUMNA, así que no hace falta subir el rol del workspace.** Medido
contra el SKU: `GRANT UNMASK ON [esquema].[tabla]([columna]) TO [public]` se acepta, **surte efecto**
(que no es lo mismo: es la lección de #197), **la vista discrimina** correctamente con el claim, y el
`REVOKE` se verificó **en el plano de datos**. Frente a la vía del rol `Member`, esta es del tamaño del
dato que protege y **su revocación sí es inmediata** — la del rol no propaga en más de 20 minutos, con
techo desconocido.

Con dos límites que van dichos: `public` es un rol al que pertenece **todo** principal de la base, así
que la capacidad alcanza a cualquiera que pueda consultar ese warehouse, y **no se puede hacer más
fino** porque Fabric no permite crearle un usuario propio a un service principal (`CREATE USER … FROM
EXTERNAL PROVIDER` no está soportado — medido, no supuesto). Si en ese warehouse consultan otros
principals, esto los alcanza.

**Qué hacer con esto es decisión de quien opera**, y por eso Vergis no la toma: el Producto **mide** si
la lectura desenmascara y le da igual cómo se logró. Lo que cambia es la recomendación — de «súbele el
rol» a «concédele esta columna». Ver issue #245, que también recoge la pregunta abierta de si el
emisor debería emitir ese `GRANT` él mismo.

**E5 · el centinela distingue sus tres estados también en Fabric.** Verde, y ahora **dentro del arnés**
(sondeo P10) en vez de en un experimento suelto: las 3 sentencias aceptadas, idempotencia real, el
descubrimiento encontrándolo, `sys` corroborando la máscara, el control positivo del instrumento (un
sujeto con la capacidad lee el valor esperado) y el retiro **verificado leyendo**, no supuesto porque
la sentencia no diera error.

**E4 sigue sin medir**, y ahora se sabe qué costaría: exige cambiar la capacidad y sondear una conexión
viva por mucho más tiempo. Por la vía del rol arrastra la staleness de revocación (>20 min, techo
desconocido) y deja el terreno inutilizable; por la vía del `GRANT` es viable y queda para una ventana
propia. Lo que sí está medido, y es lo que importa para operar: **una conexión ya abierta no se enteró
nunca** de un cambio de rol dentro de la ventana de sondeo, o sea que **la autorización se fija al
conectar**.

### El healthcheck del despliegue de referencia juzga por la FASE, no por «responde»

El `healthcheck` de `docker-compose.yml` juzgaba por el código HTTP, y desde 0.20.0 eso **da «sano» a un
nodo que no sirve**: un nodo en `standby` responde `200` con `ok:true` **por diseño**. Ahora exige el
predicado canónico —`200 ∧ phase=serving ∧ (sin bloque pis ∨ pis.serving == pis.total)`—, el mismo que
usan el conmutador del borde y la herramienta de anillos.

**Y `deploy/compose.reference.yml` lo trae por primera vez** en su servicio `vergis`: ese archivo
documenta el modo de **un solo nodo**, y ahí el servicio *es* el que sirve. Va con su advertencia
escrita al lado, porque la mala lectura es fácil: **es diagnóstico, no ruteo** —quien rutea es el
conmutador del borde— y los anillos **no lo heredan**, porque su salud la mide el borde, que es el
único que puede actuar sobre ella.

Si copiaste la plantilla, este bloque es lo que hay que traer. **Hoy no cambia nada en una instalación
corriendo**: sin un `depends_on` con `condition: service_healthy`, nada enruta por esta señal. Muerde el
día que algo lo haga.

### Las claves de un control son un conjunto cerrado (#248)

`controls[]` aceptaba **cualquier** clave: una inventada —o el **typo** de una real— pasaba en silencio,
el control caía a su default de siempre y nadie se enteraba de por qué el PI abría en la opción
equivocada. Ahora una clave no declarada **es error de spec**, ruidoso, al validar.

Es la contracara del check que trae `defaultField`: allá se atrapa el typo en el **valor** de la clave,
acá el typo en su **nombre**. Las ocho declaradas son `id`, `label`, `source`, `param`, `display`,
`default`, `defaultField` y `single`.

**El riesgo se midió antes de cerrar**, y desde la instancia: 9 specs, 7 claves distintas en uso, todas
dentro de las 8 — cero specs afectadas y ningún typo vivo. Medido con **parseo YAML y no grep** (un grep
confunde niveles: una clave dentro de un `options:` no es clave *del* control) y **contra lo desplegado,
no solo contra el repo**.

**Lo que esto implica para quien opera, y es lo único que cambia en su rutina:** al estrenar una
capacidad de control nueva, **el orden importa — el Producto primero, la spec después**. Antes una spec
podía adelantarse usando una clave que su versión del Producto no conocía y el control simplemente la
ignoraba; ahora ese spec **no arranca** hasta que corra la versión que la declara. Es el efecto buscado
—una clave que nadie lee es un defecto silencioso— con su costo dicho.

### El default de un control puede venir DEL DATO, y el default literal vuelve a ser alcanzable (#235 + #246)

**Dos cosas, y la segunda es la que explica por qué la primera no podía existir sola.**

**El default puede ser MÓVIL (`controls[].defaultField`, #235).** Hay defaults que se definen por su
relación con *hoy* y no por su posición en el dominio: «la semana siguiente», «la campaña vigente», «el
período contable abierto». Ninguno se podía expresar. El literal de #92 **caduca** —`2026-08-24` es «la
semana siguiente» durante siete días y al octavo apunta al pasado— y `first` no da acceso al orden del
SQL, porque las opciones se ordenan por su `value`. El sustituto que quedaba era acotar el dominio para
que la opción buscada fuera el `max`: arregla el default y **rompe el requisito**, porque el usuario
deja de poder mirar más allá.

Ahora el **dato** designa la opción, marcando una columna del mismo dataset que produce las opciones —
el mismo SQL que conoce el calendario:

```yaml
controls:
  - { id: semana, source: data.semanas.semana, display: etiqueta, defaultField: es_default }
```

- **Qué cuenta como verdadero es una lista CERRADA**, no truthiness de JavaScript: `true`, `1`, `'1'`,
  `'true'`, `'t'`, `'s'`, `'si'`, `'sí'`, `'y'`, `'yes'` (minúsculas, con `trim`). Todo lo demás
  —incluidos `false`, `0`, `'0'`, `'false'`, `'N'`, `null` y la cadena vacía— es **falso**. La columna
  llega con el valor **crudo del driver** (un `BIT` de mssql da `true`/`false`, un `CAST AS INT` da
  `1`/`0`, un `CASE WHEN` da `'S'`/`'N'`, las filas no marcadas suelen dar `null`), y `String(false)` es
  `'false'`, que en JS es *truthy*: con truthiness cruda, **todas** las filas quedarían marcadas.
- **Exactamente UNA opción marcada** designa el default, y gana sobre `default`. Ninguna o más de una y
  `defaultField` no resuelve: se evalúa `default`, y de ahí al comportamiento sin default, que es
  **`max`**. Es **fail-safe**, no fail-closed — el conteo depende del dato, así que un SQL que un día
  marca dos filas no puede dejar el PI caído. Y el conteo es sobre **opciones** (después del dedup por
  `value` y del descarte del `value` vacío), no sobre filas: dos filas del mismo `value` son una sola
  opción, y una fila marcada con `value` vacío no es opción ninguna.
- **Cuando no resuelve, se ve**: evento `mira-control-default-field` con el control, el dataset, el
  campo, cuántas quedaron marcadas y el fallback aplicado, distinguiendo «ninguna» de «más de una». Es
  lo que separa un fail-safe de un silencio: un PI que abre en la semana equivocada porque el SQL dejó
  de marcar la fila se diagnostica leyendo el log, no adivinando.
- **La URL sigue ganando** y **solo el dueño del `param`** aplica el default — las dos reglas se heredan
  sin escribirlas, porque el valor que designa el dato entra por la misma puerta que el literal de #92.
- **El campo colgante es error de SPEC**, ruidoso y estático (`control-default-field-dangling`). Sin ese
  check un typo en el nombre habría sido **mudo**: `controls.items` tolera claves desconocidas, el
  control caería a `max` y nadie sabría por qué el PI abre donde abre.

**Y el default LITERAL de #92 vuelve a ser alcanzable (#246).** La entrada que #92 nunca tuvo, y la
razón por la que este cambio necesitaba dos issues: el schema cerraba `controls[].default` en
`enum: ["max","min","first"]`, y el schema corre **antes** de la validación semántica —que sí aceptaba
el literal—. O sea que **la capacidad se publicó inalcanzable desde un spec**: cualquier `default` que
no fuera uno de los tres keywords se rechazaba al validar. El vocabulario del schema pasa a ser «string
no vacío», que es exactamente lo que la validación semántica ya exigía: dos fuentes del mismo contrato
que ahora dicen lo mismo. El mismo `enum` habría bloqueado cualquier default nuevo, así que arreglarlo
no era un vecino de #235 sino su primer paso.

El defecto sobrevivió cinco meses porque el test que lo tocaba lo **bendijo**: afirmaba «default
inválido → rechazo» con un valor literal y comentaba que «lo atrapa el schema (enum)» como si eso fuera
correcto. Ese test ahora **distingue qué capa rechaza**, y la suite trae el `validateSpec` completo —con
schema— sobre un spec con `default` literal, que es la medición que faltaba.

**Compatibilidad.** Ambos cambios son aditivos: un spec sin `defaultField` se comporta idéntico, y el
schema solo se abre —jamás rechaza algo que antes aceptaba—.

### El contrato público del cambio: la imagen declara su esquema, las migraciones tienen regla y la promoción tiene ceremonia (#210 · I9+I10)

**Esto completa el cambio del CONTRATO DE DESPLIEGUE** que traen **0.21.0** (el conmutador y la
herramienta de anillos, I7+I8) y **0.20.0** (los dos planos cableados, I4+I5+I6). Ahí quedó
el mecanismo; acá queda **lo que hay que poder leer para operarlo**, que es la mitad que decide si un
rollback de emergencia se puede ejecutar a las tres de la mañana o hay que averiguarlo en el momento.

**Qué gana quien opera.**

- **La imagen declara qué esquema de store soporta.** Dos labels nuevos: **`vergis.schema`** (el store
  de gobierno, un entero) y **`vergis.schema.stores`** (el mapa completo, `gobierno=1,notas=1,
  data-maestra=1` — en plural porque un solo número esconde al store que sí bloquea un rollback). Con
  eso, una incompatibilidad de esquema se descarta **leyendo metadata de la imagen**, sin arrancar el
  candidato:
  `docker inspect --format '{{index .Config.Labels "vergis.schema.stores"}}' ghcr.io/gegolabs/vergis:<versión>`.
  Es una negativa **temprana**, no la única: el gate autoritativo sigue siendo el pre-flight de la
  promoción contra el bloque `control` de `/contrato`. Los labels `org.opencontainers.image.*` siguen
  saliendo de la metadata de git en el build — no se duplican.
- **Los labels no pueden mentir por descuido.** La suite compara el literal del `Dockerfile` contra las
  constantes `*_SCHEMA_VERSION` del código **y** contra la lista de stores que el server cablea de
  verdad: subir una constante sin el label, o agregar un store embebido sin declararlo, deja el CI
  rojo. El guard se falsificó (con un label que miente, la suite se pone roja nombrando ambos números).
- **La regla de migraciones queda escrita y es ejercible.** Dentro de la ventana de retención —las
  últimas `RINGS_RETAIN` versiones publicadas, default 3— las migraciones del store son **aditivas y
  compatibles hacia atrás**. Una migración incompatible exige **subir `SCHEMA_VERSION` en el mismo
  commit** y anunciarlo en este archivo con la frase que un operador puede buscar: **«rompe rollback a
  < X.Y»**. Con tabla de qué cuenta como aditivo y qué no, qué hace el autor del PR y **qué hace valer
  la regla por él** (el rechazo al abrir el archivo, el pre-flight y el label). Está en la doc de
  contribución.
- **La promoción tiene runbook** (`deploy/rollout/RUNBOOK.md`): la secuencia exacta con verificación
  por paso y su vuelta atrás, el recon read-only previo, qué se registra después, y las tres maneras de
  volver atrás (al previo caliente, a un retenido, y qué hacer si quedan **cero** controladores). El
  README de `rollout/` sigue siendo la referencia de la herramienta; el runbook es la ceremonia.
- **Y trae la ley del instrumento, que es lo que lo distingue de un README.** El corte **se mide**: el
  comando miente (rc=0 en 375 ms mientras las rutas no sirven — un factor de 9 a 20). El predicado es
  `200 ∧ phase=serving ∧ pis.serving == pis.total`, jamás «responde». El poller vive en un contenedor
  que el acto **no** recrea —uno efímero muere durante el acto y solo acota el corte por abajo—, va
  escrito y listo para copiar, y **cuenta como fallo el no haber podido medir**. El **control negativo
  es obligatorio**: una medición cuyo instrumento no demostró saber ver el fallo no vale.
- **El modo de falla que hace falso a un control negativo verde, citado con su medición.** Bajar
  `lb_try_duration` a `1ms` en el `Caddyfile` **del host** dejó el control en verde y la conclusión
  habría sido falsa: el compose monta ese archivo como **archivo**, un `sed -i` cambia su inodo y el
  contenedor siguió viendo lo viejo. La regla que se deriva y queda escrita: **la configuración se
  verifica leyéndola del sujeto vivo** (su API de administración), no del archivo que editaste; y para
  degradarla, `docker cp`, editar dentro, o montar el **directorio**.
- **El límite de un solo host queda donde el operador lo lee** (I10): en el compose de referencia,
  junto al montaje de `VERGIS_OUT`, y en el runbook. El plano de control se ordena por rename atómico y
  relojes del mismo kernel, así que un **volumen de red** (NFS, SMB/CIFS, EFS, Azure Files) o anillos
  repartidos en dos hosts quedan **fuera de contrato**: no soportado, no medido. Si `VERGIS_OUT` vive en
  un share de red, el mecanismo **no aplica a esa instalación** y el compose lo dice ahí mismo.

**Lo que este trabajo NO promete: corte cero.** El runbook lo declara de frente: la promoción medida
**no fue corte cero** — en el e2e del frente anterior hubo un tramo de **≈1,9 s** sin satisfacer
`phase=serving`, con **0 PIs** y **cero respuestas de error crudas**. Lo que el mecanismo elimina es el
**error** y el **recreate con su ventana**; lo que deja es un tramo corto de escritura congelada con 409
explícitos. La cifra viene de un host de desarrollo y **no caracteriza** una instalación con carga: el
runbook manda medir el corte propio y registrar la fila **incluso cuando no se pudo medir**, diciendo
por qué — una fila ausente hace creer que el corte no ocurrió.

### Un nodo que nunca llegó a servir no retiene el plano de control (#228)

Un arranque que moría **después** de tomar el lease —configuración incompleta, credenciales inválidas,
cualquier `throw` del arranque— dejaba el archivo de lease con un titular que ya no existe y **sin marca
de release**: el release ordenado cuelga de `SIGTERM`/`SIGUSR2`, y una excepción no pasa por ahí. El
costo lo midió el frente roble con su arnés de dos nodos: **≈11,5 s en el caso peor** hasta
`phase=serving`, contados desde la última renovación del huérfano — y durante esa ventana el nodo, el
**único vivo**, se declara `standby` citando un `pid` muerto, así que un conmutador con el predicado
`phase=serving` no le manda tráfico. No era un retraso de arranque: era indisponibilidad con un nodo
sano.

**El arreglo suelta el control en el camino de excepción**, no reordena la adquisición: la adquisición
tiene que ocurrir antes de abrir un solo store (el modo de apertura y el gate de época dependen de ella)
y hay validaciones que lanzan **después** de que el primer store abrió, así que ningún reordenamiento
cubre el arranque entero — y cualquier validación futura agregada más abajo lo reabriría en silencio. El
handler de salida del proceso cubre el camino de excepción completo con independencia de dónde esté el
`throw`; es idempotente y **no pisa a un sucesor** (relee y solo escribe si el titular sigue siendo este
nodo). Un `SIGKILL` sigue fuera de alcance: para eso está el stale window.

Verificado arrancando el server de verdad con la configuración incompleta del issue: antes deja
`holder: "vergis@<host>/<pid>"`, ahora deja la marca de release con la época conservada, y el sucesor
adquiere de inmediato.

## 0.21.0 — 2026-08-19

**⚠ Esta versión EXIGE algo nuevo de la instancia.** Un requisito de configuración que antes era
implícito pasa a ser **cláusula del contrato**, verificada por el Producto: si no se cumple, los PIs
con reglas de columna **no se sirven** y el motivo lo nombra. Léase la sección «Qué exige» antes de
adoptarla.

### La protección de columna no discriminaba para el sujeto que sirve (#238)

**El defecto, medido:** la vista de máscara `vw_mask_<tabla>` devolvía **lo mismo con y sin el claim**
cuando la consulta el principal de serving sin capacidad de desenmascarar. La vista lee la tabla, y
el DDM enmascara **en esa lectura** — río arriba del `CASE`, que entonces elige correctamente entre
dos valores ya enmascarados.

**Consecuencia: `ve_pii` no concedía nada, y nada lo gritaba.** Una persona con derecho veía `xxxx`
sin poder distinguirlo de «no traigo el claim».

**No hay fuga.** Falla cerrado: se pierde una capacidad, no se filtra PII. Y **la instancia de
referencia corre 0.18.0**, anterior a la vista de máscara, así que nunca consumió la superficie
afectada. Alcanzó a **0.19.0, 0.20.0 y 0.20.1**, publicadas y no consumidas.

**Lo que se corrigió no es el `CASE`: es la asignación de planos.** Hay dos planos de identidad y
cada uno tiene una sola capa capaz de gobernarlo — la **persona** (claims, por consulta: RLS + vista)
y el **principal de máquina** (roles y DDM, por conexión). El defecto fue **cablearlos en serie**
sobre el mismo camino de lectura. El DDM **se conserva** con su papel real —cubrir a principales que
no son Vergis—, y la decisión por persona vuelve entera a la capa que evalúa por consulta.

### El centinela: la precondición se mide, y su ausencia es ruidosa

El emisor instala `[<schema>].[vergis_unmask_probe]` cuando emite plano de columna: una fila, una
columna enmascarada, un valor conocido por construcción. El gate de servibilidad lo sondea **por
conexión** —la granularidad real de la capacidad, que se fija al conectar— y su lectura da **tres
estados que nunca se colapsan**: valor esperado (capacidad presente), otro valor (capacidad **medida
ausente**), o error (**no se pudo medir**, que jamás es veredicto).

- El centinela es **compartido por schema** y **no se retira** con el teardown de una tabla; se
  instala con **crear-si-falta**, nunca tira-y-recrea (`DECISIONS.md` D-46).
- **Sin centinela instalado** el gate declara **indeterminación**, no veredicto: un PI que ya servía
  conserva su veredicto sano y la remediación va escrita en el motivo (D-47).
- El sondeo viaja en la **misma ola** de consultas del arranque en frío: no agrega latencia (D-48).

**Diagnóstico gratis:** la vista enmascara con `•••` y el DDM con `xxxx`, **distintos a propósito**.
Un `xxxx` visto a través de Mira significa *capacidad ausente*; un `•••`, *persona sin derecho*.

### El despliegue de referencia conmuta entre anillos: desplegar deja de exigir una ventana (#210 · I7+I8)

> **Esta entrada se declaró después del corte, y consta.** El código de este frente (#233) viajó en el
> tag `v0.21.0` —verificado: `git merge-base --is-ancestor f6b1295 v0.21.0`— pero el corte del CHANGELOG
> lo dejó bajo «Sin publicar». La corrección lo devuelve a la versión que de verdad lo trae. **Lo que no
> se puede corregir**: la imagen `0.21.0` horneó el CHANGELOG sin esta entrada, así que para este
> tramo la fuente es el repo y no la imagen. Ver issue #242.

**Esto es un cambio del CONTRATO DE DESPLIEGUE**, no una capacidad del DSL: lo que cambia es cómo una
instancia estrena una versión. Hasta acá, adoptar una versión nueva era recrear el contenedor —con su
corte, su ventana de mantenimiento y su rollback caro—. El despliegue de referencia ahora trae un
**conmutador en el borde** y una **herramienta de ciclo de vida de anillos**: un anillo es una
instalación ejecutable de una versión publicada, y estrenar una versión es **trasladar el plano de
control y conmutar el borde en caliente**, sin recrear nada.

**Qué gana quien opera.**

- **`deploy/Caddyfile.reference`** (nuevo): el mismo Caddy expone un listener interno `:8079` que rutea
  al anillo activo leyendo `rings/active.caddy` —un archivo de **una línea**— y que trae la **sala de
  espera**: agotado el plazo de reintento, una página 503 con auto-refresh en vez del error crudo del
  navegador. Cubre lo **no planificado** (OOM, crash con `restart: unless-stopped`, arranque de un
  anillo frío), donde antes no había nada. La sala de espera vive en el **borde** porque nada dentro de
  un proceso puede cubrir su propia ausencia.
- **El health check del borde juzga por la FASE, no por el código HTTP**: sano ⇔ `200` **y** el cuerpo
  declara `"phase":"serving"`. Un nodo en espera responde 200 con `ok:true` por diseño, así que
  cualquier chequeo que juzgue por el código lo declararía sano y le rutearía tráfico de escritura que
  ese nodo contesta con 409.
- **`deploy/rollout/vergis-rollout`** (nuevo): `install / promote / rollback / retire / prune / status`.
  POSIX `sh` estricto —sin bashismos— y con solo `docker` y `sed` como dependencias. Un anillo se
  identifica por **versión + digest**: los tags móviles (`latest`, `main`, una serie) se rechazan, y
  volver a instalar una versión cuyo digest cambió **se niega** en vez de pisar lo instalado.
- **La promoción trae su propio pre-flight y su propio smoke.** El pre-flight compara el esquema de store
  que el candidato soporta contra el del archivo, leyendo el bloque `control` de `/contrato`: un
  candidato más viejo que el archivo **no se promueve**, y si el pre-flight no logra medir, **se niega**
  en vez de suponer. Después del flip, un smoke por el borde con el mismo predicado; si falla, la
  promoción **se revierte** por el mismo camino.
- **`RINGS_RETAIN`** (default **3**) es el total de anillos en disco: **`2` es blue-green exacto**. El
  **activo y el previo son un piso inviolable** — ninguna combinación de flags los retira. Calientes
  siempre dos (activo + previo); el resto queda en disco, y volver a uno cuesta un arranque que la sala
  de espera convierte en latencia, no en error.
- **`oauth2-proxy` apunta al conmutador** (`http://caddy:8079`) y **no se toca en una promoción**: mover
  el SSO exigiría reiniciarlo, que es exactamente el corte que esto elimina. El gate de identidad no
  cambia: el conmutador solo proxya las cabeceras que el SSO ya inyectó, y `:8079` **jamás** se publica
  al host.

**Costo honesto, declarado.** Durante el traslado del plano de control (segundos) las **escrituras**
responden 409 explícitos; las **lecturas se sirven todo el tiempo** y el serving no se interrumpe.

**Límites declarados.** El plano de control asume **un host con FS local**. La sala de espera no cubre la
muerte del propio borde. El smoke verifica el predicado de salud y el índice, no la ruta de cada PI:
`/healthz` publica conteos, no slugs, y el invariante que sí se exige es `pis.serving == pis.total`.

### Qué exige esta versión

> **El principal con el que Vergis se conecta debe poder leer el valor real de las columnas
> gobernadas** — sus lecturas no deben pasar por la máscara del DDM.

- **Cómo se concede es decisión del operador.** En Fabric, medido: lo decide el **rol del workspace**
  (`Member` lee el valor real, `Viewer` lee la máscara). `GRANT UNMASK` granular **no está medido**
  en Fabric. *[Medido después del tag — ver 0.22.0 · E3 y #245: `GRANT UNMASK` por columna funciona
  en Fabric y es la vía recomendada; la doctrina vigente vive en `docs/gobierno-permisos.md`.]*
- **El Producto verifica la capacidad, no el mecanismo.** No pide un rol concreto: mide si la lectura
  desenmascara.
- **Hay que regenerar y re-aplicar la DDL de la política**: el centinela nace con ella. Hasta
  entonces, un PI con reglas de columna que ya servía **sigue sirviendo** (indeterminación), y uno
  nuevo queda no-servible con la causa nombrada.
- **Verificación de que surtió efecto:** el PI con reglas de columna sirve, y un sujeto con el claim
  ve el valor mientras uno sin el claim ve `•••`. Si ve `xxxx`, la capacidad **no** está concedida.

⚠ **Y una advertencia que vale al operar el rol, medida el 2026-08-19:** conceder el rol propaga a
una conexión nueva en **≤11 s**, pero **revocarlo no propagó en >20 min** (techo sin medir), y ni una
conexión nueva ni un token nuevo lo destraban; una conexión ya abierta no lo ve nunca dentro de la
ventana medida. **Conceder es casi inmediato; quitar, no.** Si se revoca, hay que reciclar el
serving en vez de confiar en que el motor propague.

### Lo que sigue sin medirse, dicho con esas palabras

- Que `GRANT UNMASK` granular funcione en **Fabric** (sí está medido el rol de workspace). *[Medido
  después del tag — ver 0.22.0 · E3 y #245.]*
- Cuánto **dura** la staleness de revocación y qué la termina — solo hay cota inferior (>20 min).
- Que la aptitud medida al conectar valga **toda** la vida de la conexión: medido a 60 s, no más.

Lo que **sí** está medido, en el arnés local con la DDL emitida y control positivo: con la capacidad
presente la vista **discrimina** por claim, y **ninguna de 9 construcciones T-SQL** —cómputo
intermedio, `CROSS APPLY`, CTE, subconsulta, agregación, materialización en `#temp`— obtiene el valor
real sin ella. Corrobora; no demuestra imposibilidad.

## 0.20.1 — 2026-08-18

**Una corrección sola, sin capacidad nueva: las instrucciones de una versión ahora viajan con la
imagen.** Es la primera versión que las trae — las anteriores se construyeron antes del arreglo.

### El operador puede preguntarle a la imagen qué exige (#229)

El `CHANGELOG.md` va **dentro** de la imagen (`/app/CHANGELOG.md`) y los labels OCI dejan de estar
mudos: `org.opencontainers.image.description` —que venía **vacío**— y
`org.opencontainers.image.documentation`, que apunta a las notas de la versión.

```bash
docker run --rm --entrypoint cat ghcr.io/gegolabs/vergis:0.20.1 /app/CHANGELOG.md
docker buildx imagetools inspect ghcr.io/gegolabs/vergis:0.20.1 --format '{{json .Image}}'
```

**Por qué es una Z y no una Y:** no agrega capacidad ni cambia comportamiento — el servidor es
byte-por-byte el mismo que 0.20.0 salvo un archivo de texto y dos etiquetas. Existe para que un
operador pueda tomar **esto** sin evaluar nada más.

**Qué NO alcanza, y conviene saberlo antes de contar con ello:** las versiones **anteriores siguen
mudas**. Medido contra el registry: `:0.18.0`, `:0.19.0` y `:0.20.0` devuelven `documentation`
ausente y no traen el archivo. Un runbook que recorra **versiones intermedias** —que es lo correcto
cuando se salta de la que corre la instancia a la nueva— tiene que tratar el **repo como fuente** y
la imagen como comodidad; desde 0.20.1 en adelante, la comodidad existe.

## 0.20.0 — 2026-08-18

**Los dos planos que 0.19.0 dejó puestos ya están cableados: con dos nodos vivos, exactamente uno
escribe.** Un solo cambio (PR #225), y es el que vuelve utilizable lo que la versión anterior publicó
inerte.

**Lo que un operador tiene que saber para decidir:** un **nodo suelto se comporta igual que antes** y
ninguna variable de entorno es obligatoria. Lo que cambia es qué pasa cuando **conviven dos** —durante
una promoción, un recreate o un despliegue sin ventana—: aparece una fase nueva (`standby`), un código
de rechazo nuevo (409) y el trabajo de fondo deja de correr en todos los nodos a la vez. Sin
migraciones que correr a mano.

> ⚠ **Una advertencia que no está en el cambio y sí en cómo se lo vigila.** Un nodo en `standby`
> responde **HTTP 200 con `ok:true`** — sano, sirviendo lecturas, sin controlar. Cualquier chequeo que
> juzgue por «¿responde?» lo dará por bueno: el `healthcheck` de `docker-compose.yml`, por ejemplo,
> evalúa `r.ok` y marcará **healthy** a un nodo que no está sirviendo escrituras. Hoy no muerde
> —`deploy/compose.reference.yml` no declara healthcheck y su `depends_on` no usa
> `condition: service_healthy`— pero **muerde el día que algo enrute por salud**. El predicado
> correcto, y está escrito en el propio código, es **`200 ∧ phase=serving ∧ pis.serving=N`**.
> Detectado revisando este PR; no es un defecto suyo — ese healthcheck es anterior.

### El cableado que invoca los dos planos: un solo nodo escribe, el otro sirve lecturas (PR #225 · #210 I4+I5+I6)

**Esto cierra la frase de 0.19.0.** Ahí los dos planos quedaron *puestos y sin cablear* —era cierto de
esa versión y su entrada no se toca—; este cambio es **el cableado**, y con él el lease deja de ser una
pieza que nadie invoca.

**Qué cambia para quien opera.**

- **Los cinco lazos de fondo cuelgan del plano de control**: re-ingesta, purga, frescura, vigilancia de
  cargas y reporte periódico se arman **en el acto de adquirir** el control y se desarman al soltarlo,
  esperando el tick en vuelo. Un nodo sin control **no observa, no reconcilia contra el motor, no
  consume archivos del landing, no purga y no reporta** — lo que evita, con dos nodos vivos, dos
  controladores compitiendo por los mismos recursos externos y dos correos del mismo reporte.
- **`healthz` gana la fase `standby`**: HTTP **200** y `ok:true`, pero **distinta de `serving`**. El
  predicado del conmutador y del poller de cortes (`200 ∧ phase=serving`) **no** la satisface, que es
  justamente el punto: a un nodo en espera no se le rutea tráfico de escritura. La precedencia es
  `starting → standby → degraded → serving`.
- **Las mutaciones contra un nodo en espera responden 409**, nombrando al nodo activo y su época, en
  las superficies de administración, configuración de PI, notas y Miranda. Las lecturas se sirven
  normalmente: un nodo en espera **sí** sirve.
- **`/contrato` declara el bloque `control`**: modo, lease (titular, época, renovación, motivo si se
  perdió), anillo, estado de los lazos y **la lista de stores embebidos** con su versión de esquema
  soportada y la del archivo — en plural, porque una instalación tiene más de uno y un solo par de
  números escondería al store que bloquea un rollback.
- **`SIGUSR2` = «suelta el control y queda en espera»** (desarma lazos → volcado final → release), y
  **`SIGTERM` ahora suelta el control antes de cerrar**, dejando la marca que le ahorra al sucesor la
  ventana de staleness.

**Qué NO cambia para un nodo suelto.** Con `VERGIS_CONTROL=single` el comportamiento es el de siempre.
Con el default (`lease`) un nodo solo adquiere su lease al arrancar y sigue igual; lo observable nuevo
es el archivo `${VERGIS_OUT}/control.lease.json`, las líneas de log `[control]` y el bloque nuevo del
contrato. Ninguna variable de entorno es obligatoria.

**Cómo se verificó, y qué NO se midió.** Dos nodos reales sobre el mismo volumen y **sin una sola
petición**: exactamente uno arma los lazos, el estado del nodo en espera **nunca aterriza** en el
archivo de gobierno, el nodo en espera responde `phase: standby` y **409** a una mutación, y no aparece
ni un aborto por escritura concurrente. Con el plano apagado en ambos nodos, **los dos** declaran
`serving` y aparecen abortos en el que quedó atrás. El relevo se midió por señal (**≈8 s**) y por
muerte del activo (**≈10–12 s**, una sola corrida: corrobora, no caracteriza). **Sin medir:** el ancho
de la ventana de gracia del release frente a un candidato lento en arrancar; que un `GET` de las
superficies de gestión nunca escriba (revisado por patrón, no auditado ruta por ruta); y el
comportamiento sobre volumen de red, que sigue **fuera de contrato**.

## 0.19.0 — 2026-08-18

**El plano de columna vuelve a proteger, el gobierno deja de secuestrar columnas, y dos planos del
despliegue por anillos quedan puestos sin cablear.** Cuatro issues (#197 #164 #220 #222), de dos
frentes de trabajo distintos.

**Lo que un operador necesita decidir con esto:** las dos primeras son **correcciones de algo que hoy
no cumple lo que promete** —la máscara por sujeto no protegía a nadie en Fabric, y el gobierno de una
tabla pública bloquea `ALTER` sobre una columna de negocio elegida por accidente—; las dos últimas
**no cambian el comportamiento de un nodo suelto**. No hay migraciones que correr a mano. Hay
variables de entorno nuevas, todas con default y ninguna obligatoria. **Hay un cambio de contrato**
(`bindColumn`) y **una acción de migración que no es opcional para obtener el efecto de #164** —
ambos dichos abajo con sus pasos.

### Dos planos del despliegue por anillos versionados, puestos y **todavía no cableados** (#220, #222)

**Qué traen.** El store embebido gana un **plano de escritura único** —gate de versión de esquema por
`PRAGMA user_version`, y fencing que aborta el volcado si el archivo vigente cambió bajo el handle— y
el Producto gana un **plano de control único**: un lease sobre `${VERGIS_OUT}/control.lease.json` con
época, relevo por staleness y release ordenado, de modo que cuando dos nodos convivan durante una
promoción, **exactamente uno** posee el control y quién lo posee es un hecho verificable en un
archivo.

**Qué NO cambia para quien opera hoy, y es lo que importa leer:** los dos planos existen y **nada los
invoca todavía**. Los lazos de fondo, la fase `standby` de `healthz`, el 409 de mutaciones sin
control y el bloque `control` del contrato llegan en frentes posteriores. Un nodo suelto se comporta
**igual que antes**; `VERGIS_CONTROL=single` lo declara explícitamente y `lease` es el default de la
caja. No hay migración que correr ni env que agregar.

**Dos cosas que sí conviene saber antes de que la serie cierre:**

- Un archivo de store que declare una **versión de esquema mayor** que la soportada se **rechaza al
  abrir**, sin tocarlo — la incompatibilidad aparece en el pre-flight, no después de conmutar. Un
  archivo en versión `0` se adopta como legado y se respalda una vez a `<archivo>.pre-<versión>.bak`.
- El lease asume **un host con FS local** (rename atómico y relojes del mismo kernel). Está declarado
  en el propio módulo y acota dónde este mecanismo vale.

Variables nuevas, ambas con default y ninguna obligatoria: `VERGIS_CONTROL`
(`lease` | `single`), `VERGIS_LEASE_STALE_MS` (10 000) y `VERGIS_LEASE_RENEW_MS` (2 000). Un valor
desconocido en `VERGIS_CONTROL` **lanza** en vez de asumir.

### El plano de columna vuelve a proteger en Fabric (#197)

La **vista de máscara** (`vw_mask_<tabla>`) se creaba en Fabric y **ningún `SELECT` sobre ella
funcionaba**: el plano que hace que una columna sensible se sirva *a quien corresponde* no protegía a
nadie, y lo que quedaba en pie era el DDM de la tabla, que enmascara para todos. Corregido: los
claims del request se materializan en una fuente escalar de una fila y el `CASE` de cada columna lee
esa fuente, en vez de llamar a `SESSION_CONTEXT()` sobre el scan.

**Medido** contra el SKU F2 con el SQL que emite el compilador: la vista se crea, sirve y
**discrimina** por claim. **Lo que sigue sin medirse**: si el service principal de serving tiene
`UNMASK`. Sin ese permiso, la rama «en claro» de la vista recibe el default del DDM y **ni el sujeto
con el claim ve el valor** — es dirección segura, pero no es lo que la capacidad promete.

### El `grant: all` deja de tomar rehén a una columna de negocio (#164)

**Qué cambia.** La security policy de una tabla `grant: all` ya no ancla en una columna de datos: la
función del predicado no recibe parámetro y el `ADD FILTER PREDICATE` va sin argumento. Antes,
`WITH SCHEMABINDING` convertía esa columna en dependencia dura y **bloqueaba cualquier `ALTER` sobre
ella** — una columna elegida por accidente por el aplicador (`barcode`, `n_guia`, `anio_mes`,
`especie`, `tipo_material`, `pais_destino` en la instancia de referencia).

Medido en los dos motores con el SQL emitido, incluido el control que decide: **con la policy
instalada, el `ALTER` sobre una columna de negocio ahora se acepta**.

**Qué hay que hacer, y no es opcional para obtener el efecto.** Los artefactos ya desplegados siguen
funcionando exactamente igual —la apertura sigue siendo apertura, ninguna fila cambia de visibilidad—
pero **conservan su ancla**: la columna sigue siendo rehén en el motor hasta que la policy se
regenere y se re-aplique. Para cada tabla `grant: all`:

1. **Regenerar** el DDL de push-down con esta versión del Producto.
2. **Re-aplicar** el `setupSQL` completo de esa tabla. El setup dropea la policy anterior antes de
   crear la nueva, así que la liberación ocurre en ese acto y no hace falta nada más.
3. **Verificar** con un `ALTER` sobre una columna de negocio de la tabla: si pasa, el ancla se soltó.

**Y una advertencia que hay que leer aunque no se re-aplique todavía:** el compilador declara sus
dependencias de esquema (`schemaDependencies`) según lo que **emite**, no según lo que hay
instalado. Con esta versión, un `grant: all` reporta **cero** dependencias. Si la policy vieja sigue
desplegada, su columna **sigue atada en el motor y ya no aparece en ese reporte** — o sea que el gate
de regresión de terreno dejará de advertirlo y el bloqueo volvería a descubrirse con un `ALTER`
rechazado, que es exactamente como se descubrió la primera vez. **Mientras no se re-aplique, no
confiar en ese reporte para las tablas `grant: all`.**

**Cambio de contrato:** `FabricTarget.bindColumn` fue **retirado**. Un aplicador que todavía lo pase
recibe un error de compilación con su remediación —no se ignora en silencio, porque el silencio le
dejaría creer que su ancla sigue en pie.

## 0.18.0 — 2026-08-17

**Cuatro afordancias que el lector maneja, y una que deja de exigir un despliegue.** Cinco issues
(#203 #207 #209 #210, más el arnés de #197), los cuatro primeros nacidos de pedidos del cliente en la
weekly del 14-ago de una instancia real. Tests 2155 → 2203.

- **Las series de un `distribution` pueden salir de una COLUMNA** (#203, pieza 2). `metrics[]` es
  formato ancho con etiquetas fijas: sirve cuando las series se conocen al escribir el spec, y no
  sirve cuando salen del dato — el caso de PI-25, donde las series son (año × tipo), el año lo elige
  el usuario en runtime, y hubo que pre-plegar seis columnas en el SQL. `series: <campo>` agrega el
  formato **largo**: cada fila es `(categoría, serie, valor)`. El pliegue largo→ancho vive en
  `compose`, así que el render agrupado se reutiliza **entero** — apilado, rótulos, cota top-N y
  `sort` se comportan idéntico en los dos modos por construcción, no por dos implementaciones que
  haya que mantener de acuerdo. Cota de 8 series (el tamaño de la paleta: por encima los colores se
  ciclan y dos series distintas se dibujan iguales), con el excedente agregado en «(otras)».
- **El color de magnitud de las tablas es del LECTOR, y su rampa deja de ser roja** (#210). Pintaba
  `hsl(8, 75%, L%)` —hue 8 es rojo— oscureciendo a medida que el valor crecía: *la cifra más grande
  era la más roja*. En un informe de negocio el rojo significa «malo», no «mucho»; el cliente lo leyó
  así y la instancia terminó retirando los 44 `colorscale` de sus 7 specs, porque apagar la feature
  entera era la única salida que existía. Ahora la celda emite su **posición** en la rampa y el color
  solo se pinta con el interruptor de la bandeja, **apagado por defecto** y persistido por reporte.
  La rampa la fija el theme. `colorscale` del spec conserva un rol honesto: **acota** las columnas
  candidatas; lo que pierde es el poder de encender, que pasa al lector.
- **Los filtros de bandeja con catálogo grande se pliegan y se buscan** (#209). Tope de 12 opciones
  visibles más un buscador local. El plegado es **CSS-only** —un checkbox y una regla de hermano
  general—, así que **sin JS ninguna opción queda inalcanzable**; el buscador sí necesita JS y
  degrada a «no filtra», nunca a «no se puede llegar». Una opción **seleccionada nunca se pliega**:
  esconder la propia selección del usuario es peor que la lista larga. La medición previa corrigió la
  premisa y conviene saberlo: `.faceta-options` ya acotaba su alto a 220px con scroll, así que *un*
  filtro nunca ocupó la columna entera — lo que pesa es que N filtros suman N franjas, y que dentro
  de 47 opciones la que se busca se encuentra scrolleando a ciegas.
- **El nombre visible de un PI se edita sin desplegar** (#207). `identity.display_name` vive en el
  YAML: cambiarlo exigía editar el archivo y desplegarlo, o sea que renombrar un reporte era una
  operación de ingeniería. Ahora se edita desde la configuración del PI, con el gate de colaborador
  —el mismo que la demanda de frescura—. El override vive en el gobierno y **gana** sobre el spec,
  pero el nombre del YAML se conserva y la consola dice que está sobrescrito, contra qué, y quién lo
  hizo: un override mudo convertiría el spec en una fuente que miente para el que lo lee. **La URL no
  se mueve**, y no por cuidado sino por construcción — el slug sale de `identity.code`, jamás del
  nombre.

### Lo que NO trae, y se dice con esas palabras

- **#197 sigue abierto y su defecto sigue vivo.** La vista de máscara que emite el plano de columna
  se crea en Fabric y **ningún `SELECT` sobre ella funciona**. Esta versión **no lo arregla**: agrega
  el experimento que decide el rediseño (`fab:proof` · P6, tres formas candidatas con sus controles),
  y no toca el compilador hasta que ese experimento corra contra el SKU. Emitir una forma nueva sin
  verla pasar es exactamente lo que produjo el defecto.
- **Sin migraciones, sin env nuevo.** La tabla `pi_display_name` la crea el propio arranque
  (`CREATE TABLE IF NOT EXISTS`), como el resto del gobierno.
- **Capacidades sin verificar contra motor vivo:** ninguna de esta versión toca el motor. Lo que
  queda sin evidencia es de otra naturaleza y está dicho en cada issue — que las afordancias nuevas
  resuelvan el roce **para quien lo reportó** lo demuestra su uso, no la suite.

## 0.17.0 — 2026-08-14

**La autoridad se puede quitar, el alcance se puede acotar, y lo que toca Fabric por fin se mide.**
Cuatro issues (#182 #183 #185 #163), tres de ellos nacidos de casos reales de una instancia. Tests
2101 → 2125.

- **Un admin sembrado se puede revocar, in-app y sin reiniciar** (#182). La siembra de
  `VERGIS_ADMIN_SEED` era un upsert sin `DELETE` ni tombstone: quitar el correo del env no revocaba
  nada y la UI rechazaba la baja con 409, así que el único camino era **detener el contenedor y
  editar el `.sqlite` a mano** — con corte de servicio y sin rastro de auditoría. Ahora la baja deja
  tombstone (`admin_seed_removed`), el re-sembrado del arranque siguiente no la resucita y un alta
  posterior levanta la marca. Es la **misma precedencia runtime-sobre-semilla** que el store ya tenía
  para miembros de grupo y para el registro de fuentes (#107): `admin` era la única de las tres
  familias sembradas sin ella. Se conserva el único lockout real —no quitar al último admin—, que era
  lo que la inmunidad de la semilla venía confundiendo con protección. La UI advierte el **drift**
  cuando la identidad revocada sigue declarada en el env.
- **`stewards:` admite grupos de Mira, no solo correos** (#183). El único camino grupo→steward era
  `VERGIS_DEFAULT_STEWARD_GROUPS`, y es **todo o nada**: en una instancia real, para que un equipo
  gestionara la ingesta de UN dominio, sus seis integrantes quedaron steward de los **siete**. Una
  entrada de `stewards:` ahora **declara** qué es —`ana@ga.test` o `group:feeders_cartera`—, nunca se
  infiere del texto. La **pertenencia se resuelve por request** contra el store, así que un alta o
  baja en `/admin/grupos` surte efecto **sin reiniciar ni recargar el YAML**. Fail-closed en los tres
  bordes: grupo inexistente, grupo vacío, o llamador que no resolvió los grupos ⇒ ningún acceso. Las
  dos vías de grupo son **unión**: `VERGIS_DEFAULT_STEWARD_GROUPS` sigue igual.
- **Comentar una fila deja de dar 403 cuando el alcance viene de un `default:`** (#185). El bloque de
  contexto que la capa de notas publica al cliente se armaba con la **query de navegación**, y un
  control de alcance con `default:` se resuelve server-side: con la URL pelada el bloque salía sin la
  llave `ctx`, el POST del comentario viajaba sin alcance y el gate re-buscaba la fila con el
  parámetro en blanco → cero filas → *«Registro no visible para esta identidad»* sobre una fila que la
  identidad **sí** ve. Ahora se publica el ctx **efectivo**, el mismo con que corrieron las queries de
  la página. **No se tocó el gate**: la llave inexistente sigue dando 403.
- **El control por COLUMNA instala, es idempotente y diagnostica** (#163). Tres defectos, los tres
  **medidos contra un motor** y ninguno deducido: (a) el guard de idempotencia del `DROP MASKED` **no
  guardaba** —T-SQL compila el batch antes de ejecutarlo—, y como ese statement encabeza el setup,
  **toda instalación nueva del plano de columna fallaba en su primera sentencia**; (b) un objeto
  `SCHEMABINDING` que referencia la columna bloquea el `ADD` y el `DROP MASKED` — el caso de las
  **vistas-contrato**; (c) el motor rechazaba con «one or more objects access this column», que no
  nombra al culpable ni dice qué hacer. Ahora un **preflight** diagnostica antes, nombra los objetos
  que atan la columna y da la salida **medida**: no es incompatibilidad, es **orden** —la máscara se
  aplica antes de crear el objeto, y el objeto se recrea después—. Falla ruidoso a propósito: el
  plano de **fila** ya quedó instalado, así que el corte es exactamente el de columna.

**Cómo se midió, que es la parte que cambia de aquí en adelante:** el Producto ganó un **terreno
T-SQL propio** (`npm run lab:up && npm run lab:proof`) — un motor real en contenedor, local y sin
tocar infraestructura de nadie, que aplica el DDL **que emite el compilador**, no SQL escrito para la
ocasión. La justificación que sostenía siete pendientes —«no hay dónde medir lo que toca Fabric»—
resultó **falsa para la semántica del lenguaje**. Sigue siendo cierta para el SKU de Fabric, los
permisos de un service principal concreto y el costo de enforcement.

**⚠ Nota de despliegue — un cambio de conducta observable al arrancar.** El parseo de `domains.yaml`
se vuelve **estricto**: una entrada de `stewards:` que no sea un correo válido ni `group:<slug>`
**falla al arrancar** en vez de quedar muerta en silencio. Es deseable —esa entrada era una
autorización que la instancia creía tener y no tenía—, pero conviene revisar el `stewards:` de cada
dominio **antes** de tomar la versión. Sin otros cambios de configuración ni de contrato de instancia;
`admin_seed_removed` nace sola en la apertura del store y una db anterior la estrena vacía.

**Lo que queda sin medir, dicho con esas palabras:** que **Fabric** se comporte como el motor donde
se midió #163. La asimetría es la que importa: un **negativo** del terreno T-SQL refuta también para
Fabric, pero el preflight y su remediación son **positivos**, y un positivo no garantiza el SKU. Y
para #182/#183/#185, ninguna corrida ejercita el proceso completo contra una instancia viva — eso lo
corrobora quien opere la versión.

## 0.16.1 — 2026-08-14

**El contrato operativo dejaba de mentir hacia el lado que cuesta downtime** (#139). Corrección sin
capacidad nueva: quien corra 0.16.0 puede tomar esto aislado, y quien todavía no la haya desplegado
debería tomar **0.16.1** directamente — un solo despliegue en vez de dos.

- **`GET /contrato` persistía una clasificación falsa de la env recargable.** La observación del
  arranque corría **antes** de que el bloque de hot-reload registrara sus watches, y
  `env.reloadableContent` se **deriva** de esos watches: la proyección persistida clasificaba
  `VERGIS_POLICIES` (y las demás claves vigiladas) como `bootOnly`. O sea, el contrato afirmando
  *«esto exige reiniciar»* cuando ya no — **el error de costo asimétrico que #139 existe para matar,
  cometido por el mecanismo que lo iba a matar**. Una regla que pide más cautela de la necesaria no
  falla nunca: solo cobra un corte de servicio cada vez.
- **Consecuencia para el delta entre versiones:** contra una referencia que nadie hubiera sanado con
  una consulta a `/contrato`, un despliegue donde nada cambió reportaba `nowReloadable` — un delta
  fantasma en el campo que el issue declara el más valioso.
- **El arreglo no depende del orden del arranque**: la observación va al final del cableado y, además,
  cualquier declaración **tardía** (`watch`/`signal`/`caveat`) re-observa sola, así que un orden
  equivocado se sana sin esperar a que alguien consulte el endpoint. El journal no toca disco si la
  huella no cambió; el registro del contrato sigue sin conocer al journal.
- **Medido, no leído**: las cuatro piezas —la clasificación falsa, la proyección completa, la
  convergencia que se había observado en producción y el delta fantasma— tienen su experimento con el
  registro y el journal reales (`tests/contract-boot-projection.test.ts`), con control de refutación
  corrido. Tests 2095 → 2101.

**⚠ Nota de despliegue**: sin cambios de configuración ni de contrato de instancia. Lo único que
cambia de conducta observable es que la entrada del journal del arranque nace completa; las entradas
ya persistidas por versiones anteriores se sanan solas en la primera consulta a `/contrato`.

**Lo que queda sin medir, dicho:** ningún test arranca el módulo `serve-rls` completo, así que que su
boot real observe al final está **leído, no medido**. La re-observación tardía es lo que vuelve ese
eslabón inofensivo.

## 0.16.0 — 2026-08-14

**El intake que se observa y la autorización que baja a la columna** — 70 commits sobre los issues
#161 #162 #163 #165 #159 #178, más dos CVEs y el frente de Renovate. Tests 1661 → 2095.

- **La plataforma observa sus propias cargas** (#161): un lazo de vigilancia clasifica cada slot y la
  consola dibuja el veredicto ya medido —jamás mide en el request path—. Lo que el requisito exige y
  la vista entrega es que el operador **distinga «no hay novedad» de «no pude medir»**: la calidad de
  la medida es un campo de primera clase (`fresca` · `ultima-conocida` · `contradice-registro` ·
  `ninguna`), un archivo que nadie tomó a tiempo se marca **VARADO** con su edad, y la vigilancia se
  declara por slot con un bloque `watch:` fail-closed (ausente = los defaults; `watch: false` es el
  opt-out total, con todas sus consecuencias escritas). Sin vigilante cableado, la consola renderiza
  exactamente la página anterior: regresión cero por construcción.
- **El fallo de una carga llega al usuario con su causa** (#162): desenlace por carga —`procesada`,
  `saltada`, `fallida`, `sin-informe`, `varada`— resuelto contra el log de la corrida que la cubrió,
  con el motivo textual que el job declaró (escapado y redactado: un log puede traer una cadena de
  conexión). Y el contrato `_logs/` que el error ya prometía queda **especificado** — con su aviso
  ruidoso cuando la instancia no lo cumple: sin log por corrida no hay causa por archivo, y el
  desenlace cae a «sin informe», que es la verdad y es cara.
- **Autorización por COLUMNA** (#163, nueve hitos): la política sabía esconder filas y el terreno
  ancho traía columnas que no se podían proteger. Ahora el compilador controla por columna, la vista
  de máscara es **servible** —el gate la reconoce corroborando en `sys`, no por el prefijo del
  nombre, que cualquiera con `CREATE VIEW` puede falsificar— y Miranda **nombra** la columna
  protegida en vez de sondearla. En ClickHouse la capacidad se declara **no soportada** y el PI no se
  sirve: ese back-end no controla la proyección, y fingir que sí sería servir dato sin protección.
- **El claim como conjunto** (#165): la doble pertenencia legítima —un sujeto que pertenece a dos
  zonas— negaba **en silencio**. La negación por cardinalidad del claim ahora se explica, y el
  rechazo de ClickHouse llega con el sitio donde ocurrió.
- **El mapa identidad→claims se administra desde la plataforma** (#159): deja de vivir en un archivo
  desplegado. Un cambio de claims era un despliegue; ahora es una escritura auditada.
- **La consola de Cargas navega por casilla** (#178): con más de un slot, una barra de pestañas —una
  por casilla, en el orden de `slots.yaml`— y **URL propia por casilla** (`?slot=<slotId>`), así que
  se le manda a alguien el link de la suya en vez de una instrucción de scroll. El rechazo ya no
  navega a Frescura: deja al usuario en su casilla y, cuando el archivo **sí** matchea el `accept`
  declarado de otra, el error la nombra y la enlaza. Sin candidato no se ofrece destino: cero
  heurística de parecido. Nace de un incidente medido —cinco cargas rechazadas en dos días, todas por
  el mismo motivo—, y con un solo slot la página es la de siempre.
- **Render**: el carril del rótulo de una serie lo decide la posición del punto, no el índice de la
  serie (#166); y el render de gráficos **no hace E/S** —ni de red ni de disco— por gate declarativo
  más un loader que niega. El subproceso para aislarlo se descartó **con medición**: el permission
  model de Node 22 no cubre la red.
- **Supply chain**: las dos CVEs de `ajv` y `yaml` corregidas a mano (#173); Renovate corriendo
  self-hosted con su cooldown de 14 días efectivo; y la política de tags de la imagen que encabeza
  este archivo, para que publicar sea un acto y no un efecto secundario de mergear.

**⚠ Notas de despliegue** — lo que el operador necesita para decidir:

- **La autorización por columna (#163/#165) está cerrada EN CÓDIGO y no se ha corrido contra un motor
  vivo.** Lo verificado es el SQL emitido y sus emuladores contra el oráculo. Cuatro preguntas siguen
  abiertas y la primera manda: si el Service Principal de serving **no** tiene `UNMASK`, la rama «en
  claro» de la vista de máscara recibe igual el default del DDM y la capacidad queda degradada a
  «esta columna no se sirve a nadie» — segura, pero no es lo pedido. **No apoyar una decisión de
  protección de datos en esta capacidad hasta medirla en el terreno de destino.**
- **#164 sigue abierto**: el andamiaje de RLS ancla su allow-all en una columna de datos, o sea que
  toma rehén al terreno. Está declarado y medido; no resuelto.
- **La vigilancia del intake (#161) no se enciende sola**: sin el lazo cableado en la instancia, la
  consola es la de antes. El aviso de incumplimiento del contrato `_logs/` exige que el convertidor
  de la instancia escriba su log al terminar (`docs/contrato-ingesta-logs.md`).
- **Recomendación de pin**: quien corra esto en producción debería referenciar `:0.16.0` (o su
  digest) en vez de `:latest`. Con la política de tags de esta versión, `:latest` ya significa «la
  última versión publicada» y no «el último merge» — pero un tag móvil en producción sigue
  significando que la próxima release entra en el siguiente recreate, sin decidirlo nadie.

## 0.15.0 — 2026-08-10

**El nodo que se explica a sí mismo** — 21 PRs (#140–#160) sobre los issues #107 #110 #111 #113
#138 #139. Tests 1409 → 1661.

- **Seguridad — el fix que cambia la postura**: cinco rutas de Miranda no verificaban dueño de
  sesión (#142). No eran las dos que el hallazgo original reportaba: además de `message` y
  `preview`, tampoco lo hacían `GET /miranda/s/:id` (transcript, intent, QC y draft completos),
  `validate-intent` y **`publish`** — cualquier identidad con scope podía publicar el draft ajeno
  como PI servido. Agravante: la lista SÍ filtraba por dueño, o sea que había **ilusión de
  privacidad** que la URL directa saltaba. Guard `dueño-o-admin` central en las cinco (404
  inexistente / 403 ajena; sesión legada sin `created_by` = solo-admin, fail-closed), con
  experimento de refutación: removido el guard, 10 tests caen. El gate del proxy pasa a
  comparación en **tiempo constante** (#160).
- **`GET /contrato` — el binario contesta «¿esto exige reiniciar?» y «¿tomaste mi archivo?»**
  (#139, N1 en #141 y N2 en #143). Derivado del estado, jamás declarado a mano: la misma llamada
  que instala un watch lo registra, y las claves de env se descubren corriendo `configFromEnv`
  sobre un Proxy que registra accesos —lo que además delata las presentes-y-jamás-consumidas—.
  `artifacts` compara sha256 de lo CARGADO contra lo que hay EN DISCO: distinto ⇒ `pending`.
  N2 agrega el **delta entre versiones** con journal por instancia, y `nowReloadable`/`nowBootOnly`
  como campos de primera clase: la reclasificación es el dato que invalida las reglas del operador.
- **Config recargable en caliente** (#138·2 fase 1, #151): `VERGIS_NOTIFY`, `VERGIS_PI_OWNERS` y
  `VERGIS_SOURCES` salen de la vía que exige recrear el proceso — watch por slice con
  validate-before-swap (un yaml roto conserva lo vigente y queda `ok:false` en el ring), `SIGHUP`
  recarga todo lo recargable, y la reclasificación `bootOnly→reloadableContent` aparece sola en
  `/contrato`. La respuesta del binario a «¿esto exige reiniciar?» cambió de «sí» a «no» para esos
  tres, y lo dice él mismo.
- **Publicación de definiciones de jobs en el motor** (#107 fase 2, #152–#158): autoría de items
  verificada contra el tenant real antes de construir, plantillas de job, publicación, superficie
  admin y wiring. La comparación es **canónica**, no byte-a-byte: el motor normaliza el payload
  (`""→null`, re-serialización) y compararlo crudo producía falsos negativos.
- **Miranda**: preview de RLS con **dos identidades de un roster declarado por instancia**
  (#145) — jamás impersonate libre, sin roster la superficie es cero, y cada render impersonado se
  audita con el actor real. Y se retira una promesa falsa: `MIRANDA_VALIDATE_CAPS` ofrecía
  `send-email`/`send-slack`, capabilities que no existen en el repo — Miranda validaba OK drafts
  que el serving rechazaba al registrarlos (#144).
- **Rendimiento del arranque en frío** (#140): medido que **no escala con N PIs** —
  `sourceStateOf` corre 1 vez por conexión, no por PI, y la evaluación por PI es pura en memoria.
  Lo único serial real eran las 2 queries de sistema por conexión; paralelizadas, 122,5 ms → 61,7 ms.
- **Gobernanza y supply chain**: ADR-002 fija el corte open-core antes de que lo fije el primer
  contribuidor externo (#146); catálogo de convenciones de plataforma sembrado en `rubric/` (#147);
  endurecimiento D8 de supply chain (#148), manifiesto de `packages/miranda` en el Dockerfile
  (#149) y fix de audit (#150). **Renovate pasa a correr self-hosted en el CI** (#160): el cooldown
  de 14 días del ADR-001 llevaba desde junio declarado pero inerte, porque instalar la GitHub App
  exige un acto humano que nunca ocurrió.

## 0.14.0 — 2026-08-06

**El barrido del backlog** — 15 frentes en una sesión (issues #61 #62 #63 #65 #66 #95 #99 #100 #101
#102 #105 #106 #107·f1 #108 #109 #114 #117; PRs #118–#134). Tests 1039 → 1409.

- **Observabilidad de ingestas completa**: log de cada corrida —fallida Y exitosa— desde el producto
  (#99, convención `_logs/run-<ts>.txt` en OneLake); proyección local `ingestion_run` — la vista de
  Frescura ya no toca el motor al abrirse, y con el motor caído sirve lo último conocido con
  staleness visible (#105); estado por proceso en la vista transversal de Fuentes (#101); avisos con
  destino declarativo (`VERGIS_NOTIFY`) y enlaces profundos (#100); reporte periódico por email
  **enviado siempre** — un día sin correo es señal de problema, no día tranquilo (#102, SMTP propio
  sin dependencias).
- **Intake transaccional**: registro de cargas en el GovernanceStore con pre-check de duplicado
  «¿Continuar?» y retro-indexado de `_processed/` (#62); «Revertir esta carga» de primera clase con
  plan sellado por hash y compensación por clave (#63); `options_ref` — catálogo de la instancia
  como fuente de opciones, dropdown con validación server-side (#109); metadata derivada del nombre
  del archivo por convención declarada (#95).
- **Gestión por rol, fase 1** (#107, issue abierto para la fase 2): fuentes/procesos/salidas
  gestionables in-app con precedencia sobre la semilla YAML (`managed_at` + tombstones), cadencia y
  pausa/reanudación desde Frescura.
- **Render**: chips de filtros activos visibles en el cuerpo del PI (#114); corte as-of «Datos
  al …» como convención de plataforma en el header — y «Generado» eliminado: dos renders del mismo
  dato son byte-idénticos (#108); export CSV con celda única cliente/delivery, anti formula-injection
  y fix de BIGINT con signo (#61); «Descargar PDF» server-side con sidecar WeasyPrint (#65).
- **Robustez y auth**: fail-closed ante la clave raíz ausente en los 8 YAML de instancia — «declara
  cero» (`clave: []`) sigue siendo legítimo; sin opt-out (#117); puerto `CredentialProvider`
  (secret/federated/imds) — el clientSecret deja de estar cableado en el código (#66).
- **Docs**: arquitectura multi-reporte y gobierno de permisos (#106).

**⚠ Notas de despliegue**: (a) #117 — verificar los YAML de la instancia antes de subir: un archivo
decapitado ya no arranca; (b) los modos passwordless de #66 no se activan sin sus gates manuales;
(c) gates manuales pendientes contra motor/canales vivos: contrato escritor de `_logs/` (#99),
rate limits del poll (#105), Slack (#100), relay SMTP (#102), sidecar PDF (#65), pausa real (#107),
contrato D8 del convertidor (#63).

## 0.13.0 — 2026-07-28

**La capa de notas — impresiones, anotaciones y comentarios** (vergis#84, cierra #60). Lo que una
persona dice sobre lo que ve tiene por fin dónde vivir. Doc:
[`docs/capa-de-notas.md`](docs/capa-de-notas.md).

- **Dos especies, no una.** El **comentario** se ancla a un REGISTRO gobernado (entidad + llave de
  negocio) y es el mismo se mire desde el PI que se mire; la **anotación** se ancla a una
  **impresión**: lo que viste, congelado tal como lo viste (filas, forma, recorte, watermark,
  versión del spec, autoría). Confundirlas produce un sistema que no sirve para ninguna.
- **El gate del comentario se verifica contra el DATO, al escribir** — el server re-ejecuta la
  recuperación del dataset bajo la identidad del autor y exige que la llave esté en el resultado. Un
  token firmado verificaría lo que el server dijo antes; una autorización revocada seguiría
  escribiendo. La lectura del hilo es igual de fail-closed.
- **`anchor` en el DSL** — el dataset declara `{ entity, key[], display? }`: identidad de negocio,
  jamás autorización (el spec sigue authz-blind). **Sin `anchor` el gesto no se ofrece** (404).
- **Impresión perezosa** — la primera anotación hace nacer la impresión sola; dentro de la sesión de
  trabajo (12 h) las notas del mismo sustrato comparten impresión. Se ve read-only y sin drills: es
  un documento, no una vista.
- **Compartición gobernada** — solo el dueño, auditada, revocable **hacia adelante**: el receptor
  pierde el acceso y sus notas persisten. El registro ES la fuente de «Compartidas conmigo».
- **«Mis impresiones»** en el menú del avatar — una capacidad que no se ve, no existe.
- **El motor jamás lee una nota**: el enriquecimiento corre tras componer, sobre el resultado ya
  cerrado; si falla, el PI se sirve idéntico. Las notas no viajan en el export CSV.
- **Envs nuevos** — `VERGIS_NOTES_DB` (default `<VERGIS_OUT>/notas.sqlite`), `VERGIS_CSRF_SECRET`.
  **Retirados** (se ignoran con aviso, sin imprimir su valor): `VERGIS_ANNOTATION_SECRET`,
  `VERGIS_ANNOTATIONS_DB`, `VERGIS_ANNOTATIONS_URL`.
- **Settings de plataforma** — retención de impresiones `P12M` (**se aplica**: purga al arranque y
  cada 24 h, medida desde la última actividad), envíos programados por usuario `10` y
  anti-cementerio `on` (declarados; se aplican cuando los envíos programados existan).
- **Retirado el esquema anterior de anotaciones** — la columna editable y los tokens HMAC por fila
  visible en cada render (≈850 firmas por carga, sosteniendo cero anotaciones) desaparecen junto con
  su store, sus rutas y su secreto. Sin migración: estaba vacío.

## 0.12.0 — 2026-07-15

**`VERGIS_DEV_IDENTITY` — identidad de desarrollo inyectable (fail-safe)** (work/087). En un despliegue
de dev **sin gate** (sin oauth2-proxy) ninguna request trae `x-forwarded-*` → identidad vacía → 403 en
toda superficie con scope, imposible de manejar desde el navegador. Este env inyecta una identidad fija
para **manejar Mira y los PIs desde el browser local** sin forjar headers por curl. Formato: `email` o
`email:grupo1,grupo2` (los grupos pueblan el claim `groups`). Doc:
[`docs/gobierno-permisos.md`](docs/gobierno-permisos.md) §«Identidad de desarrollo».

- **Seguridad (requisito #1): imposible de activar donde hay gate real.** La activación es
  `seteado ∧ ¬gate-real`; la señal de gate real es la presencia de `VERGIS_GATE_SECRET`. Con gate real
  presente el env **se ignora** (nunca inyecta) y se emite un warning al arranque — config contradictoria
  prioriza seguridad. Sin el env, comportamiento **idéntico a hoy** (test de regresión). La decisión vive
  en una función pura y testeada (`decideDevIdentity`); el header de gate, cuando existe, **siempre gana**.
- **Los tres caminos** — sin gate + env → una request sin header toma la identidad del env; con header de
  gate → el header manda (se preserva el 403/otras identidades por curl); sin env → sin cambio alguno.
- **Defensa en profundidad** — con `VERGIS_GATE_SECRET` definido, el gate A10 rechaza (403) toda request
  sin `x-gate-token` antes de resolver identidad, además de que el env queda inerte.

## 0.11.0 — 2026-07-14

**Miranda — agente conversacional que autora specs de PI** (cluster 077, Fase 1). Capacidad nueva del
Producto (`@vergis/miranda` + superficie `server/miranda.ts`): un especificador crea un PI nuevo
end-to-end conversando, sin tocar YAML — Miranda elicita → compila DSL → se auto-chequea (QC①
interiorizado, juez ≠ autor) → previsualiza con RLS real → publica. Doc:
[`docs/miranda.md`](docs/miranda.md).

- **Todo detrás del feature flag `MIRANDA_ENABLED` (default off)** — con el flag apagado, cero
  superficie nueva (ni rutas, ni nav, ni dependencias activas; `GET /miranda` = 404 idéntico a hoy).
- **Envs nuevos** — `MIRANDA_ENABLED`, `MIRANDA_MODEL` (default `claude-sonnet-5`),
  `ANTHROPIC_API_KEY`, `MIRANDA_RUBRIC_DIR` (monta `dsl.md`/`qc1.md`), `MIRANDA_CATALOG` (allowlist de
  probes), `MIRANDA_MAX_TURNS` (40), `MIRANDA_TOKEN_BUDGET` (500k/sesión), `MIRANDA_SCOPE_GROUP`
  (`miranda`), `MIRANDA_ANNOUNCE_WEBHOOK`. Scope `miranda` (403 sin él); autorización de la capacidad
  independiente de la RLS del dato (preview y serving pasan por el mismo `serve-rls`).
- **Sesiones en el governance store** — `miranda_session`/`miranda_message`/`miranda_artifact`
  (append-only, versión por artefacto) + `miranda_seq` (semilla **PI-101**). La sesión es el ledger
  de procedencia del PI, exportable a git.
- **`forma` por vista en el resumen de intención** (ajuste post-diseño, hallazgo PI-17/F-01) — el
  resumen que el usuario valida lleva `vistas[]` (`{nombre, forma: tabla|dashboard|mixta, piezas:
  [tarjetas|graficos|tabla]}`), haciendo la intención visual validable sin leer el DSL. El self-check
  cruza la forma declarada contra las piezas reales del draft (KPI/dato→tarjetas, chart/series/
  distribution→graficos, table→tabla): divergencia = brecha M. Enforcement en código
  (`crossCheckForma`), no solo prompt.
- **Gates en código** (no solo prompt): publish solo desde `autochequeado`, sin brechas B/M, con draft
  que valida contra el DSL; probes SQL por guardia (solo SELECT, TOP 500, allowlist de catálogo);
  authz-blind; secretos jamás en logs/transcripts.

## 0.10.0 — 2026-07-14

**Trío de primitivas del catálogo DSL** (work/081) — tres elementos de pieza nuevos con demanda real,
100 % aditivos (los specs existentes renderizan idéntico). Doc:
[`docs/catalogo-elementos.md`](docs/catalogo-elementos.md).

- **`dato`** (#71) — atributo rotulado (etiqueta + valor). Es contenido/estado, no una medida:
  tipografía de texto (distinto del `kpi`), se imprime tal cual y **jamás es interactivo**. El valor
  se resuelve por el mismo path que `kpi.metric`; `format: date` recorta ISO/`Date` a `YYYY-MM-DD`
  (reusa el helper de 0.9.0). Origen TX-12.
- **`distribution` multi-métrica** (#70) — `metrics` (2+ series) reemplaza a `metric` (singular) para
  **barras agrupadas**. El singular queda intacto; declarar ambos es error. `fold` + `color` por serie
  + `xOffset`/`yOffset`. La cota top-N ordena categorías por la suma de las series y colapsa «(otros)»
  sumando **cada serie por separado** (el total por serie cuadra). Origen TX-13.
- **`series`** (#69) — líneas de 1..N series sobre un eje. Formato wide + `fold`; `mark: line` con
  puntos. El eje x es ordinal en el **orden de llegada de las filas** (el SQL manda; no se re-ordena
  alfabético). Desviación vs doc §4.1: `time_field`/`granularity`/`range` NO se implementan — el eje
  lo modela la query (Gold-in-query), `x` reemplaza a `time_field`. Origen PI-17.
- **Themes** — token `chartSeries` (paleta categórica) en `default` y `roble`, con fallback en
  render-chart. Charts multi-serie ciclan la paleta.
- **`narrative` / `alert` / `comparison`** — *diseñados, no construidos*: narrative lo definirá
  Miranda; alert requiere subsistema de delivery (su rol visual lo cubre `semaforo`); comparison simple
  ya lo cubre `kpi.comparison`. Ver `docs/catalogo-elementos.md` §4.

## 0.9.1 — 2026-07-14

- **Fix: etiqueta de display con `Date` del driver** — el driver mssql/tedious devuelve las columnas
  datetime como **objetos `Date` de JS**; `String(dateObj)` produce la forma larga («Tue May 26 2026
  00:00:00 GMT+0000 …») que esquivaba el recorte ISO→`YYYY-MM-DD` (visto en el sello-fecha de PI-07
  vivo). La normalización de etiquetas (`trimIsoLabel`/`buildControlOptions`) ahora trata
  `value instanceof Date` → `toISOString().slice(0, 10)` — aplica a las opciones del sello Y al span
  print de cualquier control cuyo `display` sea datetime.

## 0.9.0 — 2026-07-14

**Selectores de alcance por llave alternativa** (work/079) — extensión aditiva del sello de alcance de
0.8.0: un mismo alcance puede elegirse por **más de una llave**. Cada entrada de `controls:` gana dos
roles opcionales; sin ellos, el comportamiento es **idéntico a 0.8.0** (cero cambio a specs,
`serve-rls`, `applyCtx` ni a la semántica de URL). Doc:
[`docs/superficie-de-estado.md` §7](docs/superficie-de-estado.md).

- **`param`** (default = `id`) — a qué `ctx.<param>` escribe el control. Dos controles con el mismo
  `param` son **llaves alternativas** del mismo alcance: eligen por campos distintos, fijan el mismo
  `ctx.<param>` y la banda pinta **ambos sellos sincronizados** (elegir la fecha equivale a elegir su
  OC). URL intacta (`?ctx.<param>=…`).
- **`display`** (default = el campo de `source`) — qué campo del MISMO dataset se muestra como etiqueta.
  Las opciones se resuelven como pares `{value, label}` fila a fila (mapeo 1:1). Datetime ISO en la
  etiqueta → recortado a `YYYY-MM-DD`; colisión de etiqueta entre values distintos → desambiguada con
  `label (value)`.
- **Resolución y validación** — el **dueño** del `param` (1er control que lo declara) aplica el
  `default`; los demás heredan el valor vigente. Params compartidos exigen **mismo dataset** y `single`
  (rechazo con error claro si no); `display` colgante se rechaza como el `source` colgante.
- **(ii) cascada `narrows:`** — *diseñada, no construida*: el diseño de un control que acota las opciones
  de otro queda documentado en §7·2 sobre la misma base de opciones-como-pares.

## 0.8.0 — 2026-07-14

**Superficie de estado** (TX-11) — convención de plataforma: *cara = estado · gaveta = maquinaria ·
print = estado como texto*. Cambio de comportamiento visible en todos los PI, 100 % de superficie
(cero cambio al DSL, a los specs, al camino de datos ni a la semántica de URL — los links `?ctx.*`
compartidos siguen idénticos). Doc: [`docs/superficie-de-estado.md`](docs/superficie-de-estado.md).

- **El sello de alcance es clickeable** — la banda de contexto (`vctxbar`) deja de ser solo-lectura y
  se vuelve EL selector: un control single es un `<select>` nativo estilizado como sello; uno multi,
  un `<details>` con los checkboxes. Una cosa, un lugar: el control sale de la gaveta. En print, el
  sello degrada a texto plano.
- **Chips de filtro imprimibles como letra chica** — los filtros activos aparecen como chip removible
  en la cara solo al aplicarse, y en print se imprimen como texto discreto («Filtros: …»), ocultando
  solo la acción (la ✕). Agrupar-por no imprime chips. La maquinaria (pickers, búsqueda, agrupar,
  export, config) jamás se imprime.
- **Afordancias proporcionales y atribuibles** — una tabla que rinde 1 fila (single_row) es display
  puro: sin runtime, sin iconos de filtro, sin kit. El kit de afordancias (buscar · agrupar ·
  descargar · limpiar) es ÚNICO en el Inspector, con selector de objetivo solo si hay ≥2 tablas
  interactivas (jamás kits apilados). El contador de filas sale del kit y pasa a pie discreto de cada
  tabla en la cara (se imprime).

## 0.7.0 — 2026-07-13

- **Descargar CSV de la vista actual** (#61) — botón en la gaveta de tabla: exporta la vista
  (filtros/búsqueda/facetas aplicados), columnas visibles sin anotaciones, separador `;`
  (Excel es-CL) y BOM UTF-8. Decisión de instancia: CSV es la resolución del export (xlsx
  descartado; PDF server-side es #65).
- **Dedup de carga por contenido** (#62) — SHA-256 al subir vs historial del slot (el nombre no
  participa): idéntico → aviso sin bloquear + tag «contenido idéntico a X» en Actividad; el hash
  queda en el audit event. Badge **«sin cambios en el dato»** cuando el log de la corrida trae el
  marcador `[delta] sin cambios en el dato` (la emisión es del pipeline de la instancia).
- **«Revertir esta carga»** (#63, fase 1) — acción por archivo del histórico `_processed/<clave>/`
  (el layout es el ledger carga→clave): revertido → `_retirado/`; con versión previa de la clave,
  se reactiva y re-corre (last-wins restaura el estado anterior); sin versión previa, aviso honesto
  de dato sin origen (compensación del pipeline = fase 2). Auditado `intake-revert`.

## 0.6.1 — 2026-07-13

- **fix(render): los controles del Inspector navegan de nuevo** — el `onchange` generado usaba
  `new URL(…)`, que dentro de un handler inline resuelve contra `document.URL` (un string que
  sombrea al constructor) y lanzaba `TypeError` en todo browser real: el selector single/multi
  jamás navegó por clic (la URL directa `?ctx.*` sí funcionaba, por eso los probes no lo vieron).
  Ahora `new window.URL(…)` + test de regresión que ejecuta el handler bajo el scoping real de
  inline (`with(document)`), no solo su sintaxis. Reportado por la instancia CLI (PI-01/PI-07).

## 0.6.0 — 2026-07-13

- **`oferta: evento`** — fuentes EVENT-DRIVEN de primera clase (la mejora que la instancia CLI
  documentaba como pendiente): una fuente sin cadencia (cada llegada es un evento, p. ej. una OC
  por archivo) se declara honestamente sin fabricar una periodicidad. No impone piso a la demanda,
  el reconciliador no la agenda, su entidad aparece en Frescura con corridas y salud de falla, y el
  monitor alerta conversiones fallidas. Habilita registrar el proceso de PI-07 y cerrar su hueco de
  observabilidad (#56) sin datos inventados.

## 0.5.0 — 2026-07-13

La operación de cargas se vuelve una superficie de primera clase (issues #55–#58, todos
nacidos de la operación real de la instancia CLI ese mismo día).

- **Consola de Cargas por dominio** (#58, `/admin/dominio/<id>/cargas`): línea de tiempo
  que correlaciona cargas de archivos (quién/cuándo/tamaño, del audit) con corridas de
  conversión (estado/duración/motivo); landing y archivo histórico (`_processed/`)
  navegables; **re-run** de la conversión, **retiro** de un archivo del landing (a
  `_retirado/`, reversible) y **reactivación** desde el histórico — el ciclo completo de
  rollback honesto para pipelines por-clave. Todas las acciones con CSRF + steward + audit.
- **Log de la última conversión visible** (#55): en Frescura y en la consola; el slot
  declara la ruta (`log`, default `Files/code/_ingest_log.txt`); lectura OneLake tolerante.
- **Coherencia declarativa** (#56): un slot cuyo trigger no está registrado como proceso
  en Fuentes se acusa ruidosamente (Frescura + consola) — era el hueco silencioso que dejó
  al slot de PI-07 sin observabilidad.
- **Residuos en el landing** (#57): archivos anteriores a la última corrida completada se
  marcan «se re-procesará», con retiro a un clic — la causa raíz del duplicado de datos
  del incidente PI-07.
- Capabilities: `OneLakeReader` gana `list`/`copy`/`remove`/`readBytes` (DFS).

## 0.4.0 — 2026-07-13

Cierre de los issues #50–#54 (todos reportados desde la instancia CLI en beta): robustez
operacional del serving push-down y del gobierno de dominio.

**Serving (engine=fabric):**
- **Fail-closed por PI, no por proceso** (#52): la verificación de RLS nativa es por PI y
  consulta solo las conexiones en uso; un PI que no verifica responde `503` con motivo
  accionable y los demás siguen sirviendo. Indeterminación (conexión caída) conserva el
  veredicto sano previo; un veredicto definitivo siempre bloquea. `/healthz` distingue
  `starting`/`degraded`/`serving` con conteos `{total, serving}` (sin slugs: sigue reducido).
- **Herencia de gobierno vista→base** (#54): una vista-contrato `WITH SCHEMABINDING` sobre
  bases gobernadas sirve sin entrada propia en el policy store ni secpol duplicada; el
  linaje se resuelve en la fuente (certeza o nada, transitivo, fail-closed) y la herencia
  queda en el log del gate. La visibilidad del índice hereda igual.

**Gobierno de dominio:**
- **Hot-reload de conexiones, dominios e intake** (#50): `VERGIS_CONNECTIONS` acepta ruta a
  archivo (preferido: secretos fuera de `/proc`/`docker inspect`) además de JSON inline;
  los tres archivos recargan con validate-before-swap por archivo (uno malformado conserva
  su estado vigente). El alta completa de un dominio ya no exige restart.

**UX / correctness:**
- **Motivo de falla del job disparado visible** (#53): la celda «Última corrida» de Frescura
  y los slots de «Otras cargas» muestran el `failureReason` de Fabric (escapado, recortado) —
  quien carga un archivo ya no reintenta a ciegas.
- **`format: int_0` sobre strings numéricos** (#51): los `SUM(BIGINT)` que el driver entrega
  como string se formatean igual que los números; enteros sobre `MAX_SAFE_INTEGER` se agrupan
  sobre el string sin perder dígitos. Aplica a servidor y cliente (formateador único).

## 0.3.0 — 2026-07-07

Cuarta ronda de revisión (cluster `work/001`): hardening de seguridad, robustez y
divergencias de policy. Sin capacidades nuevas del DSL; el bump de Y refleja el
conjunto de correcciones de runtime/seguridad de las olas 1–3.

**Seguridad:**
- **`escapeHtml` escapa la comilla simple** — cierra la inyección JS en handlers inline y el escape del catálogo desde un solo lugar.
- **Gate de gobernanza del policy store**: se rechaza el `dataset` duplicado (el last-wins podía pisar la RLS) y las divergencias de backend (`COLLATE` binario en Fabric, guard de cardinalidad en `op: eq`, `CREATE ROW POLICY OR REPLACE`).
- **Intake**: nombre de archivo endurecido (sin traversal ni caracteres que rompan el path DFS) y codificación por segmento.
- **CSV**: neutralización de formula injection. **`.env`** fuera del build context; **8080** en loopback.

**Robustez:**
- **Escritura atómica** del store de gobierno (tmp+rename); **evict** de pools mssql envenenados; **timeouts** en todo fetch de red.
- **`expectString`** en la frontera de render (cierra el 200-en-blanco); **contrato insert/update** de master-data DWH; **`setDemanda`** validado con el parser real.
- **Validación DSL** de `agg.dataset`/`table.data` pelados (un typo ya no muestra 0 en silencio).

**Operación / CI:** `HEALTHCHECK` + rotación de logs + `mem_limit` en compose; permisos mínimos por job + `concurrency` en CI; pin de Actions/imagen por digest (Renovate); `engines: node>=22`.

## 0.2.2 — 2026-06-11

Hardening de runtime y de supply chain (sin capacidades nuevas del DSL). Ver
`docs/adr-001-lenguaje-y-supply-chain.md` y `docs/mejoras-diagnostico.md`.

**Supply chain:**
- **Lifecycle scripts bloqueados** (`.npmrc` con `ignore-scripts`) — ningún paquete ejecuta código al instalar.
- **vega 6 / vega-lite 6** — cierra dos HIGH (XSS, GHSA-7f2v-3qq3-vvjf y GHSA-m9rg-mr6g-75gm). `npm audit`: 0 vulnerabilidades.
- **Cooldown de updates** (Renovate, `minimumReleaseAge` 14 días; las alertas de vulnerabilidad lo saltan).
- **CI**: gate de `npm audit --omit=dev`, verificación del build, SBOM + provenance en la imagen.
- **Imagen multi-stage**: el server corre precompilado (`node dist/serve-rls.mjs`, sin tsx), con deps
  solo de producción, sin scripts y como usuario no-root.

**Runtime:**
- **Timeout por capability-call** (configurable, default 120 s) — una Capability colgada ya no cuelga la invocación.
- **Contrato de salida validado en la frontera**: una Capability de datos que no devuelve `{ rows: [...] }`
  falla ruidoso y accionable (`capability-output-invalid`), no críptico aguas abajo.
- **Límite de profundidad** en la composición de pieza (guard contra specs patológicas).
- **`mira-ctx-missing` en el log** cuando una query referencia `:ctx.<param>` sin valor (se bindea `''`, que acota igual).

## 0.2.1 — 2026-06-04

- **Versión del PI distinta de la de Mira.** El inspector muestra, por separado, la versión del **PI**
  (instancia, de `identity.version`, p.ej. `PI-01 · v1.1`) y la versión de **Mira** (motor, este
  `package.json`). Dos pistas de versión independientes: el motor evoluciona aparte de cada reporte.

## 0.2.0 — 2026-06-04

Primera versión con seguimiento explícito. Es lo **publicado y vivo** hoy (PI-01/04/12 en la VM).

**Nuevas capacidades del DSL (genéricas, por configuración):**
- **Controles de cabecera (`controls`):** selector single-select server-side que fija `:ctx.<id>` en
  las queries (cambia el dato, no solo la vista), con **default computado** (`max`=más reciente / `min`
  / `first`). El valor se preserva al navegar/drillear.
- **Multi-drill + clave compuesta:** `drillthrough` acepta objeto o arreglo; `by` acepta una clave o
  varias (p.ej. empresa+socio). Columna de acciones con N links etiquetados; con un solo drill se
  conserva el doble-clic de fila. El contexto se bindea (injection-safe) y **acota, nunca amplía**.

**Lineamiento de construcción:**
- Los **controles viven en el inspector** (gaveta, tab Controles), nunca en el cuerpo del reporte.

## 0.1.0 — línea base (walking skeleton)

Servidor RLS multi-PI por consumidor (motores ClickHouse / Fabric push-down, data-anchored,
default-deny), multi-vista + drill-through simple, tablas interactivas (orden/filtro/búsqueda/
agrupación/vistas guardadas), facetas de dashboard, anotaciones gateadas por HMAC, themes pluggables.
