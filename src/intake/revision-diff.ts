import { formatMinorUnits } from "./money";
import type {
  AttachmentRevisionRecord,
  RevisionDiffSummary,
  WorkspaceStage,
} from "../shared/workspace-types";

function normalizeLineKey(desc: string, amountCents: number): string {
  return `${desc.toLowerCase().replace(/\s+/g, " ").trim()}::${amountCents}`;
}

export function computeRevisionDiff(params: {
  prior: AttachmentRevisionRecord;
  next: AttachmentRevisionRecord;
  stages: WorkspaceStage[];
}): RevisionDiffSummary {
  const prevEx = params.prior.extracted;
  const nextEx = params.next.extracted;

  const currencyChanged =
    (prevEx.currency ?? "").toUpperCase() !== (nextEx.currency ?? "").toUpperCase();
  const totalLost = prevEx.totalAmountCents !== null && nextEx.totalAmountCents === null;
  const counterpartyChanged =
    (prevEx.counterparty ?? "").trim().toLowerCase() !==
    (nextEx.counterparty ?? "").trim().toLowerCase();
  const poChanged =
    (prevEx.poNumber ?? "").trim().toUpperCase() !==
    (nextEx.poNumber ?? "").trim().toUpperCase();

  let amountDeltaCents: number | null = null;
  let amountDeltaPct = "N/A";
  if (!currencyChanged && prevEx.totalAmountCents !== null && nextEx.totalAmountCents !== null) {
    amountDeltaCents = nextEx.totalAmountCents - prevEx.totalAmountCents;
    if (prevEx.totalAmountCents > 0) {
      const pct = ((amountDeltaCents / prevEx.totalAmountCents) * 100).toFixed(1);
      amountDeltaPct = `${amountDeltaCents > 0 ? "+" : ""}${pct}%`;
    }
  }

  const dueDateChanged = (prevEx.dueDate ?? "") !== (nextEx.dueDate ?? "");
  const paymentTermsChanged =
    (prevEx.paymentTerms ?? "").toLowerCase() !== (nextEx.paymentTerms ?? "").toLowerCase();

  // Order-insensitive line item diff using multiset counts
  const prevCounts = new Map<string, { label: string; count: number }>();
  for (const li of prevEx.lineItems) {
    const k = normalizeLineKey(li.description, li.amountCents);
    const cur = prevCounts.get(k);
    prevCounts.set(k, { label: li.description, count: (cur?.count ?? 0) + 1 });
  }
  const nextCounts = new Map<string, { label: string; count: number }>();
  for (const li of nextEx.lineItems) {
    const k = normalizeLineKey(li.description, li.amountCents);
    const cur = nextCounts.get(k);
    nextCounts.set(k, { label: li.description, count: (cur?.count ?? 0) + 1 });
  }

  const addedLineItems: string[] = [];
  for (const [k, v] of nextCounts.entries()) {
    const prevN = prevCounts.get(k)?.count ?? 0;
    for (let i = prevN; i < v.count; i++) addedLineItems.push(v.label);
  }
  const removedLineItems: string[] = [];
  for (const [k, v] of prevCounts.entries()) {
    const nextN = nextCounts.get(k)?.count ?? 0;
    for (let i = nextN; i < v.count; i++) removedLineItems.push(v.label);
  }

  const prevClauses = new Set(prevEx.riskClauses.map((c) => c.code));
  const nextClauses = new Set(nextEx.riskClauses.map((c) => c.code));
  const addedRiskClauses = Array.from(nextClauses).filter((c) => !prevClauses.has(c));
  const removedRiskClauses = Array.from(prevClauses).filter((c) => !nextClauses.has(c));

  const materialChange =
    currencyChanged ||
    totalLost ||
    counterpartyChanged ||
    poChanged ||
    (amountDeltaCents !== null && amountDeltaCents !== 0) ||
    dueDateChanged ||
    paymentTermsChanged ||
    addedLineItems.length > 0 ||
    removedLineItems.length > 0 ||
    addedRiskClauses.length > 0;

  const hasPriorApprovedStage = params.stages.some(
    (s) =>
      s.status === "approved" ||
      s.votes.some(
        (v) =>
          v.decision === "approve" &&
          v.attachmentRevisionId &&
          v.attachmentRevisionId !== params.next.revId
      )
  );

  const reapprovalRequired = materialChange && hasPriorApprovedStage;

  const parts: string[] = [];
  if (currencyChanged) {
    parts.push(`Currency changed ${prevEx.currency ?? "none"} → ${nextEx.currency ?? "none"}`);
  }
  if (totalLost) {
    parts.push("Previously verified total is no longer extractable");
  }
  if (counterpartyChanged) {
    parts.push(`Counterparty changed (${prevEx.counterparty ?? "none"} → ${nextEx.counterparty ?? "none"})`);
  }
  if (poChanged) {
    parts.push(`PO changed (${prevEx.poNumber ?? "none"} → ${nextEx.poNumber ?? "none"})`);
  }
  if (amountDeltaCents !== null && amountDeltaCents !== 0) {
    parts.push(
      `Total changed by ${formatMinorUnits(amountDeltaCents, nextEx.currency ?? "USD", { signed: true })} (${amountDeltaPct})`
    );
  }
  if (paymentTermsChanged) {
    parts.push(`Terms changed (${prevEx.paymentTerms ?? "none"} → ${nextEx.paymentTerms ?? "none"})`);
  }
  if (dueDateChanged) {
    parts.push(`Due date changed (${prevEx.dueDate ?? "none"} → ${nextEx.dueDate ?? "none"})`);
  }
  if (addedRiskClauses.length > 0) {
    parts.push(`New risk clause(s): ${addedRiskClauses.join(", ")}`);
  }
  if (addedLineItems.length > 0) {
    parts.push(`${addedLineItems.length} line item(s) added`);
  }
  if (removedLineItems.length > 0) {
    parts.push(`${removedLineItems.length} line item(s) removed`);
  }

  const summary =
    parts.length === 0
      ? `Revision ${params.next.revNumber} matches Revision ${params.prior.revNumber} on all tracked commercial fields.`
      : `Rev ${params.prior.revNumber} → Rev ${params.next.revNumber}: ${parts.join("; ")}.${
          reapprovalRequired ? " Stage 1 re-approval required." : ""
        }`;

  return {
    fromRev: params.prior.revNumber,
    toRev: params.next.revNumber,
    amountDeltaCents,
    amountDeltaPct,
    currencyChanged,
    dueDateChanged,
    paymentTermsChanged,
    addedLineItems,
    removedLineItems,
    addedRiskClauses,
    removedRiskClauses,
    materialChange,
    reapprovalRequired,
    summary,
  };
}
