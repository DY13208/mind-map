// Group only matches that survived the room ACL. A room grant alone does not
// grant access to the names of its containing folders.
function groupKey(row) {
  return JSON.stringify([row.team_id || null, row.folder_id || null])
}

async function relatedTree(store, groups, opts) {
  const { userId, bypass, corpId, relatedFolder } = opts
  const visible = new Map()
  const teams = new Map()
  const used = new Map()
  const keys = new Set()
  let total = 0
  const teamIds = [...new Set(groups.map(g => g.team_id).filter(Boolean))]
  if (teamIds.length && corpId && store.kind === 'pg') {
    const result = await store.query(
      `select t.id, t.name from teams t
       where t.id = any($1::text[]) and t.corp_id = $2 and t.deleted_at is null
         and ($3 or exists (select 1 from team_members m where m.team_id = t.id
              and m.corp_id = t.corp_id and m.user_id = $4))`,
      [teamIds, corpId, bypass, userId]
    )
    for (const t of result.rows) {
      teams.set(t.id, { id: 'related-t-' + Buffer.from(t.id).toString('base64url'), name: t.name, parentId: 'related' })
    }
  }
  if (groups.some(g => g.folder_id && !g.team_id)) {
    for (const f of await store.listFolders({ userId, bypass })) visible.set(f.id, f)
  }
  if (teams.size) {
    const result = await store.query(
      'select id, parent_id, team_id, name from folders where team_id = any($1::text[]) and deleted_at is null',
      [[...teams.keys()]]
    )
    for (const f of result.rows) visible.set(f.id, f)
  }

  for (const group of groups) {
    const path = []
    const seen = new Set()
    let f = visible.get(group.folder_id)
    while (f && !seen.has(f.id) && (f.team_id || null) === (group.team_id || null)) {
      seen.add(f.id)
      path.push({ id: 'related-f-' + f.id, name: f.name })
      f = visible.get(f.parent_id)
    }
    if (teams.has(group.team_id)) path.push(teams.get(group.team_id))
    let parentId = 'related'
    for (const entry of path.reverse()) {
      if (!used.has(entry.id)) {
        used.set(entry.id, { ...entry, parentId, itemCount: 0, virtual: true, canManage: false })
      }
      used.get(entry.id).itemCount += Number(group.total)
      parentId = entry.id
    }
    if (parentId === relatedFolder) {
      keys.add(groupKey(group))
      total += Number(group.total)
    }
  }
  const relatedFolders = [...used.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  return { keys, total, relatedFolders }
}

module.exports = { groupKey, relatedTree }
