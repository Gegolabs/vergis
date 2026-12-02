/**
 * ¿Qué entradas de GESTIÓN ve una identidad en el menú del avatar? — «Gestión» y «Cargar archivos».
 *
 * Una sola definición para todas las superficies que pintan ese menú (catálogo, barra de cada PI,
 * `/reportes`, `/novedades`, la consola), por la lección de #307: cuando cada marco arma su
 * `avatarMenu(...)` con lo que tiene a mano, una entrada nace en un marco y falta en otro. Antes de #82,
 * tres de esos marcos calculaban «Gestión» y «Cargar archivos» solo para admin, y un gestor de dominio
 * las perdía al salir del catálogo.
 *
 * La autorización es la misma de las puertas (`canMng` de `admin.ts` y el gate de `/cargar`): el menú
 * no abre nada, solo anuncia lo que la puerta ya deja pasar. Vive fuera de `serve-rls.ts` porque ese
 * módulo no es importable desde un test (top-level await).
 */
import { manageableDomains, type DomainDecl } from '@vergis/capabilities'

/** Lo que la decisión necesita del gobierno. Sin gobierno (`null`), nadie gestiona nada. */
export interface GestionGov {
  isAdmin(email: string): Promise<boolean>
  groupsOf(email: string | undefined): Promise<string[]>
}

export interface GestionScope {
  isAdmin: boolean
  /** «Gestión»: admin, o gestor de al menos un dominio (directo o por grupo). */
  hasDomains: boolean
  /** «Cargar archivos»: admin con algún tipo de archivo declarado, o gestor de un dominio que lo tiene. */
  hasCargas: boolean
}

export async function gestionMenuScope(
  gov: GestionGov | null,
  emailLc: string,
  cfg: { domains: DomainDecl[]; stewardGroups: string[]; intakeSlots: { domain?: string }[] },
): Promise<GestionScope> {
  const isAdmin = gov ? await gov.isAdmin(emailLc) : false
  let hasDomains = isAdmin
  let hasCargas = isAdmin && cfg.intakeSlots.length > 0
  if (!hasDomains && gov && cfg.domains.length) {
    const ug = await gov.groupsOf(emailLc)
    // Las dos vías de grupo son unión (#183): el default-steward-group abre todos los dominios; un
    // `group:<id>` en los `stewards:` de un dominio abre ese. Los mismos grupos alimentan a las dos.
    const todos = ug.some((g) => cfg.stewardGroups.includes(g))
    const propios = manageableDomains(cfg.domains, emailLc, false, ug)
    hasDomains = todos || propios.length > 0
    hasCargas = cfg.intakeSlots.some((sl) => todos || propios.some((d) => d.id === (sl.domain ?? '')))
  }
  return { isAdmin, hasDomains, hasCargas }
}
