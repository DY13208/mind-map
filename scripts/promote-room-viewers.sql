-- psql -X -v mode=preview|apply|rollback. Run against the mind-map DB.
-- One-time conversion. Inherited viewers receive a persistent per-room override.
\set ON_ERROR_STOP on
\if :{?mode}
\else
  \set mode preview
\endif
SELECT :'mode' = 'apply' AS applying, :'mode' = 'rollback' AS reverting,
       :'mode' = 'preview' AS previewing \gset
BEGIN ISOLATION LEVEL REPEATABLE READ;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SELECT current_database() AS database_name, current_user AS db_user;
\if :reverting
  -- Refuse to undo over subsequent ACL changes, even if the role still matches.
  DO $$
  DECLARE n bigint;
  BEGIN
    UPDATE room_members m SET
      role=b.role, direct_role=b.direct_role, direct_role_archive=b.direct_role_archive,
      override_role=b.override_role, acl_v2=b.acl_v2, source=b.source, updated_at=now()
    FROM mind_map_viewer_upgrade_v1 b
    WHERE m.room_key=b.room_key AND m.user_id=b.user_id
      AND to_jsonb(m)=b.after_row AND b.restored_at IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> (SELECT count(*) FROM mind_map_viewer_upgrade_v1 WHERE restored_at IS NULL) THEN
      RAISE EXCEPTION 'ACL changes detected since upgrade. No rollback applied. Review affected memberships manually.';
    END IF;
    UPDATE mind_map_viewer_upgrade_v1 SET restored_at=now() WHERE restored_at IS NULL;
    RAISE NOTICE 'Restored % memberships', n;
  END $$;
  COMMIT;
  \quit
\endif

-- Match resolveMemberRole, including legacy rows with no scoped columns.
CREATE TEMP VIEW live_room_roles AS
  SELECT m.*, r.view_all AS organization_visible,
    CASE
      WHEN m.role='owner' OR m.direct_role='owner' THEN 'owner'
      WHEN m.acl_v2 AND m.override_role IS NOT NULL THEN m.override_role
      WHEN m.team_role='manager' OR (NOT m.acl_v2 AND m.direct_role='manager') THEN 'manager'
      WHEN m.team_role='editor' OR m.folder_role IN ('editor','manager')
        OR (NOT m.acl_v2 AND m.direct_role='editor') THEN 'editor'
      WHEN m.team_role='viewer' OR m.folder_role='viewer'
        OR (NOT m.acl_v2 AND m.direct_role='viewer') THEN 'viewer'
      WHEN NOT m.acl_v2 THEN m.role
    END AS effective_role
  FROM room_members m JOIN rooms r USING(room_key)
  WHERE r.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM room_tombstones t WHERE t.room_key=r.room_key)
    AND NOT (r.view_all AND m.user_id=ANY(r.view_blocked))
    AND m.user_id <> '';
SELECT organization_visible, effective_role, count(*) AS memberships,
       count(DISTINCT room_key) AS maps, count(DISTINCT user_id) AS people
FROM live_room_roles GROUP BY 1,2 ORDER BY 1,2;
SELECT count(*) AS to_promote, count(DISTINCT room_key) AS maps,
       count(DISTINCT user_id) AS people,
       count(*) FILTER (WHERE source IN ('team','folder','inherit')) AS inherited
FROM live_room_roles WHERE effective_role='viewer';
\if :applying
  -- CREATE (without IF NOT EXISTS) prevents a second run overwriting the backup.
  CREATE TABLE mind_map_viewer_upgrade_v1 AS
    SELECT room_key,user_id,role,direct_role,direct_role_archive,override_role,
           acl_v2,source,NULL::jsonb AS after_row,NULL::timestamptz AS restored_at
    FROM live_room_roles WHERE effective_role='viewer';
  REVOKE ALL ON mind_map_viewer_upgrade_v1 FROM PUBLIC;
  ALTER TABLE mind_map_viewer_upgrade_v1 ADD PRIMARY KEY(room_key,user_id);
  WITH changed AS (
    UPDATE room_members m SET
      direct_role_archive=coalesce(m.direct_role_archive,m.direct_role),
      direct_role=NULL, override_role='editor', acl_v2=true,
      role='editor', source='override', updated_at=now()
    FROM mind_map_viewer_upgrade_v1 b
    WHERE m.room_key=b.room_key AND m.user_id=b.user_id
    RETURNING m.room_key,m.user_id,to_jsonb(m) AS after_row
  )
  UPDATE mind_map_viewer_upgrade_v1 b SET after_row=c.after_row
    FROM changed c WHERE b.room_key=c.room_key AND b.user_id=c.user_id;
  ALTER TABLE mind_map_viewer_upgrade_v1 ALTER COLUMN after_row SET NOT NULL;
  DO $$
  BEGIN
    IF EXISTS (SELECT FROM live_room_roles WHERE effective_role='viewer') THEN
      RAISE EXCEPTION 'Unexpected viewers remain. Transaction cancelled.';
    END IF;
  END $$;
  SELECT count(*) AS promoted FROM mind_map_viewer_upgrade_v1;
  DROP VIEW pg_temp.live_room_roles;
  COMMIT;
\else
  \if :previewing
    \echo Preview only. No memberships changed.
  \else
    \echo Unknown mode. No memberships changed.
  \endif
  ROLLBACK;
\endif
