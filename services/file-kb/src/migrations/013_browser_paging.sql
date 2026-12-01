-- Let each branch of the unified Finder stop after one visible page instead
-- of sorting/checking the complete library before every scroll request.
create index if not exists kb_files_name_id_idx
  on kb.files (name, id) where deleted_at is null;
create index if not exists kb_folders_name_id_idx
  on kb.folders (name, id) where deleted_at is null;
