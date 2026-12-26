import type { AuditChainVerification, AuditEventRecord } from "../shared/types";

const FORMULA_TRIGGER_RE = /^[\s]*[=+\-@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/;

export function sanitizeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const neutralized = FORMULA_TRIGGER_RE.test(raw) ? `'${raw}` : raw;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function buildOwaspSafeAuditCsv(params: {
  events: AuditEventRecord[];
  verification: AuditChainVerification;
  snapshotRevision: number;
}): string {
  const header = [
    "seq",
    "event_id",
    "item_id",
    "event_type",
    "actor_id",
    "actor_name",
    "stage_id",
    "decision",
    "comment",
    "payload_json",
    "prev_hash",
    "event_hash",
    "snapshot_revision",
    "chain_verified",
    "verified_at",
    "created_at",
  ].join(",");

  const chainLabel =
    params.verification.valid && params.verification.checkedEvents > 0
      ? "VERIFIED_INTACT"
      : params.verification.checkedEvents === 0
        ? "NO_EVENTS"
        : "INTEGRITY_ALERT";

  const rows = params.events.map((ev) =>
    [
      ev.seq,
      sanitizeCsvCell(ev.eventId),
      sanitizeCsvCell(ev.itemId),
      sanitizeCsvCell(ev.eventType),
      sanitizeCsvCell(ev.actorId),
      sanitizeCsvCell(ev.actorName),
      sanitizeCsvCell(ev.stageId ?? ""),
      sanitizeCsvCell(ev.decision),
      sanitizeCsvCell(ev.comment),
      sanitizeCsvCell(ev.payloadJson),
      sanitizeCsvCell(ev.prevHash),
      sanitizeCsvCell(ev.eventHash),
      params.snapshotRevision,
      sanitizeCsvCell(chainLabel),
      sanitizeCsvCell(params.verification.verifiedAt),
      sanitizeCsvCell(ev.createdAt),
    ].join(",")
  );

  return [header, ...rows].join("\n");
}
