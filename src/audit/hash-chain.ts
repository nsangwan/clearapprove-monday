import type { AuditChainVerification, AuditEventRecord } from "../shared/types";

export const GENESIS_AUDIT_HASH =
  "GENESIS_0000000000000000000000000000000000000000000000000000000000000000";

export interface HashableAuditInput {
  prevHash: string;
  itemId: string;
  eventType: AuditEventRecord["eventType"];
  actorId: string;
  actorName: string;
  stageId: string | null;
  decision: string;
  comment: string;
  payloadJson: string;
  createdAt: string;
}

export function serializeCanonicalAuditPayload(input: HashableAuditInput): string {
  return JSON.stringify([
    input.prevHash,
    input.itemId,
    input.eventType,
    input.actorId,
    input.actorName,
    input.stageId ?? "",
    input.decision,
    input.comment,
    input.payloadJson,
    input.createdAt,
  ]);
}

export async function sha256Hex(message: string): Promise<string> {
  const bytes = new TextEncoder().encode(message);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function computeAuditEventHash(input: HashableAuditInput): Promise<string> {
  const canonical = serializeCanonicalAuditPayload(input);
  return sha256Hex(canonical);
}

export async function verifyAuditEventChain(
  events: AuditEventRecord[],
  expectedStartPrevHash: string = GENESIS_AUDIT_HASH
): Promise<AuditChainVerification> {
  const verifiedAt = new Date().toISOString();
  if (events.length === 0) {
    return {
      valid: true,
      checkedEvents: 0,
      headHash: expectedStartPrevHash,
      brokenAtSeq: null,
      brokenReason: null,
      verifiedAt,
    };
  }

  let expectedPrev = expectedStartPrevHash;

  for (const ev of events) {
    if (ev.prevHash !== expectedPrev) {
      return {
        valid: false,
        checkedEvents: events.length,
        headHash: events[events.length - 1].eventHash,
        brokenAtSeq: ev.seq,
        brokenReason: `Previous-hash link broken at event #${ev.seq}: expected ${expectedPrev.slice(0, 16)}…, found ${ev.prevHash.slice(0, 16)}…`,
        verifiedAt,
      };
    }

    const recomputed = await computeAuditEventHash({
      prevHash: ev.prevHash,
      itemId: ev.itemId,
      eventType: ev.eventType,
      actorId: ev.actorId,
      actorName: ev.actorName,
      stageId: ev.stageId,
      decision: ev.decision,
      comment: ev.comment,
      payloadJson: ev.payloadJson,
      createdAt: ev.createdAt,
    });

    if (recomputed !== ev.eventHash) {
      return {
        valid: false,
        checkedEvents: events.length,
        headHash: events[events.length - 1].eventHash,
        brokenAtSeq: ev.seq,
        brokenReason: `SHA-256 payload digest mismatch at event #${ev.seq}: stored ${ev.eventHash.slice(0, 16)}…, recomputed ${recomputed.slice(0, 16)}…`,
        verifiedAt,
      };
    }

    expectedPrev = ev.eventHash;
  }

  return {
    valid: true,
    checkedEvents: events.length,
    headHash: expectedPrev,
    brokenAtSeq: null,
    brokenReason: null,
    verifiedAt,
  };
}
