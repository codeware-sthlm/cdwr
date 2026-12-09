-- Read by `cdwr agent platform-record`, apart from `platform.sql`: one JSON array, the showcase tenants and
-- how their nightly reset went. A separate read, so a role that is not yet granted these columns
-- (`tools/cdwr/agent-queue/platform-role.sql`) fails this read alone and not the tenants.
-- The outcome leaves as 'ok' or 'failed' only: the tenant's own text can carry an error message, and `tenant_state`
-- is readable by the anon role. The reason stays on the tenant (`showcaseResetOutcome`) and in the cms logs.
-- A single SELECT, so the connection stays read-only in effect.
SELECT coalesce(json_agg(json_build_object(
  'slug', t.slug,
  'resetAt', to_char(t.showcase_reset_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'outcome', CASE
    WHEN t.showcase_reset_outcome = 'ok' THEN 'ok'
    WHEN t.showcase_reset_outcome IS NULL THEN NULL
    ELSE 'failed'
  END
) ORDER BY t.slug), '[]'::json)
FROM payload.tenants t
WHERE t.showcase;
