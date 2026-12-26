import { formatMinorUnits } from "./money";
import type { DiscrepancySeverity } from "../shared/types";
import type {
  ExtractedPacketDocument,
  PacketCrossCheckFinding,
  RiskClauseMatch,
} from "../shared/workspace-types";
import { parseMessyMoneyToCents } from "./register-parser";

function normalizeEntity(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(llc|inc|ltd|corp|corporation|limited|gmbh|co|plc|lp)\b\.?/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

function parseFlexibleDate(raw: string): string | null {
  const s = raw.trim();
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(s);
  if (iso) return iso[1];

  const named = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2}),?\s+(\d{4})\b/i.exec(
    s
  );
  if (named) {
    const parsed = Date.parse(`${named[1]} ${named[2]}, ${named[3]} UTC`);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  }

  const slash = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(s);
  if (slash) {
    const m = Number(slash[1]);
    const d = Number(slash[2]);
    const y = Number(slash[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  return null;
}

export function extractPacketDocument(params: {
  text: string;
  pages?: Array<{ pageNumber: number; text: string }>;
  extractionConfidence?: "high" | "medium" | "low" | "none";
  extractionWarnings?: string[];
}): ExtractedPacketDocument {
  const pages =
    params.pages && params.pages.length > 0
      ? params.pages
      : [{ pageNumber: 1, text: params.text }];

  const extractionWarnings = [...(params.extractionWarnings ?? [])];
  const confidence = params.extractionConfidence ?? (params.text.trim() ? "high" : "none");

  let documentNumber: string | null = null;
  let poNumber: string | null = null;
  let counterparty: string | null = null;
  let currency: string | null = null;
  let subtotalCents: number | null = null;
  let taxCents: number | null = null;
  let discountCents: number | null = null;
  let primaryTotal: { cents: number; currency: string | null } | null = null;
  let secondaryTotal: { cents: number; currency: string | null } | null = null;
  let genericTotal: { cents: number; currency: string | null } | null = null;
  let effectiveDate: string | null = null;
  let dueDate: string | null = null;
  let paymentTerms: string | null = null;
  const lineItems: ExtractedPacketDocument["lineItems"] = [];
  const riskClauses: RiskClauseMatch[] = [];
  const seenRiskCodes = new Set<string>();

  for (const page of pages) {
    const lines = page.text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    for (const line of lines) {
      if (!documentNumber) {
        const docM = /\b(?:invoice|quote|quotation|sow|statement\s+of\s+work|order\s+form|proposal)\s*(?:#|no\.?|number|id)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,24})\b/i.exec(
          line
        );
        if (docM) documentNumber = docM[1];
      }

      if (!poNumber) {
        const poM = /\b(?:purchase\s+order|po)\s*(?:#|no\.?|number)?\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{2,24})\b/i.exec(
          line
        );
        if (poM && !/^(?:required|missing|none|tbd|n\/a|pending)$/i.test(poM[1])) {
          poNumber = poM[1];
        }
      }

      if (!counterparty) {
        const vendorM = /^(?:vendor\s*\/\s*counterparty|counterparty|vendor|supplier|contractor|from|billed\s+by)\s*:\s*(.+)$/i.exec(
          line
        );
        if (vendorM) counterparty = vendorM[1].trim();
      }

      if (!effectiveDate && /^(?:effective\s+date|start\s+date|invoice\s+date|issue\s+date|quote\s+date)\b/i.test(line)) {
        effectiveDate = parseFlexibleDate(line);
      }

      if (!dueDate && /^(?:target\s+delivery\s*\/\s*due\s+date|delivery\s+date|due\s+date|payment\s+due|valid\s+until|completion\s+date)\b/i.test(line)) {
        dueDate = parseFlexibleDate(line);
      }

      if (!paymentTerms) {
        const termsM = /\bpayment\s+terms\s*[:=-]\s*(net\s*\d+|due\s+on\s+receipt|prepaid|[a-z0-9\s-]{3,32})/i.exec(
          line
        ) ?? /\b(net\s*(?:10|15|30|45|60|90)|due\s+on\s+receipt)\b/i.exec(line);
        if (termsM) paymentTerms = termsM[1].trim();
      }

      // Subtotal / Tax / Discount
      const subM = /^(?:sub[\s-]?total)\s*[:=]?\s*(.+)$/i.exec(line);
      if (subM) {
        const parsed = parseMessyMoneyToCents(subM[1]);
        if (parsed.cents !== null) {
          subtotalCents = parsed.cents;
          if (parsed.currency && !currency) currency = parsed.currency;
        }
      }

      const taxM = /^(?:sales\s+tax|vat|gst|tax(?:\s*\([^)]+\))?)\s*[:=]?\s*(.+)$/i.exec(line);
      if (taxM) {
        const parsed = parseMessyMoneyToCents(taxM[1]);
        if (parsed.cents !== null) {
          taxCents = parsed.cents;
          if (parsed.currency && !currency) currency = parsed.currency;
        }
      }

      const discM = /^(?:discount|credit|rebate)\s*[:=]?\s*(.+)$/i.exec(line);
      if (discM) {
        const parsed = parseMessyMoneyToCents(discM[1]);
        if (parsed.cents !== null) {
          discountCents = Math.abs(parsed.cents);
          if (parsed.currency && !currency) currency = parsed.currency;
        }
      }

      // Precedence 1: Grand Total / Total Due / Amount Due / Balance Due
      const p1M = /^(?:grand\s+total|total\s+due|amount\s+due|balance\s+due|net\s+payable)\s*[:=]?\s*(.+)$/i.exec(
        line
      );
      if (p1M) {
        const parsed = parseMessyMoneyToCents(p1M[1], currency);
        if (parsed.cents !== null) {
          primaryTotal = { cents: parsed.cents, currency: parsed.currency };
        }
      }

      // Precedence 2: Total Contract Value / Total Fee / Invoice Total / Quote Total
      const p2M = /^(?:total\s+contract\s+value|total\s+fee|invoice\s+total|quote\s+total|stated\s+total|total\s+amount)\s*[:=]?\s*(.+)$/i.exec(
        line
      );
      if (p2M) {
        const parsed = parseMessyMoneyToCents(p2M[1], currency);
        if (parsed.cents !== null) {
          secondaryTotal = { cents: parsed.cents, currency: parsed.currency };
        }
      }

      // Precedence 3: Generic "Total:"
      const p3M = /^total\s*[:=]\s*(.+)$/i.exec(line);
      if (p3M) {
        const parsed = parseMessyMoneyToCents(p3M[1], currency);
        if (parsed.cents !== null) {
          genericTotal = { cents: parsed.cents, currency: parsed.currency };
        }
      }

      // Numbered, bulleted, or pipe-separated line items
      const bulletItem =
        /^(?:\d+[.)]|[-*•])\s+(.+?)(?:\s*[:|]\s*|\s{2,})([$€£¥]?\s*\d[\d.,]*(?:\s*(?:USD|EUR|GBP|CAD|AUD|JPY))?)\s*$/i.exec(
          line
        );
      if (bulletItem) {
        const parsed = parseMessyMoneyToCents(bulletItem[2]);
        if (parsed.cents !== null) {
          lineItems.push({
            description: bulletItem[1].trim(),
            amountCents: parsed.cents,
            pageNumber: page.pageNumber,
          });
          if (parsed.currency && !currency) currency = parsed.currency;
        }
      }

      // Risk clauses
      if (
        !seenRiskCodes.has("AUTO_RENEWAL") &&
        /\b(auto(?:matic(?:ally)?)?[\s-]+(?:\d+[\s-]*(?:month|year|day)[\s-]+)?(?:annual[\s-]+)?renew(?:al|s|ing)?|auto-renew(?:al|s|ing)?|evergreen\s+term)\b/i.test(line)
      ) {
        seenRiskCodes.add("AUTO_RENEWAL");
        riskClauses.push({
          code: "AUTO_RENEWAL",
          severity: "warning",
          headline: "Automatic renewal / evergreen clause detected",
          excerpt: line.slice(0, 220),
          pageNumber: page.pageNumber,
        });
      }

      if (
        !seenRiskCodes.has("UNCAPPED_LIABILITY") &&
        /\b(uncapped\s+liability|unlimited\s+liability|sole\s+and\s+unlimited\s+indemnif)/i.test(line)
      ) {
        seenRiskCodes.add("UNCAPPED_LIABILITY");
        riskClauses.push({
          code: "UNCAPPED_LIABILITY",
          severity: "blocked_warning",
          headline: "Uncapped liability or broad indemnification clause",
          excerpt: line.slice(0, 220),
          pageNumber: page.pageNumber,
        });
      }

      if (
        !seenRiskCodes.has("LATE_FEE") &&
        /\b(late\s+(?:fee|interest|charge)|1\.5%\s+per\s+month|18%\s+(?:apr|annual))\b/i.test(line)
      ) {
        seenRiskCodes.add("LATE_FEE");
        riskClauses.push({
          code: "LATE_FEE",
          severity: "warning",
          headline: "Late payment interest / penalty clause detected",
          excerpt: line.slice(0, 220),
          pageNumber: page.pageNumber,
        });
      }
    }
  }

  const selectedTotal = primaryTotal ?? secondaryTotal ?? genericTotal;
  let totalAmountCents = selectedTotal?.cents ?? null;
  if (selectedTotal?.currency) {
    currency = selectedTotal.currency;
  }
  const lineItemsSumCents =
    lineItems.length > 0 ? lineItems.reduce((sum, li) => sum + li.amountCents, 0) : null;

  if (totalAmountCents === null && subtotalCents !== null) {
    totalAmountCents = subtotalCents + (taxCents ?? 0) - (discountCents ?? 0);
  }
  if (totalAmountCents === null && lineItemsSumCents !== null) {
    totalAmountCents = lineItemsSumCents;
  }

  if (!currency) {
    const codeM = /\b(USD|EUR|GBP|CAD|AUD|JPY|CHF)\b/.exec(params.text);
    if (codeM) currency = codeM[1].toUpperCase();
    else if (params.text.includes("€")) currency = "EUR";
    else if (params.text.includes("£")) currency = "GBP";
    else if (params.text.includes("$")) currency = "USD";
  }

  return {
    documentNumber,
    poNumber,
    counterparty,
    currency,
    subtotalCents,
    taxCents,
    discountCents,
    totalAmountCents,
    effectiveDate,
    dueDate,
    paymentTerms,
    lineItems,
    lineItemsSumCents,
    riskClauses,
    extractionConfidence: confidence,
    extractionWarnings,
    pageCount: pages.length,
  };
}

export function crossCheckPacketDocument(params: {
  extracted: ExtractedPacketDocument;
  item: {
    currency: string;
    requestedCents: number;
    budgetCents: number | null;
    dueDate: string;
    vendor: string;
    poNumber: string | null;
  };
  documentLabel?: string;
}): {
  overallSeverity: DiscrepancySeverity;
  findings: PacketCrossCheckFinding[];
} {
  const findings: PacketCrossCheckFinding[] = [];
  const docLabel = params.documentLabel ?? "Document";
  const regCcy = (params.item.currency || "USD").toUpperCase();
  const docCcy = (params.extracted.currency ?? regCcy).toUpperCase();

  if (
    params.extracted.extractionConfidence === "none" ||
    params.extracted.extractionConfidence === "low" ||
    params.extracted.totalAmountCents === null
  ) {
    findings.push({
      code: "EXTRACTION_INCOMPLETE",
      severity: "warning",
      field: "Document Extraction",
      documentValue:
        params.extracted.totalAmountCents === null
          ? "Total not found"
          : params.extracted.extractionConfidence.toUpperCase(),
      registerValue: "Verifiable document total required",
      deltaFormatted: "Manual check needed",
      headline:
        params.extracted.totalAmountCents === null
          ? `Document total could not be extracted from ${docLabel} — confirm amounts manually before approving.`
          : `Incomplete text extraction (${params.extracted.extractionConfidence}) — confirm totals manually before approving.`,
      detail:
        params.extracted.extractionWarnings.join(" ") ||
        "Missing or low-confidence extracted total; automated match cannot be certified.",
    });
  }

  const currencyMismatch =
    Boolean(params.extracted.currency) && docCcy !== regCcy;
  if (currencyMismatch) {
    findings.push({
      code: "CURRENCY_MISMATCH",
      severity: "blocked_warning",
      field: "Currency",
      documentValue: docCcy,
      registerValue: regCcy,
      deltaFormatted: `${docCcy} ≠ ${regCcy}`,
      headline: `Currency Mismatch: ${docLabel} is billed in ${docCcy} while register lists ${regCcy}.`,
      detail: "Confirm FX rate or request a quote denominated in the approved budget currency.",
    });
  }

  // Only compare amounts in the same currency to avoid misleading cross-currency math
  if (!currencyMismatch && params.extracted.totalAmountCents !== null) {
    if (params.item.budgetCents !== null && params.item.budgetCents >= 0) {
      const overCents = params.extracted.totalAmountCents - params.item.budgetCents;
      if (overCents > 0) {
        const pct =
          params.item.budgetCents > 0
            ? `+${((overCents / params.item.budgetCents) * 100).toFixed(1)}%`
            : "over $0 budget";
        findings.push({
          code: "BUDGET_EXCEEDED",
          severity: "blocked_warning",
          field: "Budget",
          documentValue: formatMinorUnits(params.extracted.totalAmountCents, docCcy),
          registerValue: formatMinorUnits(params.item.budgetCents, regCcy),
          deltaFormatted: `${formatMinorUnits(overCents, docCcy, { signed: true })} (${pct})`,
          headline: `${docLabel} exceeds approved budget by ${formatMinorUnits(overCents, docCcy, { signed: true })} (${pct}).`,
          detail: `Document total ${formatMinorUnits(params.extracted.totalAmountCents, docCcy)} vs approved budget ${formatMinorUnits(params.item.budgetCents, regCcy)}.`,
        });
      }
    }

    const reqDelta = params.extracted.totalAmountCents - params.item.requestedCents;
    if (reqDelta !== 0) {
      const pct =
        params.item.requestedCents > 0
          ? `${reqDelta > 0 ? "+" : ""}${((reqDelta / params.item.requestedCents) * 100).toFixed(1)}%`
          : "N/A";
      findings.push({
        code: "AMOUNT_MISMATCH",
        severity: Math.abs(reqDelta) >= 10_000 ? "blocked_warning" : "warning",
        field: "Requested Amount",
        documentValue: formatMinorUnits(params.extracted.totalAmountCents, docCcy),
        registerValue: formatMinorUnits(params.item.requestedCents, regCcy),
        deltaFormatted: `${formatMinorUnits(reqDelta, docCcy, { signed: true })} (${pct})`,
        headline: `${docLabel} total disagrees with register amount by ${formatMinorUnits(reqDelta, docCcy, { signed: true })}.`,
        detail: `Document states ${formatMinorUnits(params.extracted.totalAmountCents, docCcy)} vs register ${formatMinorUnits(params.item.requestedCents, regCcy)}.`,
      });
    }
  }

  // Subtotal + Tax - Discount arithmetic check
  if (
    params.extracted.totalAmountCents !== null &&
    params.extracted.subtotalCents !== null &&
    (params.extracted.taxCents !== null || params.extracted.discountCents !== null)
  ) {
    const computed =
      params.extracted.subtotalCents +
      (params.extracted.taxCents ?? 0) -
      (params.extracted.discountCents ?? 0);
    const diff = params.extracted.totalAmountCents - computed;
    if (Math.abs(diff) > 1) {
      findings.push({
        code: "SUBTOTAL_TAX_MISMATCH",
        severity: "blocked_warning",
        field: "Subtotal + Tax Math",
        documentValue: formatMinorUnits(params.extracted.totalAmountCents, docCcy),
        registerValue: `Computed ${formatMinorUnits(computed, docCcy)}`,
        deltaFormatted: formatMinorUnits(diff, docCcy, { signed: true }),
        headline: `Document arithmetic mismatch: subtotal + tax - discount equals ${formatMinorUnits(computed, docCcy)}, not ${formatMinorUnits(params.extracted.totalAmountCents, docCcy)}.`,
        detail: "Request a corrected vendor invoice before approving payment.",
      });
    }
  }

  // Line-item sum check (only when no separate tax/discount explains the difference)
  if (
    params.extracted.totalAmountCents !== null &&
    params.extracted.lineItemsSumCents !== null &&
    params.extracted.lineItems.length >= 2 &&
    params.extracted.taxCents === null &&
    params.extracted.discountCents === null &&
    params.extracted.totalAmountCents !== params.extracted.lineItemsSumCents
  ) {
    const diff = params.extracted.totalAmountCents - params.extracted.lineItemsSumCents;
    findings.push({
      code: "LINE_ITEM_SUM_MISMATCH",
      severity: "blocked_warning",
      field: "Line-Item Sum",
      documentValue: formatMinorUnits(params.extracted.totalAmountCents, docCcy),
      registerValue: `Sum of ${params.extracted.lineItems.length} items = ${formatMinorUnits(params.extracted.lineItemsSumCents, docCcy)}`,
      deltaFormatted: formatMinorUnits(diff, docCcy, { signed: true }),
      headline: `Itemized lines sum to ${formatMinorUnits(params.extracted.lineItemsSumCents, docCcy)}, disagreeing with stated total ${formatMinorUnits(params.extracted.totalAmountCents, docCcy)}.`,
      detail: `Arithmetic variance of ${formatMinorUnits(diff, docCcy, { signed: true })} across itemized deliverables.`,
    });
  }

  // PO check
  if (params.item.poNumber && !params.extracted.poNumber) {
    findings.push({
      code: "PO_MISSING",
      severity: "warning",
      field: "Purchase Order",
      documentValue: "Not found in document",
      registerValue: params.item.poNumber,
      deltaFormatted: "Missing PO",
      headline: `Missing Purchase Order reference (${params.item.poNumber}) on attached ${docLabel}.`,
      detail: "Ask the vendor to reference the approved PO number before disbursement.",
    });
  } else if (
    params.item.poNumber &&
    params.extracted.poNumber &&
    params.item.poNumber.trim().toUpperCase() !== params.extracted.poNumber.trim().toUpperCase()
  ) {
    findings.push({
      code: "PO_MISMATCH",
      severity: "blocked_warning",
      field: "Purchase Order",
      documentValue: params.extracted.poNumber,
      registerValue: params.item.poNumber,
      deltaFormatted: "PO mismatch",
      headline: `PO number mismatch: document cites ${params.extracted.poNumber}, register expects ${params.item.poNumber}.`,
      detail: "Verify whether this invoice belongs to a different purchase order.",
    });
  }

  // Due date check
  if (params.extracted.dueDate && params.item.dueDate && params.extracted.dueDate > params.item.dueDate) {
    const days = Math.round(
      (Date.parse(params.extracted.dueDate) - Date.parse(params.item.dueDate)) / 86_400_000
    );
    if (Number.isFinite(days) && days > 0) {
      findings.push({
        code: "DUE_DATE_CONFLICT",
        severity: "warning",
        field: "Due Date",
        documentValue: params.extracted.dueDate,
        registerValue: params.item.dueDate,
        deltaFormatted: `+${days}d late`,
        headline: `Delivery/due date (${params.extracted.dueDate}) is ${days} day(s) after register target (${params.item.dueDate}).`,
        detail: "Confirm schedule impact or update the register target date.",
      });
    }
  }

  // Counterparty check
  if (params.extracted.counterparty && params.item.vendor && params.item.vendor !== "Unspecified Vendor") {
    const a = normalizeEntity(params.extracted.counterparty);
    const b = normalizeEntity(params.item.vendor);
    if (a && b && !a.includes(b) && !b.includes(a)) {
      findings.push({
        code: "COUNTERPARTY_MISMATCH",
        severity: "warning",
        field: "Vendor / Counterparty",
        documentValue: params.extracted.counterparty,
        registerValue: params.item.vendor,
        deltaFormatted: "Entity mismatch",
        headline: `Vendor mismatch: document names "${params.extracted.counterparty}" while register lists "${params.item.vendor}".`,
        detail: "Confirm legal entity or authorized billing subsidiary before payment.",
      });
    }
  }

  // Risk clauses
  for (const clause of params.extracted.riskClauses) {
    findings.push({
      code: "RISK_CLAUSE_FLAGGED",
      severity: clause.severity,
      field: `Contract Clause (${clause.code})`,
      documentValue: clause.excerpt,
      registerValue: "Standard terms expected",
      deltaFormatted: clause.code.replace(/_/g, " "),
      headline: clause.headline,
      detail: `Page ${clause.pageNumber ?? 1}: "${clause.excerpt}"`,
      pageNumber: clause.pageNumber,
    });
  }

  let overallSeverity: DiscrepancySeverity = "matched";
  if (findings.some((f) => f.severity === "blocked_warning")) {
    overallSeverity = "blocked_warning";
  } else if (findings.some((f) => f.severity === "warning")) {
    overallSeverity = "warning";
  }

  if (findings.length === 0) {
    const totalFmt =
      params.extracted.totalAmountCents !== null
        ? formatMinorUnits(params.extracted.totalAmountCents, docCcy)
        : "N/A";
    findings.push({
      code: "ALL_CHECKS_MATCHED",
      severity: "matched",
      field: "Amount, Budget, Currency & Terms",
      documentValue: totalFmt,
      registerValue:
        params.item.budgetCents !== null
          ? `Budget ${formatMinorUnits(params.item.budgetCents, regCcy)}`
          : formatMinorUnits(params.item.requestedCents, regCcy),
      deltaFormatted: "$0 (0.0%)",
      headline: `Verified Match: ${docLabel} (${totalFmt}) aligns with register amounts, currency, PO, and terms.`,
      detail: "No amount, currency, arithmetic, PO, or risk-clause discrepancies detected.",
    });
  }

  return { overallSeverity, findings };
}
