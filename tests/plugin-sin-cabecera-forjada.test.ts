/**
 * G1 (diseño `work/022-acceso-de-agentes` §6.3): ningún archivo del plugin `vergis` contiene la cabecera
 * de identidad del proxy. Las sondas del plugin entran con una identidad de servicio (CAP-231); un
 * archivo que vuelva a nombrar la cabecera es una sonda que vuelve a firmar como otro, o la
 * documentación que se lo enseña a alguien.
 *
 * El barrido es insensible a mayúsculas, busca solo las cabeceras de identidad (email, user, groups,
 * preferred-username, access-token) y recorre TODO `plugins/vergis/**`: código, esquema, skills,
 * changelog. El control negativo demuestra que el mismo barrido se pone rojo con un archivo que la trae,
 * y que no se pone rojo con una cabecera de transporte (`X-Forwarded-For`).
 */
import { describe, it, expect } from 'vitest'
import { cpSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { PLUGIN, tmp } from './plugin-helpers'

// Se arma por partes para que ESTE archivo no sea, él mismo, una aparición en el barrido de otro repo.
// Solo las cabeceras de IDENTIDAD del proxy: un `X-Forwarded-For` o `-Proto` legítimo no es una firma forjada.
const IDENTIDAD = ['email', 'user', 'groups', 'preferred-username', 'access-token']
const PATRON = new RegExp(`${['x', 'forwarded', ''].join('-')}(${IDENTIDAD.join('|')})\\b`, 'i')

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
  it('una cabecera de transporte (X-Forwarded-For, -Proto) no es una firma forjada', () => {
    const copia = tmp('vergis-g1-')
    cpSync(PLUGIN, copia, { recursive: true })
    writeFileSync(join(copia, 'lib', 'transporte.mjs'), `const H = { '${['X', 'Forwarded', 'For'].join('-')}': '10.0.0.1', '${['X', 'Forwarded', 'Proto'].join('-')}': 'https' }\n`)
    expect(barrer(copia)).toEqual([])
  })
})
