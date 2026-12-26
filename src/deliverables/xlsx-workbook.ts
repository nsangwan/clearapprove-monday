import { strToU8, zipSync } from "fflate";
import type { AuditEventRecord } from "../shared/types";
import type { WorkspaceSummaryState } from "../shared/workspace-types";

type XlsxCell =
  | { kind: "str"; value: string; style?: number }
  | { kind: "num"; value: number; style?: number }
  | { kind: "formula"; formula: string; cached: number | string; style?: number };

function escapeXml(raw: string): string {
  return String(raw)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colName(index0: number): string {
  let n = index0 + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function renderCellXml(rowNum: number, colIdx: number, cell: XlsxCell): string {
  const ref = `${colName(colIdx)}${rowNum}`;
  const sAttr = cell.style !== undefined ? ` s="${cell.style}"` : "";

  if (cell.kind === "str") {
    // Explicit inline string prevents Excel from ever interpreting imported text as a formula
    return `<c r="${ref}" t="inlineStr"${sAttr}><is><t xml:space="preserve">${escapeXml(cell.value)}</t></is></c>`;
  }

  if (cell.kind === "num") {
    const safe = Number.isFinite(cell.value) ? cell.value : 0;
    return `<c r="${ref}"${sAttr}><v>${safe}</v></c>`;
  }

  // Formula cell with precomputed cached value <v>
  if (typeof cell.cached === "number") {
    const safe = Number.isFinite(cell.cached) ? cell.cached : 0;
    return `<c r="${ref}"${sAttr}><f>${escapeXml(cell.formula)}</f><v>${safe}</v></c>`;
  }
  return `<c r="${ref}" t="str"${sAttr}><f>${escapeXml(cell.formula)}</f><v>${escapeXml(cell.cached)}</v></c>`;
}

function buildWorksheetXml(rows: XlsxCell[][], colWidths?: number[]): string {
  const colsXml =
    colWidths && colWidths.length > 0
      ? `<cols>${colWidths
          .map(
            (w, idx) =>
              `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`
          )
          .join("")}</cols>`
      : "";

  const sheetData = rows
    .map((cells, rIdx) => {
      const rowNum = rIdx + 1;
      const cellsXml = cells.map((c, cIdx) => renderCellXml(rowNum, cIdx, c)).join("");
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${colsXml}
  <sheetData>${sheetData}</sheetData>
</worksheet>`;
}

function s(value: string, style?: number): XlsxCell {
  return { kind: "str", value, style };
}

function n(value: number, style?: number): XlsxCell {
  return { kind: "num", value, style };
}

function f(formula: string, cached: number | string, style?: number): XlsxCell {
  return { kind: "formula", formula, cached, style };
}

function centsToUnits(cents: number, currency: string): number {
  return currency.toUpperCase() === "JPY" ? cents : Number((cents / 100).toFixed(2));
}

export function buildApprovalWorkbookXlsx(params: {
  state: WorkspaceSummaryState;
  auditEvents: AuditEventRecord[];
}): Uint8Array {
  const { state, auditEvents } = params;
  const itemCount = state.items.length;
  const lastDecisionRow = Math.max(2, itemCount + 1);

  // --- Sheet 1: Executive Summary (currency-separated, live formulas + cached values) ---
  const summaryRows: XlsxCell[][] = [
    [s("ClearApprove — Approval Matrix & Audit Evidence Workbook", 1)],
    [s("Workspace ID"), s(state.workspaceId), s("Snapshot Revision"), n(state.revision)],
    [
      s("Server Audit Verification"),
      s(
        state.auditVerification.valid && state.auditVerification.checkedEvents > 0
          ? "VERIFIED_INTACT (Server Snapshot)"
          : "UNVERIFIED_OR_EMPTY"
      ),
      s("Verified At (UTC)"),
      s(state.auditVerification.verifiedAt),
    ],
    [s("Audit Chain Head Digest"), s(state.auditVerification.headHash)],
    [],
    [
      s("Currency", 1),
      s("Items", 1),
      s("Total Requested", 1),
      s("Total Approved Budget", 1),
      s("Net Variance", 1),
      s("Blocked Items", 1),
      s("Warning Items", 1),
    ],
  ];

  for (const rollup of state.currencyRollups) {
    const rNum = summaryRows.length + 1;
    const reqUnits = centsToUnits(rollup.totalRequestedCents, rollup.currency);
    const budUnits = centsToUnits(rollup.totalBudgetCents, rollup.currency);
    const varUnits = centsToUnits(rollup.netVarianceCents, rollup.currency);
    const ccy = rollup.currency;

    summaryRows.push([
      s(ccy),
      f(
        `COUNTIF('Approval Decisions'!$E$2:$E$${lastDecisionRow},A${rNum})`,
        rollup.itemCount
      ),
      f(
        `SUMIF('Approval Decisions'!$E$2:$E$${lastDecisionRow},A${rNum},'Approval Decisions'!$F$2:$F$${lastDecisionRow})`,
        reqUnits,
        2
      ),
      f(
        `SUMIF('Approval Decisions'!$E$2:$E$${lastDecisionRow},A${rNum},'Approval Decisions'!$G$2:$G$${lastDecisionRow})`,
        budUnits,
        2
      ),
      // Align with server rollups: only compare variance across items that have a numeric budget
      f(
        `SUMIFS('Approval Decisions'!$F$2:$F$${lastDecisionRow},'Approval Decisions'!$E$2:$E$${lastDecisionRow},A${rNum},'Approval Decisions'!$G$2:$G$${lastDecisionRow},">=0")-D${rNum}`,
        varUnits,
        2
      ),
      f(
        `COUNTIFS('Approval Decisions'!$E$2:$E$${lastDecisionRow},A${rNum},'Approval Decisions'!$J$2:$J$${lastDecisionRow},"blocked_warning")`,
        rollup.blockedCount
      ),
      f(
        `COUNTIFS('Approval Decisions'!$E$2:$E$${lastDecisionRow},A${rNum},'Approval Decisions'!$J$2:$J$${lastDecisionRow},"warning")`,
        rollup.warningCount
      ),
    ]);
  }

  // --- Sheet 2: Approval Decisions ---
  const decisionRows: XlsxCell[][] = [
    [
      s("Item ID", 1),
      s("Item Name", 1),
      s("Vendor", 1),
      s("Department", 1),
      s("Currency", 1),
      s("Requested Amount", 1),
      s("Approved Budget", 1),
      s("Variance", 1),
      s("Variance %", 1),
      s("Cross-Check Severity", 1),
      s("Approval Status", 1),
      s("Active Stage", 1),
      s("Latest Decision / Delegate", 1),
      s("Updated At (UTC)", 1),
    ],
  ];

  for (const item of state.items) {
    const rowNum = decisionRows.length + 1;
    const reqVal = centsToUnits(item.requestedCents, item.currency);
    const hasBudget = item.budgetCents !== null;
    const budVal = hasBudget ? centsToUnits(item.budgetCents!, item.currency) : null;
    const varCached = hasBudget ? Number((reqVal - budVal!).toFixed(2)) : "N/A";
    const pctCached =
      hasBudget && budVal! > 0 ? Number(((reqVal - budVal!) / budVal!).toFixed(4)) : "N/A";

    const activeStage = item.stages.find((st) => st.status === "active");
    const lastVote = item.stages
      .flatMap((st) => st.votes)
      .sort((a, b) => b.decidedAt.localeCompare(a.decidedAt))[0];

    const decisionText = lastVote
      ? `${lastVote.decision.toUpperCase()} by ${lastVote.actorName}${
          lastVote.delegatedFrom ? ` (OOO delegate for ${lastVote.delegatedFrom})` : ""
        }: ${lastVote.comment}`
      : "Awaiting decision";

    decisionRows.push([
      s(item.itemId),
      s(item.itemName),
      s(item.vendor),
      s(item.department),
      s(item.currency),
      n(reqVal, 2),
      hasBudget ? n(budVal!, 2) : s("N/A"),
      f(`IF(ISNUMBER(G${rowNum}),F${rowNum}-G${rowNum},"N/A")`, varCached, 2),
      f(
        `IF(AND(ISNUMBER(G${rowNum}),G${rowNum}>0),(F${rowNum}-G${rowNum})/G${rowNum},"N/A")`,
        pctCached,
        3
      ),
      s(item.overallSeverity),
      s(item.overallStatus),
      s(activeStage ? activeStage.name : "Completed / Halted"),
      s(decisionText),
      s(item.updatedAt),
    ]);
  }

  // --- Sheet 3: Cross-Check Variances ---
  const varianceRows: XlsxCell[][] = [
    [
      s("Item ID", 1),
      s("Item Name", 1),
      s("Rev #", 1),
      s("Finding Code", 1),
      s("Severity", 1),
      s("Field", 1),
      s("Document Value", 1),
      s("Register Value", 1),
      s("Delta", 1),
      s("Detail / Evidence", 1),
    ],
  ];

  for (const item of state.items) {
    for (const finding of item.findings) {
      varianceRows.push([
        s(item.itemId),
        s(item.itemName),
        n(item.activeRevisionNumber),
        s(finding.code),
        s(finding.severity),
        s(finding.field),
        s(finding.documentValue),
        s(finding.registerValue),
        s(finding.deltaFormatted),
        s(finding.detail),
      ]);
    }
  }

  // --- Sheet 4: Chain Integrity (Full Canonical Audit Fields) ---
  const chainRows: XlsxCell[][] = [
    [
      s("Seq", 1),
      s("Event ID", 1),
      s("Item ID", 1),
      s("Event Type", 1),
      s("Actor ID", 1),
      s("Actor Name", 1),
      s("Stage ID", 1),
      s("Decision", 1),
      s("Comment", 1),
      s("Payload JSON", 1),
      s("Prev Hash", 1),
      s("Event Hash", 1),
      s("Created At (UTC)", 1),
    ],
  ];

  for (const ev of auditEvents) {
    chainRows.push([
      n(ev.seq),
      s(ev.eventId),
      s(ev.itemId),
      s(ev.eventType),
      s(ev.actorId),
      s(ev.actorName),
      s(ev.stageId ?? ""),
      s(ev.decision),
      s(ev.comment),
      s(ev.payloadJson),
      s(ev.prevHash),
      s(ev.eventHash),
      s(ev.createdAt),
    ]);
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet4.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Executive Summary" sheetId="1" r:id="rId1"/>
    <sheet name="Approval Decisions" sheetId="2" r:id="rId2"/>
    <sheet name="Cross-Check Variances" sheetId="3" r:id="rId3"/>
    <sheet name="Chain Integrity" sheetId="4" r:id="rId4"/>
  </sheets>
  <calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/>
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="4">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`;

  return zipSync({
    "[Content_Types].xml": strToU8(contentTypesXml),
    "_rels/.rels": strToU8(rootRelsXml),
    "xl/workbook.xml": strToU8(workbookXml),
    "xl/_rels/workbook.xml.rels": strToU8(workbookRelsXml),
    "xl/styles.xml": strToU8(stylesXml),
    "xl/worksheets/sheet1.xml": strToU8(
      buildWorksheetXml(summaryRows, [28, 16, 20, 22, 18, 16, 16])
    ),
    "xl/worksheets/sheet2.xml": strToU8(
      buildWorksheetXml(decisionRows, [14, 34, 24, 16, 10, 16, 16, 14, 12, 18, 18, 28, 36, 22])
    ),
    "xl/worksheets/sheet3.xml": strToU8(
      buildWorksheetXml(varianceRows, [14, 30, 8, 26, 16, 20, 24, 24, 16, 48])
    ),
    "xl/worksheets/sheet4.xml": strToU8(
      buildWorksheetXml(chainRows, [8, 36, 14, 22, 18, 22, 18, 18, 42, 40, 26, 26, 22])
    ),
  });
}
