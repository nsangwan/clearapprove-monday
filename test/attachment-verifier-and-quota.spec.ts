import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { unwrapDoRpc } from "../src/shared/rpc";
import {
  crossCheckAttachmentAgainstColumns,
  extractDocumentFieldsDeterministically,
  formatMoneyCents,
  parseMoneyToCents,
  verifyAttachmentAndAnswer,
} from "../src/ai/verify-attachment";

describe("Attachment-vs-Board Cross-Check Verifier, Penny Math & Monthly Token Quota", () => {
  it("parses currency strings into exact integer cents without IEEE-754 floating-point drift", () => {
    expect(parseMoneyToCents("$18,400.00 USD")).toBe(1_840_000);
    expect(parseMoneyToCents("15000")).toBe(1_500_000);
    expect(parseMoneyToCents("$19.99")).toBe(1_999);
    expect(parseMoneyToCents("€3,200.50 EUR")).toBe(320_050);
    expect(parseMoneyToCents(18400.05)).toBe(1_840_005);
    expect(parseMoneyToCents("not-a-number")).toBeNull();
    expect(formatMoneyCents(1_840_000, "USD")).toBe("$18,400 USD");
    expect(formatMoneyCents(1_840_055, "USD")).toBe("$18,400.55 USD");
  });

  it("flags exact +$3,400 (+22.7%) Blocked Warning when attached SOW totals $18,400 USD vs $15,000 USD board Budget", () => {
    const sowText = [
      "STATEMENT OF WORK #CR-2027-014",
      "Vendor: Cobalt Ridge Security LLC",
      "Effective Date: 2027-01-05",
      "Due Date: 2027-01-22",
      "1. External API Penetration Testing: $9,600.00 USD",
      "2. Durable Object Isolation Audit: $5,400.00 USD",
      "3. Executive SOC 2 Retest Add-On: $3,400.00 USD",
      "Total Fee: $18,400.00 USD",
    ].join("\n");

    const extracted = extractDocumentFieldsDeterministically(sowText);
    expect(extracted.totalAmountCents).toBe(1_840_000);
    expect(extracted.lineItems).toHaveLength(3);
    expect(extracted.lineItemsSumCents).toBe(1_840_000);
    expect(extracted.currency).toBe("USD");
    expect(extracted.counterparty).toBe("Cobalt Ridge Security LLC");

    const check = crossCheckAttachmentAgainstColumns(extracted, {
      budgetDollars: 15_000,
      amountDollars: 15_000,
      currency: "USD",
      dueDate: "2027-01-15",
      counterparty: "Cobalt Ridge Security LLC",
      documentLabel: "SOW",
    });

    expect(check.overallSeverity).toBe("blocked_warning");
    expect(check.summaryBanner).toBe(
      "Blocked Warning: Attached SOW totals $18,400 USD, exceeding board Budget column $15,000 USD by +$3,400 (+22.7%)"
    );
    expect(check.findings.some((f) => f.code === "BUDGET_EXCEEDED")).toBe(true);
    expect(check.findings.some((f) => f.code === "DUE_DATE_CONFLICT")).toBe(true);
  });

  it("detects CURRENCY_MISMATCH when vendor invoice is billed in EUR against a USD board column", () => {
    const extracted = extractDocumentFieldsDeterministically(
      "Vendor: VoxScribe AI Ltd.\nTotal: 3,200.00 EUR"
    );
    const check = crossCheckAttachmentAgainstColumns(extracted, {
      budgetDollars: 3_500,
      amountDollars: 3_200,
      currency: "USD",
      counterparty: "VoxScribe AI Ltd.",
      documentLabel: "Quote",
    });

    expect(check.overallSeverity).toBe("blocked_warning");
    expect(check.findings[0].code).toBe("CURRENCY_MISMATCH");
    expect(check.findings[0].headline).toContain("billed in EUR");
  });

  it("detects LINE_ITEM_SUM_MISMATCH when itemized deliverables do not sum to stated total", () => {
    const buggyInvoice = [
      "INVOICE #INV-404",
      "Vendor: Acme Widgets LLC",
      "1. Phase 1 Discovery: $4,000.00 USD",
      "2. Phase 2 Delivery: $5,000.00 USD",
      "Total Due: $10,500.00 USD",
    ].join("\n");

    const extracted = extractDocumentFieldsDeterministically(buggyInvoice);
    expect(extracted.lineItemsSumCents).toBe(900_000);
    expect(extracted.totalAmountCents).toBe(1_050_000);

    const check = crossCheckAttachmentAgainstColumns(extracted, {
      budgetDollars: 12_000,
      currency: "USD",
      counterparty: "Acme Widgets LLC",
      documentLabel: "Invoice",
    });

    expect(check.overallSeverity).toBe("blocked_warning");
    expect(check.findings.some((f) => f.code === "LINE_ITEM_SUM_MISMATCH")).toBe(true);
  });

  it("detects COUNTERPARTY_MISMATCH when attached contract names an unexpected legal entity", () => {
    const extracted = extractDocumentFieldsDeterministically(
      "Vendor: Shadow Offshore Billing Corp.\nTotal: $5,000.00 USD"
    );
    const check = crossCheckAttachmentAgainstColumns(extracted, {
      budgetDollars: 5_000,
      amountDollars: 5_000,
      currency: "USD",
      counterparty: "Snowflake Computing Inc.",
      documentLabel: "Invoice",
    });

    expect(check.overallSeverity).toBe("warning");
    expect(check.findings.some((f) => f.code === "COUNTERPARTY_MISMATCH")).toBe(true);
  });

  it("returns ALL_CHECKS_MATCHED when attachment total, currency, due date, and counterparty align", () => {
    const cleanInvoice = [
      "INVOICE #WB-9910",
      "Vendor: WarpBench DevTools Inc.",
      "Effective Date: 2027-01-01",
      "Due Date: 2027-01-08",
      "1. Team CLI Seats: $780.00 USD",
      "Total Due: $780.00 USD",
    ].join("\n");

    const extracted = extractDocumentFieldsDeterministically(cleanInvoice);
    const check = crossCheckAttachmentAgainstColumns(extracted, {
      budgetDollars: 1_000,
      amountDollars: 780,
      currency: "USD",
      dueDate: "2027-01-08",
      counterparty: "WarpBench DevTools Inc.",
      documentLabel: "Invoice",
    });

    expect(check.overallSeverity).toBe("matched");
    expect(check.findings).toHaveLength(1);
    expect(check.findings[0].code).toBe("ALL_CHECKS_MATCHED");
  });

  it("answers renewal and budget Co-Pilot questions grounded in the attached document", async () => {
    const res = await verifyAttachmentAndAnswer({
      attachmentName: "CobaltRidge-SOW.pdf",
      documentText:
        "Vendor: Cobalt Ridge Security LLC\nTotal Fee: $18,400.00 USD\nClause 7: Automatic 12-month annual renewal unless cancelled 45 days prior.",
      columns: { budgetDollars: 15_000, currency: "USD" },
      question: "Does this SOW include an automatic renewal clause?",
      allowAiCall: false,
    });

    expect(res.copilotAnswer).toContain("Automatic 12-month annual renewal");
    expect(res.crossCheck.overallSeverity).toBe("blocked_warning");
  });

  it("enforces the hard per-account monthly token ledger in SQLite Durable Object storage", async () => {
    const stub = env.APPROVAL_BOARD_DO.getByName("test-token-quota-ledger");
    await stub.setMonthlyTokenLimitOverride("acct-quota", 500, "2026-12");

    const afterFirst = await unwrapDoRpc(
      stub.recordAiTokenConsumption({
        accountId: "acct-quota",
        promptTokens: 200,
        completionTokens: 150,
        monthKey: "2026-12",
      })
    );

    expect(afterFirst.totalTokens).toBe(350);
    expect(afterFirst.remainingTokens).toBe(150);
    expect(afterFirst.requestCount).toBe(1);
    expect(afterFirst.quotaExceeded).toBe(false);

    // Consuming another 200 tokens exceeds the 500-token monthly cap -> throws 429 AI_TOKEN_QUOTA_EXCEEDED
    await expect(
      unwrapDoRpc(
        stub.recordAiTokenConsumption({
          accountId: "acct-quota",
          promptTokens: 120,
          completionTokens: 80,
          monthKey: "2026-12",
        })
      )
    ).rejects.toThrow(/monthly AI token cap/i);

    // Exhaust exactly to 500 and verify hard Co-Pilot quota enforcement vs unlimited deterministic fallback
    await unwrapDoRpc(
      stub.recordAiTokenConsumption({
        accountId: "acct-quota",
        promptTokens: 100,
        completionTokens: 50,
        monthKey: "2026-12",
      })
    );

    const maxed = await stub.getTokenLedger("acct-quota", "2026-12");
    expect(maxed.quotaExceeded).toBe(true);
    expect(maxed.remainingTokens).toBe(0);

    // Deterministic cross-check without enforceHardAiQuotaOnQuestion still works at 0 token cost!
    const detOnly = await unwrapDoRpc(
      stub.verifyAttachmentForItem({
        accountId: "acct-quota",
        boardId: "board-quota",
        actorId: "usr-1",
        actorName: "Jordan",
        attachmentName: "Test.pdf",
        documentText: "Total: $18,400 USD",
        columns: { budgetDollars: 15_000, currency: "USD" },
        preferDeterministicOnly: true,
      })
    );
    expect(detOnly.crossCheck.overallSeverity).toBe("blocked_warning");
  });
});
