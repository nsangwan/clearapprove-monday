import type {
  CurrencyRollup,
  OooDelegateRecord,
  RoutingTierRule,
  WorkspaceApprovalItem,
  WorkspaceStage,
} from "../shared/workspace-types";
import { crossCheckPacketDocument, extractPacketDocument } from "./document-parser";

export function buildDefaultRoutingTiers(): RoutingTierRule[] {
  // Half-open integer-cent intervals [minCents, maxCents) — zero boundary overlap
  return [
    {
      tierId: "tier-usd-1",
      label: "Standard (< $2,500)",
      currency: "USD",
      minCents: 0,
      maxCents: 250_000,
      stages: [
        {
          name: "Stage 1 — Department Manager",
          executionMode: "sequential",
          approvers: ["Department Manager"],
          slaHours: 24,
        },
      ],
    },
    {
      tierId: "tier-usd-2",
      label: "Mid-Tier ($2,500 – $9,999.99)",
      currency: "USD",
      minCents: 250_000,
      maxCents: 1_000_000,
      stages: [
        {
          name: "Stage 1 — Finance Lead Budget Gate",
          executionMode: "sequential",
          approvers: ["Finance Lead"],
          slaHours: 24,
        },
      ],
    },
    {
      tierId: "tier-usd-3",
      label: "High-Value ($10,000 – $49,999.99)",
      currency: "USD",
      minCents: 1_000_000,
      maxCents: 5_000_000,
      stages: [
        {
          name: "Stage 1 — Parallel Finance Lead & VP Legal",
          executionMode: "parallel_all",
          approvers: ["Finance Lead", "VP Legal"],
          slaHours: 24,
        },
      ],
    },
    {
      tierId: "tier-usd-4",
      label: "Executive ($50,000+)",
      currency: "USD",
      minCents: 5_000_000,
      maxCents: null,
      stages: [
        {
          name: "Stage 1 — Parallel Finance Lead & VP Legal",
          executionMode: "parallel_all",
          approvers: ["Finance Lead", "VP Legal"],
          slaHours: 24,
        },
        {
          name: "Stage 2 — CFO Final Sign-Off",
          executionMode: "sequential",
          approvers: ["CFO"],
          slaHours: 48,
        },
      ],
    },
  ];
}

export function buildStagesForItem(
  itemId: string,
  amountCents: number,
  currency: string,
  vendorTier: WorkspaceApprovalItem["vendorTier"],
  tiers: RoutingTierRule[],
  nowIso: string
): WorkspaceStage[] {
  const ccy = currency.toUpperCase();
  // Match only same-currency tiers; prefer narrower (more specific) tiers if custom overrides exist
  const matching = tiers
    .filter(
      (t) =>
        t.currency.toUpperCase() === ccy &&
        amountCents >= t.minCents &&
        (t.maxCents === null || amountCents < t.maxCents)
    )
    .sort((a, b) => b.minCents - a.minCents);
  const matched = matching[0];

  const blueprints = matched
    ? matched.stages.map((s) => ({ ...s, approvers: [...s.approvers] }))
    : [
        {
          name: "Stage 1 — Finance Lead Review",
          executionMode: "sequential" as const,
          approvers: ["Finance Lead"],
          slaHours: 24,
        },
      ];

  // New vendors always require VP Legal review if not already in the chain
  if (
    vendorTier === "New" &&
    !blueprints.some((b) => b.approvers.some((a) => /legal/i.test(a)))
  ) {
    blueprints.push({
      name: `Stage ${blueprints.length + 1} — VP Legal New Vendor Gate`,
      executionMode: "sequential",
      approvers: ["VP Legal"],
      slaHours: 48,
    });
  }

  return blueprints.map((bp, idx) => ({
    id: `stg-${itemId}-${idx + 1}`,
    stageOrder: idx + 1,
    name: bp.name,
    executionMode: bp.executionMode,
    status: idx === 0 ? "active" : "pending",
    requiredApprovers: bp.approvers,
    votes: [],
    slaHours: bp.slaHours,
    activatedAt: idx === 0 ? nowIso : null,
    completedAt: null,
  }));
}

export function validateDelegateAssignment(
  candidate: Omit<OooDelegateRecord, "delegateId" | "createdAt" | "revokedAt">,
  existing: OooDelegateRecord[]
): string | null {
  if (!candidate.role.trim()) return "Approver role is required.";
  if (!candidate.delegateName.trim()) return "Delegate full name is required.";
  if (
    candidate.originalApprover.trim().toLowerCase() ===
    candidate.delegateName.trim().toLowerCase()
  ) {
    return "Delegate cannot be the same person as the out-of-office approver.";
  }
  const start = Date.parse(candidate.effectiveFrom);
  const end = Date.parse(candidate.effectiveUntil);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return "Delegation end date must be after the start date.";
  }
  // Cycle detection: ensure delegate is not currently delegating back to originalApprover
  const active = existing.filter((d) => !d.revokedAt);
  const reverse = active.find(
    (d) =>
      d.originalApprover.trim().toLowerCase() ===
        candidate.delegateName.trim().toLowerCase() &&
      d.delegateName.trim().toLowerCase() ===
        candidate.originalApprover.trim().toLowerCase()
  );
  if (reverse) {
    return `Circular delegation detected between ${candidate.originalApprover} and ${candidate.delegateName}.`;
  }
  return null;
}

export function computeCurrencyRollups(items: WorkspaceApprovalItem[]): CurrencyRollup[] {
  const byCcy = new Map<string, CurrencyRollup>();
  for (const item of items) {
    const ccy = (item.currency || "USD").toUpperCase();
    let r = byCcy.get(ccy);
    if (!r) {
      r = {
        currency: ccy,
        itemCount: 0,
        totalRequestedCents: 0,
        totalRevisedExposureCents: 0,
        totalBudgetCents: 0,
        netVarianceCents: 0,
        revisedNetVarianceCents: 0,
        blockedCount: 0,
        warningCount: 0,
      };
      byCcy.set(ccy, r);
    }
    const useLatestQuote =
      typeof item.latestDocumentTotalCents === "number" &&
      (!item.latestDocumentCurrency ||
        item.latestDocumentCurrency.toUpperCase() === ccy);
    const revisedCents = useLatestQuote
      ? item.latestDocumentTotalCents!
      : item.requestedCents;

    r.itemCount++;
    r.totalRequestedCents += item.requestedCents;
    r.totalRevisedExposureCents += revisedCents;
    if (item.budgetCents !== null) {
      r.totalBudgetCents += item.budgetCents;
      r.netVarianceCents += item.requestedCents - item.budgetCents;
      r.revisedNetVarianceCents += revisedCents - item.budgetCents;
    }
    if (item.overallSeverity === "blocked_warning") r.blockedCount++;
    else if (item.overallSeverity === "warning") r.warningCount++;
  }
  return Array.from(byCcy.values()).sort((a, b) => a.currency.localeCompare(b.currency));
}

export function buildSampleWorkspacePacket(nowIso: string): {
  items: WorkspaceApprovalItem[];
  revisions: Array<{
    itemId: string;
    fileName: string;
    mimeType: string;
    documentText: string;
  }>;
} {
  const tiers = buildDefaultRoutingTiers();

  const rawItems: Array<{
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
    fileName: string;
    documentText: string;
  }> = [
    {
      itemId: "REQ-2041",
      itemName: "Q1 Cloud Security Penetration Test SOW",
      vendor: "Cobalt Ridge Security LLC",
      department: "Security",
      vendorTier: "New",
      currency: "USD",
      requestedCents: 1_500_000,
      budgetCents: 1_500_000,
      poNumber: "PO-2027-014",
      dueDate: "2027-01-15",
      fileName: "CobaltRidge-Q1-PenTest-SOW-v3.pdf",
      documentText: [
        "STATEMENT OF WORK (SOW #CR-2027-014)",
        "Vendor: Cobalt Ridge Security LLC",
        "Effective Date: 2027-01-05",
        "Due Date: 2027-01-22",
        "Payment Terms: Net 30",
        "1. External API Penetration Testing: $9,600.00 USD",
        "2. Multi-Tenant Isolation Audit: $5,400.00 USD",
        "3. SOC 2 Type II Remediation Retest Add-On: $3,400.00 USD",
        "Total Fee: $18,400.00 USD",
        "Note: Includes automatic 12-month annual renewal unless cancelled 45 days prior to anniversary.",
      ].join("\n"),
    },
    {
      itemId: "REQ-2042",
      itemName: "Enterprise Data Clean-Room Annual Renewal",
      vendor: "Snowflake Computing Inc.",
      department: "Data Platform",
      vendorTier: "Strategic",
      currency: "USD",
      requestedCents: 4_200_000,
      budgetCents: 4_500_000,
      poNumber: "PO-2027-088",
      dueDate: "2027-01-31",
      fileName: "Snowflake-OrderForm-FY27.pdf",
      documentText: [
        "ORDER FORM #SF-2027-441",
        "Purchase Order: PO-2027-088",
        "Vendor: Snowflake Computing Inc.",
        "Effective Date: 2027-02-01",
        "Due Date: 2027-01-31",
        "Payment Terms: Net 45",
        "1. Enterprise Clean-Room Capacity Commit: $42,000.00 USD",
        "Total: $42,000.00 USD",
      ].join("\n"),
    },
    {
      itemId: "REQ-2043",
      itemName: "AI Transcription Subprocessor Pilot Retainer",
      vendor: "VoxScribe AI Ltd.",
      department: "Customer Success",
      vendorTier: "New",
      currency: "USD",
      requestedCents: 320_000,
      budgetCents: 350_000,
      poNumber: "PO-2027-102",
      dueDate: "2027-01-20",
      fileName: "VoxScribe-DPA-Pilot-Quote.pdf",
      documentText: [
        "PILOT QUOTE #VS-207",
        "PO: PO-2027-102",
        "Vendor: VoxScribe AI Ltd.",
        "Effective Date: 2027-01-12",
        "Due Date: 2027-01-20",
        "Payment Terms: Net 15",
        "1. 90-Day Pilot Retainer: 3,200.00 EUR",
        "Total: 3,200.00 EUR",
      ].join("\n"),
    },
  ];

  const items: WorkspaceApprovalItem[] = [];
  const revisions: Array<{
    itemId: string;
    fileName: string;
    mimeType: string;
    documentText: string;
  }> = [];

  for (const r of rawItems) {
    const extracted = extractPacketDocument({ text: r.documentText });
    const checked = crossCheckPacketDocument({
      extracted,
      item: {
        currency: r.currency,
        requestedCents: r.requestedCents,
        budgetCents: r.budgetCents,
        dueDate: r.dueDate,
        vendor: r.vendor,
        poNumber: r.poNumber,
      },
      documentLabel: r.fileName,
    });
    const stages = buildStagesForItem(
      r.itemId,
      r.requestedCents,
      r.currency,
      r.vendorTier,
      tiers,
      nowIso
    );
    items.push({
      itemId: r.itemId,
      itemName: r.itemName,
      vendor: r.vendor,
      department: r.department,
      vendorTier: r.vendorTier,
      currency: r.currency,
      requestedCents: r.requestedCents,
      budgetCents: r.budgetCents,
      poNumber: r.poNumber,
      dueDate: r.dueDate,
      sourceRowNumber: items.length + 2,
      overallStatus: "in_review",
      stages,
      activeRevisionNumber: 1,
      latestRevisionId: `rev-${r.itemId}-1`,
      latestDocumentTotalCents: extracted.totalAmountCents,
      latestDocumentCurrency: extracted.currency,
      findings: checked.findings,
      overallSeverity: checked.overallSeverity,
      latestDiff: null,
      isSample: true,
      submittedBy: "Procurement Intake",
      updatedAt: nowIso,
    });
    revisions.push({
      itemId: r.itemId,
      fileName: r.fileName,
      mimeType: "application/pdf",
      documentText: r.documentText,
    });
  }

  return { items, revisions };
}
