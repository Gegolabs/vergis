/**
 * MARCA DE LA INSTANCIA (`VERGIS_BRAND`, CAP-238) — las dos marcas de la barra superior: la de la
 * plataforma (a la izquierda; lleva al catálogo) y la de la organización (a la derecha por omisión, o a
 * la izquierda de la de la plataforma si se declara `lado: izquierda`; lleva a donde la instancia
 * declare, o a ninguna parte).
 *
 * ```yaml
 * plataforma:
 *   logo: plataforma.svg   # relativo a la carpeta de este archivo (o absoluto)
 *   nombre: Mi plataforma
 * organizacion:
 *   logo: organizacion.svg
 *   nombre: Mi organización
 *   url:                   # vacío ⇒ el logo se muestra sin enlace
 *   lado: derecha          # izquierda | derecha (omitido ⇒ derecha, la barra de siempre)
 * ```
 *
 * Semántica de fallas (contrato de #117): un archivo declarado sin ninguna de las dos claves raíz es un
 * error (lo rompió un merge o un truncado); una marca sin `nombre`, o un `url` que no es `http(s)://` ni
 * una ruta absoluta del nodo, también; y un `lado` fuera de `izquierda | derecha`, o declarado en la
 * plataforma (que no se mueve), también — una marca es poca cosa y escribirla mal no tiene arreglo
 * razonable. Un LOGO que no se puede leer, en cambio, no tumba nada: la marca cae a su nombre en texto y
 * queda el aviso (el arranque y la recarga lo imprimen).
 *
 * Recargable en caliente: entra en `RELOADABLE_SLICES`, así que declarar después la URL de la
 * organización no exige recrear el proceso ni tocar el Producto.
 */
import { readFileSync } from 'node:fs'
import { dirname, extname, isAbsolute, resolve } from 'node:path'
import { BRAND_SIDES, type BrandMark, type BrandSide, type InstanceBrand } from '@vergis/capabilities'

export interface BrandDecl {
  nombre: string
  logo?: string
  url?: string
  /** Solo la organización: extremo de la barra. Omitido ⇒ `derecha`. */
  lado?: BrandSide
}

export interface BrandConfig {
  plataforma?: BrandDecl
  organizacion?: BrandDecl
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function parseMark(raw: unknown, clave: 'plataforma' | 'organizacion'): BrandDecl | undefined {
  if (raw == null) return undefined
  if (!isObj(raw)) throw new Error(`'${clave}' debe ser un mapa (nombre, logo, url).`)
  const nombre = typeof raw['nombre'] === 'string' ? raw['nombre'].trim() : ''
  if (!nombre) throw new Error(`'${clave}.nombre' es obligatorio: es el texto alternativo del logo y su rótulo sin logo.`)
  const out: BrandDecl = { nombre }
  if (raw['logo'] != null && raw['logo'] !== '') {
    if (typeof raw['logo'] !== 'string') throw new Error(`'${clave}.logo' debe ser una ruta de archivo.`)
    out.logo = raw['logo'].trim()
  }
  if (raw['url'] != null && raw['url'] !== '') {
    if (clave === 'plataforma') throw new Error(`'plataforma.url' no se declara: la marca de la plataforma siempre lleva al catálogo.`)
    const url = typeof raw['url'] === 'string' ? raw['url'].trim() : ''
    if (!/^(https?:\/\/[^\s]+|\/[^\s]*)$/i.test(url))
      throw new Error(`'organizacion.url' debe ser una URL http(s):// o una ruta absoluta del nodo (vacío ⇒ sin enlace).`)
    out.url = url
  }
  if (raw['lado'] != null && raw['lado'] !== '') {
    if (clave === 'plataforma') throw new Error(`'plataforma.lado' no se declara: se mueve la marca de la organización ('organizacion.lado').`)
    const lado = typeof raw['lado'] === 'string' ? raw['lado'].trim() : ''
    if (!(BRAND_SIDES as readonly string[]).includes(lado))
      throw new Error(`'organizacion.lado' debe ser ${BRAND_SIDES.join(' o ')} (omitido ⇒ derecha); llegó ${JSON.stringify(raw['lado'])}.`)
    // `derecha` es la omisión: no se guarda, para que la marca resuelta sea la de siempre, byte a byte.
    if (lado === 'izquierda') out.lado = 'izquierda'
  }
  return out
}

/** Valida `{ plataforma?, organizacion? }` (`VERGIS_BRAND`). Ver la semántica de fallas en la cabecera. */
export function parseBrandConfig(doc: unknown): BrandConfig {
  if (!isObj(doc) || (!('plataforma' in doc) && !('organizacion' in doc)))
    throw new Error("falta la clave raíz: se espera 'plataforma:' y/o 'organizacion:'.")
  const plataforma = parseMark(doc['plataforma'], 'plataforma')
  const organizacion = parseMark(doc['organizacion'], 'organizacion')
  return { ...(plataforma ? { plataforma } : {}), ...(organizacion ? { organizacion } : {}) }
}

const MIME: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }

/** Lee un logo a `data:` URI. El logo viaja dentro de la página: la barra no depende de otra ruta. */
export function logoDataUri(path: string, readFile: (p: string) => Buffer = (p) => readFileSync(p)): string {
  const mime = MIME[extname(path).toLowerCase()]
  if (!mime) throw new Error(`formato de logo no soportado (${extname(path) || 'sin extensión'}): svg, png, jpg o webp.`)
  return `data:${mime};base64,${readFile(path).toString('base64')}`
}

/** Lo que la barra no puede dejar de tener cuando la instancia no declaró `VERGIS_BRAND`. */
export interface BrandFallback {
  /** Nombre de la instancia (hoy, el título del catálogo). */
  nombre: string
  /** El logo del catálogo de siempre (`VERGIS_INDEX_LOGO`), ya como `data:` URI. */
  logo?: string
}

/**
 * La marca EFECTIVA: lo declarado en `VERGIS_BRAND` con sus logos ya leídos (relativos a la carpeta del
 * archivo) y, para lo que no se declaró, el respaldo de siempre (`VERGIS_INDEX_TITLE` /
 * `VERGIS_INDEX_LOGO`). Un logo ilegible cae al nombre y deja su aviso.
 */
export function resolveBrand(
  cfg: BrandConfig | undefined,
  cfgPath: string | null,
  fallback: BrandFallback,
  readFile?: (p: string) => Buffer,
): { brand: InstanceBrand; warnings: string[] } {
  const warnings: string[] = []
  const mark = (d: BrandDecl, clave: string): BrandMark => {
    const m: BrandMark = { nombre: d.nombre }
    if (d.url) m.url = d.url
    if (d.lado) m.lado = d.lado
    if (d.logo) {
      const p = isAbsolute(d.logo) || !cfgPath ? resolve(d.logo) : resolve(dirname(cfgPath), d.logo)
      try {
        m.logo = logoDataUri(p, readFile)
      } catch (e) {
        warnings.push(`${clave}.logo (${p}) no se pudo leer; la marca se muestra con su nombre: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    return m
  }
  const plataforma: BrandMark = cfg?.plataforma
    ? mark(cfg.plataforma, 'plataforma')
    : { nombre: fallback.nombre, ...(fallback.logo ? { logo: fallback.logo } : {}) }
  const brand: InstanceBrand = { plataforma, ...(cfg?.organizacion ? { organizacion: mark(cfg.organizacion, 'organizacion') } : {}) }
  return { brand, warnings }
}
