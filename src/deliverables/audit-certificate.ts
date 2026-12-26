import { formatMinorUnits } from "../intake/money";
import type { AuditEventRecord } from "../shared/types";
import type { WorkspaceSummaryState } from "../shared/workspace-types";

function esc(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildAuditEvidenceReportHtml(params: {
  state: WorkspaceSummaryState;
  auditEvents: AuditEventRecord[];
}): string {
  const { state, auditEvents } = params;
  const sealValid =
    state.auditVerification.valid &&
    state.auditVerification.checkedEvents > 0 &&
    state.auditVerification.checkedEvents === auditEvents.length;

  const rollupRows = state.currencyRollups
    .map(
      (r) => `
      <tr>
        <td><strong>${esc(r.currency)}</strong></td>
        <td class="num">${r.itemCount}</td>
        <td class="num">${esc(formatMinorUnits(r.totalRequestedCents, r.currency))}</td>
        <td class="num">${esc(formatMinorUnits(r.totalRevisedExposureCents, r.currency))}</td>
        <td class="num">${esc(formatMinorUnits(r.totalBudgetCents, r.currency))}</td>
        <td class="num">${esc(formatMinorUnits(r.revisedNetVarianceCents, r.currency, { signed: true }))}</td>
        <td class="num">${r.blockedCount}</td>
      </tr>`
    )
    .join("");

  const itemRows = state.items
    .map((item) => {
      const req = formatMinorUnits(item.requestedCents, item.currency);
      const bud =
        item.budgetCents !== null
          ? formatMinorUnits(item.budgetCents, item.currency)
          : "N/A";
      const latestQuote =
        typeof item.latestDocumentTotalCents === "number"
          ? formatMinorUnits(item.latestDocumentTotalCents, item.latestDocumentCurrency ?? item.currency)
          : "No quote attached";
      const topFinding =
        item.activeRevisionNumber === 0 && item.overallSeverity === "matched"
          ? "Within budget — awaiting vendor quote/SOW attachment"
          : item.findings.find((f) => f.code !== "ALL_CHECKS_MATCHED")?.headline ??
            "Verified match against attached document";
      return `
      <tr>
        <td><strong>${esc(item.itemId)}</strong></td>
        <td>${esc(item.itemName)}<br><small>${esc(item.vendor)} · ${esc(item.department)}</small></td>
        <td class="num">${esc(req)}</td>
        <td class="num">${esc(latestQuote)}</td>
        <td class="num">${esc(bud)}</td>
        <td><span class="pill pill--${esc(item.overallSeverity)}">${esc(item.overallStatus.replace(/_/g, " "))}</span></td>
        <td>${esc(topFinding)}</td>
      </tr>`;
    })
    .join("");

  const delegateRows = state.delegates
    .map(
      (d) => `
      <tr>
        <td>${esc(d.role)}</td>
        <td>${esc(d.originalApprover)}</td>
        <td>${esc(d.delegateName)}</td>
        <td>${esc(d.effectiveFrom)} → ${esc(d.effectiveUntil)} (${esc(d.timezone)})</td>
        <td>${esc(d.revokedAt ? `Revoked ${d.revokedAt}` : "Active")}</td>
      </tr>`
    )
    .join("");

  const eventRows = auditEvents
    .map(
      (ev) => `
      <tr>
        <td class="num">#${ev.seq}</td>
        <td>${esc(ev.itemId)}</td>
        <td>${esc(ev.eventType)} · <strong>${esc(ev.decision)}</strong></td>
        <td>${esc(ev.actorName)}</td>
        <td>${esc(ev.comment)}</td>
        <td class="mono">${esc(ev.eventHash.slice(0, 20))}…</td>
        <td>${esc(ev.createdAt)}</td>
      </tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none';" />
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ClearApprove — Tamper-Evident Approval Audit Evidence Report (${esc(state.workspaceId)})</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 28px; font: 13.5px/1.5 system-ui, -apple-system, sans-serif; color: #0f172a; background: #ffffff; }
    .page { max-width: 1020px; margin: 0 auto; }
    header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 18px; }
    h1 { margin: 0 0 4px; font-size: 20px; }
    h2 { margin: 22px 0 8px; font-size: 15px; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; }
    .meta { color: #475569; font-size: 12px; }
    .seal { padding: 10px 14px; border-radius: 8px; border: 1.5px solid #16a34a; background: #f0fdf4; color: #166534; font-size: 12px; max-width: 340px; }
    .seal--warn { border-color: #d97706; background: #fffbeb; color: #92400e; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12.5px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f8fafc; font-weight: 700; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; word-break: break-all; }
    .pill { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 700; text-transform: uppercase; }
    .pill--matched { background: #dcfce7; color: #166534; }
    .pill--warning { background: #fef3c7; color: #92400e; }
    .pill--blocked_warning { background: #fee2e2; color: #991b1b; }
    .digest-box { margin-top: 12px; padding: 10px 12px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 11.5px; }
    @media print {
      body { padding: 0; }
      header, section { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="page">
    <header>
      <div>
        <h1>Approval Audit Evidence Report</h1>
        <div class="meta">
          Workspace: <span class="mono">${esc(state.workspaceId)}</span> ·
          Snapshot Revision: <strong>${state.revision}</strong> ·
          Verified: ${esc(state.auditVerification.verifiedAt)}
        </div>
        <div class="meta">
          Scope: SOX-aligned approval evidence package generated from server-verified workspace records. Independent verification requires the companion canonical JSON audit export.
        </div>
      </div>
      ${
        sealValid
          ? `<div class="seal">
              <strong>Integrity Seal Verified</strong><br>
              ${state.auditVerification.checkedEvents} chained events verified intact.<br>
              <span class="mono">Head: ${esc(state.auditVerification.headHash.slice(0, 24))}…</span>
            </div>`
          : `<div class="seal seal--warn">
              <strong>Integrity Seal Not Issued</strong><br>
              ${esc(state.auditVerification.brokenReason ?? "No verified audit events present in this snapshot.")}
            </div>`
      }
    </header>

    <section>
      <h2>1. Currency-Separated Financial Summary</h2>
      <table>
        <thead>
          <tr><th>Currency</th><th class="num">Items</th><th class="num">Original Requested</th><th class="num">Revised Quote Exposure</th><th class="num">Approved Budget</th><th class="num">Revised Net Variance</th><th class="num">Blocked</th></tr>
        </thead>
        <tbody>${rollupRows || `<tr><td colspan="7">No items recorded.</td></tr>`}</tbody>
      </table>
    </section>

    <section>
      <h2>2. Approval Decision &amp; Cross-Check Matrix</h2>
      <table>
        <thead>
          <tr><th>Item ID</th><th>Request &amp; Vendor</th><th class="num">Register Request</th><th class="num">Latest Quote</th><th class="num">Budget</th><th>Status</th><th>Primary Finding</th></tr>
        </thead>
        <tbody>${itemRows || `<tr><td colspan="7">No approval items recorded.</td></tr>`}</tbody>
      </table>
    </section>

    <section>
      <h2>3. Out-of-Office Delegation Ledger</h2>
      <table>
        <thead>
          <tr><th>Role</th><th>Original Approver</th><th>Delegate</th><th>Effective Window</th><th>Status</th></tr>
        </thead>
        <tbody>${delegateRows || `<tr><td colspan="5">No out-of-office delegations recorded.</td></tr>`}</tbody>
      </table>
    </section>

    <section>
      <h2>4. Tamper-Evident Event Sequence</h2>
      <table>
        <thead>
          <tr><th class="num">Seq</th><th>Item</th><th>Event &amp; Decision</th><th>Actor</th><th>Rationale</th><th>Event Digest</th><th>Timestamp (UTC)</th></tr>
        </thead>
        <tbody>${eventRows || `<tr><td colspan="7">No audit events recorded.</td></tr>`}</tbody>
      </table>
      <div class="digest-box">
        <strong>Full Head Digest (SHA-256):</strong> <span class="mono">${esc(state.auditVerification.headHash)}</span>
      </div>
    </section>
  </div>
</body>
</html>`;
}
