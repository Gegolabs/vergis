// EMISOR OIDC FALSO del banco de identidades de servicio (diseño 022 §6.4).
//
// oauth2-proxy necesita, para ARRANCAR, un emisor con su descubrimiento y sus claves: sin eso no
// levanta y el banco no puede medir C1 (el camino humano sigue yendo al login). Este emisor sirve
// exactamente eso y nada más: el banco nunca completa un login humano —lo que mide es que una persona
// sin cookie va al IdP, y que una máquina con token NO va—, así que `authorize` y `token` responden
// lo mínimo para que una corrida que llegara ahí se vea, no para que funcione.
//
// Uso: node oidc-falso.mjs <puerto>
import { createServer } from 'node:http'
import { generateKeyPairSync } from 'node:crypto'

const puerto = Number(process.argv[2] ?? 47185)
const issuer = `http://127.0.0.1:${puerto}`
const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'banco', use: 'sig', alg: 'RS256' }

createServer((req, res) => {
  const url = (req.url ?? '/').split('?')[0]
  const json = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (url === '/.well-known/openid-configuration') {
    return json(200, {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      userinfo_endpoint: `${issuer}/userinfo`,
      jwks_uri: `${issuer}/jwks`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      scopes_supported: ['openid', 'email', 'profile'],
      claims_supported: ['sub', 'email', 'email_verified', 'preferred_username'],
      code_challenge_methods_supported: ['S256'],
    })
  }
  if (url === '/jwks') return json(200, { keys: [jwk] })
  if (url === '/authorize') {
    res.writeHead(200, { 'content-type': 'text/plain' })
    return res.end('login del emisor falso: el banco no completa logins humanos\n')
  }
  return json(400, { error: 'unsupported' })
}).listen(puerto, '127.0.0.1', () => console.log(`[oidc-falso] ${issuer}`))
