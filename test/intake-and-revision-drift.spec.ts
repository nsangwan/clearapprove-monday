import { strToU8, zipSync, zlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  buildDefaultRoutingTiers,
  buildStagesForItem,
  validateDelegateAssignment,
} from "../src/intake/approval-engine";
import {
  crossCheckPacketDocument,
  extractPacketDocument,
} from "../src/intake/document-parser";
import { extractPdfTextBounded } from "../src/intake/pdf-text";
import {
  parseApprovalRegisterFile,
  parseMessyMoneyToCents,
} from "../src/intake/register-parser";
import { computeRevisionDiff } from "../src/intake/revision-diff";
import type { AttachmentRevisionRecord, WorkspaceStage } from "../src/shared/workspace-types";

function buildMinimalXlsx(rowsXml: string, opts?: { date1904?: boolean }): Uint8Array {
  const workbookXml = `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <workbookPr date1904="${opts?.date1904 ? "1" : "0"}"/>
  <sheets><sheet name="Approvals" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cellXfs count="2">
    <xf numFmtId="0"/>
    <xf numFmtId="14"/>
  </cellXfs>
</styleSheet>`;
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;
  return zipSync({
    "xl/workbook.xml": strToU8(workbookXml),
    "xl/_rels/workbook.xml.rels": strToU8(relsXml),
    "xl/styles.xml": strToU8(stylesXml),
    "xl/worksheets/sheet1.xml": strToU8(sheetXml),
  });
}

function buildMinimalPdfWithText(lines: string[]): Uint8Array {
  const content =
    "BT\n/F1 12 Tf\n" +
    lines.map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) Tj T*`).join("\n") +
    "\nET";
  const compressed = zlibSync(strToU8(content));
  const prefix = strToU8(
    `%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Filter /FlateDecode /Length ${compressed.byteLength} >> stream\n`
  );
  const suffix = strToU8("\nendstream\nendobj\n%%EOF");
  const out = new Uint8Array(prefix.byteLength + compressed.byteLength + suffix.byteLength);
  out.set(prefix, 0);
  out.set(compressed, prefix.byteLength);
  out.set(suffix, prefix.byteLength + compressed.byteLength);
  return out;
}

describe("Pillar 1 — Messy Register, PDF, Financial Cross-Check & Revision Drift", () => {
  it("normalizes messy money strings (EU decimals, parenthesized negatives, k-shorthand, JPY)", () => {
    expect(parseMessyMoneyToCents("$18,400.50")).toEqual({
      cents: 1_840_050,
      currency: "USD",
      ambiguous: false,
    });
    expect(parseMessyMoneyToCents("EUR 3.200,75")).toEqual({
      cents: 320_075,
      currency: "EUR",
      ambiguous: false,
    });
    expect(parseMessyMoneyToCents("($1,200.00)")).toEqual({
      cents: -120_000,
      currency: "USD",
      ambiguous: false,
    });
    expect(parseMessyMoneyToCents("$15k")).toEqual({
      cents: 1_500_000,
      currency: "USD",
      ambiguous: false,
    });
    expect(parseMessyMoneyToCents("¥50,000 JPY")).toEqual({
      cents: 50_000,
      currency: "JPY",
      ambiguous: false,
    });
  });

  it("parses messy CSV registers with BOM, Requested Amount header, JPY minor units, duplicate IDs, and skips summary rows", () => {
    const csv = [
      "\uFEFFReq #,Description,Supplier,Requested Amount,Approved Budget,CCY,Cost Center,Due Date,PO #",
      'REQ-10,Cloud Audit,"Cobalt, Inc.","$18,400.00","$15,000.00",USD,Security,01/15/2027,PO-100',
      "REQ-10,EU Pilot,VoxScribe,3.200,50,3.500,00,EUR,CS,2027-01-20,",
      "REQ-11,Tokyo Summit,Kanto Events,5000,6000,JPY,Marketing,2027-02-01,PO-111",
      "Grand Total,,,'$21,600.50','$18,500.00',,,,",
    ].join("\n");
    const parsed = parseApprovalRegisterFile({
      fileName: "messy-register.csv",
      text: csv,
    });
    expect(parsed.items).toHaveLength(3);
    expect(parsed.report.skippedSummaryRows).toBe(1);
    expect(parsed.items[0].itemId).toBe("REQ-10");
    expect(parsed.items[0].requestedCents).toBe(1_840_000);
    expect(parsed.items[0].dueDate).toBe("2027-01-15");
    expect(parsed.items[1].itemId).toBe("REQ-10-r3");
    expect(parsed.items[2].currency).toBe("JPY");
    expect(parsed.items[2].requestedCents).toBe(5000); // Zero-decimal JPY minor units!
    expect(parsed.report.warnings.some((w) => /Duplicate item ID/i.test(w))).toBe(true);
  });

  it("parses XLSX with Excel date serials, hidden row skipping, and uncomputed formula warning", () => {
    const rowsXml = `
      <row r="1">
        <c r="A1" t="inlineStr"><is><t>Req #</t></is></c>
        <c r="B1" t="inlineStr"><is><t>Vendor</t></is></c>
        <c r="C1" t="inlineStr"><is><t>Amount</t></is></c>
        <c r="D1" t="inlineStr"><is><t>Budget</t></is></c>
        <c r="E1" t="inlineStr"><is><t>Due Date</t></is></c>
      </row>
      <row r="2">
        <c r="A2" t="inlineStr"><is><t>00142</t></is></c>
        <c r="B2" t="inlineStr"><is><t>Acme Corp</t></is></c>
        <c r="C2"><v>12500</v></c>
        <c r="D2"><f>SUM(C2:C2)</f></c>
        <c r="E2" s="1"><v>46402</v></c>
      </row>
      <row r="3" hidden="1">
        <c r="A3" t="inlineStr"><is><t>HIDDEN-1</t></is></c>
        <c r="B3" t="inlineStr"><is><t>Hidden Vendor</t></is></c>
        <c r="C3"><v>99999</v></c>
      </row>
    `;
    const xlsx = buildMinimalXlsx(rowsXml);
    const parsed = parseApprovalRegisterFile({ fileName: "approvals.xlsx", bytes: xlsx });
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].itemId).toBe("00142"); // Leading zeros preserved
    expect(parsed.items[0].requestedCents).toBe(1_250_000);
    expect(parsed.items[0].budgetCents).toBeNull(); // Uncomputed formula left blank, never executed
    expect(parsed.items[0].dueDate).toBe("2027-01-15");
    expect(parsed.report.warnings.some((w) => w.includes("UNCOMPUTED_FORMULA_CELL"))).toBe(true);
  });

  it("extracts text from FlateDecode PDF streams and flags encrypted or image-only PDFs honestly", () => {
    const validPdf = buildMinimalPdfWithText([
      "INVOICE #INV-2027-88",
      "Vendor: Northstar Cloud LLC",
      "Purchase Order: PO-8821",
      "Subtotal: $10,000.00 USD",
      "Tax: $800.00 USD",
      "Grand Total: $10,800.00 USD",
      "This contract automatically renews for 12 months unless cancelled 60 days prior.",
    ]);
    const res = extractPdfTextBounded(validPdf);
    expect(res.confidence).toBe("high");
    expect(res.encrypted).toBe(false);
    expect(res.fullText).toContain("Grand Total: $10,800.00 USD");

    const extracted = extractPacketDocument({
      text: res.fullText,
      pages: res.pages,
      extractionConfidence: res.confidence,
    });
    expect(extracted.totalAmountCents).toBe(1_080_000);
    expect(extracted.poNumber).toBe("PO-8821");
    expect(extracted.riskClauses.some((c) => c.code === "AUTO_RENEWAL")).toBe(true);

    // Encrypted PDF
    const encPdf = strToU8("%PDF-1.7\n1 0 obj << /Encrypt 2 0 R >> endobj\n%%EOF");
    const encRes = extractPdfTextBounded(encPdf);
    expect(encRes.encrypted).toBe(true);
    expect(encRes.confidence).toBe("none");

    // Image-only PDF never reports ALL_CHECKS_MATCHED
    const scanCheck = crossCheckPacketDocument({
      extracted: extractPacketDocument({
        text: "",
        extractionConfidence: "none",
        extractionWarnings: ["SCANNED_OR_IMAGE_PDF"],
      }),
      item: {
        currency: "USD",
        requestedCents: 1_000_000,
        budgetCents: 1_000_000,
        dueDate: "2027-02-01",
        vendor: "Northstar Cloud LLC",
        poNumber: null,
      },
    });
    expect(scanCheck.findings.some((f) => f.code === "EXTRACTION_INCOMPLETE")).toBe(true);
    expect(scanCheck.overallSeverity).not.toBe("matched");
  });

  it("detects post-Stage-1 revision drift and requires re-approval while keeping prior votes intact", () => {
    const prior: AttachmentRevisionRecord = {
      revId: "rev-1",
      itemId: "REQ-1",
      revNumber: 1,
      fileName: "quote-v1.pdf",
      mimeType: "application/pdf",
      sha256: "aaa",
      uploadedAt: "2027-01-01T00:00:00Z",
      uploadedBy: "Owner",
      extracted: extractPacketDocument({
        text: "Vendor: Cobalt\nPayment Terms: Net 45\nTotal Fee: $15,000.00 USD",
      }),
      textExcerpt: "",
      diffFromPrior: null,
    };
    const next: AttachmentRevisionRecord = {
      revId: "rev-2",
      itemId: "REQ-1",
      revNumber: 2,
      fileName: "quote-v2.pdf",
      mimeType: "application/pdf",
      sha256: "bbb",
      uploadedAt: "2027-01-02T00:00:00Z",
      uploadedBy: "Owner",
      extracted: extractPacketDocument({
        text: "Vendor: Cobalt\nPayment Terms: Net 15\nTotal Fee: $18,400.00 USD\nIncludes automatic 12-month renewal.",
      }),
      textExcerpt: "",
      diffFromPrior: null,
    };
    const stages: WorkspaceStage[] = [
      {
        id: "stg-1",
        stageOrder: 1,
        name: "Stage 1 — Finance Lead",
        executionMode: "sequential",
        status: "approved",
        requiredApprovers: ["Finance Lead"],
        votes: [
          {
            approverRole: "Finance Lead",
            actorId: "u1",
            actorName: "Jordan",
            decision: "approve",
            comment: "Approved rev 1",
            attachmentRevisionId: "rev-1",
            decidedAt: "2027-01-01T12:00:00Z",
          },
        ],
        slaHours: 24,
        activatedAt: "2027-01-01T00:00:00Z",
        completedAt: "2027-01-01T12:00:00Z",
      },
    ];

    const diff = computeRevisionDiff({ prior, next, stages });
    expect(diff.materialChange).toBe(true);
    expect(diff.reapprovalRequired).toBe(true);
    expect(diff.amountDeltaCents).toBe(340_000);
    expect(diff.paymentTermsChanged).toBe(true);
    expect(diff.addedRiskClauses).toContain("AUTO_RENEWAL");
  });

  it("enforces non-overlapping routing tier boundaries at $10,000 and rejects OOO delegate cycles", () => {
    const tiers = buildDefaultRoutingTiers();
    const under10k = buildStagesForItem("I1", 999_999, "USD", "Existing", tiers, "2027-01-01T00:00:00Z");
    const exact10k = buildStagesForItem("I2", 1_000_000, "USD", "Existing", tiers, "2027-01-01T00:00:00Z");
    expect(under10k[0].executionMode).toBe("sequential");
    expect(exact10k[0].executionMode).toBe("parallel_all");
    expect(exact10k[0].requiredApprovers).toEqual(["Finance Lead", "VP Legal"]);

    const cycleErr = validateDelegateAssignment(
      {
        role: "Finance Lead",
        originalApprover: "Alex Rivera",
        delegateName: "Jordan Patel",
        delegateEmail: "jordan@example.com",
        effectiveFrom: "2027-01-05",
        effectiveUntil: "2027-01-19",
        timezone: "UTC",
        reason: "OOO",
      },
      [
        {
          delegateId: "del-1",
          role: "Finance Lead",
          originalApprover: "Jordan Patel",
          delegateName: "Alex Rivera",
          delegateEmail: "alex@example.com",
          effectiveFrom: "2027-01-05",
          effectiveUntil: "2027-01-19",
          timezone: "UTC",
          reason: "OOO",
          createdAt: "2027-01-01T00:00:00Z",
          revokedAt: null,
        },
      ]
    );
    expect(cycleErr).toMatch(/Circular delegation/i);
  });
});
