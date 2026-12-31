-- Run with psql -v ON_ERROR_STOP=1 in an isolated kb_scratch DB after 015.
begin;
create table public.wecom_users(user_id text primary key, corp_id text);
insert into public.wecom_users values ('alice','a'),('bob','a'),('eve','b');
insert into kb.folders(name, owner_id) values ('old','alice') returning id as old_id \gset
\ir ../../src/migrations/016_company_edit.sql
select set_config('test.old_id', :'old_id', true);
do $$
declare
  root uuid := current_setting('test.old_id')::uuid;
  child uuid;
  doc uuid;
begin
  insert into kb.folders(name, owner_id, parent_id) values ('child','alice',root) returning id into child;
  insert into kb.files(name,owner_id,folder_id,size,sha256,storage_key,created_by)
    values ('doc','alice',child,1,repeat('a',64),'test','alice') returning id into doc;
  assert kb.effective_role('folder',root,'bob') = 'editor';
  assert kb.effective_role('file',doc,'bob') = 'editor';
  assert kb.effective_role('file',doc,'eve') is null;
  assert kb.effective_role('file',doc,'alice') = 'owner';
  insert into kb.acl(folder_id,principal_type,principal_id,role,created_by)
    values (child,'user','bob','viewer','alice');
  assert kb.effective_role('file',doc,'bob') = 'viewer';
  delete from kb.acl where folder_id = child;
  update kb.folders set company_edit = false where id = root;
  assert kb.effective_role('file',doc,'bob') is null;
  update kb.files set company_edit = true where id = doc;
  assert kb.effective_role('file',doc,'bob') = 'editor';
  update kb.files set company_edit = null where id = doc;
  assert kb.effective_role('file',doc,'bob') is null;
end $$;
rollback;
