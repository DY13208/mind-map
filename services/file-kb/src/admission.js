'use strict'
const { withTx } = require('./tx')
// Uploaded bytes and durable parse requests survive a full queue or worker restart.
// Only materialize jobs up to the configured admission limits.
async function admitUploads(pool, queue, config) {
  return withTx(pool, async c => {
    await c.query("select pg_advisory_xact_lock(hashtext('kb.upload.admission'))")
    const active = (await c.query("select f.owner_id,count(*)::int n from kb.jobs j join kb.files f on f.id=j.file_id where j.state in('queued','running') group by f.owner_id")).rows
    const owners = new Map(active.map(r => [r.owner_id, r.n]))
    let slots = Math.max(0, (config.maxActiveJobs || 500) - active.reduce((n,r) => n+r.n,0))
    if (!slots) return 0
    const runs = await c.query(`select r.id,r.file_id,r.options,f.owner_id from kb.parse_runs r join kb.files f on f.id=r.file_id
      left join kb.batches b on b.id=(r.options->>'batchId')::uuid
      where r.status='queued' and r.options->>'source'='upload' and f.deleted_at is null
      and (b.id is null or b.control='running')
      and not exists(select 1 from kb.jobs j where j.run_id=r.id)
      and not exists(select 1 from kb.parse_runs newer where newer.file_id=r.file_id and newer.created_at>r.created_at)
      order by r.created_at,r.id limit 500 for update of r skip locked`)
    let n = 0
    for (const r of runs.rows) {
      if (!slots) break
      if ((owners.get(r.owner_id)||0) >= (config.maxQueuedPerUser || 100)) continue
      const id = await queue.enqueue(c,{fileId:r.file_id,runId:r.id,kind:'parse',batchId:r.options.batchId||null})
      if (id) { owners.set(r.owner_id,(owners.get(r.owner_id)||0)+1); slots--; n++ }
    }
    return n
  })
}
module.exports = { admitUploads }
