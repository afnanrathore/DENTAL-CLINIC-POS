export async function writeAudit(client, actor, event) {
  await client.query(
    `INSERT INTO audit_events
      (actor_id, actor_username, event_type, record_type, record_id, success, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      actor?.id ?? null,
      actor?.username ?? 'system',
      event.type,
      event.recordType ?? '',
      event.recordId == null ? '' : String(event.recordId),
      event.success !== false,
      JSON.stringify(event.details ?? {}),
    ],
  );
}
