import express from 'express'
import { currentUser } from './identity.mjs'

export async function installModelKeyAudit(app, { db, mainUrl, origin, fetcher = fetch }) {
  const audit = db.collection('wcpd_model_key_audit')
  const router = express.Router()
  router.use(express.json({ limit: '4kb' }))
  router.use(async (req, res, next) => {
    try {
      if (req.headers.origin && req.headers.origin !== origin) return res.status(403).json({ error: '跨站请求已拒绝' })
      req.mainUser = await currentUser(req.headers.cookie, { mainUrl, fetcher })
      if (!req.mainUser) return res.status(401).json({ error: '请先登录 WCPD' })
      if (req.mainUser.superAdmin !== true) return res.status(403).json({ error: '只有超级管理员可以查看或记录模型密钥变更' })
      next()
    } catch {
      res.status(503).json({ error: '暂时无法核对管理员身份' })
    }
  })
  router.get('/audit', async (_req, res) => {
    const last = await audit.findOne({ _id: 'deepseek' })
    res.json(last ? { actor: last.actor, at: last.at, preview: last.preview || '' } : {})
  })
  router.post('/audit', async (req, res) => {
    const preview = typeof req.body?.preview === 'string' ? req.body.preview.slice(0, 24) : ''
    if (preview && !/^[\x21-\x7e…]+$/.test(preview)) return res.status(400).json({ error: '密钥掩码无效' })
    const record = {
      _id: 'deepseek',
      actor: String(req.mainUser.name || req.mainUser.id).slice(0, 80),
      actorId: String(req.mainUser.id),
      at: new Date().toISOString(),
      preview
    }
    await audit.updateOne({ _id: 'deepseek' }, { $set: record }, { upsert: true })
    res.json({ actor: record.actor, at: record.at, preview: record.preview })
  })
  app.use('/ai-workspace/api/wcpd-model-key', router)
}
