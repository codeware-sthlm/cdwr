-- Read by `cdwr agent platform-record`, apart from `platform.sql`: one JSON object, each cms app's mail as it
-- recorded it (`mail_status`, written at boot and on each send) and each tenant's sender. A separate read, so a role
-- that is not yet granted these columns (`tools/cdwr/agent-queue/platform-role.sql`) fails this read alone.
-- No recipient and no error message is stored, only a failure's code, since `tenant_state` is readable by the anon role.
-- A single SELECT, so the connection stays read-only in effect.
SELECT json_build_object(
  'apps', (
    SELECT coalesce(json_agg(json_build_object(
      'name', m.app,
      'enabled', m.enabled,
      'relayHost', m.relay_host,
      'relayPort', m.relay_port,
      'sender', m.sender,
      'bootedAt', to_char(m.booted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'lastSuccessAt', to_char(m.last_success_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'lastFailureAt', to_char(m.last_failure_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'lastFailureCode', m.last_failure_code,
      'day', m.day,
      'sentDay', m.sent_day,
      'failedDay', m.failed_day
    ) ORDER BY m.app), '[]'::json)
    FROM payload.mail_status m
  ),
  'senders', (
    SELECT coalesce(json_agg(json_build_object(
      'slug', t.slug,
      'kind', t.mail_sender_kind,
      'address', t.mail_sender_address,
      'domain', t.mail_sender_domain
    ) ORDER BY t.slug), '[]'::json)
    FROM payload.tenants t
  )
);
