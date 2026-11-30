alter table kb.files add column processing_kind text not null default 'document'
  check (processing_kind in ('document','text','archive','binary'));
alter table kb.files drop constraint kb_files_status_chk;
alter table kb.files add constraint kb_files_status_chk check (status in ('stored','pending','parsing','structuring','done','partial','failed'));
-- CAS still shares bytes. Entries are unique only at the same name and location.
drop index kb.kb_files_scope_sha_uq;
create unique index kb_files_entry_sha_uq on kb.files
  (coalesce(team_id,''),owner_id,coalesce(folder_id,'00000000-0000-0000-0000-000000000000'::uuid),name,sha256)
  where deleted_at is null;
alter table kb.blocks add column line_start integer;
alter table kb.blocks add column line_end integer;
update kb.files set processing_kind='text' where ext in ('txt','md','html','htm','csv');
