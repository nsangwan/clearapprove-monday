import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { verifyAttachmentAndAnswer } from "../src/ai/verify-attachment";
import {
  GENESIS_AUDIT_HASH,
  verifyAuditEventChain,
} from "../src/audit/hash-chain";
import { signMondayJwtHs256, verifyMondayJwtHs256 } from "../src/monday/jwt";

const SECRET = "edge-case-test-signing-secret-hs256";

describe("Edge Cases, Security Validations, Assets & Error Contracts", () => {
  it("rejects future nbf (not-before) Monday JWT tokens with TOKEN_NOT_YET_VALID", async () => {
    const nowSec = 1_800_000_000;
    const futureToken = await signMondayJwtHs256(
      { nbf: nowSec + 300, exp: nowSec + 3600, dat: { account_id: 10 } },
      SECRET
    );
    await expect(
      verifyMondayJwtHs256(futureToken, SECRET, { nowEpochSeconds: nowSec })
    ).rejects.toThrow(/not-before/i);
  });

  it("rejects malformed 2-segment or invalid base64url JWT strings with MALFORMED_TOKEN", async () => {
    await expect(verifyMondayJwtHs256("only.twoparts", SECRET)).rejects.toThrow(
      /3-segment JWT/i
    );
    await expect(
      verifyMondayJwtHs256("bad$char.payload$char.sig$char", SECRET)
    ).rejects.toThrow(/invalid base64url/i);
  });

  it("rejects empty or whitespace Authorization headers with MISSING_TOKEN", async () => {
    await expect(verifyMondayJwtHs256("   ", SECRET)).rejects.toThrow(
      /Missing monday\.com session Authorization header/i
    );
  });

  it("verifies an empty audit chain cleanly back to GENESIS_AUDIT_HASH", async () => {
    const res = await verifyAuditEventChain([]);
    expect(res.valid).toBe(true);
    expect(res.checkedEvents).toBe(0);
    expect(res.headHash).toBe(GENESIS_AUDIT_HASH);
  });

  it("returns HTTP 400 INVALID_RULE_PROMPT when rule prompt is shorter than 5 characters", async () => {
    const res = await exports.default.fetch(
      "https://clearapprove.test/api/v1/compile-rule",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "if" }),
      }
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("INVALID_RULE_PROMPT");
  });

  it("returns HTTP 400 MISSING_DOCUMENT_TEXT when /api/v1/verify-attachment receives blank text", async () => {
    const res = await exports.default.fetch(
      "https://clearapprove.test/api/v1/verify-attachment",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attachmentName: "Empty.pdf", documentText: "  " }),
      }
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("MISSING_DOCUMENT_TEXT");
  });

  it("returns HTTP 404 ITEM_NOT_FOUND when requesting a non-existent monday.com item workflow", async () => {
    const res = await exports.default.fetch(
      "https://clearapprove.test/api/v1/items/non-existent-99999"
    );
    expect(res.status).toBe(404);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("ITEM_NOT_FOUND");
  });

  it("responds to CORS OPTIONS preflight requests with 204 and allowed Monday headers", async () => {
    const res = await exports.default.fetch(
      "https://clearapprove.test/api/v1/compile-rule",
      { method: "OPTIONS" }
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("HEAD");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
  });

  it("returns structured HTTP 404 ROUTE_NOT_FOUND JSON for unknown endpoints", async () => {
    const res = await exports.default.fetch(
      "https://clearapprove.test/unknown-endpoint"
    );
    expect(res.status).toBe(404);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("ROUTE_NOT_FOUND");
  });

  it("flags AMOUNT_MISMATCH even when attachment total stays under the Budget cap", async () => {
    const res = await verifyAttachmentAndAnswer({
      attachmentName: "Discounted-Invoice.pdf",
      documentText: "Vendor: Cloud Corp\nTotal: $8,500.00 USD",
      columns: {
        budgetDollars: 10_000,
        amountDollars: 9_000,
        currency: "USD",
        counterparty: "Cloud Corp",
      },
      allowAiCall: false,
    });

    expect(res.crossCheck.findings.some((f) => f.code === "AMOUNT_MISMATCH")).toBe(
      true
    );
  });

  it("merges Workers AI metadata and Co-Pilot answers while preserving deterministic penny totals", async () => {
    const res = await verifyAttachmentAndAnswer({
      attachmentName: "Unlabeled-Vendor-Note.pdf",
      documentText: " Services rendered for Q1 migration.\nTotal: $4,250.75",
      columns: { budgetDollars: 5_000, currency: "USD" },
      question: "What are the payment terms?",
      allowAiCall: true,
      aiRunner: async () => ({
        response: JSON.stringify({
          counterparty: "Helios Migration Partners",
          currency: "USD",
          effectiveDate: "2027-01-10",
          dueDate: "2027-02-09",
          paymentTerms: "Net 30",
          answer: "Payment terms are Net 30 from January 10, 2027.",
        }),
        usage: { prompt_tokens: 140, completion_tokens: 95 },
      }),
    });

    expect(res.extractionSource).toBe("workers_ai_plus_deterministic");
    expect(res.crossCheck.extracted.totalAmountCents).toBe(425_075);
    expect(res.crossCheck.extracted.counterparty).toBe("Helios Migration Partners");
    expect(res.copilotAnswer).toContain("Net 30");
    expect(res.promptTokensUsed + res.completionTokensUsed).toBe(235);
  });

  it("serves /styles.css with Modern Web Guidance @container and dialog:modal rules and /app.js with ETag", async () => {
    const cssRes = await exports.default.fetch("https://clearapprove.test/styles.css");
    expect(cssRes.status).toBe(200);
    const cssText = await cssRes.text();
    expect(cssText).toContain("dialog:modal");
    expect(cssText).toContain("@container (width < 640px)");

    const jsRes = await exports.default.fetch("https://clearapprove.test/app.js");
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get("ETag")).toBeTruthy();
    const jsText = await jsRes.text();
    expect(jsText).toContain("MondaySdkBridge");
  });
});
