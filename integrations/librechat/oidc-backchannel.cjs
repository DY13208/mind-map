// Keep public OIDC issuer/callback URLs on the browser's configured deployment.
// Discovery, token exchange and JWKS use the private Docker route to that same
// provider. No TLS validation is disabled; unrelated HTTPS uses the original agent.
function createBackchannelDispatcher({ issuer, internalBase, original, internal }) {
  const publicUrl = new URL(issuer)
  const privateUrl = new URL(internalBase)
  if (privateUrl.origin !== 'http://librechat-sso:3090') throw new Error('OIDC backchannel must target the bundled private provider')
  const prefix = publicUrl.pathname.replace(/\/$/, '')
  return {
    dispatch(options, handler) {
      const path = new URL(options.path, publicUrl.origin).pathname
      if (new URL(String(options.origin)).origin !== publicUrl.origin || !(path === prefix || path.startsWith(prefix + '/'))) {
        return original.dispatch(options, handler)
      }
      const headers = []
      const incoming = Array.isArray(options.headers) ? options.headers : Object.entries(options.headers || {}).flat()
      for (let i = 0; i < incoming.length; i += 2) {
        if (!['host', 'x-forwarded-host', 'x-forwarded-proto'].includes(String(incoming[i]).toLowerCase())) headers.push(incoming[i], incoming[i + 1])
      }
      headers.push('host', publicUrl.host, 'x-forwarded-host', publicUrl.host, 'x-forwarded-proto', publicUrl.protocol.slice(0, -1))
      return internal.dispatch({ ...options, origin: privateUrl.origin, headers }, handler)
    },
    close: (...args) => original.close(...args),
    destroy: (...args) => original.destroy(...args)
  }
}
if (process.env.LIBRECHAT_OIDC_INTERNAL_BASE) {
  const { Agent, getGlobalDispatcher, setGlobalDispatcher } = require('undici')
  setGlobalDispatcher(createBackchannelDispatcher({
    issuer: process.env.OPENID_ISSUER, internalBase: process.env.LIBRECHAT_OIDC_INTERNAL_BASE,
    original: getGlobalDispatcher(), internal: new Agent()
  }))
  // passport-jwt uses jwks-rsa (Node HTTP), not the undici dispatcher above.
  // Only the bundled issuer's JWKS use this same private Docker backchannel.
  const jwksRsa = require('jwks-rsa')
  const passportJwtSecret = jwksRsa.passportJwtSecret
  jwksRsa.passportJwtSecret = function (options) {
    const jwksUrl = new URL(options.jwksUri)
    const issuer = new URL(process.env.OPENID_ISSUER)
    const prefix = issuer.pathname.replace(/\/$/, '')
    if (jwksUrl.origin === issuer.origin && jwksUrl.pathname === prefix + '/jwks') {
      options = { ...options, jwksUri: new URL(jwksUrl.pathname + jwksUrl.search, process.env.LIBRECHAT_OIDC_INTERNAL_BASE).href }
    }
    return passportJwtSecret.call(this, options)
  }
}
module.exports = { createBackchannelDispatcher }
