// OLD/NEW are the actual rows locked by PostgreSQL, including concurrent upserts.
// Keep only authorization inputs. Never copy profiles, node data or request bodies.
async function initSchema(db, sqlResolveMemberRole) {
  const role = sqlResolveMemberRole('m.direct_role', 'm.team_role', 'm.folder_role',
    'm.role', 'm.override_role', 'm.acl_v2')
  await db.query(`
    create table if not exists room_acl_audit (
      id bigserial primary key,
      changed_at timestamptz not null default clock_timestamp(),
      room_key text not null,
      user_id text not null,
      actor_id text,
      operation text not null,
      before_acl jsonb,
      after_acl jsonb
    );
    create index if not exists room_acl_audit_member_idx
      on room_acl_audit(room_key, user_id, changed_at desc);

    create or replace function room_acl_snapshot(m room_members)
    returns jsonb language sql immutable strict as $snapshot$
      select jsonb_build_object(
        'effective', case when not m.acl_v2 and
          coalesce(m.direct_role, m.team_role, m.folder_role, '') = ''
          then m.role else ${role} end,
        'role', m.role, 'direct', m.direct_role, 'override', m.override_role,
        'team', m.team_role, 'folder', m.folder_role, 'acl_v2', m.acl_v2,
        'source', m.source, 'team_id', m.source_team_id, 'folder_id', m.source_folder_id)
    $snapshot$;

    create or replace function record_room_acl_change() returns trigger
    language plpgsql as $audit$
    declare
      actor text := nullif(current_setting('mindmap.acl_actor', true), '');
      prev jsonb;
      following_acl jsonb;
    begin
      if tg_op <> 'INSERT' then prev := room_acl_snapshot(old); end if;
      if tg_op <> 'DELETE' then following_acl := room_acl_snapshot(new); end if;
      -- Skip maintenance touching timestamps, retain explicit same-role saves.
      if actor is null and prev is not distinct from following_acl then return null; end if;
      insert into room_acl_audit(room_key, user_id, actor_id, operation, before_acl, after_acl)
      values (coalesce(new.room_key, old.room_key), coalesce(new.user_id, old.user_id),
        actor, tg_op, prev, following_acl);
      return null;
    end
    $audit$;
    create or replace trigger room_members_audit
      after insert or update or delete on room_members
      for each row execute function record_room_acl_change();
  `)
}

// Approvals already hold a transaction client. HTTP membership edits use a pool.
// The local setting expires at transaction end, even when a connection is reused.
async function withActor(db, actor, work) {
  if (typeof db.release !== 'function' && typeof db.connect !== 'function') return work(db)
  // A standalone pg.Client also has connect(), but is already in the caller's transaction.
  const borrowed = typeof db.totalCount !== 'number'
  const client = borrowed ? db : await db.connect()
  try {
    if (!borrowed) await client.query('begin')
    const setActor = "select set_config('mindmap.acl_actor', $1, true)"
    const previous = borrowed && await client.query("select current_setting('mindmap.acl_actor', true) as actor")
    await client.query(setActor, [actor || ''])
    let result
    try {
      result = await work(client)
    } finally {
      if (borrowed) await client.query(setActor, [previous.rows[0].actor || '']).catch(() => {})
    }
    if (!borrowed) await client.query('commit')
    return result
  } catch (err) {
    if (!borrowed) await client.query('rollback').catch(() => {})
    throw err
  } finally {
    if (!borrowed) client.release()
  }
}

module.exports = { initSchema, withActor }
