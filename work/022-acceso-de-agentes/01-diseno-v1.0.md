# El acceso de un agente a Mira — diseño v1.0

| | |
|---|---|
| **Pedido** | El dueño del Producto, 2026-11-16: el diseño de la autenticación de agentes en Mira para pruebas, y la evaluación de una idea concreta: que los agentes entren con una cuenta de prueba del cliente, un usuario funcional del IdP de la instancia |
| **Base** | `main` @ `cb9a02c` = versión publicada **0.50.0** |
| **Autor** | Simón Alero (Opus 5.5). **Para refrendo** del dueño del Producto: elige caminos (§9) |
| **Estado** | Diseño. Nada construido, nada publicado, nada tocado en ninguna instancia, proxy ni credencial |

---

## 0 · Veredicto en cuatro líneas

1. **Hoy los agentes que miden una instancia no pasan por el proxy: lo saltan.** Entran por la vía de operador (`run-command` → `docker exec` al anillo activo) y piden a `127.0.0.1:8080` con `x-forwarded-email` escrito a mano, y los instrumentos del plugin `vergis` hacen lo mismo. Eso es firmar como otro sin que nadie lo autentique (§1).
2. **Lo que se diseña es una capacidad del Producto: la *identidad de servicio*.** Una por agente, de solo lectura por omisión, con alcance por PI, vencimiento, revocación y registro de accesos encadenado. Se presenta con un token propio (`Authorization: Bearer vgs_…`) por el borde público. Vergis lo verifica él mismo y, cuando llega ese token, **descarta toda cabecera `x-forwarded-*`** (§3).
3. **Una cuenta de prueba del cliente no conviene como acceso de los agentes.** Es una identidad compartida que trae todo lo que el IdP le dé (correo, colaboración, archivos), no deja saber cuál agente leyó qué y en Mira no puede limitarse a lectura. Sí sirve, una vez y con el dueño de la instancia presente, como prueba de punta a punta del login real de un usuario funcional. Va como paso 1 evaluado (§2), no como puente.
4. **Lo del dueño del Producto** (§9): la arquitectura (D1: nativa de Vergis o principal del IdP por agente), qué datos ve cada identidad (D3), si se avisa al cliente de la vía nueva a sus datos (D4) y el momento de activar `VERGIS_GATE_SECRET` en una instancia (D5). Recomiendo D1 = nativa, por las razones de §8.

---

## 1 · ¿Qué hay hoy?

| Hecho | Etiqueta | Fuente |
|---|---|---|
| En la instancia de referencia, las mediciones de PI de un agente corren **dentro del anillo activo**: `run-command` → `docker exec -i $CT node …`, y el script hace `fetch('http://localhost:8080'+p, {headers:{'x-forwarded-email': <email del agente>}})`. En la misma sesión se escribieron también, a mano, el email de una cuenta técnica del cliente, el de una persona y el de un servicio interno | **reportado** por el operador de esa instancia (conteo sobre el transcript de su sesión; la evidencia vive en su repositorio) | — |
| La guarda de permisos del harness del agente pidió autorización **6 veces** en esa sesión (`hook:tool.check`), y las 6 fueron sobre comandos con `x-forwarded` | **reportado** por el operador (mismo conteo) | — |
| El plugin forja la cabecera en los tres instrumentos: `smoke.mjs:31` (`x-forwarded-email` + `-groups` de `probe_identities`), `contract.mjs:24` (`RINGS_ADMIN_EMAIL`, porque `/contrato` es solo de admin) y `marks.mjs:158`. Los tres piden desde dentro del anillo y mandan `x-gate-token` solo si existe `VERGIS_OPS_GATE_TOKEN` | **verificado** (código) | `plugins/vergis/lib/{smoke,contract,marks}.mjs` |
| La declaración de una instalación (`vergis-ops.json`) nombra en `probe_identities` cuentas del IdP del cliente con su grupo de acceso | **verificado** (el plugin lee ese campo) | `plugins/vergis/lib/smoke.mjs:130`, `marks.mjs:153` |
| Cadena del borde de referencia: `Caddy :443 (TLS) → oauth2-proxy :4180 (OIDC contra el IdP del cliente) → Caddy :8079 (conmutador) → vergis-<anillo>:8080`. oauth2-proxy confía en `X-Forwarded-*` solo si vienen de la red interna del compose y pasa el `preferred_username` como `X-Forwarded-Email` | **verificado** (referencia del Producto) | `deploy/Caddyfile.reference` |
| El gate de Vergis confía en `X-Forwarded-*` **a ciegas**. Su defensa en profundidad (`VERGIS_GATE_SECRET` → exige `x-gate-token`) es opcional y **no estaba activa** en la instancia de referencia: los fetch sin `x-gate-token` respondieron | **verificado** (código) · **inferido** (instancia) | `server/routes.ts:200`; `server/serve-rls.ts:911-918` |
| La identidad se resuelve en un único punto: `identityFor(headers)` (`server/identity.ts:153`, `createIdentity`), que lee `x-forwarded-email` y los claims mapeados en `VERGIS_GATE_CLAIMS` y luego el directorio de identidad (email → claims). Sin email no hay claims y la RLS deja pasar 0 filas | **verificado** (código) | `server/identity.ts`, `packages/botler/src/gate.ts:32-36`, `docs/gobierno-permisos.md` §4 |
| El Producto ya tiene un registro de solo agregar con cadena de hashes (`AppendOnlyLog`, `LogEntry{seq,ts,prevHash,hash}`) y una auditoría propia de la consola en ese formato | **verificado** (código) | `packages/botler/src/types.ts:97-107`; `server/consola.ts:86` |
| Desde fuera, el borde público de la instancia de referencia responde a `GET /`, `/healthz` y `/oauth2/start` con **302** al login del IdP, y a un `Authorization: Bearer x.y.z` **también con 302**: hoy el proxy no acepta tokens Bearer | **verificado** (curl sin credenciales, 2026-11-16) | este diseño |
| La vía de operador usa un principal de servicio en el tenant del cliente con `run-command` (en la práctica, root en la VM) | **reportado** por el operador | — |
| Una cuenta de prueba del cliente propuesta para los agentes no tiene entrada en el mapa de identidad de la instancia | **reportado** por el operador | — |
| Sus roles en el IdP, sus grupos, su licencia, su MFA y dónde vive su credencial | **no verificado** | — |

**El defecto, en una frase.** El problema no es la cabecera: el agente mide **por detrás del borde**, y por ahí la identidad es lo que uno escriba. La guarda reacciona a la cabecera porque es lo visible. Lo que se corrige es que la medición tenga una vía propia por **delante** del borde, con una identidad que alguien verificó.

---

## 2 · Paso 1 evaluado: una cuenta de prueba del cliente

La idea: los agentes se autentican por la vía real (oauth2-proxy → IdP) con una cuenta de prueba del cliente, con los roles de ese usuario funcional, en vez de escribir la cabecera.

### 2.1 ¿Cómo se obtendría y se renovaría sin intervención humana?

| Vía | ¿Sirve para Mira hoy? | Por qué |
|---|---|---|
| **Login de navegador automatizado** (Playwright: usuario → clave → TOTP → callback) | **Sí, sin tocar nada** | Es el mismo flujo que usa un humano. El resultado es la cookie `_oauth2_proxy`, que vale **7 días** (`cookie_expire` por omisión; la referencia no configura `cookie_refresh`). Se renueva repitiendo el login cuando vence. La clave y la semilla TOTP saldrían de la bóveda de secretos del operador |
| Device code | No, sin cambios | El client de Mira es una app web confidencial: el device code exige activar los flujos de cliente público en el registro de la app, y además que el proxy acepte Bearer. Las dos cosas son cambios en el tenant del cliente y en el proxy |
| Refresh token | No aplica | El refresh token lo guarda oauth2-proxy dentro de su cookie; el agente nunca lo ve |
| Client credentials | No aplica | Es un flujo para aplicaciones, no para un usuario |

### 2.2 ¿Dónde se guarda?

La clave y la semilla TOTP, en un ítem de la bóveda del operador. La cookie, en el directorio de la corrida, con la regla de §4. **Si la semilla TOTP está en la misma bóveda que la clave, el MFA queda en un solo factor**: quien lee la bóveda tiene los dos.

### 2.3 ¿Qué ve esa cuenta?

**No se sabe, y lo que sí se sabe apunta a «nada».** Sin entrada en el mapa de identidad no hay claims de RLS, y los PI con RLS le devuelven 0 filas (fail-closed, `docs/gobierno-permisos.md`). Sus roles por PI viven en el store de gobierno vivo. Que «tiene roles de usuario funcional» es un dato del IdP, y Mira no lee roles del IdP: lee `X-Forwarded-Groups` solo si el token trae `groups`, y la referencia pide `openid email profile`. Para que sirva, un admin de la instancia tendría que darle claims y roles en Mira.

### 2.4 ¿Cómo queda trazado qué agente lo usó?

**En Mira, de ningún modo.** Mira vería la misma cuenta en todos los accesos. La única traza posible es la del operador: un registro de quién sacó la cookie, cuándo y para qué tarea. Ese registro lo escribe el mismo agente que la usa, así que vale como declaración y no como prueba. Una cabecera tipo `X-Agente: <nombre>` no la autentica nadie: sería otra cabecera escrita a mano.

### 2.5 ¿Qué le falta frente a una identidad por agente?

| Requisito | Cuenta de prueba del cliente |
|---|---|
| Una por agente, no compartida | ✗ compartida por construcción |
| Solo lectura por omisión | ✗ en Mira los roles van por email; si un día la hacen dueña de un PI, también escribe su configuración |
| Alcance por instancia y por PI | ~ por PI sí, con los roles de Mira; pero son roles de persona, administrados a mano |
| Vencimiento y revocación por agente | ✗ cambiar la clave corta a todos los agentes a la vez |
| Registro atribuible | ✗ (§2.4) |
| Radio de daño acotado a Mira | ✗ es una cuenta del IdP: correo, colaboración y archivos según su licencia |
| Igual en taller, flota y contenedor | ~ la cookie sí; el login automatizado necesita un Chromium y puede romperse con cualquier política de acceso condicional del cliente |

**Recomendación sobre el paso 1.** No adoptarlo como acceso diario de los agentes. Lo que gana (unos días) no paga sus residuos: MFA de un solo factor, radio de daño del IdP entero y cero atribución. **Sí tiene un uso propio que ninguna otra pieza cubre**: medir, una vez y con el dueño de la instancia presente, que un usuario funcional sin rol de admin entra por el SSO real y ve lo que debe ver. Es la pregunta «¿satisface?» del usuario final, no la de la medición diaria (§9, D2).

---

## 3 · El acceso de un agente: la identidad de servicio

### 3.1 El modelo

Una **identidad de servicio** es un sujeto de Mira que no es una persona: `servicio:<nombre>` (`servicio:agente-a`, `servicio:smoke-<instancia>`). La declara un admin en el store de gobierno de **la instancia**, y tiene:

| Campo | Qué es | Por omisión |
|---|---|---|
| `id` | `servicio:<nombre>`, único en la instancia | — |
| `patrocinador` | El humano que responde por ella (email de un admin) | quien la crea |
| `modo` | `lectura` · `escritura` | **`lectura`** |
| `pis` | Lista de códigos de PI que puede abrir, o `*` | **vacía** (no abre ninguno) |
| `superficies` | Superficies que no son PI: `healthz`, `novedades`, `contrato` (lectura del contrato operativo), `cargar:<slot>` (solo en modo escritura) | vacía |
| `claims` | Los claims de RLS con que lee (p. ej. `viewer_area`), declarados explícitamente | **ninguno** ⇒ 0 filas en todo dato gobernado |
| `vence` | Fecha tope de la identidad | obligatoria, máximo 90 días |
| `revocada` | Marca con fecha y quién | — |

**Invariantes que el store hace cumplir** (no la UI):
- Una identidad de servicio **jamás** es admin de plataforma ni dueña de un PI: el store rechaza esas filas.
- `modo: escritura` exige `vence` ≤ 24 h y al menos una superficie `cargar:<slot>` (§5).
- `*` en `pis` exige que el patrocinador sea admin.

Sus **tokens** son credenciales emitidas para una identidad: `vgs_<instancia>_<tokenId>_<secreto>`, con un secreto de 32 bytes aleatorios en base64url. El store guarda `sha256(secreto)`, el `tokenId`, la identidad, `emitido_por`, `tarea` (opcional: para qué se emitió), `vence` (≤ el de la identidad) y `revocado`. **El secreto no se guarda en ningún lado del Producto.** El prefijo `vgs_` es deliberado: lo reconoce un detector de secretos extendido con ese patrón y lo matchea el borde (§3.3).

### 3.2 ¿Cómo lo resuelve Vergis?

En el mismo punto donde hoy nace toda identidad, `identityFor(headers)`:

1. **Si la request trae `Authorization: Bearer vgs_…`**, el token manda y **ninguna `x-forwarded-*` cuenta**, venga de donde venga. Se busca el `tokenId`, se compara `sha256(secreto)` en tiempo constante (`constantTimeEqual`, el mismo de A10) y se miran el vencimiento y la revocación del token y de la identidad. Si valida, la identidad es `{ user: 'servicio:agente-a', claims: <los declarados>, servicio: { modo, pis, superficies, tokenId, tarea } }`.
2. **Un token inválido, vencido o revocado da 401**, nunca la caída a «sin identidad» ni a las cabeceras. Un 401 tiene un texto propio («credencial de servicio rechazada: vencida/revocada/desconocida») para que el instrumento lo distinga de un 403 de alcance (CA-3).
3. **Sin Bearer `vgs_`**, todo sigue igual que hoy.
4. **La verificación va al principio del despacho, no solo en `identityFor`** (invariante agregado por el juez, C-1). En 0.50.0 hay rutas que se sirven **sin resolver identidad**: el contenido estático de la instancia y el Datadoc (`server/routes.ts:306-340`, antes del `identityFor` de la línea 353; `static-serve.ts` no mira ninguna cabecera), `/novedades` (`routes.ts:217`, que solo usa la identidad para el avatar) y `/healthz` (`routes.ts:164`). Su autorización es «lo que el gate dejó entrar», es decir, que el proxy esté delante. El desvío de §3.3 saca al proxy de delante para toda request con `Bearer vgs_`, así que un 401 que viviera solo en `identityFor` dejaría esas rutas abiertas a cualquiera desde internet. Por eso: **toda request cuyo `Authorization` calce con el patrón del borde (`^Bearer\s+vgs_`, el mismo de Caddy, ni más ni menos) se verifica en `routes.ts` antes de cualquier ruta, `/healthz` incluida, esté o no activo `VERGIS_GATE_SECRET`; si no valida, 401 y nada más.** Con un token válido, el contenido estático, el Datadoc y `/novedades` exigen su superficie declarada (`estatico:<prefijo>`, `novedades`); sin ella, 403. El `/healthz` sin `Authorization` (el que usan los anillos y el conmutador) no cambia.

**Gate A10.** Con `VERGIS_GATE_SECRET` activo, la request pasa si trae `x-gate-token` válido **o** un token de servicio válido. La segunda vía es tan fuerte como la primera: las dos son un secreto que el cliente no puede adivinar. Así el camino del agente no necesita conocer el secreto del proxy.

**Autorización.** La lectura de un PI pasa por `canOpenPi` con una regla más: si la identidad es de servicio, el código del PI tiene que estar en `pis`. Las superficies de gestión (`/admin`, `/miranda`, `/consola`, `/<slug>/config`) responden 403 a toda identidad de servicio, salvo `GET /contrato` con la superficie `contrato`. **Toda request de una identidad en modo `lectura` que no sea GET o HEAD da 403 antes de llegar al handler**, en el mismo lugar que `mutacionSinControl`.

**Registro de accesos.** Cada request autenticada con token de servicio deja un evento en un `AppendOnlyLog` propio (`servicio-accesos.log`, encadenado como el de la consola): `{type:'acceso-servicio', id, tokenId, tarea, method, path, status, bytes, ms, ip}`. `ip` es el `X-Forwarded-For` que pone Caddy. Los rechazos también quedan, con su motivo. **El secreto nunca entra al registro, a un mensaje de error ni a una respuesta.** Cada anillo escribe su propio archivo (`servicio-accesos.<anillo>.log`): un registro encadenado con dos escritores se corrompe, y el anillo en espera también puede recibir lecturas (§3.3, transporte `anillo`). Ese registro responde «qué agente leyó qué, en qué tarea, cuándo y desde dónde».

**La administración.** Desde `/admin` → Identidades de servicio: crear, ver, revocar la identidad o un token, y ver el registro filtrado. **El secreto se muestra una sola vez** al emitirlo, para que el patrocinador lo copie a su bóveda (§4). La emisión automática por tarea es la fase 2b (§4.3).

### 3.3 ¿Por dónde entra? El borde

El token llega por el **borde público**, el mismo `https://mira.<instancia>` que usa la gente. oauth2-proxy no puede elegir ruta por cabecera, así que la bifurcación la hace **Caddy en `:443`**, antes del proxy:

```caddyfile
@servicio header_regexp Authorization ^Bearer\s+vgs_
handle @servicio {
	# El camino del agente no hereda ninguna identidad del cliente: se borran TODAS.
	request_header -X-Forwarded-Email
	request_header -X-Forwarded-User
	request_header -X-Forwarded-Groups
	request_header -X-Forwarded-Preferred-Username
	request_header -X-Forwarded-Access-Token
	request_header -X-Gate-Token
	reverse_proxy localhost:8079      # el conmutador del mismo Caddy: anillo activo + sala de espera
}
handle {
	reverse_proxy oauth2-proxy:4180   # todo lo demás, como hoy
}
```

¿Por qué esto no abre un bypass del SSO? Cualquiera puede mandar `Bearer vgs_basura` y saltarse oauth2-proxy, pero llega a Vergis **sin ninguna cabecera de identidad** y con un token que no valida: 401 **en toda ruta**, también en las que hoy no resuelven identidad (§3.2, punto 4). El borrado de cabeceras en Caddy es la segunda línea, porque Vergis ya las ignora cuando hay Bearer (§3.2). La prueba son los controles negativos C2, C3, C9, C10 y C11 de §6.

**Dos transportes para los instrumentos, y por qué:**

| Transporte | Camino | Cuándo |
|---|---|---|
| `borde` (por omisión) | taller/flota → `https://mira.<instancia>` con Bearer | Toda medición de lo que sirve el anillo **activo**. Además mide TLS y borde, y con eso se va la advertencia «un verde acá es compatible con un SSO roto» de `smoke.mjs` |
| `anillo` | `run-command` → `docker exec` al anillo pedido → `127.0.0.1:8080` con Bearer | Solo para el anillo **en espera** antes de un `promote` (el borde no lo alcanza). Es un acto de operador. El token **no viaja en el script**: el script lee `/opt/mira/local/servicio-<id>.token` (600), que el operador instaló por su canal de secretos |

Con esto, **medir deja de exigir el principal de operador** (el que tiene `run-command` y, en la práctica, root en la VM). La sesión que solo mide no necesita poder operar.

---

## 4 · ¿Dónde vive la credencial y cómo llega a la sesión?

La regla: **el token viaja por la entrada estándar, vive en el directorio de la corrida con modo 600 y en una variable de entorno que apunta a ese archivo, nunca en argv ni en otro lugar del disco, y se borra o se revoca al terminar.** Así se comporta igual en el taller, en la flota y en un contenedor (el directorio se monta).

### 4.1 Reposo

Un ítem por identidad en la bóveda de secretos del operador: «Mira · <instancia> · servicio:<nombre>», con el token y su `tokenId` (el `tokenId` no es secreto y sirve para revocar sin abrir el ítem). Para el transporte `anillo`, además, `/opt/mira/local/servicio-<nombre>.token` en la VM.

### 4.2 Entrega a una corrida

```
lanzador:  <bóveda> read … | escribe ~/corridas/<id>/mira.token (umask 077, por stdin)
corrida:   MIRA_TOKEN_FILE=~/corridas/<id>/mira.token   (variable de entorno, solo la ruta)
consumo:   el instrumento lee el archivo y arma la cabecera en memoria
cierre:    rm del archivo al devolver; la fase 2b además revoca el token
```

Prohibido, y por qué: `curl -H "Authorization: Bearer $T"` (el valor queda en argv y lo ve `ps`); `echo $T`; `bash -x`; meterlo en un `--scripts` de `run-command` (viaja en el cuerpo de la llamada a la nube). Con curl se usa `-H @archivo`; con Node, `readFileSync(process.env.MIRA_TOKEN_FILE)`. En una sesión interactiva vale lo mismo: la ruta en una variable, el valor nunca en el transcript.

### 4.3 Fase 2b: un token por tarea

La identidad `servicio:<agente>` es de largo plazo (≤ 90 días). Lo ideal es que una corrida lleve un **token de esa identidad emitido para esa tarea** (`tarea=<id>`, vence ≤ 24 h) que el lanzador revoca al devolver. Para eso hace falta un emisor que no sea un humano: una identidad `servicio:despachador` con la superficie `emitir`, que solo puede emitir tokens **de lectura**, de identidades que patrocina, con vencimiento ≤ 24 h, y que queda en el mismo registro. Es la fase 2b porque agrega una superficie de escritura al Producto, y el paso 2 ya cumple el pedido sin ella.

---

## 5 · Escritura

**Por omisión, ninguna identidad de servicio escribe.** Las pruebas de una instancia (medir qué muestra un PI, contar marcas, leer el contrato) son lecturas.

Si una prueba necesita escribir (el caso conocido: cargar un archivo de prueba por `/cargar`):

| Guarda | Cómo |
|---|---|
| Identidad aparte | `servicio:<agente>-escritura`, nunca la de lectura con más permisos: la que se filtra a diario es la de lectura |
| Alcance mínimo | `modo: escritura`, superficies `cargar:<slot>` y nada más; `vence` ≤ 24 h (lo exige el store) |
| Acto nombrado | Toda mutación con ese token exige la cabecera `X-Vergis-Acto: <ref>`, y el registro la guarda. Sin ella, 403. La referencia es la autorización del dueño de la instancia, o la política que la cubra |
| Dónde | Por omisión, una instancia de QA. En producción, solo con el OK del dueño de la instancia para ese acto |
| Reversa | La carga de prueba se retira con `intake-retire` (ya existe, `server/cargar.ts:848`), y el registro de accesos cita las dos |

---

## 6 · La migración y su prueba

### 6.1 ¿Qué cambia en el plugin?

| Archivo | Hoy | Después |
|---|---|---|
| `lib/smoke.mjs` | Forja `x-forwarded-email/-groups` de `probe_identities` y pide dentro del anillo | Manda el Bearer de `MIRA_TOKEN_FILE` por el transporte `borde`. Las vistas se derivan de los specs del **espejo** (que `paridad` ya garantiza iguales a los montados) y no de `/specs` dentro del contenedor. El transporte `anillo` queda para `--anillo <nombre>`. `probe_identities` pasa a ser una lista de **identidades de servicio** (`servicio:smoke-<instancia>`), cada una con sus claims declarados en Mira, y así la RLS se sigue probando por identidad |
| `lib/contract.mjs` | Forja `RINGS_ADMIN_EMAIL` para leer `/contrato` | Bearer de una identidad con la superficie `contrato`. `RINGS_ADMIN_EMAIL` desaparece de la declaración |
| `lib/marks.mjs` | Forja la identidad elegida | Igual que `smoke` |
| `lib/declaration.mjs` | Sin noción de credencial | La declaración nombra el **ítem** de la bóveda y la URL del borde, nunca el valor. Sin `MIRA_TOKEN_FILE` legible, el verbo sale con exit 5 («no pude entrar»), no con un verde |
| verbo nuevo `vergis-ops leer <ruta>` | — | El reemplazo directo de los scripts ad hoc: pide una ruta con la identidad de la corrida y devuelve el HTML o un resumen. Exit 0 sirvió · 1 hallazgo (status ≠ 200) · 5 credencial rechazada (401) · 6 fuera de alcance (403) |

### 6.2 ¿Qué cambia en los hábitos del operador?

Son cambios del repositorio del operador, no del Producto; se listan para que la adopción sea completa:

- Medir un PI es `vergis-ops leer <slug>` (o `fetch` con el Bearer leído de `MIRA_TOKEN_FILE`), por el borde, **sin `run-command`**.
- Sus scripts de sondeo y su navegador de pruebas (Playwright: `extraHTTPHeaders: { Authorization }` leído del archivo) se migran al Bearer. Lo que el navegador valide sobre la identidad dibujada en cada página pasa a validar `servicio:<agente>`.
- **Una guarda local que deniega**: un hook `PreToolUse` en el `.claude/settings.json` del operador que rechaza todo Bash con `x-forwarded-(email|user|groups)` y explica la alternativa (`vergis-ops leer`). Hoy la guarda del harness *pregunta*. Con esto la máquina *niega* y ofrece el camino.

### 6.3 ¿Cómo se prueba que ninguna medición vuelve a usar `x-forwarded-email`?

Cuatro instrumentos. Cada uno con su control negativo, que demuestra que sabe ponerse rojo:

| # | Instrumento | Verde cuando | Control negativo |
|---|---|---|---|
| G1 | Test del Producto (`tests/plugin-sin-cabecera-forjada.test.ts`): ningún archivo de `plugins/vergis/**` contiene `x-forwarded-` (insensible a mayúsculas) | 0 apariciones | Un fixture con la cabecera en un archivo temporal del plugin pone el test rojo |
| G2 | El mismo barrido en el repositorio del operador (scripts, configuración del harness), como gate suyo | 0 apariciones fuera de una lista de excepciones declarada (p. ej. la documentación que la nombra) | ídem |
| G3 | **El lado del servidor**: Vergis cuenta las requests que llegan por el gate con un email de la lista `VERGIS_AGENT_EMAILS` (direcciones de agentes que no son usuarios del IdP). Publica el conteo en `/contrato` y deja un evento `cabecera-de-agente` | 0 en la ventana medida | Una request forjada en el banco con un email de la lista sube el conteo a 1 |
| G4 | La métrica de hábito: sobre los transcripts del operador posteriores a la adopción, el mismo barrido de §1 (comandos con `x-forwarded` y decisiones `hook:tool.check`) | 0 y 0 | El barrido sobre la sesión de la línea base tiene que seguir dando su conteo original |

G3 es el que importa: G1 y G2 miran los archivos, y G3 mira lo que **llegó** al nodo, incluido un script ad hoc que no pasa por ningún repositorio. *Supuesto de G3, a medir en la construcción:* que los emails de la lista no son usuarios ni invitados del tenant de la instancia. Si alguno lo fuera, una entrada legítima por el SSO también contaría, y la lista tendría que excluirlo.

### 6.4 El arnés: todo local, sin VM y sin gasto

Un `compose` de banco en el Producto (`deploy/rollout/bench/servicio/`): Caddy con el bloque de §3.3, un oauth2-proxy apuntando a un emisor OIDC falso y Vergis con `VERGIS_GATE_SECRET` activo. Casos, cada uno con su resultado esperado:

| Caso | Request | Esperado |
|---|---|---|
| P1 | Bearer válido, PI en alcance | 200; el registro tiene la fila con `id`, `tokenId` y `path` |
| P2 | Bearer válido, PI fuera de alcance | 403 de alcance |
| P3 | Bearer válido de lectura, `POST` a `/cargar` | 403 antes del handler |
| C1 | Sin Bearer, sin cookie | 302 a login (el camino humano no cambió) |
| C2 | `Bearer vgs_basura` + `X-Forwarded-Email: admin@…` | 401; el nodo **no vio** la cabecera (Vergis registra las cabeceras de identidad recibidas en el rechazo, sin su valor) |
| C3 | Bearer válido + `X-Forwarded-Email: admin@…` + `X-Forwarded-Groups: admin` | 200 **como `servicio:…`**; `/admin` da 403 |
| C4 | Token revocado | 401 en la request siguiente a la revocación (se mide la latencia) |
| C5 | Token vencido | 401 |
| C6 | Identidad de servicio marcada admin en el store | El store la rechaza |
| C7 | El secreto no aparece en `servicio-accesos.*.log`, en los logs del contenedor ni en ninguna respuesta | `grep` del secreto en todo da 0 (el control: el mismo grep sobre un archivo donde se escribió a propósito da 1) |
| C9 | `Bearer vgs_basura` a una ruta que **no resuelve identidad**: `/novedades`, un archivo de una colección estática, el Datadoc y `/healthz`; con `VERGIS_GATE_SECRET` activo y sin él | 401 en las cuatro y en las dos configuraciones. Control: con la verificación del despacho apagada, el mismo pedido al estático da 200 (es lo que hace 0.50.0 con una request que llega sin pasar por el proxy) |
| C10 | Bearer válido **sin** la superficie `estatico:<prefijo>` ni `novedades`, a esas mismas rutas | 403 de alcance |
| C11 | Variantes de forma que Caddy sí desvía: `Bearer` + dos espacios + `vgs_…`, `Bearer` + tabulador + `vgs_…`, con `X-Forwarded-Email: admin@…` | 401: Vergis reconoce el mismo patrón que el borde, y nunca cae al camino de cabeceras con una request que no pasó por el proxy |
| C8 | Regla 3 de wingcoding: el bloque de Caddy **vivo** (admin API `:2019/config/`) contiene el matcher | Se lee del sujeto, no del archivo |

**Lo que el arnés no mide**: el borde real de una instancia y sus cabeceras. Eso lo corrobora la adopción (§9, P6), que no reemplaza al banco.

---

## 7 · Seguridad

### 7.1 Modelo de amenazas

| # | Amenaza | Cómo pasaría | Controles | Prueba |
|---|---|---|---|---|
| A1 | **Credencial filtrada** | El token queda en un transcript, en argv, en un log o en un disco | Solo lectura; alcance por PI; claims explícitos; vence ≤ 90 días (≤ 24 h por tarea en 2b); revocación en vivo; el store guarda solo el hash; el prefijo `vgs_` lo atrapa el detector de secretos; el registro guarda la IP, y una IP nueva se ve | C4, C5, C7; un test del verbo `leer` comprueba que el token no aparece en `/proc/<pid>/cmdline` |
| A2 | **Un agente usa la identidad de otro** | Si todos los agentes corren como el mismo usuario del SO y leen la misma bóveda, uno puede leer el ítem del otro | La separación por agente **no es del SO**, y se declara así. La controla el lanzador, que entrega a cada corrida solo su token y deja asiento; con 2b, cada token lleva su `tarea`, y si el registro de accesos no cuadra con el de emisiones aparece la anomalía | Un cruce `emisiones × accesos` en el banco: un token usado fuera de la ventana de su tarea queda marcado |
| A3 | **Escalamiento a escritura o a admin** | Un token de lectura intenta mutar; una identidad de servicio queda como admin o dueña | 403 a todo no-GET en modo lectura, antes del handler; el store rechaza admin/dueño; el alcance vive en el servidor, no en el token | P3, C6 |
| A4 | **Bypass del SSO por el camino nuevo** | Alguien manda `Bearer vgs_…` inventado con cabeceras de identidad por el borde público | Caddy borra las cabeceras; Vergis ignora `x-forwarded-*` si hay Bearer; token inválido = 401, nunca caída a cabeceras | C2, C3, C9, C10, C11 |
| A5 | **Suplantación por detrás del borde, la de hoy** | Quien tiene `run-command` entra al anillo y escribe la cabecera | Este diseño no la cierra para el **operador** (con `run-command` tiene root en la VM). La vuelve **innecesaria** para medir, y G3 la delata cuando se usa un email de agente. `VERGIS_GATE_SECRET` la cierra para cualquier otro contenedor de la red (D5) | G3 con su control |
| A6 | **El token se cuela en una respuesta o un error** | Un error hace eco de las cabeceras | Ningún mensaje lleva `Authorization`; el registro lleva el `tokenId` | C7 |
| A7 | **Fuerza bruta** | Probar secretos | 256 bits hacen inútil el intento; los 401 quedan registrados con su IP | Conteo de rechazos en el banco |
| A8 | **Paso 1 (cuenta de prueba del cliente), si se adoptara** | Se filtra la cookie, o la clave con su TOTP | Ninguno propio: la cookie vale 7 días con todo lo de esa cuenta; clave + TOTP dan su IdP entero | Ninguna: es la razón de §2.5 |

### 7.2 La reversa

| Nivel | Reversa | Criterio de éxito |
|---|---|---|
| Un token | Revocar en `/admin` (o `vergis servicio revocar <tokenId>`) | La request siguiente da 401 (C4) |
| Todo el camino en una instancia | Quitar el `handle @servicio` del Caddyfile + `caddy reload` (sin corte) | `Bearer vgs_` vuelve a dar 302, como hoy |
| La capacidad en el nodo | `VERGIS_SERVICE_IDENTITIES` sin definir (está apagada por omisión): un Bearer `vgs_` da 401 y el resto queda como en 0.50.0 | El banco P1 da 401 y C1 sigue en 302 |
| El plugin | La versión anterior del plugin sigue forjando: volver a ella es volver a hoy, con la guarda preguntando | — |

---

## 8 · La bifurcación: ¿quién emite la identidad del agente?

| Camino | Qué es | A favor | En contra |
|---|---|---|---|
| **N · Nativa de Vergis** (este diseño) | Vergis emite y verifica tokens de identidades de servicio; el borde los encamina | Es del **Producto**: vale para toda instancia, con cualquier IdP (Botler genérico, CA-2). El alcance por PI, el modo lectura y el registro de «qué leyó» son de Mira y Mira los aplica. No toca el tenant del cliente | Es una segunda vía de autenticación en el borde, y su corrección es nuestra (A4: C2 y C3 son obligatorias). La revocación y el registro quedan en Mira, no en el IdP del cliente |
| **A · Principal del IdP por agente** | Un principal de servicio por agente en el tenant del cliente, con un rol de app en el registro de Mira; oauth2-proxy con `skip_jwt_bearer_tokens` + `extra_jwt_issuers` | La identidad vive en el IdP del cliente; su equipo ve los accesos en sus propios registros y revoca allí | Cada agente y cada instancia exige actos en el tenant **del cliente** (registro de app, roles, principales). El proxy aceptaría todo token con esa audiencia. Un token de aplicación no trae `email` ni `upn`: *recuerdo* del código de oauth2-proxy que en ese caso usa `sub` (el GUID del principal) como email, **no verificado**; si es así, Mira vería GUIDs. El modo lectura y el alcance por PI igual tendrían que implementarse en Vergis. No sirve en una instancia con otro IdP |
| **G · Invitado B2B por agente** | Invitar el email del agente al tenant del cliente y entrar por el SSO con código por correo | Identidad real por agente, sin cambios en proxy ni en Vergis | Es un usuario: los roles son de persona, y un agente operador suele ser **admin** de Mira, así que no hay solo lectura. El login automatizado lee el buzón. Exige actos en el tenant del cliente |
| **F · Cuenta de prueba del cliente** (§2) | Usuario funcional compartido | Cero cambios | §2.5 |

**Recomiendo N** por el criterio de excelencia: si nada existiera y diseñáramos hoy cómo una máquina lee el Producto, esa identidad sería del Producto, con el alcance y el registro donde está el dato. A deja el trabajo duro (lectura, alcance por PI) igual en Vergis y le suma una dependencia del IdP de cada cliente. **Lo que A tiene y N no**: que el cliente vea los accesos en su propio IdP. N lo compensa con el registro de Mira, que se le puede entregar. Si el dueño del Producto juzga que el cliente debe ver o aprobar esa vía en su propio tenant, la respuesta es A, y es decisión suya (D1, D4).

---

## 9 · Las piezas y lo que decide el dueño del Producto

### 9.1 Piezas

| # | Pieza | Dónde | Clase | Minutos | Certidumbre |
|---|---|---|---|---|---|
| P1 | Store de identidades y tokens (tablas, invariantes, emisión, revocación) + resolución en `identityFor` + gate A10 «o token» + 403 a no-GET + registro `servicio-accesos` + `/admin` | este repo | código del Producto | 420 | media: la superficie de `/admin` y el cableado del gate son conocidos; el registro por anillo es nuevo |
| P2 | Banco local de §6.4 (Caddy + oauth2-proxy + OIDC falso + Vergis), casos P1–P3 y C1–C8 | este repo | banco del Producto | 180 | media: levantar el emisor OIDC falso para oauth2-proxy es lo incierto |
| P3 | `Caddyfile.reference` + `compose.reference.yml` + doc `gobierno-permisos.md` §identidades de servicio + CAP nueva + CHANGELOG con «qué exige» (bloque de Caddy, env `VERGIS_SERVICE_IDENTITIES`) | este repo | documentación del Producto | 60 | alta |
| P4 | Plugin: transporte `borde`, Bearer en `smoke`/`contract`/`marks`, verbo `leer`, declaración por ítem, G1 | este repo (`plugins/vergis/`) | código del Producto | 240 | media: derivar las vistas desde el espejo cambia el contrato del smoke |
| P5 | G3: `VERGIS_AGENT_EMAILS` + conteo en `/contrato` | este repo | código del Producto | 60 | alta |
| P6 | Adopción en una instancia: bloque de Caddy, `VERGIS_SERVICE_IDENTITIES`, emitir las identidades de sus agentes y de su smoke, archivos del transporte `anillo`, corroboración C1–C3 contra el borde real | repositorio del operador | configuración de instancia | 120 | media: la instalación del env pasa por un anillo nuevo |
| P7 | Hábitos del operador: hook que deniega, migración de sus scripts de sondeo y de su navegador de pruebas, G2, G4 | repositorio del operador | herramientas del operador | 120 | alta |
| P8 | Fase 2b: `servicio:despachador`, emisión por tarea en el lanzador, revocación al devolver, cruce emisiones × accesos | este repo + la herramienta que lanza las corridas | código del Producto + herramienta | 240 | baja: depende de cómo entrega secretos el lanzador |

Orden: P1 → P2 (lo mide) → P3 + P4 + P5 → **corte de versión** → P6 → P7. P8 después, por su cuenta. Del Producto son P1 a P5 y P8, que terminan en una versión publicada con su aviso. P6 y P7 son de quien opera la instancia (frontera de `CLAUDE.md`).

### 9.2 Lo que decide el dueño del Producto

| # | Decisión | Mi recomendación |
|---|---|---|
| **D1** | Arquitectura: N (nativa de Vergis) o A (principal del IdP por agente) | **N** (§8) |
| **D2** | La cuenta de prueba del cliente: ¿acceso diario de los agentes, o una medición e2e del login real con el dueño de la instancia presente? | **La medición e2e, una vez**. Como acceso diario, no (§2.5). Si se quiere, guardar la credencial y darle roles en Mira son actos del dueño de la instancia |
| **D3** | Qué datos ve cada identidad de servicio: sus `pis` y sus `claims`. Es acceso a datos del cliente | Para los agentes que miden: `pis: *`, claims de área completa, modo lectura, vence a 30 días. Para el smoke: los mismos claims que hoy tiene su identidad de prueba |
| **D4** | ¿Se le avisa al cliente de la instancia de la vía nueva de máquinas a sus datos? Es comunicación saliente | **Sí**, con el registro de accesos como lo que se le ofrece. No lo redacto: no es la voz del agente |
| **D5** | Activar `VERGIS_GATE_SECRET` en una instancia (cierra la forja desde otros contenedores; es un cambio de env, con ventana) | **Sí**, en el mismo acto que P6 |
| **D6** | Gasto | Ninguno: el banco es local y la instancia no cambia de tamaño |

---

## 10 · Lo que este diseño no sabe todavía

- **Qué ve la cuenta de prueba del cliente** y dónde vive su credencial (§2.3).
- **Si los emails de agente son invitados del tenant de la instancia**: decide si G3 puede usarlos (§6.3).
- **El comportamiento de oauth2-proxy con un token de aplicación sin email** (camino A): es un recuerdo del código, no una medición. Solo importa si D1 = A, y en ese caso es el primer experimento del banco.
- **Que la guarda del harness no pregunte por el camino nuevo**: es esperable, porque ya no hay cabecera de otro, pero no está medido. G4 lo mide en la primera semana de uso.

---

*Simón Alero (Opus 5.5) · 2026-11-16 · pendiente: refrendo del dueño del Producto. Juicio de otro modelo (Fable 5.2, 2026-11-16): correcta con condiciones; el punto 4 de §3.2 y los casos C9 a C11 los agregó el juez.*
