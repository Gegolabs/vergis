# Filtros fijados en la cabecera — diseño v1.0

| | |
|---|---|
| **Pedido** | El dueño del Producto, 2026-11-16: «Propongo que los filtros puedan estar en la bandeja o en el encabezado, que sea configurable por PI en la misma bandeja por el dueño del PI», y sobre la precisión posterior (la bandeja sigue siendo la casa de todos los filtros; el dueño fija uno o dos arriba): «Me encanta lo del fijado de filtros en el encabezado!» |
| **Base** | `main` @ `cb9a02c` = versión publicada **0.50.0** |
| **Autor** | Simón Alero (Opus 5.5). **Para refrendo** del dueño del Producto: elige caminos (§9) |
| **Estado** | Diseño. Nada construido, nada publicado |

---

## 0 · Veredicto en tres líneas

1. **El fijado se diseña como una capacidad de plataforma:** la bandeja sigue teniendo todos los filtros; el dueño del PI marca desde la propia bandeja hasta **dos** filtros como fijados, y esos aparecen además en la barra superior como selector compacto con su valor actual. Es el **mismo** filtro (una sola URL de estado), así que bandeja y cabecera no pueden desincronizarse. Se guarda en el gobierno del PI, no en la spec.
2. **El período no es un filtro y ya está arriba.** Un PI con período lo declara como **selector de alcance** (`controls:`), y la plataforma lo pinta como sello en la barra superior desde 0.8.0. Pedir «ver arriba el período que se está mirando» ya lo cumple la plataforma. Por eso el fijado **no empieza por el período**: empieza por los filtros de servidor (`filters:`) que hoy viven solo en la bandeja.
3. **El dato visible ya está cumplido** por dos piezas publicadas: el sello del alcance (0.8.0) y los chips de filtros activos (#114, PR #119). Este diseño no le agrega una pieza: le agrega la **prueba** que lo deja fijado, para que ninguna versión futura lo pierda en silencio (§4).

---

## 1 · ¿Qué hay hoy? (medido en el código, con su fuente)

| Hecho | Etiqueta | Fuente |
|---|---|---|
| Un control de alcance se pinta como **sello en la barra** (`.vctxbar`, `position:sticky; top:0`): el sello **es** el selector (`<select>` o `<details>` con casillas), y muestra el valor vigente | **verificado** (leído en el código) | `packages/capabilities/src/render-html-piece.ts:236` (CSS) y `:277-332` (`renderContextStrip`); `docs/superficie-de-estado.md` §3 |
| Los filtros de servidor (`filters:`) viven en la bandeja (tab «Controles») y, **activos**, aparecen como chips removibles bajo la barra (`.vfltbar`); sin filtros activos la franja no existe | **verificado** (código) | `render-html-piece.ts:489-525` (`renderFilterChips`), `:553` (`renderTrayFilters`) |
| Las facetas client-side (`interactions.filters`) publican sus chips vivos en la **misma** franja | **verificado** (código) | `interactive-script.ts:16-91` (#114) |
| El requisito del dato visible se formalizó como #114 y se construyó en el PR #119 | **verificado** (git) | commits `3d320ca`, `79c7f95` |
| El dueño de un PI ya gestiona su gobierno en `/<slug>/config` (visibilidad, compartir, nombre visible, demanda), con permisos por rol del PI; el nombre visible (#207) es un ajuste del dueño que se guarda en el gobierno y el serving lee de un mapa vivo, sin reinicio | **verificado** (código) | `server/pi-config.ts:1-80`; `governance-store.ts:131-149` (`PiGovStore`) |

**Consecuencia para el diseño.** Lo que suele pedir una spec con período —elegirlo arriba y ver cuál se está mirando— ya lo da la plataforma, por la convención CV-02 (el alcance es un sello en la barra). La pregunta viva es la otra: **que un filtro de la bandeja pueda estar también arriba**. Eso es lo que este documento diseña.

---

## 2 · El modelo

### 2.1 ¿Qué es un filtro fijado?

Un filtro de la bandeja que **el dueño del PI** marcó para que también se vea y se opere desde la barra superior.

- **La bandeja sigue siendo la casa de todos los filtros.** Fijar no lo mueve: lo **repite** arriba. Quien no conoce el fijado sigue encontrando todo en la bandeja, en todos los PI.
- **Es el mismo filtro, no una copia.** Su estado es uno solo, el `flt.<id>` de la URL. El selector de arriba y la sección de la bandeja son dos vistas del mismo estado y emiten los mismos enlaces (`fltHref`). No hay nada que sincronizar: no pueden diferir porque leen y escriben la misma cosa.
- **Muestra su valor siempre**, también vacío: «Zona: Todas». Es lo que lo distingue de un chip (que existe solo con el filtro activo) y lo que justifica fijarlo.
- **Sigue siendo un filtro** (CV-02): puede quedar vacío, y vaciarlo devuelve el documento completo. Por eso no se dibuja como sello de alcance: va después de los sellos, con un separador y un rótulo de otro peso (§2.5).
- **Tope: dos por PI.** La barra es el lugar del alcance; dos fijados caben en una línea a 1280 px junto a dos sellos y, en móvil, en dos filas como máximo. El tope es de plataforma, no por PI (decisión D2, §9).

### 2.2 ¿Qué filtros se pueden fijar?

El modelo nombra un filtro con una **referencia estable** (`filter_ref`) que cubre las tres maquinarias que hoy viven en la bandeja:

| Maquinaria | Cómo se nombra | ¿Entra en la primera entrega? |
|---|---|---|
| Filtro de servidor, `filters:` (`:flt.<id>`) | `flt:<id>` | **Sí.** Su estado es la URL y el re-render los pinta igual en los dos lugares |
| Faceta de dashboard, `interactions.filters` | `faceta:<field>` | No. Fase 2 (§6, P7) |
| Faceta de tabla, columna con `filter: true` | `col:<page>.<field>` | No. Fase 2 (§6, P7) |

**Por qué la primera entrega es solo `flt:`** (decisión D4, §9): los dos tipos client-side guardan su estado en el DOM y en `sessionStorage`, no en la URL; fijarlos exige un selector que actúe sobre la casilla de la bandeja (una sola fuente de verdad, como ya hace el ✕ del chip vivo, `interactive-script.ts:122`) y una medición propia en navegador. Se puede hacer bien, pero es otra pieza con otro instrumento. El esquema de `filter_ref` ya los nombra, así que la fase 2 no cambia el modelo ni el almacenamiento.

**Los controles de alcance no se fijan:** ya están arriba, siempre (CV-02).

### 2.3 ¿Dónde se declara?

**En el gobierno del PI, no en la spec.** Una tabla nueva del store de gobierno, del mismo tipo que el nombre visible (#207):

```sql
CREATE TABLE IF NOT EXISTS pi_pinned_filter (
  pi_code    TEXT NOT NULL,
  filter_ref TEXT NOT NULL,      -- 'flt:<id>' (fase 2: 'faceta:<field>', 'col:<page>.<field>')
  position   INTEGER NOT NULL,   -- 0 o 1: el orden en la barra
  updated_by TEXT,
  updated_at TEXT,
  PRIMARY KEY (pi_code, filter_ref)
);
```

Con `PiGovStore.getPinnedFilters(code)`, `setPinnedFilters(code, refs[], updatedBy)` (reemplazo completo, valida el tope y que cada referencia exista en la spec vigente) y `listPinnedFilters()` para el mapa vivo del serving, refrescado al guardar como `onDisplayNameChange`.

**Por qué no en la spec**, que era el otro camino vivo:

- **La forma no es materia de la spec**, y dónde se ve un filtro es forma. Si la spec pudiera fijar, «pedir los filtros en la cabecera no prospera» dejaría de ser verdad para pasar a «se pide con `pin: true`», y el especificador volvería a escribir forma en el contrato.
- **El pedido lo dice así:** «configurable por PI en la misma bandeja por el dueño del PI».
- **Cambiarlo no exige un ciclo de spec** (revisión, construcción, despliegue de la spec): el dueño prueba, mira y deshace en el momento.

Lo que se descartó también: **el fijado por lector** (cada usuario fija lo suyo). Rompe la operación pareja dentro del mismo PI (dos personas mirando el mismo documento con barras distintas), y el pedido es por PI.

### 2.4 ¿Quién lo cambia, y desde dónde?

- **Solo el dueño del PI** (`canGovern`, el mismo permiso que visibilidad, compartir y nombre visible), más el admin de plataforma, que ya es dueño por override (`serve-rls.ts:1198`). El colaborador no: el fijado cambia lo que ven **todos** los lectores del PI, como el nombre (decisión D3, §9).
- **Desde la bandeja del propio PI** (el pedido literal): en el tab «Controles», el título de cada filtro de servidor lleva un alfiler. Solo se pinta si quien mira es dueño: el serving ya calcula el rol de gestión antes de renderizar (`serve-rls.ts:1314`, para el gate de acceso) y hay que pasárselo al render, que hoy no lo recibe. Es un formulario `POST /<slug>/config/fijados` con el token CSRF de `/config`, que guarda y vuelve a la misma vista (misma página, mismo `ctx`, mismos `flt`, mismo `from`). Un lector sin rol de dueño no ve el alfiler: ve el resultado.
- **Y en `/<slug>/config`**, una sección «Filtros fijados en la cabecera» que lista los fijados, permite quitarlos y muestra los **huérfanos** (§2.6). Es el lugar donde el dueño ve el estado completo aunque la vista que tiene abierta no muestre ese filtro.
- **Cada cambio deja auditoría** con el evento `pi-config-pin` (quién, qué PI, lista antes y después), como los demás actos de `/config`.

### 2.5 ¿Cómo se ve?

En pantalla ancha, para un PI con dos selectores de alcance y dos filtros fijados en cascada, la barra superior queda así (el separador `│` es un borde vertical del token `--border`):

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ AÑO [2026 ▾]   MES [Noviembre ▾]   │   📌 ZONA  Todas ▾     📌 LOCAL  2 de 31 ▾        │
└──────────────────────────────────────────────────────────────────────────────────────┘
  FILTROS  [Categoría: A ✕]                      ← chips: solo los activos NO fijados
```

- **El sello** (alcance) mantiene su forma: valor en negrita, borde sólido.
- **El fijado** usa el mismo rótulo en versalitas pequeñas (`.vctx-k`) precedido del alfiler, y su valor va en peso normal con borde **punteado**: se lee como «filtro», no como «documento». Vacío dice «Todas» (o «Todos», según el rótulo, que es texto del Producto y no de la spec: «Sin filtrar» si el género no se resuelve). Con un valor dice el valor; con varios, «2 de 31».
- **Al abrirlo**, un `<details>` con la misma lista de enlaces que la bandeja (casilla, rótulo, `limpiar`), el buscador local cuando hay más de 12 opciones (`FILTER_VISIBLE_MAX`) y el plegado CSS. Funciona sin JavaScript, igual que la bandeja. El popover se ancla con `max-width: calc(100vw - 16px)` para no salirse de la pantalla.
- **La cascada se respeta sola:** si se fija un filtro con `depends_on`, sus opciones ya vienen recortadas por el servidor.
- **Un fijado no emite chip.** Su estado ya se ve en la barra, y repetirlo abajo violaría «una cosa, un lugar» en la cara. Los activos no fijados siguen como chips.
- **El tema manda** (CV-03): todo sale de los tokens del theme (`--border`, `--fg-dim`, `--green`, `--panel`); el fijado no trae colores propios.

### 2.6 ¿Qué pasa en los bordes?

| Caso | Comportamiento |
|---|---|
| El dueño intenta un tercer fijado | El servidor lo rechaza con un mensaje en la bandeja («Ya hay 2 filtros fijados; quita uno para fijar este») y no guarda nada (CA-3: lo que no hace, lo dice) |
| Una spec nueva retira o renombra el filtro fijado (**huérfano**) | El render lo ignora, registra `mira-pin-missing` en el log del operador, y `/config` lo muestra como «fijado sin filtro en la spec vigente · quitar». **No se borra solo**: si la spec vuelve a declararlo, el fijado reaparece |
| Una vista (página) no usa ese filtro | El fijado se pinta igual que la bandeja: hoy la bandeja muestra los filtros de **toda** la spec en todas las páginas (`mira.ts:126`, `resolveTrayFilters` sobre `spec.filters`), y un filtro que la página no usa es inofensivo y vuelve a actuar al volver a su vista (`piece-util.ts:20-23`). Fijado y bandeja se comportan igual, por construcción. Si se quiere esconder el filtro donde no actúa, es un cambio de la bandeja y del fijado juntos, fuera de este diseño |
| Vista alcanzada por drill | Los enlaces del fijado son los de `fltHref` con el `fltNav` de #458: conservan las claves del drill y el `from`. La limitación conocida #464 es de los **controles** de alcance, no de los filtros, y no la toca este diseño |
| El serving corre **sin store de gobierno** | Hoy `piManagementRole` devuelve `owner` para todos cuando no hay store («sin store → no se gatea», `server/serve-rls.ts`). El alfiler **no** se pinta con ese rol: se pinta solo si hay store y el rol de dueño salió de él. Sin store no hay dónde guardar, y un alfiler a la vista de todos sería una afordancia que falla (§7, prueba l) |
| El store de gobierno no responde | El PI se sirve sin fijados (todo sigue en la bandeja) y se registra `mira-pin-store-error`. Nunca se cae el render por esto |
| Papel (`print`) | **Idéntico con o sin fijados**: el fijado se imprime solo si está activo, dentro del resumen «Filtros — …» que ya existe. Fijar es una comodidad de pantalla, no cambia el estado del documento ni el PDF |

### 2.7 ¿Y en móvil?

La barra ya hace `flex-wrap`: en un ancho de teléfono, sellos y fijados pasan a una segunda fila, nunca a scroll horizontal. Con el tope de dos fijados y hasta dos sellos, la barra mide como máximo **dos filas** a 375 px. Para no comerse la pantalla, la barra deja de ser `sticky` bajo 640 px cuando pasa de una fila: vuelve a estar a mano al subir. El popover del fijado, en ese ancho, ocupa el ancho de la pantalla menos el margen. La bandeja en móvil no cambia: sigue con todos los filtros.

Esto se mide (§7, prueba g); el «máximo dos filas» es **inferido** de rótulos de largo habitual y queda **asumido** para rótulos más largos hasta medirlo.

---

## 3 · La convención: el texto nuevo

La sede canónica del catálogo de convenciones en el Producto es `rubric/convenciones.md` (decisión D5 del 2026-08-08, declarada en su cabecera), con su entrada CV-01 «Los controles viven en la bandeja; la cara muestra estado». Esa entrada se reescribe en el PR de la construcción (P6), junto con la línea de `docs/superficie-de-estado.md` §1 y la fila `CAP-57` de `docs/capacidades.md`.

Una instancia que mantenga su propia guía para especificadores o su propio catálogo de convenciones los alinea **cuando corra la versión que lo construye y el render esté verificado**, no al cortar la versión: no se escribe una convención contra una capacidad que todavía no se ve. Publicar esos textos es acto de la instancia; lo del Producto es entregarlos escritos, y van en el aviso de la versión.

### 3.1 Texto para la guía del especificador — la forma de la plataforma

> **La forma de la plataforma no se especifica — y la spec no la niega**
>
> Dónde viven los controles, cómo se ve un gráfico, la posición de la leyenda, los colores, el gesto de una interacción: eso lo decide la plataforma, una vez y para todos los PIs por igual, y cada decisión tiene su razón de diseño.
>
> Para la spec, la regla práctica es una sola: sobre la forma de la plataforma, la spec calla. El QUÉ (datos, vistas, filtros, criterios de aceptación) es tuyo; el CÓMO se ve es de la plataforma, y escribirlo en la spec no lo cambia — solo agrega texto que puede envejecer mal:
>
> - **Describir lo que la plataforma ya hace** («fondo blanco», «cada barra con su valor», «el período que se está mirando se ve arriba») no bloquea nada —se satisface por convención— pero es redundante: mejor omitirlo.
> - **Pedir que un filtro esté arriba no se escribe en la spec, porque no lo decide la spec: lo decide el dueño del PI.** Todos los filtros viven en la bandeja lateral, y el dueño puede fijar hasta dos en la barra superior desde la misma bandeja, sin cambiar la spec. Si tu PI necesita un filtro a la vista, pídeselo a su dueño (o fíjalo, si el dueño eres tú). El período, la semana o la versión que eligen *qué documento* se mira no son filtros: se eligen y se ven siempre en la barra superior, sin pedirlo.
> - **Pedir otra forma** («los filtros dentro del gráfico», «el selector al lado de la tabla») no prospera: la forma no es materia del contrato, y la respuesta será la explicación de la convención, no el cambio.
> - **Negar o excluir** («los filtros laterales no forman parte de esta especificación») es lo único peligroso: una frase así puede quedar contradiciendo lo que otra sección de tu propia spec exige, y entonces quien construye no puede decidir — eso sí es brecha y detiene la aprobación. Si la revisión te pide eliminar una línea de esa especie, es por esto.
>
> Si crees que una convención debería ser otra, el canal es el equipo de proyecto (es un cambio para todos los PIs, no una cláusula de tu spec): plantéalo y se conversa a nivel de plataforma.

### 3.2 CV-01 — entrada de reemplazo

> ### CV-01 · Los controles viven en la bandeja; el dueño fija arriba los que más se usan; la cara muestra estado
>
> - **Clase:** F — convención de forma. **Estado: vigente**, con la capacidad de fijado publicada en Vergis `<X.Y.Z>` (`CAP-230`).
> - **Qué establece:** la **bandeja** (el panel lateral) es la casa de todos los controles: filtros, búsqueda, agrupar-por, descarga, vistas guardadas y configuración. Cada filtro está siempre ahí, en todos los PI. El **dueño del PI** puede **fijar hasta dos filtros** en la barra superior, desde la propia bandeja: ahí se ven con su valor actual («Zona: Todas») y se operan, y siguen en la bandeja, porque son el mismo filtro. El fijado es del PI —todos sus lectores ven la misma barra— y no se declara en la spec. Los **selectores de alcance** (período, semana, versión) no son filtros: viven siempre en la barra, como sello (CV-02). Lo que se ve arriba es **estado**: los sellos, los filtros fijados con su valor y los **chips** de los filtros activos no fijados. En una línea: *bandeja = toda la maquinaria · barra = alcance + hasta dos filtros fijados por el dueño · cara = estado · print = estado como texto*.
> - **Por qué existe:** ① **Print-first:** el PI es un documento imprimible; la maquinaria no se imprime, el estado sí (CV-08). Un filtro fijado se imprime igual que uno no fijado: como estado, si está activo. ② **El estado se ve de un golpe:** los sellos, los fijados y los chips declaran qué se está mirando sin abrir nada. ③ **Operación pareja:** la bandeja es el lugar donde está todo en todos los PI; el fijado es un atajo, nunca el único lugar. ④ **El filtro que se usa cada vez no debería costar un clic:** replegar es para lo que se usa poco, y quien sabe qué se usa en cada PI es su dueño.
> - **Cómo suena:** «incorporar en la cabecera del gráfico filtros de…» · «en el encabezado del dashboard debe permitir seleccionar…» · «los filtros deben ir en la parte superior» · «poner el selector arriba de la tabla».
> - **Qué NO es brecha:** que un filtro no esté fijado. Fijarlo es decisión del dueño del PI, no de la spec ni de la construcción; la respuesta es indicar quién es el dueño y cómo se fija.
> - **Zona gris / qué SÍ es defecto:** que la bandeja no abra o el filtro no re-ancle lo declarado (precedente: PR #83); que un fijado no muestre el valor vigente o muestre uno distinto del de la bandeja; que el dueño no vea el alfiler en su bandeja. Todo eso es defecto del Producto.
> - **Frase canónica:** «Todos los filtros del PI están en la bandeja lateral, igual en todos los PI. El dueño de cada PI puede fijar arriba, en la barra superior, hasta dos de los que más se usan: ahí se ven con su valor y se cambian sin abrir la bandeja. El período (o la semana) no es un filtro: se elige y se ve siempre en la barra. Si quieres un filtro fijado en este PI, pídeselo a su dueño.»
> - **Respaldo externo:** la forma resultante —un panel con todos los filtros y unos pocos, elegidos por el autor, a la vista— es la que documenta el fabricante: Microsoft, «Overview of slicers in Power BI»: «Slicers make commonly used filters visible and accessible, showing the current filter state at a glance», frente al Filters pane «Hidden until opened» para el filtrado complejo; Google Looker: «The Filters location option allows you to place the filter bar at the top or the right of the dashboard». **Contra-evidencia:** no se buscó de nuevo para este texto; la conocida iba **contra la exclusividad de la bandeja**, que esta entrada ya no sostiene.
> - **Fuente:** `docs/superficie-de-estado.md` §1 y §3·ter · `work/021` (este diseño) · #114.

Al reescribirla en `rubric/convenciones.md` se conservan los casos que la entrada ya registra.

---

## 4 · El dato visible: ya está, y se deja fijado

**Lo que suele pedir una spec** —ver arriba qué período se mira, y qué filtros están actuando— **ya lo cumple la plataforma** (§1): el alcance como sello siempre visible y `sticky` (0.8.0), los filtros activos como chips (#114). Por la misma razón, la respuesta a un especificador que lo pida no debe decir que «falta agregar» que el período se vea: ya está arriba.

Lo que este diseño **sí** agrega, porque un requisito que existe solo como comportamiento puede perderse sin que nadie lo note: una prueba de regresión con el nombre del requisito (§7, prueba a), que falla si un PI con `controls:` deja de pintar en la barra el valor vigente de cada control, o si un filtro activo no fijado deja de tener chip o línea de papel.

---

## 5 · ¿Qué les pasa a los PI publicados?

**Al publicarse la versión, nada.** Sin fijados, el render **de quien no es dueño** tiene que ser **idéntico byte a byte** al de 0.50.0 (§7, prueba f; es un **requisito de la construcción, no una medición**: obliga, entre otras cosas, a que el CSS del fijado solo viaje cuando hay fijados). El dueño sí ve un cambio desde el primer día: el alfiler en los títulos de su bandeja (§2.4). Ninguna spec cambia, no hay env nuevo, y la única migración es una tabla nueva que se crea sola en el store de gobierno.

**Cambia un PI cuando su dueño fija algo**, y solo ese. Los candidatos naturales son los filtros de servidor que un PI usa en cada consulta (una dimensión organizacional, una geografía con su cascada, un umbral); cuáles fijar en cada PI es decisión de su dueño, no de este diseño.

**Lo que los dueños dejan de poder ver:** nada. El fijado agrega una vista del filtro y no quita ninguna; el aviso que se apaga es solo el chip del filtro fijado, porque su estado pasa a verse en la barra.

**El orden importa al revés de lo habitual:** el fijado vive en el gobierno, no en la spec, así que no hay spec que publicar después de la imagen. Con una imagen anterior, la tabla nueva simplemente no se lee.

---

## 6 · Las piezas

| # | Pieza | Toca | Qué se mide (antes de escribirla) |
|---|---|---|---|
| P1 | Tabla `pi_pinned_filter` y los métodos de `PiGovStore` (get, set con validación de tope y de existencia, list) | `packages/capabilities/src/governance-store.ts` | Prueba h e i |
| P2 | Mapa vivo de fijados en el serving (patrón #207) y su paso al render: solo los `flt:` que la spec vigente declara, en el orden de `position`; huérfanos al log | `server/serve-rls.ts`, `server/report.ts` | Prueba j |
| P3 | El fijado en la barra: widget, sin chip para el fijado, papel invariante | `packages/capabilities/src/render-html-piece.ts` (`renderContextStrip`, `renderFilterChips`), CSS de la barra | Pruebas b, c, d, e, f, k |
| P4 | El alfiler del dueño en la bandeja y la ruta `POST /<slug>/config/fijados`; la sección en `/<slug>/config` con los huérfanos; el evento `pi-config-pin` | `render-html-piece.ts` (`renderTrayFilters`), `server/pi-config.ts` | Pruebas h, i, j, l |
| P5 | La barra en móvil (sin `sticky` bajo 640 px cuando pasa de una fila; popover a lo ancho) | CSS de la barra | Prueba g |
| P6 | Documentación: `rubric/convenciones.md` (la entrada CV-01, con el contenido de §3.2 en el formato de ese archivo, conservando sus casos), `docs/superficie-de-estado.md` §1 (la línea «bandeja = maquinaria», que pasa a nombrar el fijado) y §3·ter «El filtro fijado», `docs/catalogo-elementos.md`, `docs/capacidades.md` (`CAP-230`), CHANGELOG con el aviso y los textos de §3 | `docs/`, `rubric/`, `CHANGELOG.md` | Revisión |
| P7 | **Fase 2** (fuera de esta entrega, con su issue): fijar facetas client-side (`faceta:`, `col:`) con un selector que actúa sobre la casilla de la bandeja | `interactive-script.ts`, `table-runtime.ts` | Su propio arnés en navegador |

Se construye en ese orden: P1–P2 sin pantalla, P3 con los goldens, P4 con el formulario, P5 al final porque mide sobre lo anterior. Un solo PR por la entrega (P1–P6) y un issue para P7.

---

## 7 · La prueba de aceptación

Todo con arnés propio, local, sin VM, sobre tres specs de prueba del repo que cubren las formas que importan:

- **A · un PI con un período:** un control de alcance `single` (default `max`) y dos filtros de servidor `multi`, uno con `display`.
- **B · un PI con dos selectores y cascada:** dos controles de alcance (uno `single`, uno `multi`) y dos filtros de servidor `multi`, el segundo con `depends_on` sobre el primero.
- **C · un PI semanal:** un control de alcance semanal `single` y un filtro de umbral `multi`.

Se validan con el validador del Producto y se renderizan con datasets de prueba que tienen la forma de sus catálogos.

| | Prueba | Pasa si | Control negativo |
|---|---|---|---|
| a | **El dato visible** (§4), en A, B y C, sin fijados | La barra lleva el valor vigente de cada control, y cada filtro activo tiene chip y línea de papel | Quitar `renderContextStrip` del cuerpo hace fallar la prueba |
| b | **Fijado visible**: B con el primer filtro de la cascada fijado y sin selección | La barra muestra su rótulo y «Todas», después de los sellos | El mismo render sin el fijado no lo contiene |
| c | **Mismo filtro, mismo estado**: A con el filtro con `display` fijado | El conjunto de `href` de las opciones del fijado es **igual** al de su sección en la bandeja, con y sin selección | Un render con un `fltHref` alterado solo en el fijado hace fallar la igualdad |
| d | **Sin chip doble**: C con el filtro de umbral fijado y activo | No hay chip de ese filtro en `.vfltbar`; sí lo hay si se desfija | — |
| e | **Papel invariante**: A, B y C, con y sin fijados, con y sin selección | El HTML de `print` es idéntico (sha256) con y sin fijados | — |
| f | **Nada cambia sin fijados** para quien no es dueño: A, B y C, renderizados con rol de visor y de colaborador | El HTML de pantalla es idéntico al de `main` (golden sha256 calculado con `main` antes del cambio) | — |
| g | **Móvil**: A, B y C con dos fijados, Chromium headless a 375×812 y 1280×800 | Sin scroll horizontal (`scrollWidth ≤ clientWidth`); la barra mide ≤ 2 filas a 375 y 1 fila a 1280; el popover queda dentro de la pantalla | Con `flex-wrap:nowrap` forzado la prueba falla |
| h | **Permisos**: `POST /<slug-de-B>/config/fijados` | Dueño: 303 y guarda; colaborador y visor: 403 y no guarda; sin CSRF: rechazo; cada acto deja `pi-config-pin` | — |
| i | **Tope**: tercer fijado | Rechazo con mensaje y la lista queda como estaba | — |
| j | **Huérfano**: un filtro de A fijado y una spec de A sin ese filtro | El render no lo pinta y registra `mira-pin-missing`; `/config` lo lista; con la spec de vuelta, reaparece | — |
| k | **Drill**: A, vista de detalle alcanzada por drill, con un filtro fijado | Elegir en el fijado conserva las claves del drill y el `from` (mismo contrato que `tests/drill-filtro-bandeja.test.ts` de #458) | El mismo enlace armado sin `fltNav` hace caer la vista en la pieza-guía |
| l | **El alfiler es solo del dueño**: B sin fijados, renderizado como dueño, colaborador y visor, y con el serving sin store de gobierno | El formulario del alfiler está en la bandeja del dueño y en ninguna de las otras tres | Un render que recibe el rol `owner` sin store de gobierno (lo que hoy devuelve `piManagementRole`) y pinta el alfiler hace fallar la prueba |

**Lo que el arnés no puede contestar**, y no bloquea el cierre: si a los lectores de un PI el fijado les resuelve lo que pidieron. Eso lo dicen ellos cuando su dueño fije algo en su instancia.

---

## 8 · La reversa

- **De un fijado:** el dueño lo quita desde la bandeja o desde `/config`. Efecto inmediato, sin despliegue.
- **De la capacidad:** el operador vuelve a la imagen anterior. La tabla `pi_pinned_filter` queda en el store y la versión anterior no la lee: el PI se ve como en 0.50.0. No hace falta migración de bajada. **Criterio de éxito:** el HTML de los PI vuelve al golden de la prueba f. **Criterio de fallo:** cualquier diferencia en la barra o en los chips.
- **De la convención:** `rubric/convenciones.md` vuelve a la entrada CV-01 anterior, que se conserva en su historia.

### ¿Cómo cumple los criterios de arquitectura? (wingcoding, Regla 4)

| Criterio | Cómo |
|---|---|
| CA-1 · Capacidad elástica | Los fijados viven en el store de gobierno, el mismo que hoy guarda grants, visibilidad y nombre visible (`VERGIS_GOVERNANCE_DB`). Ese store es un archivo del nodo: **es una deuda de CA-1 que ya existe** y que este diseño no agrava ni resuelve. El día que el gobierno se mude a un almacén compartido, la tabla se muda con él |
| CA-2 · Componentes independientes | No es un componente nuevo. Su modo degradado está declarado: sin store, el PI se sirve sin fijados y todo sigue en la bandeja (§2.6) |
| CA-3 · Nada falla en silencio | Tope, referencia inexistente y permiso dan error con mensaje; el huérfano se registra y se muestra en `/config`; el store caído se registra |
| CA-4 · Redundancia | No aplica: no hay componente nuevo que certificar |

---

## 9 · Lo que decide el dueño del Producto, con mi recomendación

| | Decisión | Opciones | Recomiendo | Por qué |
|---|---|---|---|---|
| D1 | ¿Dónde se declara el fijado? | (a) gobierno del PI, por el dueño, desde la bandeja · (b) la spec (`pin: true`) · (c) los dos, con la spec como default | **(a)** | Es lo pedido («en la misma bandeja por el dueño»), deja intacto que la forma no se escribe en la spec y se cambia sin un ciclo de spec. (c) crea dos fuentes y la pregunta «¿cuál manda?» |
| D2 | ¿Cuántos se pueden fijar? | 1 · **2** · sin tope | **2**, como tope de plataforma | La barra es del alcance; dos caben en una línea a 1280 px y en dos filas en móvil. Sin tope, la barra se convierte en la bandeja |
| D3 | ¿Quién fija? | solo el dueño · dueño y colaboradores | **Solo el dueño** (más el admin) | Cambia lo que ven todos los lectores del PI, como el nombre visible y la visibilidad, que son del dueño |
| D4 | ¿Qué entra en la primera entrega? | solo filtros de servidor (`filters:`) · también las facetas client-side y las columnas | **Solo `filters:`**, y la fase 2 con su issue | Sincroniza gratis por la URL y se mide sin navegador; el modelo ya nombra a los otros dos |
| D5 | ¿Cuándo alinea una instancia su propia guía? | al cortar la versión · cuando la instancia la corra y el render esté verificado | **Lo segundo** | No se escribe una convención contra una capacidad que todavía no se ve. La entrada del Producto (`rubric/convenciones.md`) sí sale con la construcción (P6) |

**Mi lectura no pedida.** El fijado es la salida correcta a la revisión de CV-01, y por una razón que va más allá de un caso: convierte una disputa de forma («¿arriba o en la bandeja?») en una decisión de **contenido** de quien conoce el uso del PI. El especificador deja de pelear con la plataforma y le habla al dueño. Eso cierra el ciclo de choques sin conceder el parche por PI: la plataforma ofrece **una** forma, igual para todos, y lo único que varía por PI es qué filtro ocupa los dos lugares.

---

• *Simón Alero (Opus 5.5) · 2026-11-16 · Generado con [Wingworking](https://wingworking.org)*
