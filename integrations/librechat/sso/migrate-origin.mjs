import { MongoClient } from 'mongodb'
const [oldIssuer, newIssuer] = process.argv.slice(2)
for (const value of [oldIssuer, newIssuer]) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/ai-identity' || url.search || url.hash || url.username || url.password) throw new Error('Invalid issuer migration')
}
const mongo = new MongoClient(process.env.MONGO_URI)
await mongo.connect()
try {
  const db = mongo.db()
  // Only migrate identities issued by this bundled bridge. Keep native user IDs
  // and resource ownership unchanged; never match arbitrary accounts by email.
  const subjects = await db.collection('mind_map_oidc_accounts').distinct('_id')
  const result = await db.collection('users').updateMany({
    provider: 'openid', openidIssuer: oldIssuer, openidId: { $in: subjects }
  }, { $set: { openidIssuer: newIssuer } })
  console.log('Updated bridge issuer bindings:', result.modifiedCount)
} finally { await mongo.close() }
