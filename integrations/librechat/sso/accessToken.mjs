// Resolves a LibreChat OpenID access token to the main-app user id.
// The token itself stays opaque. Callers must already hold that token;
// this does not accept a shared administrator credential.

export async function resolveAccessToken({ findAccessToken, findAccount, token }) {
  const value = String(token || '')
  if (!value || value.length > 8192) return null
  const access = await findAccessToken(value)
  if (!access || access.isExpired === true) return null
  const accountId = access.accountId
  if (typeof accountId !== 'string' || !accountId) return null
  const account = await findAccount(accountId)
  const userId = account && typeof account.userId === 'string' ? account.userId.trim() : ''
  if (!userId || userId.length > 160) return null
  return { userId }
}
