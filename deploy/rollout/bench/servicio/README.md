# Banco de las identidades de servicio (CAP-231)

> **Qué es.** La cadena del borde de referencia levantada en local, **sin Docker, sin VM y sin gasto**, con los binarios reales de Caddy 2.10.2 y oauth2-proxy 7.12.0 (descargados y verificados contra su sha256), un emisor OIDC falso y el router de producción de Vergis con el gate A10 activo. Mide el diseño `work/022-acceso-de-agentes` §6.4 **por el borde**, no contra el nodo.

```
cliente → Caddy :47180 (el bloque «>>> servicio» de deploy/Caddyfile.reference, TAL CUAL)
            ├─ Bearer vgs_… → Caddy :47182 (conmutador) → nodo :47184
            └─ el resto      → oauth2-proxy :47181 (emisor OIDC falso :47185) → Caddy :47182 → nodo
```

## ¿Cómo se corre?

```sh
node deploy/rollout/bench/servicio/banco.mjs                          # los casos: sale 0 si todos dan lo esperado
node deploy/rollout/bench/servicio/banco.mjs --control sin-borrado    # CONTROL: el bloque sin los `request_header -…`
node deploy/rollout/bench/servicio/banco.mjs --control sin-desvio     # CONTROL: el ingress sin `@servicio`
node deploy/rollout/bench/servicio/banco.mjs --control sin-confianza  # CONTROL: el conmutador sin `trusted_proxies`
```

Un **control** sale 0 si el banco **ve** el defecto que se le inyectó (los casos que lo delatan se ponen rojos), y 1 si no lo ve. Los datos de cada corrida quedan en `deploy/rollout/bench/.run/servicio/` (gitignored): el Caddyfile generado, `nodo.jsonl` (cada request que el nodo recibió, con los **nombres** de sus cabeceras de identidad), el registro de accesos y `veredicto.json`.

## ¿Qué mide?

| Caso | Qué | Esperado |
|---|---|---|
| C8 | El Caddy **vivo** (admin API, no el archivo) tiene el matcher | `header_regexp ^Bearer\s+vgs_` en `/config/` |
| C1 | Sin token ni cookie | 302 al `authorize` del IdP; el nodo no ve la request |
| P1 | Token válido, PI en alcance | 200 como `servicio:…`, y la fila en el registro |
| P2 | Token válido, PI fuera de alcance | 403 |
| P3 | Token válido de lectura, `POST` | 403 |
| C2 | `Bearer vgs_basura` + `X-Forwarded-Email` de un admin | 401, y el nodo **no vio** la cabecera |
| C3 | Token válido + cabeceras de admin | 200 como el servicio; `/admin` 403 |
| C4 | Token revocado | 401 en la request siguiente (se anota la latencia) |
| C9 | `Bearer vgs_basura` a `/healthz` | 401 |
| C11 | `Bearer` + dos espacios / tabulador + `vgs_…` | el borde la desvía y el nodo da 401 |
| C12 | Dos `Authorization` (`Basic` + `Bearer vgs_…`, los dos órdenes, token válido o no) a `/healthz`, un PI y `/` | el borde la desvía y el nodo da 401 |
| C13 | Token válido + `X-Forwarded-Area` / `X-Forwarded-Groups` del cliente | 200, y el nodo **no vio** esas cabeceras |
| IP | Cliente en `127.0.0.2` que manda `X-Forwarded-For: 6.6.6.6` | el registro anota `127.0.0.2` |
| W1 | Credencial de renovación (`vgs_<inst>_r<id>_…`) a `POST /servicio/renovar` | el borde la desvía; 200 con token nuevo |
| W2 | Token de escritura: `POST /cargar/servicio` y otras rutas | 200 en la del canal; 403 en un PI, `/admin`, `/cargar` y `/healthz` |
| W3 | La credencial ya usada, otra vez | 401, y el token renovado deja de valer |

Lo que el banco del **nodo** mide con más detalle (todas las superficies, C5, C7, C10, el gate A10 con y sin secreto, la capacidad apagada) vive en `tests/servicio-banco.test.ts`, que corre en `npm test`.

## ¿Qué no mide?

El borde real de una instancia: su TLS, su IdP y su red. Eso lo corrobora la adopción en la instancia, que no reemplaza a este banco.
