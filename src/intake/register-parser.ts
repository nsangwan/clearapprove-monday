import type { IngestSummaryReport, WorkspaceApprovalItem } from "../shared/workspace-types";
import { isZeroDecimalCurrency } from "./money";
import { parseXlsxWorkbook } from "./xlsx-reader";

export const MAX_REGISTER_ITEMS = 200;

export type CanonicalRegisterColumn =
  | "itemId"
  | "itemName"
  | "vendor"
  | "requested"
  | "budget"
  | "currency"
  | "department"
  | "vendorTier"
  | "dueDate"
  | "poNumber"
  | "status";

const HEADER_SYNONYMS: Record<CanonicalRegisterColumn, RegExp[]> = {
  itemId: [/^req(?:uest)?\s*(?:#|id|no\.?|num)?$/i, /^item\s*(?:#|id|no\.?)?$/i, /^pulse\s*id$/i, /^id$/i, /^ref(?:erence)?\s*(?:#|id)?$/i],
  itemName: [/^(?:item|request|project|purchase|line)\s*(?:name|title|description)?$/i, /^description$/i, /^summary$/i, /^title$/i, /^subject$/i],
  vendor: [/^(?:vendor|supplier|counterparty|payee|merchant|contractor)(?:\s*name)?$/i],
  requested: [/^(?:requested(?:\s*(?:amount|total|spend|cost|value))?|amount|quote\s*total|total\s*(?:cost|amount|spend|fee)?|invoice\s*amount|spend|cost|price|value)$/i],
  budget: [/^(?:approved\s*)?budget(?:\s*cap|\s*limit)?$/i, /^cap$/i, /^allocation$/i, /^planned\s*(?:spend|amount)$/i],
  currency: [/^(?:currency|ccy|curr)$/i],
  department: [/^(?:department|dept|cost\s*center|team|business\s*unit|division)$/i],
  vendorTier: [/^(?:vendor|supplier)\s*(?:tier|type|status|class)$/i, /^tier$/i],
  dueDate: [/^(?:due|target|delivery|needed\s*by|payment)\s*date$/i, /^deadline$/i],
  poNumber: [/^po\s*(?:#|no\.?|num|number)?$/i, /^purchase\s*order(?:\s*#|\s*number)?$/i],
  status: [/^(?:status|stage|approval\s*status|state)$/i],
};

function detectDelimiter(text: string): string {
  const firstLines = text.split(/\r?\n/).slice(0, 5).join("\n");
  const tabs = (firstLines.match(/\t/g) ?? []).length;
  const semis = (firstLines.match(/;/g) ?? []).length;
  const commas = (firstLines.match(/,/g) ?? []).length;
  if (tabs > commas && tabs >= semis) return "\t";
  if (semis > commas && semis > tabs) return ";";
  return ",";
}

export function parseDelimitedText(raw: string): Array<{ rowNumber: number; cells: string[] }> {
  const text = raw.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(text);
  const rows: Array<{ rowNumber: number; cells: string[] }> = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let rowNumber = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push({ rowNumber, cells: row });
      }
      row = [];
      field = "";
      rowNumber++;
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) {
      rows.push({ rowNumber, cells: row });
    }
  }
  return rows;
}

export function parseMessyMoneyToCents(raw: string, currencyHint?: string | null): {
  cents: number | null;
  currency: string | null;
  ambiguous: boolean;
} {
  const trimmed = raw.trim();
  if (!trimmed || /^[-—–n/a]+$/i.test(trimmed)) {
    return { cents: null, currency: null, ambiguous: false };
  }

  let currency: string | null = null;
  const codeMatch = /\b(USD|EUR|GBP|CAD|AUD|JPY|CHF)\b/i.exec(trimmed);
  if (codeMatch) currency = codeMatch[1].toUpperCase();
  else if (trimmed.includes("€")) currency = "EUR";
  else if (trimmed.includes("£")) currency = "GBP";
  else if (trimmed.includes("¥")) currency = "JPY";
  else if (trimmed.includes("$")) currency = "USD";

  const isParenNegative = /^\(.*\)$/.test(trimmed);
  let cleaned = trimmed
    .replace(/[()]/g, "")
    .replace(/\b(USD|EUR|GBP|CAD|AUD|JPY|CHF)\b/gi, "")
    .replace(/[$€£¥\s]/g, "");

  let multiplier = 1;
  if (/k$/i.test(cleaned)) {
    multiplier = 1_000;
    cleaned = cleaned.slice(0, -1);
  } else if (/m$/i.test(cleaned)) {
    multiplier = 1_000_000;
    cleaned = cleaned.slice(0, -1);
  }

  const sign = isParenNegative || cleaned.startsWith("-") ? -1 : 1;
  cleaned = cleaned.replace(/^[+-]/, "");

  // Distinguish EU format (18.400,50 or 3.200,00) vs US format (18,400.50)
  const euMatch = /^(\d{1,3}(?:\.\d{3})+|\d+),(\d{1,2})$/.exec(cleaned);
  let normalized: string;
  let ambiguous = false;
  if (euMatch) {
    normalized = `${euMatch[1].replace(/\./g, "")}.${euMatch[2]}`;
  } else if (/^\d{1,3},\d{3}$/.test(cleaned) && currency === "EUR") {
    // e.g. "1,234" in EUR could be 1234 or 1.234
    ambiguous = true;
    normalized = cleaned.replace(/,/g, "");
  } else {
    normalized = cleaned.replace(/,/g, "");
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) {
    return { cents: null, currency, ambiguous: false };
  }

  const effectiveCurrency = currency ?? currencyHint ?? "USD";
  const isZeroDecimal = isZeroDecimalCurrency(effectiveCurrency);
  const scaled = num * multiplier;
  const minorUnits = isZeroDecimal ? Math.round(scaled) : Math.round(scaled * 100);
  if (!Number.isSafeInteger(minorUnits)) {
    return { cents: null, currency, ambiguous: false };
  }
  return { cents: sign * minorUnits, currency, ambiguous };
}

function normalizeDateString(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (slash) {
    const m = Number(slash[1]);
    const d = Number(slash[2]);
    const y = Number(slash[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return s;
}

function normalizeVendorTier(raw: string): WorkspaceApprovalItem["vendorTier"] {
  const s = raw.trim().toLowerCase();
  if (s.includes("new") || s.includes("unapproved") || s.includes("first")) return "New";
  if (s.includes("strategic") || s.includes("tier 1") || s.includes("critical")) return "Strategic";
  if (s.includes("preferred") || s.includes("approved")) return "Preferred";
  return "Existing";
}

function isSummaryRow(cells: string[]): boolean {
  const nonEmpty = cells.map((c) => c.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return true;
  const first = nonEmpty[0].toLowerCase();
  return /^(?:total|grand\s*total|sub\s*total|subtotal|sum|summary|page\s*\d+)\b/.test(first);
}

function mapHeaders(headerCells: string[]): {
  indexByField: Partial<Record<CanonicalRegisterColumn, number>>;
  mappingLabels: Record<string, string>;
} {
  const indexByField: Partial<Record<CanonicalRegisterColumn, number>> = {};
  const mappingLabels: Record<string, string> = {};

  headerCells.forEach((rawHeader, colIdx) => {
    const h = rawHeader.trim();
    if (!h) return;
    for (const [field, patterns] of Object.entries(HEADER_SYNONYMS) as Array<
      [CanonicalRegisterColumn, RegExp[]]
    >) {
      if (indexByField[field] !== undefined) continue;
      if (patterns.some((re) => re.test(h))) {
        indexByField[field] = colIdx;
        mappingLabels[field] = h;
        break;
      }
    }
  });

  return { indexByField, mappingLabels };
}

export interface ParsedRegisterResult {
  items: Array<{
    itemId: string;
    itemName: string;
    vendor: string;
    department: string;
    vendorTier: WorkspaceApprovalItem["vendorTier"];
    currency: string;
    requestedCents: number;
    budgetCents: number | null;
    poNumber: string | null;
    dueDate: string;
    sourceRowNumber: number;
  }>;
  report: IngestSummaryReport;
}

export function parseApprovalRegisterRows(params: {
  rows: Array<{ rowNumber: number; cells: string[] }>;
  fileName: string;
  sourceKind: "xlsx" | "csv" | "tsv";
  sheetName?: string;
  availableSheets?: string[];
  extraWarnings?: string[];
}): ParsedRegisterResult {
  const warnings = [...(params.extraWarnings ?? [])];
  if (params.rows.length < 2) {
    throw new Error("Approval register must contain a header row and at least one data row.");
  }

  // Find the best header row in top 5 rows
  let headerRowIdx = 0;
  let bestScore = -1;
  let bestMap = mapHeaders(params.rows[0].cells);
  for (let i = 0; i < Math.min(5, params.rows.length - 1); i++) {
    const candidate = mapHeaders(params.rows[i].cells);
    const score = Object.keys(candidate.indexByField).length;
    if (score > bestScore) {
      bestScore = score;
      headerRowIdx = i;
      bestMap = candidate;
    }
  }

  if (bestScore < 2) {
    warnings.push(
      "Header row had low column-name confidence; verify mapped columns before finalizing approvals."
    );
  }

  const idx = bestMap.indexByField;
  const seenIds = new Set<string>();
  let skippedSummaryRows = 0;
  const items: ParsedRegisterResult["items"] = [];

  for (let i = headerRowIdx + 1; i < params.rows.length; i++) {
    const { rowNumber, cells } = params.rows[i];
    if (isSummaryRow(cells)) {
      skippedSummaryRows++;
      continue;
    }
    if (items.length >= MAX_REGISTER_ITEMS) {
      warnings.push(
        `Truncated import at ${MAX_REGISTER_ITEMS} items (workspace row cap). Split larger registers by department.`
      );
      break;
    }

    const read = (field: CanonicalRegisterColumn): string => {
      const col = idx[field];
      return col !== undefined ? (cells[col] ?? "").trim() : "";
    };

    const rawId = read("itemId") || `ROW-${rowNumber}`;
    let itemId = rawId;
    if (seenIds.has(itemId)) {
      warnings.push(`Duplicate item ID "${rawId}" on row ${rowNumber}; disambiguated as "${rawId}-r${rowNumber}".`);
      itemId = `${rawId}-r${rowNumber}`;
    }
    seenIds.add(itemId);

    const itemName = read("itemName") || read("vendor") || `Approval Item ${itemId}`;
    const vendor = read("vendor") || "Unspecified Vendor";
    const department = read("department") || "Operations";
    const vendorTier = normalizeVendorTier(read("vendorTier"));
    const explicitCurrency = read("currency").toUpperCase();
    const validExplicitCcy = explicitCurrency && /^[A-Z]{3}$/.test(explicitCurrency) ? explicitCurrency : null;

    const parsedReq = parseMessyMoneyToCents(read("requested"), validExplicitCcy);
    const parsedBud = parseMessyMoneyToCents(read("budget"), validExplicitCcy);
    if (parsedReq.ambiguous || parsedBud.ambiguous) {
      warnings.push(`Row ${rowNumber} (${itemId}): ambiguous decimal/thousands separator detected; verify exact amount.`);
    }

    const currency =
      validExplicitCcy ??
      parsedReq.currency ??
      parsedBud.currency ??
      "USD";

    const requestedCents = parsedReq.cents ?? 0;
    const budgetCents = parsedBud.cents;
    if (parsedReq.cents === null) {
      warnings.push(`Row ${rowNumber} (${itemId}): missing or unparseable requested amount (defaulted to $0).`);
    }
    if (budgetCents === null) {
      warnings.push(`Row ${rowNumber} (${itemId}): no approved budget column value provided.`);
    }

    const poNumber = read("poNumber") || null;
    const dueDate = normalizeDateString(read("dueDate"));

    items.push({
      itemId,
      itemName,
      vendor,
      department,
      vendorTier,
      currency,
      requestedCents,
      budgetCents,
      poNumber,
      dueDate,
      sourceRowNumber: rowNumber,
    });
  }

  return {
    items,
    report: {
      sourceFileName: params.fileName,
      sourceKind: params.sourceKind,
      sheetName: params.sheetName,
      availableSheets: params.availableSheets,
      parsedItemCount: items.length,
      skippedSummaryRows,
      warnings,
      columnMapping: bestMap.mappingLabels,
      ingestedAt: new Date().toISOString(),
    },
  };
}

export function parseApprovalRegisterFile(params: {
  fileName: string;
  bytes?: Uint8Array;
  text?: string;
  preferredSheet?: string;
}): ParsedRegisterResult {
  const lower = params.fileName.toLowerCase();
  if (lower.endsWith(".xlsx")) {
    if (!params.bytes) throw new Error("Binary bytes required to parse .xlsx workbook.");
    const wb = parseXlsxWorkbook(params.bytes);
    const chosen =
      (params.preferredSheet
        ? wb.sheets.find((s) => s.name === params.preferredSheet)
        : undefined) ?? wb.sheets.find((s) => s.rows.length >= 2) ?? wb.sheets[0];
    if (!chosen) {
      throw new Error("No worksheet with approval rows found in this .xlsx workbook.");
    }
    return parseApprovalRegisterRows({
      rows: chosen.rows,
      fileName: params.fileName,
      sourceKind: "xlsx",
      sheetName: chosen.name,
      availableSheets: wb.sheets.map((s) => s.name),
      extraWarnings: [...wb.warnings, ...chosen.warnings],
    });
  }

  const rawText =
    params.text ?? (params.bytes ? new TextDecoder("utf-8").decode(params.bytes) : "");
  const rows = parseDelimitedText(rawText);
  return parseApprovalRegisterRows({
    rows,
    fileName: params.fileName,
    sourceKind: lower.endsWith(".tsv") ? "tsv" : "csv",
  });
}
