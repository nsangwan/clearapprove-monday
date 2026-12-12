import type {
  AttachmentCrossCheckResult,
  DiscrepancyFinding,
  DiscrepancySeverity,
  ExtractedDocumentFields,
  ExtractedLineItem,
} from "../shared/types";
import { estimateTokenCount, type AiRunFn } from "./compile-rule";

const CURRENCY_SYMBOL_MAP: Record<string, string> = {
  $: "USD",
  "€": "EUR",
  "£": "GBP",
  "¥": "JPY",
};

/**
 * Penny-exact integer cents parser without IEEE-754 float multiplication drift.
 */
export function parseMoneyToCents(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    const fixed = input.toFixed(2);
    return parseMoneyToCents(fixed);
  }

  const trimmed = input.trim();
  if (!trimmed) return null;

  const cleaned = trimmed
    .replace(/\b(USD|EUR|GBP|CAD|AUD|JPY|CHF)\b/gi, "")
    .replace(/[$€£¥,\s]/g, "");

  const match = /^(-?)(\d+)(?:\.(\d{1,2})\d*)?$/.exec(cleaned);
  if (!match) return null;

  const sign = match[1] === "-" ? -1 : 1;
  const wholeDollars = Number(match[2]);
  const fracStr = (match[3] ?? "").padEnd(2, "0");
  const centsPart = Number(fracStr);

  if (!Number.isSafeInteger(wholeDollars) || !Number.isSafeInteger(centsPart)) {
    return null;
  }
  return sign * (wholeDollars * 100 + centsPart);
}

export function formatMoneyCents(
  cents: number,
  currency: string = "USD",
  options?: { signed?: boolean }
): string {
  const signPrefix =
    cents < 0 ? "-" : options?.signed && cents > 0 ? "+" : "";
  const absCents = Math.abs(cents);
  const dollars = Math.floor(absCents / 100);
  const remainder = absCents % 100;

  const symbol =
    currency === "EUR" ? "€" : currency === "GBP" ? "£" : "$";
  const dollarsFormatted = dollars.toLocaleString("en-US");
  const fracPart =
    remainder === 0 ? "" : `.${String(remainder).padStart(2, "0")}`;

  return `${signPrefix}${symbol}${dollarsFormatted}${fracPart} ${currency}`.trim();
}

export function formatDeltaShort(cents: number, currency: string = "USD"): string {
  const signPrefix = cents < 0 ? "-" : cents > 0 ? "+" : "";
  const absCents = Math.abs(cents);
  const dollars = Math.floor(absCents / 100);
  const remainder = absCents % 100;
  const symbol =
    currency === "EUR" ? "€" : currency === "GBP" ? "£" : "$";
  const fracPart =
    remainder === 0 ? "" : `.${String(remainder).padStart(2, "0")}`;
  return `${signPrefix}${symbol}${dollars.toLocaleString("en-US")}${fracPart}`;
}

export function extractDocumentFieldsDeterministically(
  documentText: string
): ExtractedDocumentFields {
  const lines = documentText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let totalAmountCents: number | null = null;
  let currency: string | null = null;
  let effectiveDate: string | null = null;
  let dueDate: string | null = null;
  let counterparty: string | null = null;
  let paymentTerms: string | null = null;
  const lineItems: ExtractedLineItem[] = [];

  for (const line of lines) {
    // Counterparty / Vendor
    const vendorMatch =
      /^(?:vendor\s*\/\s*counterparty|counterparty|vendor|supplier|contractor)\s*:\s*(.+)$/i.exec(
        line
      );
    if (vendorMatch && !counterparty) {
      counterparty = vendorMatch[1].trim();
    }

    // Effective Date
    const effMatch =
      /^(?:effective\s+date|start\s+date|invoice\s+date)\s*:\s*(\d{4}-\d{2}-\d{2})/i.exec(
        line
      );
    if (effMatch && !effectiveDate) {
      effectiveDate = effMatch[1];
    }

    // Due / Delivery Date
    const dueMatch =
      /^(?:target\s+delivery\s*\/\s*due\s+date|delivery\s+date|due\s+date|completion\s+date)\s*:\s*(\d{4}-\d{2}-\d{2})/i.exec(
        line
      );
    if (dueMatch && !dueDate) {
      dueDate = dueMatch[1];
    }

    // Payment Terms
    const termsMatch = /payment\s+terms\s*:\s*(net\s*\d+|due\s+on\s+receipt|[a-z0-9\s-]+)/i.exec(
      line
    );
    if (termsMatch && !paymentTerms) {
      paymentTerms = termsMatch[1].trim();
    }

    // Numbered or bulleted line items: "1. External API ... : $9,600.00 USD"
    const itemMatch =
      /^(?:\d+[.)]|[-*•])\s+(.+?):\s*([$€£¥]?\s*\d[\d,]*(?:\.\d{1,2})?)\s*(USD|EUR|GBP|CAD|AUD)?\b/i.exec(
        line
      );
    if (itemMatch) {
      const amtCents = parseMoneyToCents(itemMatch[2]);
      if (amtCents !== null) {
        lineItems.push({
          description: itemMatch[1].trim(),
          amountCents: amtCents,
        });
        if (!currency) {
          currency = detectCurrency(itemMatch[2], itemMatch[3]);
        }
      }
    }

    // Total line: "Total Fee: $18,400.00 USD" / "Total Due: ..." / "Grand Total: ..."
    const totalMatch =
      /^(?:grand\s+total|total\s+fee|total\s+due|total\s+amount|total\s+contract\s+value|stated\s+total|invoice\s+total|total)\s*:\s*([$€£¥]?\s*\d[\d,]*(?:\.\d{1,2})?)\s*(USD|EUR|GBP|CAD|AUD)?\b/i.exec(
        line
      );
    if (totalMatch) {
      const parsed = parseMoneyToCents(totalMatch[1]);
      if (parsed !== null) {
        totalAmountCents = parsed;
        const detected = detectCurrency(totalMatch[1], totalMatch[2]);
        if (detected) currency = detected;
      }
    }
  }

  // Fallback scan if total wasn't on a dedicated header line
  if (totalAmountCents === null) {
    const inlineTotal =
      /\b(?:total(?:\s+fee|\s+due|\s+amount)?)\s*[:=]?\s*([$€£¥]?\s*\d[\d,]*(?:\.\d{1,2})?)\s*(USD|EUR|GBP|CAD|AUD)?\b/i.exec(
        documentText
      );
    if (inlineTotal) {
      totalAmountCents = parseMoneyToCents(inlineTotal[1]);
      currency = currency ?? detectCurrency(inlineTotal[1], inlineTotal[2]);
    }
  }

  if (!currency) {
    const codeMatch = /\b(USD|EUR|GBP|CAD|AUD)\b/.exec(documentText);
    if (codeMatch) currency = codeMatch[1].toUpperCase();
    else if (documentText.includes("€")) currency = "EUR";
    else if (documentText.includes("£")) currency = "GBP";
    else if (documentText.includes("$")) currency = "USD";
  }

  const lineItemsSumCents =
    lineItems.length > 0
      ? lineItems.reduce((acc, item) => acc + item.amountCents, 0)
      : null;

  if (totalAmountCents === null && lineItemsSumCents !== null) {
    totalAmountCents = lineItemsSumCents;
  }

  return {
    totalAmountCents,
    currency,
    effectiveDate,
    dueDate,
    counterparty,
    paymentTerms,
    lineItems,
    lineItemsSumCents,
  };
}

function detectCurrency(amountChunk: string, explicitCode?: string): string | null {
  if (explicitCode && explicitCode.trim()) {
    return explicitCode.trim().toUpperCase();
  }
  for (const [sym, code] of Object.entries(CURRENCY_SYMBOL_MAP)) {
    if (amountChunk.includes(sym)) return code;
  }
  return null;
}

export interface BoardColumnsForVerification {
  budgetDollars?: number;
  amountDollars?: number;
  budgetCents?: number;
  amountCents?: number;
  currency?: string;
  dueDate?: string;
  counterparty?: string;
  documentLabel?: string; // e.g., "SOW" or "Invoice"
}

export function crossCheckAttachmentAgainstColumns(
  extracted: ExtractedDocumentFields,
  columns: BoardColumnsForVerification
): AttachmentCrossCheckResult {
  const findings: DiscrepancyFinding[] = [];
  const boardCurrency = (columns.currency ?? "USD").toUpperCase();
  const docCurrency = (extracted.currency ?? boardCurrency).toUpperCase();
  const docKind = columns.documentLabel ?? "SOW";

  const budgetCents =
    columns.budgetCents ??
    (columns.budgetDollars !== undefined
      ? parseMoneyToCents(columns.budgetDollars) ?? undefined
      : undefined);

  const amountCents =
    columns.amountCents ??
    (columns.amountDollars !== undefined
      ? parseMoneyToCents(columns.amountDollars) ?? undefined
      : undefined);

  // 1. Currency cross-check
  if (extracted.currency && columns.currency && docCurrency !== boardCurrency) {
    findings.push({
      code: "CURRENCY_MISMATCH",
      severity: "blocked_warning",
      field: "Currency",
      attachmentValue: docCurrency,
      boardColumnValue: boardCurrency,
      deltaFormatted: `${docCurrency} ≠ ${boardCurrency}`,
      headline: `Blocked Warning: Attached ${docKind} is billed in ${docCurrency}, which does not match monday.com board Currency column (${boardCurrency}).`,
      detail: `Approving without FX conversion or a ${boardCurrency}-denominated quote can cause unhedged settlement variance in Finance ERP sync.`,
    });
  }

  // 2. Budget column penny-exact check
  if (extracted.totalAmountCents !== null && budgetCents !== undefined && budgetCents > 0) {
    const deltaCents = extracted.totalAmountCents - budgetCents;
    if (deltaCents > 0) {
      const pct = ((deltaCents / budgetCents) * 100).toFixed(1);
      const attFmt = formatMoneyCents(extracted.totalAmountCents, docCurrency);
      const budFmt = formatMoneyCents(budgetCents, boardCurrency);
      const deltaFmt = formatDeltaShort(deltaCents, docCurrency);
      findings.push({
        code: "BUDGET_EXCEEDED",
        severity: "blocked_warning",
        field: "Budget",
        attachmentValue: attFmt,
        boardColumnValue: budFmt,
        deltaFormatted: `${deltaFmt} (+${pct}%)`,
        headline: `Blocked Warning: Attached ${docKind} totals ${attFmt}, exceeding board Budget column ${budFmt} by ${deltaFmt} (+${pct}%)`,
        detail: `Exact penny delta: +${deltaCents.toLocaleString("en-US")} cents over approved Monday Budget column.`,
      });
    }
  }

  // 3. Board Amount column vs Attachment Total check
  if (extracted.totalAmountCents !== null && amountCents !== undefined) {
    const deltaCents = extracted.totalAmountCents - amountCents;
    if (deltaCents !== 0) {
      const pct =
        amountCents > 0
          ? `${deltaCents > 0 ? "+" : ""}${((deltaCents / amountCents) * 100).toFixed(1)}%`
          : "N/A";
      const attFmt = formatMoneyCents(extracted.totalAmountCents, docCurrency);
      const colFmt = formatMoneyCents(amountCents, boardCurrency);
      const deltaFmt = formatDeltaShort(deltaCents, docCurrency);
      findings.push({
        code: "AMOUNT_MISMATCH",
        severity: Math.abs(deltaCents) >= 10_000 ? "blocked_warning" : "warning",
        field: "Amount",
        attachmentValue: attFmt,
        boardColumnValue: colFmt,
        deltaFormatted: `${deltaFmt} (${pct})`,
        headline: `Amount Column Mismatch: Attached ${docKind} states ${attFmt} while monday.com Amount column lists ${colFmt} (${deltaFmt}).`,
        detail: `Board item Amount column disagrees with the attached document by ${Math.abs(deltaCents).toLocaleString("en-US")} cents.`,
      });
    }
  }

  // 4. Internal Line-Item Sum vs Stated Total check
  if (
    extracted.totalAmountCents !== null &&
    extracted.lineItemsSumCents !== null &&
    extracted.lineItems.length >= 2 &&
    extracted.totalAmountCents !== extracted.lineItemsSumCents
  ) {
    const diff = extracted.totalAmountCents - extracted.lineItemsSumCents;
    findings.push({
      code: "LINE_ITEM_SUM_MISMATCH",
      severity: "blocked_warning",
      field: "Line-Item Arithmetic",
      attachmentValue: formatMoneyCents(extracted.totalAmountCents, docCurrency),
      boardColumnValue: `Sum of ${extracted.lineItems.length} items = ${formatMoneyCents(extracted.lineItemsSumCents, docCurrency)}`,
      deltaFormatted: formatDeltaShort(diff, docCurrency),
      headline: `Blocked Warning: Document line items sum to ${formatMoneyCents(extracted.lineItemsSumCents, docCurrency)}, disagreeing with stated total ${formatMoneyCents(extracted.totalAmountCents, docCurrency)}.`,
      detail: `Internal invoice arithmetic discrepancy of ${formatDeltaShort(diff, docCurrency)} detected across ${extracted.lineItems.length} itemized deliverables.`,
    });
  }

  // 5. Due Date / Delivery Date conflict check
  if (extracted.dueDate && columns.dueDate && extracted.dueDate > columns.dueDate) {
    const daysLate = Math.round(
      (Date.parse(extracted.dueDate) - Date.parse(columns.dueDate)) / 86_400_000
    );
    findings.push({
      code: "DUE_DATE_CONFLICT",
      severity: "warning",
      field: "Due Date",
      attachmentValue: extracted.dueDate,
      boardColumnValue: columns.dueDate,
      deltaFormatted: `+${daysLate} day${daysLate === 1 ? "" : "s"} after board Due Date`,
      headline: `Schedule Warning: Attached ${docKind} delivery date (${extracted.dueDate}) is ${daysLate} day${daysLate === 1 ? "" : "s"} later than monday.com Due Date (${columns.dueDate}).`,
      detail: `Update the board Due Date column or negotiate earlier delivery milestones before approving.`,
    });
  }

  // 6. Counterparty / Vendor Name mismatch
  if (extracted.counterparty && columns.counterparty) {
    const normDoc = normalizeEntityName(extracted.counterparty);
    const normCol = normalizeEntityName(columns.counterparty);
    if (normDoc && normCol && !normDoc.includes(normCol) && !normCol.includes(normDoc)) {
      findings.push({
        code: "COUNTERPARTY_MISMATCH",
        severity: "warning",
        field: "Counterparty / Vendor",
        attachmentValue: extracted.counterparty,
        boardColumnValue: columns.counterparty,
        deltaFormatted: "Entity mismatch",
        headline: `Counterparty Mismatch: Attached ${docKind} names "${extracted.counterparty}", while monday.com item lists "${columns.counterparty}".`,
        detail: `Confirm whether "${extracted.counterparty}" is an authorized billing subsidiary prior to disbursement.`,
      });
    }
  }

  let overallSeverity: DiscrepancySeverity = "matched";
  if (findings.some((f) => f.severity === "blocked_warning")) {
    overallSeverity = "blocked_warning";
  } else if (findings.some((f) => f.severity === "warning")) {
    overallSeverity = "warning";
  }

  if (findings.length === 0) {
    const verifiedTotal =
      extracted.totalAmountCents !== null
        ? formatMoneyCents(extracted.totalAmountCents, docCurrency)
        : "N/A";
    findings.push({
      code: "ALL_CHECKS_MATCHED",
      severity: "matched",
      field: "Amount, Budget, Currency & Dates",
      attachmentValue: verifiedTotal,
      boardColumnValue:
        budgetCents !== undefined
          ? `Budget ${formatMoneyCents(budgetCents, boardCurrency)}`
          : verifiedTotal,
      deltaFormatted: "$0 (0.0%)",
      headline: `Verified Match: Attached ${docKind} (${verifiedTotal}) aligns with monday.com Budget, Currency, Counterparty, and Due Date columns.`,
      detail: "Zero penny, currency, schedule, or counterparty discrepancies found.",
    });
  }

  const primary = findings[0];
  return {
    overallSeverity,
    summaryBanner: primary.headline,
    extracted,
    findings,
    checkedAt: new Date().toISOString(),
  };
}

function normalizeEntityName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(llc|inc|ltd|corp|corporation|limited|gmbh|co)\b\.?/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

export function answerDocumentQuestionDeterministically(
  question: string,
  documentText: string,
  crossCheck: AttachmentCrossCheckResult
): string {
  const q = question.toLowerCase();
  const lines = documentText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (q.includes("renew") || q.includes("cancel") || q.includes("term")) {
    const renewalLine = lines.find((l) => /renew|cancel|term|anniversary|net\s*\d+/i.test(l));
    if (renewalLine) {
      return `Grounded Clause Check: "${renewalLine}" — Combined cross-check status: ${crossCheck.summaryBanner}`;
    }
  }

  if (
    q.includes("budget") ||
    q.includes("total") ||
    q.includes("amount") ||
    q.includes("mismatch") ||
    q.includes("exceed") ||
    q.includes("cost") ||
    q.includes("price")
  ) {
    const lineBreakdown =
      crossCheck.extracted.lineItems.length > 0
        ? ` Itemized breakdown: ${crossCheck.extracted.lineItems
            .map(
              (li) =>
                `${li.description} (${formatMoneyCents(
                  li.amountCents,
                  crossCheck.extracted.currency ?? "USD"
                )})`
            )
            .join("; ")}.`
        : "";
    return `${crossCheck.summaryBanner}.${lineBreakdown}`;
  }

  if (q.includes("date") || q.includes("when") || q.includes("deliver") || q.includes("schedule")) {
    return `Attachment Effective Date: ${crossCheck.extracted.effectiveDate ?? "Not stated"}, Delivery/Due Date: ${crossCheck.extracted.dueDate ?? "Not stated"}. ${crossCheck.summaryBanner}`;
  }

  // Keyword overlap search across document lines
  const keywords = q
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4);
  const matchingLines = lines.filter((line) =>
    keywords.some((kw) => line.toLowerCase().includes(kw))
  );

  if (matchingLines.length > 0) {
    return `Direct Document Excerpt: ${matchingLines.slice(0, 2).join(" | ")} (Cross-check status: ${crossCheck.overallSeverity.toUpperCase()}).`;
  }

  return `Document Co-Pilot Summary: Counterparty is ${crossCheck.extracted.counterparty ?? "unspecified"}, stated total is ${
    crossCheck.extracted.totalAmountCents !== null
      ? formatMoneyCents(
          crossCheck.extracted.totalAmountCents,
          crossCheck.extracted.currency ?? "USD"
        )
      : "unspecified"
  }. ${crossCheck.summaryBanner}`;
}

export async function verifyAttachmentAndAnswer(params: {
  attachmentName: string;
  documentText: string;
  columns: BoardColumnsForVerification;
  question?: string;
  aiRunner?: AiRunFn | null;
  modelId?: string;
  allowAiCall: boolean;
}): Promise<{
  extractionSource: "workers_ai_plus_deterministic" | "deterministic_verifier";
  crossCheck: AttachmentCrossCheckResult;
  copilotAnswer: string | null;
  promptTokensUsed: number;
  completionTokensUsed: number;
}> {
  const deterministicFields = extractDocumentFieldsDeterministically(params.documentText);
  const docLabel = inferDocumentLabel(params.attachmentName, params.documentText);
  let mergedFields: ExtractedDocumentFields = { ...deterministicFields };
  let extractionSource: "workers_ai_plus_deterministic" | "deterministic_verifier" =
    "deterministic_verifier";
  let copilotAnswer: string | null = null;
  let promptTokensUsed = 0;
  let completionTokensUsed = 0;

  if (params.allowAiCall && params.aiRunner) {
    try {
      const model = params.modelId ?? "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
      const systemPrompt = [
        "You are ClearApprove's procurement & contract audit verifier.",
        "Extract factual metadata from the attached document and, if a question is provided, answer strictly from the document text in <= 3 concise sentences.",
        "Return ONLY JSON: { counterparty: string | null, currency: string | null, effectiveDate: string | null, dueDate: string | null, paymentTerms: string | null, answer: string | null }."
      ].join("\n");

      const userPrompt = JSON.stringify({
        attachmentName: params.attachmentName,
        documentText: params.documentText.slice(0, 6000),
        question: params.question ?? null,
      });

      const raw = (await params.aiRunner(model, {
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.05,
        max_tokens: 450,
      })) as {
        response?: string | Record<string, unknown>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };

      promptTokensUsed =
        raw?.usage?.prompt_tokens ?? estimateTokenCount(systemPrompt + userPrompt);
      const responseText =
        typeof raw?.response === "string"
          ? raw.response
          : JSON.stringify(raw?.response ?? {});
      completionTokensUsed =
        raw?.usage?.completion_tokens ?? estimateTokenCount(responseText);

      const parsed = parseLooseJson(raw?.response);
      if (parsed) {
        extractionSource = "workers_ai_plus_deterministic";
        // Deterministic penny amount stays authoritative whenever present; fill missing metadata from AI
        mergedFields = {
          ...deterministicFields,
          counterparty:
            deterministicFields.counterparty ??
            (typeof parsed.counterparty === "string" ? parsed.counterparty : null),
          currency:
            deterministicFields.currency ??
            (typeof parsed.currency === "string" ? parsed.currency.toUpperCase() : null),
          effectiveDate:
            deterministicFields.effectiveDate ??
            (typeof parsed.effectiveDate === "string" ? parsed.effectiveDate : null),
          dueDate:
            deterministicFields.dueDate ??
            (typeof parsed.dueDate === "string" ? parsed.dueDate : null),
          paymentTerms:
            deterministicFields.paymentTerms ??
            (typeof parsed.paymentTerms === "string" ? parsed.paymentTerms : null),
        };
        if (params.question && typeof parsed.answer === "string" && parsed.answer.trim()) {
          copilotAnswer = parsed.answer.trim();
        }
      }
    } catch {
      // Fall back to deterministic extraction + Q&A
    }
  }

  const crossCheck = crossCheckAttachmentAgainstColumns(mergedFields, {
    ...params.columns,
    documentLabel: params.columns.documentLabel ?? docLabel,
  });

  if (params.question && params.question.trim() && !copilotAnswer) {
    copilotAnswer = answerDocumentQuestionDeterministically(
      params.question,
      params.documentText,
      crossCheck
    );
  }

  return {
    extractionSource,
    crossCheck,
    copilotAnswer,
    promptTokensUsed,
    completionTokensUsed,
  };
}

function inferDocumentLabel(attachmentName: string, text: string): string {
  const combined = `${attachmentName} ${text.slice(0, 200)}`.toLowerCase();
  if (combined.includes("sow") || combined.includes("statement of work")) return "SOW";
  if (combined.includes("invoice")) return "Invoice";
  if (combined.includes("dpa") || combined.includes("addendum")) return "DPA Quote";
  if (combined.includes("order form")) return "Order Form";
  if (combined.includes("proof")) return "Creative Proof";
  return "Document";
}

function parseLooseJson(input: unknown): Record<string, unknown> | null {
  if (!input) return null;
  if (typeof input === "object") return input as Record<string, unknown>;
  if (typeof input !== "string") return null;
  const start = input.indexOf("{");
  const end = input.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(input.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}
