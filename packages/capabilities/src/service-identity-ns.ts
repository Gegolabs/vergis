/**
 * El ESPACIO DE NOMBRES de las identidades de servicio (diseño 022 §3.1), en un módulo sin
 * dependencias: lo consultan el alta de admin (`admin-roles.ts`), el store de identidades de servicio
 * y el resolver de identidad del server, y ninguno de ellos debe arrastrar a los otros.
 */

export const SERVICE_ID_PREFIX = 'servicio:'

/** Error de validación de una identidad o un token: es entrada del cliente (400), no un fallo interno. */
export class ServiceIdentityError extends Error {}

/** ¿Es un id del espacio de nombres de servicio? (sin validar el resto del formato). */
export const esServicio = (user: string | undefined): boolean => (user ?? '').trim().toLowerCase().startsWith(SERVICE_ID_PREFIX)

/**
 * El invariante «una identidad de servicio jamás es admin de plataforma» (§3.1) en el único lugar que
 * no depende de la forma del id: el alta de admin. Hoy el formato de correo ya rechazaría `servicio:x`,
 * pero esa protección es un accidente de la regex; ésta es la regla dicha.
 */
export function assertNoEsServicio(principal: string, rol: string): void {
  if (esServicio(principal)) {
    throw new ServiceIdentityError(`Una identidad de servicio no puede ser ${rol} ('${principal}'): su alcance se declara en la identidad, no en un rol.`)
  }
}
