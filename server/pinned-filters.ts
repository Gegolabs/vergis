/**
 * CAP-230 · Qué fijados lleva el render de un PI y si quien mira ve el alfiler del dueño.
 *
 * Vive fuera de `serve-rls.ts` para poder medirlo: ese módulo no se instancia sin su entorno, y la
 * decisión de quién ve el alfiler es justo la que no puede fallar en silencio.
 *
 * La regla que la funda (work/021 §2.6): **el dueño sale del store de gobierno y de nada más**. Sin
 * store, `piManagementRole` devuelve `owner` para todos («sin store → no se gatea»); si el alfiler
 * creyera ese rol, se pintaría a la vista de todos sin tener dónde guardar — una afordancia que falla.
 */
import { canGovern, type PiRole } from '@vergis/capabilities'

export interface PinsDeps {
  /** ¿Hay store de gobierno Y la consola `/config` que recibe el POST? Sin las dos, no hay alfiler. */
  governed: boolean
  /** Los fijados guardados del PI (`flt:<id>`, en orden), del mapa vivo del serving. */
  refs: string[]
  /** Correo de quien mira (vacío ⇒ anónimo ⇒ sin alfiler). */
  email: string
  /** Rol de gestión del PI para ese correo (incluye el override del admin de plataforma). */
  roleOf: (email: string) => Promise<PiRole | null>
  /** Token CSRF de `/config` para ese correo: el mismo que firma los formularios de la consola. */
  csrfOf: (email: string) => string
  /** Destino del formulario: `/<slug>/config/fijados`. */
  action: string
}

export interface PinsParam {
  refs: string[]
  owner?: { action: string; csrf: string }
}

/** `undefined` cuando no hay fijados ni alfiler: el render recibe exactamente los params de siempre. */
export async function resolvePins(d: PinsDeps): Promise<PinsParam | undefined> {
  let owner: PinsParam['owner']
  const email = d.email.trim().toLowerCase()
  if (d.governed && email) {
    const role = await d.roleOf(email).catch(() => null)
    if (canGovern(role)) owner = { action: d.action, csrf: d.csrfOf(email) }
  }
  if (d.refs.length === 0 && !owner) return undefined
  return { refs: d.refs, owner }
}
