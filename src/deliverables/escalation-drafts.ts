import { formatMinorUnits } from "../intake/money";
import type { WorkspaceSummaryState } from "../shared/workspace-types";

export function buildEscalationDraftsMarkdown(state: WorkspaceSummaryState): string {
  const lines: string[] = [
    `# ClearApprove — Escalation & Clarification Email Drafts`,
    ``,
    `- **Workspace ID:** \`${state.workspaceId}\``,
    `- **Snapshot Revision:** ${state.revision}`,
    `- **Generated At:** ${new Date().toISOString()}`,
    ``,
  ];

  const flaggedItems = state.items.filter(
    (item) =>
      item.overallSeverity !== "matched" ||
      item.overallStatus === "reapproval_required" ||
      item.overallStatus === "changes_requested"
  );

  if (flaggedItems.length === 0) {
    const unattached = state.items.filter((i) => i.activeRevisionNumber === 0).length;
    lines.push(
      `## No Escalations Flagged`,
      ``,
      unattached > 0
        ? `${state.items.length} item(s) have no blocked variances on register fields, but ${unattached} item(s) still have no attached vendor quote/SOW verified.`
        : `All ${state.items.length} approval item(s) with attached documents currently match budget, currency, PO, and contract terms.`
    );
  } else {
    for (const item of flaggedItems) {
      const reqFmt = formatMinorUnits(item.requestedCents, item.currency);
      const budFmt =
        item.budgetCents !== null
          ? formatMinorUnits(item.budgetCents, item.currency)
          : "Not specified";
      const activeStage = item.stages.find((s) => s.status === "active");
      const escalationStages = item.stages.filter((s) => /escalation/i.test(s.name));
      const recipientSet = new Set<string>([
        ...(activeStage ? activeStage.requiredApprovers : []),
        ...escalationStages.flatMap((s) => s.requiredApprovers),
      ]);
      const recipients =
        recipientSet.size > 0 ? Array.from(recipientSet).join(", ") : "CFO / VP Legal";

      const isBlocked = item.overallSeverity === "blocked_warning";
      const isOnlyMissingPo =
        !isBlocked &&
        item.findings.every((f) => f.code === "PO_MISSING" || f.code === "ALL_CHECKS_MATCHED");
      const subjectPrefix = isBlocked
        ? "[ACTION REQUIRED — Escalation]"
        : isOnlyMissingPo
          ? "[PO Required Before Approval]"
          : "[Clarification Requested]";

      const quoteLine =
        typeof item.latestDocumentTotalCents === "number"
          ? `- **Latest Attached Quote Total:** ${formatMinorUnits(item.latestDocumentTotalCents, item.latestDocumentCurrency ?? item.currency)}`
          : `- **Latest Attached Quote Total:** No vendor quote attached yet`;

      lines.push(
        `---`,
        ``,
        `## ${item.itemId} — ${item.itemName}`,
        ``,
        `**To:** ${recipients}  `,
        `**Subject:** ${subjectPrefix} ${item.itemId} (${item.vendor}) — Variance / Term Review Needed`,
        ``,
        `Hi ${recipients},`,
        ``,
        `Approval request **${item.itemId} (${item.itemName})** from **${item.vendor}** (${item.department}, ${item.vendorTier} vendor) has been flagged prior to sign-off:`,
        ``,
        `- **Register Requested Amount:** ${reqFmt}`,
        quoteLine,
        `- **Approved Budget:** ${budFmt}`,
        `- **Purchase Order:** ${item.poNumber ?? "Missing / not provided"}`,
        `- **Target Due Date:** ${item.dueDate || "Not specified"}`,
        `- **Current Status:** ${item.overallStatus.replace(/_/g, " ")}`,
        ``
      );

      if (item.latestDiff && item.latestDiff.materialChange) {
        lines.push(`**Revision Drift Alert:** ${item.latestDiff.summary}`, ``);
      }

      lines.push(`### Specific Findings`);
      for (const f of item.findings.filter((x) => x.code !== "ALL_CHECKS_MATCHED")) {
        const pageNote = f.pageNumber ? ` (Page ${f.pageNumber})` : "";
        lines.push(
          `- **${f.field}** (${f.deltaFormatted})${pageNote}: ${f.headline} — *${f.detail}*`
        );
      }

      lines.push(
        ``,
        `### Requested Next Step`,
        isBlocked
          ? `Please confirm whether we should (a) hold approval and request a revised vendor quote aligned with ${budFmt}, or (b) record an executive budget exception with updated sign-off.`
          : isOnlyMissingPo
            ? `Please supply the approved Purchase Order number or a documented PO waiver for ${item.itemId} so we can clear ${activeStage?.name ?? "the active stage"} on schedule.`
            : `Please clarify the flagged schedule/clause items above so we can clear ${activeStage?.name ?? "the active stage"} without delaying delivery.`,
        ``,
        `Best regards,  `,
        `Procurement & Finance Operations`,
        ``
      );
    }
  }

  const activeDelegates = state.delegates.filter((d) => !d.revokedAt);
  if (activeDelegates.length > 0) {
    lines.push(`---`, ``, `## Out-of-Office Delegation Notices`, ``);
    for (const del of activeDelegates) {
      lines.push(
        `### Delegation Notice — ${del.role} (${del.originalApprover} → ${del.delegateName})`,
        ``,
        `**To:** ${del.delegateName}${del.delegateEmail ? ` <${del.delegateEmail}>` : ""}  `,
        `**Subject:** Active Approval Delegation for ${del.role} (${del.effectiveFrom} to ${del.effectiveUntil})`,
        ``,
        `You have been assigned as the audited out-of-office delegate for **${del.originalApprover}** (${del.role}) from **${del.effectiveFrom}** through **${del.effectiveUntil}** (${del.timezone}). Reason: ${del.reason}. All decisions cast during this window will record dual-principal attribution in the approval audit log.`,
        ``
      );
    }
  }

  return lines.join("\n");
}
