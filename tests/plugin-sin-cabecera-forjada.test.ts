/**
 * G1 (diseño `work/022-acceso-de-agentes` §6.3): ningún archivo del plugin `vergis` contiene la cabecera
 * de identidad del proxy. Las sondas del plugin entran con una identidad de servicio (CAP-230); un
 * archivo que vuelva a nombrar la cabecera es una sonda que vuelve a firmar como otro, o la
 * documentación que se lo enseña a alguien.
 *
 * El barrido es insensible a mayúsculas y recorre TODO `plugins/vergis/**`: código, esquema, skills,
 * changelog. El control negativo demuestra que el mismo barrido se pone rojo con un archivo que la trae.
 */
import { describe, it, expect } from 'vitest'
import { cpSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { PLUGIN, tmp } from './plugin-helpers'

// Se arma por partes para que ESTE archivo no sea, él mismo, una aparición en el barrido de otro repo.
const PATRON = new RegExp(['x', 'forwarded', ''].join('-'), 'i')

function barrer(raiz: string): string[] {
  const hallados: string[] = []
  const recorrer = (dir: string): void => {
    for (const nombre of readdirSync(dir)) {
      const p = join(dir, nombre)
      if (statSync(p).isDirectory()) recorrer(p)
      else if (PATRON.test(readFileSync(p, 'utf8'))) hallados.push(relative(raiz, p))
    }
  }
  recorrer(raiz)
  return hallados
}

describe('G1 · el plugin no forja la cabecera de identidad del proxy', () => {
  it('cero apariciones en plugins/vergis/**', () => {
    expect(barrer(PLUGIN)).toEqual([])
  })
  it('control negativo: una copia del plugin con un archivo que la trae se pone roja', () => {
    const copia = tmp('vergis-g1-')
    cpSync(PLUGIN, copia, { recursive: true })
    writeFileSync(join(copia, 'lib', 'sonda-vieja.mjs'), `const H = { '${['X', 'Forwarded', 'Email'].join('-')}': 'alguien@ejemplo.test' }\n`)
    expect(barrer(copia)).toEqual(['lib/sonda-vieja.mjs'])
  })
})
