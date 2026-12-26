import type {
  AuditChainVerification,
  AuditEventRecord,
  DecisionAction,
  DiscrepancySeverity,
  ExtractedLineItem,
  StageExecutionMode,
  StageStatus,
} from "./types";

export interface WorkspaceSessionClaims {
  workspaceId: string;
  sessionId: string;
  actorId: string;
  actorName: string;
  role: string;
  issuedAt: number;
  expiresAt: number;
}

export interface RiskClauseMatch {
  code:
    | "AUTO_RENEWAL"
    | "UNCAPPED_LIABILITY"
    | "LATE_FEE"
    | "MISSING_PO"
    | "SHORT_NOTICE_WINDOW";
  severity: "blocked_warning" | "warning";
  headline: string;
  excerpt: string;
  pageNumber: number | null;
}

export interface ExtractedPacketDocument {
  documentNumber: string | null;
  poNumber: string | null;
  counterparty: string | null;
  currency: string | null;
  subtotalCents: number | null;
  taxCents: number | null;
  discountCents: number | null;
  totalAmountCents: number | null;
  effectiveDate: string | null;
  dueDate: string | null;
  paymentTerms: string | null;
  lineItems: Array<ExtractedLineItem & { pageNumber?: number | null }>;
  lineItemsSumCents: number | null;
  riskClauses: RiskClauseMatch[];
  extractionConfidence: "high" | "medium" | "low" | "none";
  extractionWarnings: string[];
  pageCount: number;
}

export interface PacketCrossCheckFinding {
  code:
    | "CURRENCY_MISMATCH"
    | "BUDGET_EXCEEDED"
    | "AMOUNT_MISMATCH"
    | "LINE_ITEM_SUM_MISMATCH"
    | "SUBTOTAL_TAX_MISMATCH"
    | "DUE_DATE_CONFLICT"
    | "COUNTERPARTY_MISMATCH"
    | "PO_MISSING"
    | "PO_MISMATCH"
    | "RISK_CLAUSE_FLAGGED"
    | "POST_APPROVAL_REVISION_DRIFT"
    | "EXTRACTION_INCOMPLETE"
    | "ALL_CHECKS_MATCHED";
  severity: DiscrepancySeverity;
  field: string;
  documentValue: string;
  registerValue: string;
  deltaFormatted: string;
  headline: string;
  detail: string;
  pageNumber?: number | null;
}

export interface RevisionDiffSummary {
  fromRev: number;
  toRev: number;
  amountDeltaCents: number | null;
  amountDeltaPct: string;
  currencyChanged: boolean;
  dueDateChanged: boolean;
  paymentTermsChanged: boolean;
  addedLineItems: string[];
  removedLineItems: string[];
  addedRiskClauses: string[];
  removedRiskClauses: string[];
  materialChange: boolean;
  reapprovalRequired: boolean;
  summary: string;
}

export interface AttachmentRevisionRecord {
  revId: string;
  itemId: string;
  revNumber: number;
  fileName: string;
  mimeType: string;
  sha256: string;
  uploadedAt: string;
  uploadedBy: string;
  extracted: ExtractedPacketDocument;
  textExcerpt: string;
  diffFromPrior: RevisionDiffSummary | null;
}

export interface WorkspaceStageVote {
  approverRole: string;
  actorId: string;
  actorName: string;
  delegatedFrom?: string | null;
  decision: DecisionAction;
  comment: string;
  attachmentRevisionId?: string | null;
  decidedAt: string;
}

export interface WorkspaceStage {
  id: string;
  stageOrder: number;
  name: string;
  executionMode: StageExecutionMode;
  status: StageStatus | "reapproval_required";
  requiredApprovers: string[];
  votes: WorkspaceStageVote[];
  slaHours: number;
  activatedAt: string | null;
  completedAt: string | null;
}

export interface WorkspaceApprovalItem {
  itemId: string;
  itemName: string;
  vendor: string;
  department: string;
  vendorTier: "Existing" | "Preferred" | "New" | "Strategic";
  currency: string;
  requestedCents: number;
  budgetCents: number | null;
  poNumber: string | null;
  dueDate: string;
  sourceRowNumber?: number | null;
  overallStatus:
    | "in_review"
    | "approved"
    | "rejected"
    | "changes_requested"
    | "reapproval_required";
  stages: WorkspaceStage[];
  activeRevisionNumber: number;
  latestRevisionId: string | null;
  latestDocumentTotalCents?: number | null;
  latestDocumentCurrency?: string | null;
  findings: PacketCrossCheckFinding[];
  overallSeverity: DiscrepancySeverity;
  latestDiff: RevisionDiffSummary | null;
  isSample?: boolean;
  submittedBy: string;
  updatedAt: string;
}

export interface RoutingTierRule {
  tierId: string;
  label: string;
  currency: string;
  minCents: number;
  maxCents: number | null; // half-open [minCents, maxCents)
  stages: Array<{
    name: string;
    executionMode: StageExecutionMode;
    approvers: string[];
    slaHours: number;
  }>;
}

export interface OooDelegateRecord {
  delegateId: string;
  role: string;
  originalApprover: string;
  delegateName: string;
  delegateEmail: string;
  effectiveFrom: string;
  effectiveUntil: string;
  timezone: string;
  reason: string;
  createdAt: string;
  revokedAt: string | null;
}

export type ProposalKind =
  | "routing_tier_change"
  | "variance_escalation"
  | "ooo_delegate"
  | "stage_decision";

export interface AdvisorProposalRecord {
  proposalId: string;
  workspaceId: string;
  kind: ProposalKind;
  title: string;
  summary: string;
  targetItemId: string | null;
  baseRevision: number;
  payload: Record<string, unknown>;
  status: "pending" | "applied" | "dismissed" | "expired";
  createdAt: string;
  expiresAt: string;
}

export interface IngestSummaryReport {
  sourceFileName: string;
  sourceKind: "xlsx" | "csv" | "tsv" | "pdf" | "text" | "sample";
  sheetName?: string;
  availableSheets?: string[];
  parsedItemCount: number;
  skippedSummaryRows: number;
  warnings: string[];
  columnMapping: Record<string, string>;
  ingestedAt: string;
}

export interface CurrencyRollup {
  currency: string;
  itemCount: number;
  totalRequestedCents: number;
  totalRevisedExposureCents: number;
  totalBudgetCents: number;
  netVarianceCents: number;
  revisedNetVarianceCents: number;
  blockedCount: number;
  warningCount: number;
}

export interface WorkspaceSummaryState {
  workspaceId: string;
  revision: number;
  items: WorkspaceApprovalItem[];
  routingTiers: RoutingTierRule[];
  delegates: OooDelegateRecord[];
  proposals: AdvisorProposalRecord[];
  currencyRollups: CurrencyRollup[];
  auditVerification: AuditChainVerification;
  auditEventCount: number;
  lastIngest: IngestSummaryReport | null;
  updatedAt: string;
}

export interface CanonicalAuditExport {
  schemaVersion: "1.0";
  workspaceId: string;
  snapshotRevision: number;
  exportedAt: string;
  verification: AuditChainVerification;
  events: AuditEventRecord[];
}
