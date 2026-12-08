-- Direct SKILL.md lookups for the skill catalog.
create index if not exists kb_files_skill_md_idx
  on kb.files (folder_id)
  where deleted_at is null and name = 'SKILL.md';
