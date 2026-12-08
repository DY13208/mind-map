-- Anonymous browse links for one file or one folder tree. Raw codes are never stored.
create table kb.share_links (
  id uuid primary key default gen_random_uuid(),
  target_kind text not null check (target_kind in ('file', 'folder')),
  file_id uuid references kb.files(id) on delete cascade,
  folder_id uuid references kb.folders(id) on delete cascade,
  created_by text not null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  scope_folder_ids uuid[],
  source_token_hash text,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  check (
    (target_kind = 'file' and file_id is not null and folder_id is null)
    or (target_kind = 'folder' and folder_id is not null and file_id is null)
  )
);
create index kb_share_links_file_idx on kb.share_links(file_id, created_by, created_at desc) where file_id is not null;
create index kb_share_links_folder_idx on kb.share_links(folder_id, created_by, created_at desc) where folder_id is not null;
