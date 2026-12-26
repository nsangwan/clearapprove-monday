import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { GENESIS_AUDIT_HASH, computeAuditEventHash } from "../src/audit/hash-chain";
import { buildAuditEvidenceReportHtml } from "../src/deliverables/audit-certificate";
import { buildOwaspSafeAuditCsv, sanitizeCsvCell } from "../src/deliverables/csv-export";
import { buildEscalationDraftsMarkdown } from "../src/deliverables/escalation-drafts";
import { buildApprovalWorkbookXlsx } from "../src/deliverables/xlsx-workbook";
import { buildDefaultRoutingTiers, buildSampleWorkspacePacket, computeCurrencyRollups } from "../src/intake/approval-engine";
import type { AuditEventRecord } from "../src/shared/types";
import type { WorkspaceSummaryState } from "../src/shared/workspace-types";

async function makeSampleState(): Promise<{
  state: WorkspaceSummaryState;
  events: AuditEventRecord[];
}> {
  const nowIso = "2027-01-05T12:00:00.000Z";
  const sample = buildSampleWorkspacePacket(nowIso);
  // Add a malicious formula-like vendor name & HTML tag to test output safety
  sample.items[0].vendor = '=CMD|" /C calc"!A0 <script>alert(1)</script>';
  // Set item 2 to EUR so we verify currency-separated summaries
  sample.items[2].currency = "EUR";

  const payloadJson = JSON.stringify({ note: "loaded" });
  const hash = await computeAuditEventHash({
    prevHash: GENESIS_AUDIT_HASH,
    itemId: "REQ-2041",
    eventType: "workflow_created",
    actorId: "owner-1",
    actorName: "Workspace Owner",
    stageId: null,
    decision: "submitted",
    comment: "=SUM(A1:A5) initial load",
    payloadJson,
    createdAt: nowIso,
  });

  const events: AuditEventRecord[] = [
    {
      seq: 1,
      eventId: "ev-1",
      itemId: "REQ-2041",
      eventType: "workflow_created",
      actorId: "owner-1",
      actorName: "Workspace Owner",
      stageId: null,
      decision: "submitted",
      comment: "=SUM(A1:A5) initial load",
      payloadJson,
      prevHash: GENESIS_AUDIT_HASH,
      eventHash: hash,
      mondaySyncStatus: "not_applicable",
      createdAt: nowIso,
    },
  ];

  const state: WorkspaceSummaryState = {
    workspaceId: "ws-00000000-0000-4000-8000-000000000001",
    revision: 3,
    items: sample.items,
    routingTiers: buildDefaultRoutingTiers(),
    delegates: [
      {
        delegateId: "del-1",
        role: "Finance Lead",
        originalApprover: "Jordan Patel",
        delegateName: "Alex Rivera",
        delegateEmail: "alex@example.com",
        effectiveFrom: "2027-01-05",
        effectiveUntil: "2027-01-19",
        timezone: "UTC",
        reason: "Annual leave",
        createdAt: nowIso,
        revokedAt: null,
      },
    ],
    proposals: [],
    currencyRollups: computeCurrencyRollups(sample.items),
    auditVerification: {
      valid: true,
      checkedEvents: 1,
      headHash: hash,
      brokenAtSeq: null,
      brokenReason: null,
      verifiedAt: nowIso,
    },
    auditEventCount: 1,
    lastIngest: null,
    updatedAt: nowIso,
  };

  return { state, events };
}

describe("Pillar 3 — Audit-Ready Deliverables (XLSX, OWASP CSV, HTML Evidence Report, MD Drafts)", () => {
  it("generates a valid formula-live .xlsx workbook with fullCalcOnLoad=1, cached values, 4 sheets, and safe inlineStr user text", async () => {
    const { state, events } = await makeSampleState();
    const bytes = buildApprovalWorkbookXlsx({ state, auditEvents: events });
    const entries = unzipSync(bytes);
    const dec = new TextDecoder("utf-8");

    const wbXml = dec.decode(entries["xl/workbook.xml"]);
    expect(wbXml).toContain('fullCalcOnLoad="1"');
    expect(wbXml).toContain('name="Executive Summary"');
    expect(wbXml).toContain('name="Approval Decisions"');
    expect(wbXml).toContain('name="Cross-Check Variances"');
    expect(wbXml).toContain('name="Chain Integrity"');

    const sheet1 = dec.decode(entries["xl/worksheets/sheet1.xml"]);
    expect(sheet1).toContain("SUMIF(");
    expect(sheet1).toContain("USD");
    expect(sheet1).toContain("EUR");
    expect(sheet1).toContain("<v>");

    const sheet2 = dec.decode(entries["xl/worksheets/sheet2.xml"]);
    // Imported formula-like vendor string must be encoded as t="inlineStr", NEVER <f>
    expect(sheet2).toContain('t="inlineStr"');
    expect(sheet2).toContain("=CMD|&quot;");
    expect(sheet2).toContain("IF(AND(ISNUMBER(");

    const sheet4 = dec.decode(entries["xl/worksheets/sheet4.xml"]);
    // Full canonical fields present
    expect(sheet4).toContain("Payload JSON");
    expect(sheet4).toContain("Prev Hash");
    expect(sheet4).toContain(events[0].eventHash);
  });

  it("neutralizes OWASP CSV formula injection across standard and Unicode triggers", () => {
    expect(sanitizeCsvCell("=1+1")).toBe(`"'=1+1"`);
    expect(sanitizeCsvCell("+cmd|' /C calc'!A0")).toBe(`"'+cmd|' /C calc'!A0"`);
    expect(sanitizeCsvCell("-100")).toBe(`"'-100"`);
    expect(sanitizeCsvCell("@SUM(A1:A2)")).toBe(`"'@SUM(A1:A2)"`);
    expect(sanitizeCsvCell("  =HYPERLINK()")).toBe(`"'  =HYPERLINK()"`);
    expect(sanitizeCsvCell("\uFF1D1+1")).toBe(`"'\uFF1D1+1"`);
    expect(sanitizeCsvCell("Normal Vendor")).toBe(`"Normal Vendor"`);
  });

  it("renders printable HTML Audit Evidence Report with strict default-src 'none' CSP, escaped XSS, and honest seal suppression", async () => {
    const { state, events } = await makeSampleState();
    const html = buildAuditEvidenceReportHtml({ state, auditEvents: events });
    const headIdx = html.indexOf("<head>");
    const cspIdx = html.indexOf("default-src 'none'");
    expect(cspIdx).toBeGreaterThan(headIdx);
    expect(html).toContain("base-uri 'none'; form-action 'none';");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Integrity Seal Verified");

    // Broken verification suppresses the verified seal
    const brokenHtml = buildAuditEvidenceReportHtml({
      state: {
        ...state,
        auditVerification: { ...state.auditVerification, valid: false, brokenReason: "Tampered" },
      },
      auditEvents: events,
    });
    expect(brokenHtml).toContain("Integrity Seal Not Issued");
    expect(brokenHtml).not.toContain("Integrity Seal Verified");
  });

  it("generates escalation email drafts and OWASP-safe audit CSV", async () => {
    const { state, events } = await makeSampleState();
    const md = buildEscalationDraftsMarkdown(state);
    expect(md).toContain("REQ-2041");
    expect(md).toContain("Out-of-Office Delegation Notices");
    expect(md).toContain("Alex Rivera");

    const csv = buildOwaspSafeAuditCsv({
      events,
      verification: state.auditVerification,
      snapshotRevision: state.revision,
    });
    expect(csv).toContain(`"'=SUM(A1:A5) initial load"`);
    expect(csv).toContain("VERIFIED_INTACT");
  });
});
