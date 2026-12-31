set local lock_timeout = '5s';

-- NULL inherits. Only an actual root defaults to shared, never a broken chain.
alter table kb.files add column company_edit boolean;
alter table kb.folders add column company_edit boolean;
create index kb_files_shared_nested on kb.files (folder_id)
  where company_edit and folder_id is not null and deleted_at is null;
create index kb_folders_shared_nested on kb.folders (parent_id)
  where company_edit and parent_id is not null and deleted_at is null;

create function kb.company_edit_enabled(kind text, rid uuid)
returns boolean language sql stable as $$
  select coalesce((
    select coalesce(f.company_edit, d.company_edit, true)
      from kb.resource_chain(kind, rid) c
      left join kb.files f on c.target_kind = 'file' and f.id = c.target_id
      left join kb.folders d on c.target_kind = 'folder' and d.id = c.target_id
     where f.company_edit is not null or d.company_edit is not null
        or (f.id is not null and f.folder_id is null and f.inherit_acl)
        or (d.id is not null and d.parent_id is null and d.inherit_acl)
     order by c.depth limit 1
  ), false)
$$;

create or replace function kb.effective_role(kind text, rid uuid, uid text)
returns text
language plpgsql stable as $$
declare
  owner text;
  best integer := 0;
  tm record;
begin
  if kind = 'file' then
    select owner_id into owner from kb.files where id = rid and deleted_at is null;
  elsif kind = 'folder' then
    select owner_id into owner from kb.folders where id = rid and deleted_at is null;
  else
    return null;
  end if;
  if owner is null then return null; end if;
  if owner = uid then return 'owner'; end if;
  best := kb.role_rank(kb.subject_role(kind, rid, 'user', uid));
  for tm in select team_id from kb.team_members where user_id = uid loop
    best := greatest(best, kb.role_rank(kb.subject_role(kind, rid, 'team', tm.team_id::text)));
  end loop;
  if best < 3 then best := greatest(best, kb.ancestor_owner_floor(kind, rid, uid)); end if;
  if best > 3 then best := 3; end if;
  -- Explicit user/team roles (including viewer) take precedence over the default.
  if best = 0 and kb.company_edit_enabled(kind, rid)
     and to_regclass('public.wecom_users') is not null then
    if exists (
      select 1 from public.wecom_users u
      join public.wecom_users o on o.corp_id = u.corp_id
      where u.user_id = uid and o.user_id = owner and u.corp_id <> ''
    ) then return 'editor'; end if;
  end if;
  return kb.role_name(best);
end
$$;

