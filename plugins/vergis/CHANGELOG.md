# Changelog — plugin `vergis`

El plugin tiene **la versión del Producto** (lockstep: `plugin.json` sigue a `package.json`, y el
marketplace lo fija al tag `vX.Y.Z`). Lo que el operador consume de cada versión está en el
`CHANGELOG.md` de la raíz del repo; este archivo registra lo que es **del plugin**: decisiones de
implementación del CLI y de las skills, y la historia que las skills heredaron.

## Sin publicar

## 0.58.0 — 2027-01-02

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.57.0 — 2026-12-30

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.56.0 — 2026-12-29

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.55.2 — 2026-12-22

- **La configuración de una sonda viaja en el texto del programa, no en el entorno (#95).** `smoke` por el
  borde lleva los specs del espejo en su configuración, y `VO_CFG` como variable de entorno topaba con los
  128 KB que Linux admite por variable (`MAX_ARG_STRLEN`): con 471 KB de specs, `spawn E2BIG`. `conConfig`
  antepone la constante `VO_CFG` al programa, que en los dos transportes ya va por stdin; `smoke`, `marks`,
  `leer` y `contract` la leen de ahí. La configuración de la sonda ya no viaja por el entorno (siguen por él solo la URL del borde, la ruta o el
  valor del token y, en `health`, `VO_ARGS`: chicos y acotados).

## 0.55.1 — 2026-12-22

- **`count` y `stop` del poller (#86)** se niegan ante un registro con `state: 'stopped'` y preguntan al host
  si el proceso vive (`vo_i_life`) antes de matarlo: `vo_i_kill` sale 0 haya o no proceso, así que su
  `STOPPED` no prueba nada. Con el proceso muerto, la fila del corte se emite igual, marcada, y el exit es 5.
  La vida tiene tres respuestas (`vo_i_life`: ALIVE, DEAD, NOASK); con NOASK el exit es 5 y la fila dice
  «SIN VERIFICAR», sin llamar muerto ni vivo al proceso (C-1 del juez). El registro detenido guarda
  `aliveAtStop` (`null` si no se pudo preguntar).

## 0.55.0 — 2026-12-21

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.54.3 — 2026-12-18

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.54.2 — 2026-12-08

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.54.1 — 2026-12-02

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.54.0 — 2026-12-02

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.53.3 — 2026-12-02

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.53.2 — 2026-12-02

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.53.1 — 2026-12-02

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.53.0 — 2026-12-01

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.52.0 — 2026-12-01

Sin cambios propios del plugin: sube en lockstep con el Producto. El `vergis-ops.json` no cambia de forma.

## 0.51.0 — 2026-11-30

- **Las sondas entran con una identidad de servicio (CAP-231), y ninguna firma como otro.** `smoke`,
  `marks ruta`, `contract` y el verbo nuevo `leer` comparten una sola costura, `lib/acceso.mjs`: el
  programa de sonda recibe la RUTA del archivo del token (nunca el valor: ni argv, ni el entorno de un
  proceso de esta máquina) y arma `Authorization: Bearer` en memoria. Dos transportes: `borde` (por
  omisión, a `public_url` desde esta máquina) y `anillo` (`--anillo <contenedor>`, por el transporte de
  la instalación, con el token que el host guarda en `<host.root>/local/servicio-<nombre>.token`). El
  `x-gate-token` deja de viajar en las sondas que piden al nodo: un token de servicio válido es la otra
  vía del gate A10.
- **`smoke` por el borde deriva las vistas de los specs del ESPEJO** (`probe_specs`, o la familia
  `specs`): por el borde no hay `/specs` que leer, y `parity` es el instrumento que garantiza que el
  espejo es lo montado. Dentro del anillo siguen siendo los montados. `smoke --rls` corre una sonda por
  identidad: cada una entra con su token y es el nodo quien la resuelve.
- **`contract` separa dos preguntas a dos sujetos**: qué monta cada contenedor lo dice el host (por el
  transporte de la instalación); qué vigila el nodo, el contrato (con `contract_identity`). `classify`
  hace las dos.
- **Los inyectores `PROBE_FAULT=mute|nonce` son fallas del transporte de la instalación** y exigen
  `--anillo`: por el borde no hay ese transporte que dañar.
- **G1** (`tests/plugin-sin-cabecera-forjada.test.ts`): ningún archivo del plugin nombra la cabecera de
  identidad del proxy, con su control negativo.

## 0.50.0 — 2026-11-10

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.49.0 — 2026-11-10

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.48.0 — 2026-11-06

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.47.0 — 2026-10-28

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.46.0 — 2026-10-21

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.45.0 — 2026-10-14

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.44.0 — 2026-10-14

Sin cambios propios del plugin: sube en lockstep con el Producto.

## 0.43.0 — 2026-10-09

- **El hermano solo-node del poller (#376).** `instruments/poller-node.mjs` no se importa: el CLI le
  antepone `PREDICATE_JS` al copiarlo, así que el predicado sigue escrito una sola vez, también dentro
  del contenedor. Escribe su propio log y su pid (`--log`, `--pid`) porque el contenedor puede no traer
  `sh`. Todas las operaciones del CLI sobre el contenedor (copiar, leer el log, ¿vive?, matar, el reloj,
  la fase del standby) tienen su forma `node -e`, en `INSTR_SH`. La única con stdin es `vo_i_node_in`:
  una `-i` en las demás se tragaría el resto del script.
- **La sonda es una sola** (`PROBE_SH`), la de `check`, `poller start` y `cn1`. Distingue «medí que no
  puede» (`NOTOOLS`, que es 2) de «no pude sondear» (`NOCT`, `STOPPEDCT` y `NODOCKER`, que son 7). Exige
  a `poller.sh` todo lo que usa (`wget sed cut tr grep head date sleep cat`), no solo `wget` y `sed`.
- **El registro del poller** lleva `flavor` y `timeout`. Uno sin esas claves, anterior a este cambio, se
  lee como `sh` con 2 s.
- **2xx en el hermano node** se juzga como 200, igual que `poller.sh`, porque BusyBox no distingue 2xx.
  Los dos tienen que dar el mismo veredicto, y `tests/plugin-poller.test.ts` lo fija caso por caso.
- **Supera la limitación de 0.42.0 (#367):** timeout de 10 s, latencia por muestra y fila separada. La
  hipótesis del banco sigue sin medir (ver el `CHANGELOG.md` raíz).

## 0.42.0 — 2026-09-30

- **El plugin se reparte en tres (#387, diseño `lab/work/288`)**: `vergis` queda con `setup` · `connect` ·
  `publish` · `rollout` · `verify`, y nacen `custos` y `mira`, que dependen de éste. Sin alias.
  - **`vergis:ops` se reparte** por lo que contiene cada acto (tabla de familias del diseño): los flujos
    `service`, `service-interrupting`, `boot` y `destructive`, el paso 0, el modelo de clases y gates y el
    registro quedan en `setup`; el flujo `content`, en `publish` (y en `connect`, `custos:enforce`,
    `mira:specialize` y `mira:specify`, cada uno con su contenido).
  - **`vergis:upgrade` vuelve a llamarse `vergis:rollout`** y suma «retirar y podar anillos» y «cambios de
    arranque que exigen anillo nuevo» (del RUNBOOK §7).
  - **`vergis:verify`** conserva la plataforma y la tabla completa de códigos de salida; la RLS pasa a
    `custos:verify`, y las vistas por identidad, los drills y las marcas a `mira:status`.
- **Repetir o remitir**: se repite lo corto que evita un error caro en el lugar donde se comete —la línea
  de códigos de salida (un 3–7 no es un verde), el paso 0 y el sombrero de operador—; se remite lo largo
  a un solo dueño —la tabla de códigos de salida y la sonda por detrás del borde a `vergis:verify`; las
  clases, los gates, los flujos de servicio y el registro a `vergis:setup`—. Las skills de `custos` y
  `mira` remiten por nombre de skill: no hay variable documentada para la raíz de otro plugin.
- **Las skills invocan el CLI como `vergis-ops`**, no como `node ${CLAUDE_PLUGIN_ROOT}/bin/vergis-ops.mjs`:
  `${CLAUDE_PLUGIN_ROOT}` es la raíz del plugin que corre la skill, y las de `custos` y `mira` no tienen
  cómo nombrar la de `vergis`. `bin/vergis-ops` (ejecutable, `#!/usr/bin/env node`) solo hace
  `import('./vergis-ops.mjs')`. El costo: depende del shebang y de que el `node` del `PATH` sea ≥ 22 (el
  CLI lo comprueba y sale 2), y queda para macOS y Linux: en Windows con PowerShell no hay equivalente
  según anthropics/claude-code#68896 (informado por el issue; no medido en Windows).
  **Medido** con Claude Code 2.1.285 y `claude -p --plugin-dir plugins/vergis --plugin-dir plugins/custos
  --allowedTools "Bash(vergis-ops:*)"`: `vergis-ops --help` devolvió la ayuda del CLI; el control sin
  `--plugin-dir plugins/vergis` dio «command not found: vergis-ops» (exit 127).
- **`vergis:connect` no publica un archivo de conexiones con un secreto en claro** (perfil `secret` con
  `clientSecret`): `publish` lleva el contenido en base64 dentro del script remoto, y el espejo lo
  versiona. Solo publica perfiles `federated` o `imds`; los perfiles `secret` quedan fuera de los plugins
  hasta que puedan referenciar su secreto en un almacén (#394, decisión del mantenedor).
- **`mira:validate` sella su veredicto en `mira-veredictos.jsonl`**, junto a `vergis-ops.json` (una línea
  JSON por veredicto, con el sha256 del spec), mientras el nodo no exponga el punto de validación
  (#388); `mira:specialize` se niega a publicar un sha sin una línea «acepta». El nombre y la forma del
  archivo los fija este corte.
- `publish`: «Mira /contrato» pasa a «Revisa /contrato» (rescatado de #386).

## 0.41.0 — 2026-09-30

- **`vergis:rollout` pasa a llamarse `vergis:upgrade` (#382)**, por palabra de César: el nombre de la
  skill dice el acto del operador, y «rollout» queda para el mecanismo (verbo del CLI, `deploy/rollout/`,
  label de la imagen). Sin alias: el plugin llevaba horas publicado y ninguna instalación lo usaba.

## 0.40.0 — 2026-09-30

- **El CLI sale por `salir(code)`** (`lib/util.mjs`), que espera a que se vacíen stdout y stderr antes
  de `process.exit`. Con `process.exit` a secas, lo encolado en stdout se perdía por la cola con exit 0
  (la prueba de #369 en el CI del corte; entre 4 y 7 de cada 8 corridas en Linux). **Toda medición de
  `vergis-ops` leída por pipe con un CLI anterior a este arreglo se re-mide**: pudo ser un verde
  truncado. El costo: el CLI espera a su lector en vez de truncar. Los `process.exit` de los scripts que
  corren del lado del host (`contract.mjs`, `smoke.mjs`) emiten una sola línea corta antes de salir y
  quedan como están.

Nace el plugin (issue #366).

- **Cuatro skills**: `vergis:ops` · `vergis:rollout` · `vergis:verify` · `vergis:setup`.
- **El CLI `vergis-ops`** (Node ≥ 22, sin dependencias): `check` · `recon` · `health` · `contract` ·
  `smoke` · `marks` · `parity` · `poller` · `publish` · `exec`.
- **Decisiones de implementación** (del ejecutor, dentro de los contratos del diseño):
  - El validador de la declaración es un subconjunto de JSON Schema que **lee el esquema publicado**; la
    suite exige que coincida con ajv sobre cada fixture. Una sola fuente de la regla.
  - El transporte enmarca la salida entre `VERGIS-OPS-BEGIN <nonce>` y el centinela
    `VERGIS-OPS <nonce> rc=<n> lines=<m>`: además del cruce y del remoto mudo, detecta el corte del
    transporte por **cualquiera de los dos extremos** (el centinela solo al final no ve un recorte por el
    principio).
  - `publish` escribe **en sitio** (mismo inodo, dueño y modo): un montaje de archivo en Docker sigue el
    inodo. La clasificación de un archivo que ningún contenedor vivo monta es `service`: publicarlo no
    cambia lo que corre, y su efecto llega con el acto de servicio que lo aplique, con su propio gate.
  - La paridad barre el host a la **profundidad que usa el espejo** en cada familia: lo que el espejo no
    declara en un nivel que él mismo no usa no se le reclama al host.
  - Esquema: además de lo que fija el diseño, `governance.window_approver` (quién autoriza una ventana:
    el operador de la instalación) separado de `governance.approver` (quién aprueba lo destructivo),
    `governance.stage` y `governance.availability` (informativos), `instrument.baseline_seconds` y
    `mirror.unmirrored` (los montajes que el espejo no cubre, con su motivo, para la guardia G1).
- **Lo que corrigió la primera sombra sobre una instalación real** (frente L2, en solo lectura):
  - **El presupuesto de salida de `az` (#369).** El centinela BEGIN/fin detectaba el recorte por la cabeza,
    pero con eso ningún verbo de salida > 4 KB se podía medir por `az-run-command`. Se resolvió en el
    TRANSPORTE y no en cada verbo: la alternativa —resumir en el host para caber— obligaba a diseñar cada
    verbo contra el recorte y seguía rompiéndose con el primer contrato más grande. La salida que no cabe
    en `AZ_INLINE` (3.072 B) se vuelca en el host (mktemp, borrado al bajar el último trozo; los huérfanos
    de más de 60 min los barre la corrida siguiente) y se baja en trozos de `AZ_CHUNK` (2.304 B, 3.072 en
    base64), cada uno con su par BEGIN/centinela, cotejando bytes y sha256. Techo: `AZ_MAX_CHUNKS` = 24.
    El `az` falso de la suite recorta ahora como el real (los últimos 4.096 B) en todos sus modos.
  - **Las exclusiones sin archivo (#371)** se listan siempre, y `check` las advierte.
  - **La memoria de los anillos (#372)**: de las dos salidas que el issue ofrecía, una clave del esquema
    (`rings.memory`) o exigir `mem_limit` en el compose, se eligió la segunda. `ring.args` existe para
    DERIVARSE del compose vivo; una clave en la declaración sería una segunda fuente de la misma verdad,
    que puede divergir del compose sin que nada lo vea. `check` lo advierte (no lo bloquea: ninguna
    lectura depende de ello) y el acto que sí depende —`ring-args`— se niega; el CLI lo coteja antes de
    correr el generador porque el de las imágenes anteriores cae a 1g en silencio.
  - **`build:` no es tag móvil (#370).**
- **Limitación conocida — el poller no mide retención** (#367). `instruments/poller.sh` consulta con
  `wget -T 2` y registra por muestra solo `OK | MAL | SINMEDIR`, sin latencia; la cuenta de `poller
  count/stop` suma `SINMEDIR` a «fuera de predicado». Un request que la sala de espera del borde retiene
  más de 2 s (retención máxima medida en producción: 2.011 ms; el instrumento de referencia del lab usa
  10 s por eso) sale `SINMEDIR`. En el banco, 3 de 12 actos dieron 1 `SINMEDIR` ~1,4 s tras empezar el
  acto, también con el plugin de `4d7fe95`. La hipótesis (es retención, no corte) **no está medida**; el
  refutador es el mismo acto con un segundo poller a 10 s en paralelo. Mientras tanto: la fila del
  corte dice «sin medir» para esas muestras, no «corte», y **ninguna instalación retira su instrumento
  de medición de corte a favor de este poller hasta que mida retención**.
- **Dos defectos que el arnés encontró al construirse**, y por qué quedan escritos: un `case` dentro de
  `$( … )` que `dash` no parsea — y el CLI lo leía como «/contrato no respondió» (hoy la suite pasa
  `dash -n` sobre cada script generado); y la trampa `TERM` del poller, que limpiaba sin terminar el
  proceso (un `poller stop` no lo paraba).

### ¿Qué se midió de la instalación, y cómo?

Con Claude Code 2.1.284, el 2026-09-29 (V9 del diseño):

- **El marketplace instala el TAG, no `main` — medido contra GitHub.** Un repo de prueba efímero con el
  plugin en un tag (`SENTINEL=TAG`) y otro contenido en `main` (`SENTINEL=MAIN`), marketplace `git-subdir`
  con `ref` al tag: `marketplace add <owner>/<repo> --sparse .claude-plugin plugins` + `install` dejan en
  la caché `SENTINEL=TAG`, y `installed_plugins.json` registra el commit del tag. El clon del
  marketplace con `--sparse` trae `.claude-plugin/`, `plugins/` y los archivos de la raíz, y **no** los
  demás directorios.
- **`--sparse` solo vale para fuentes git o GitHub**: `marketplace add <directorio>` lo rechaza. Para
  probar un checkout local se agrega el directorio sin `--sparse`.
- **`${CLAUDE_PLUGIN_ROOT}` llega sustituido con el plugin INSTALADO** (no solo con `--plugin-dir`): la
  skill `vergis:setup` recibió `node <home>/.claude/plugins/cache/vergis/vergis/<versión>/bin/vergis-ops.mjs
  check`, y esa línea corrió (`--help`, exit 0).
- **`bin/` del plugin entra al `PATH` del Bash de la sesión**: `command -v vergis-ops.mjs` lo encuentra.
  Las skills igual invocan `node ${CLAUDE_PLUGIN_ROOT}/bin/vergis-ops.mjs`: no dependen del shebang ni de
  que el `node` del `PATH` sea ≥ 22.
- **El filtro `v[0-9]*` de GitHub Actions**, medido en el mismo repo de prueba: el push del tag `v0.0.1`
  disparó el workflow; el de `vergis--v0.0.0`, no.

## Historia heredada (de la skill del primer adoptante)

**Límites medidos el 2026-08-18 sobre el CHANGELOG dentro de la imagen**, que `vergis:rollout` conserva
como historia: (a) las imágenes publicadas hasta `0.20.0` inclusive **no** traen el CHANGELOG ni los
labels de documentación — para un salto que las involucre, el changelog se lee del repo en el tag, no de
la imagen; (b) en ese momento la única imagen con el label de documentación era `:main`, y apuntaba a
`blob/main/CHANGELOG.md`, una rama móvil: inspeccionar una imagen vieja habría llevado al changelog de
hoy. El workflow de build ancla hoy ese label al ref exacto que se construye.

• *Generado con Wingworking*
