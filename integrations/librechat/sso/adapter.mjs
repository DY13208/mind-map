// Persistence adapter for oidc-provider; protocol handling remains in the library.
export function mongoAdapter(db) {
  const records = db.collection('mind_map_oidc')
  return class MongoAdapter {
    constructor(name) { this.name = name }
    async upsert(id, payload, expiresIn) {
      await records.updateOne({ _id: this.name + ':' + id }, { $set: {
        type: this.name, payload, expiresAt: new Date(Date.now() + expiresIn * 1000)
      } }, { upsert: true })
    }
    async lookup(query) {
      const record = await records.findOne({ ...query, expiresAt: { $gt: new Date() } })
      return record?.payload
    }
    find(id) { return this.lookup({ _id: this.name + ':' + id }) }
    findByUid(uid) { return this.lookup({ type: this.name, 'payload.uid': uid }) }
    findByUserCode(code) { return this.lookup({ type: this.name, 'payload.userCode': code }) }
    async consume(id) {
      await records.updateOne({ _id: this.name + ':' + id }, { $set: { 'payload.consumed': Math.floor(Date.now() / 1000) } })
    }
    async destroy(id) { await records.deleteOne({ _id: this.name + ':' + id }) }
    async revokeByGrantId(grantId) { await records.deleteMany({ 'payload.grantId': grantId }) }
  }
}
