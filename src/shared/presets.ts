import { crossCheckAttachmentAgainstColumns, extractDocumentFieldsDeterministically } from "../ai/verify-attachment";
import { evaluateRuleAST } from "../rules/ast";
import type { RuleSetAST } from "./types";

export const presets = [
  { id: "renewal", label: "$38k annual SaaS renewal", hint: "Escalate to CFO and Legal", amount: 38000, quote: "Total Fee: $38,000.00 USD", po: "PO-732" },
  { id: "equipment", label: "$1.8k office equipment", hint: "Fast-track approval", amount: 1800, quote: "Total Fee: $1,800.00 USD", po: "PO-215" },
  { id: "mismatch", label: "Missing PO and quote mismatch", hint: "Block for review", amount: 1800, quote: "Total Fee: $2,400.00 USD", po: null },
];

const policy: RuleSetAST = {
  version: "1.0",
  name: "Purchase approvals",
  sourcePrompt: "Escalate purchases above $2,000 to the CFO, then Legal.",
  branches: [{
    id: "escalate",
    label: "High value",
    condition: { kind: "predicate", field: "amount", operator: ">", value: 2000 },
    outcome: {
      mode: "require_approvals",
      stages: ["CFO", "Legal"].map(name => ({ name, executionMode: "sequential", approvers: [name], slaHours: 24 })),
      targetStatusOnApprove: "Approved",
      reason: "Above the $2,000 approval limit.",
    },
  }],
  defaultOutcome: {
    mode: "auto_approve",
    stages: [],
    targetStatusOnApprove: "Approved",
    reason: "Within the $2,000 approval limit.",
  },
};

export function simulatePurchase(sample: typeof presets[number]) {
  // PO metadata simulates AI extraction. The quote and routing checks run locally.
  const extracted = extractDocumentFieldsDeterministically(sample.quote);
  const check = crossCheckAttachmentAgainstColumns(extracted, {
    amountDollars: sample.amount, currency: "USD", documentLabel: "quote",
  });
  const issues = check.findings.filter(f => f.code !== "ALL_CHECKS_MATCHED").map(f => f.headline);
  if (!sample.po) issues.unshift("Missing purchase order.");
  if (extracted.totalAmountCents === null) issues.push("Quote total missing.");
  if (issues.length) return { title: "Blocked for review", detail: issues.join(" ") };

  const { outcome } = evaluateRuleAST(policy, {
    itemId: sample.id, itemName: sample.label, amount: sample.amount, budget: sample.amount,
    department: "Operations", category: "Purchasing", currency: "USD", vendorTier: "Existing",
    priority: "Normal", dueDate: "", counterparty: "",
  });
  return {
    title: outcome.mode === "auto_approve" ? "Auto-approved" : outcome.stages.map(s => s.name).join(" → "),
    detail: `${sample.po} found. Quote matches the $${sample.amount.toLocaleString("en-US")} board amount. ${outcome.reason}`,
  };
}
