async function initFileSystemSchema(db) {
  if (!db || typeof db.query !== 'function') return
  await db.query(`
    create table if not exists folders (
      id uuid primary key,
      parent_id uuid references folders(id) on delete restrict,
      name text not null,
      created_by text not null default '',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      deleted_at timestamptz
    )
  `)
  await db.query(`alter table folders add column if not exists team_id text`)
  await db.query(`
    do $$ begin
      if exists (
        select 1 from folders
        where deleted_at is null and length(btrim(created_by)) = 0
      ) then
        raise exception 'folders without creator are not allowed';
      end if;
    end $$`)
  await db.query(`alter table folders drop constraint if exists folders_created_by_required`)
  await db.query(`
    alter table folders
    add constraint folders_created_by_required
    check (length(btrim(created_by)) > 0)`)
  // Explicit sharing can establish a private boundary within a shared parent.
  // Existing folders retain their current policy until explicitly changed.
  await db.query(`alter table folders add column if not exists inherit_acl boolean not null default true`)
  // Existing and new folders default to company-wide viewing. A later owner
  // switch to whitelist must survive restarts, so this only adds the columns.
  await db.query(`alter table folders
    add column if not exists view_all boolean not null default true,
    add column if not exists view_blocked text[] not null default '{}',
    add column if not exists view_revision integer not null default 0`)
  await db.query(`
    create index if not exists folders_team_id_idx
    on folders (team_id)
    where deleted_at is null and team_id is not null
  `)
  // Personal and team folders must not share one global name namespace.
  await db.query(`drop index if exists folders_root_name_uniq`)
  await db.query(`drop index if exists folders_parent_name_uniq`)
  await db.query(`
    create unique index if not exists folders_personal_root_name_uniq
    on folders (lower(name))
    where deleted_at is null and parent_id is null and team_id is null
  `)
  await db.query(`
    create unique index if not exists folders_personal_parent_name_uniq
    on folders (parent_id, lower(name))
    where deleted_at is null and parent_id is not null and team_id is null
  `)
  await db.query(`
    create unique index if not exists folders_team_root_name_uniq
    on folders (team_id, lower(name))
    where deleted_at is null and parent_id is null and team_id is not null
  `)
  await db.query(`
    create unique index if not exists folders_team_parent_name_uniq
    on folders (team_id, parent_id, lower(name))
    where deleted_at is null and parent_id is not null and team_id is not null
  `)
  await db.query(`
    create index if not exists folders_created_by_idx
    on folders (created_by)
    where deleted_at is null
  `)
  await db.query(`
    create table if not exists folder_members (
      folder_id uuid not null references folders(id) on delete cascade,
      user_id text not null,
      role text not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      primary key (folder_id, user_id),
      constraint folder_members_role_chk check (role in ('manager', 'editor', 'viewer'))
    )
  `)
  await db.query(`alter table folder_members drop constraint if exists folder_members_role_chk`)
  await db.query(`alter table folder_members add constraint folder_members_role_chk check (role in ('manager', 'editor', 'viewer'))`)
  await db.query(`create index if not exists folder_members_user_idx on folder_members(user_id)`)
  await db.query(`
    alter table rooms add column if not exists folder_id uuid
  `)
  await db.query(`
    alter table rooms add column if not exists owner_id text
  `)
  await db.query(`
    alter table rooms add column if not exists content_updated_at timestamptz
  `)
  await db.query(`
    update rooms
    set content_updated_at = coalesce(content_updated_at, updated_at, created_at, now())
    where content_updated_at is null
  `)
  await db.query(`
    do $$ begin
      alter table rooms
        add constraint rooms_folder_id_fkey
        foreign key (folder_id) references folders(id) on delete restrict;
    exception
      when duplicate_object then null;
    end $$
  `)
  await db.query(`
    create index if not exists rooms_folder_id_idx
    on rooms (folder_id)
    where folder_id is not null
  `)
  await db.query(`
    create index if not exists rooms_content_updated_at_desc_idx
    on rooms (content_updated_at desc)
  `)
  await db.query(`
    alter table rooms add column if not exists deleted_at timestamptz
  `)
  await db.query(`
    alter table rooms add column if not exists deleted_by text
  `)
  await db.query(`
    alter table rooms add column if not exists deleted_from_folder_id uuid
  `)
  await db.query(`
    create index if not exists rooms_deleted_at_idx
    on rooms (deleted_at)
    where deleted_at is not null
  `)
  await db.query(`
    create table if not exists room_user_state (
      room_key text not null references rooms(room_key) on delete cascade,
      user_id text not null,
      is_favorite boolean not null default false,
      last_opened_at timestamptz,
      view_state jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      primary key (room_key, user_id)
    )
  `)
  await db.query(`
    alter table room_user_state
    add column if not exists view_state jsonb not null default '{}'::jsonb
  `)
  await db.query(`
    create index if not exists room_user_state_user_opened_idx
    on room_user_state (user_id, last_opened_at desc)
    where last_opened_at is not null
  `)
  await db.query(`
    create index if not exists room_user_state_user_fav_idx
    on room_user_state (user_id)
    where is_favorite = true
  `)
}

module.exports = { initFileSystemSchema }
