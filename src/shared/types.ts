export type SubscriptionPlanId = "free" | "team" | "pro" | "enterprise";

export interface PlanDefinition {
  planId: SubscriptionPlanId;
  name: string;
  monthlyPriceUsd: number;
  maxUsers: number; // -1 for unlimited
  monthlyAiTokens: number;
  zeroHistoricalLockout: true;
}

export const PLAN_CATALOG: Record<SubscriptionPlanId, PlanDefinition> = {
  free: {
    planId: "free",
    name: "Free Starter",
    monthlyPriceUsd: 0,
    maxUsers: 3,
    monthlyAiTokens: 25_000,
    zeroHistoricalLockout: true,
  },
  team: {
    planId: "team",
    name: "Team",
    monthlyPriceUsd: 19,
    maxUsers: 15,
    monthlyAiTokens: 150_000,
    zeroHistoricalLockout: true,
  },
  pro: {
    planId: "pro",
    name: "Pro",
    monthlyPriceUsd: 19,
    maxUsers: 50,
    monthlyAiTokens: 500_000,
    zeroHistoricalLockout: true,
  },
  enterprise: {
    planId: "enterprise",
    name: "Enterprise",
    monthlyPriceUsd: 79,
    maxUsers: -1,
    monthlyAiTokens: 2_000_000,
    zeroHistoricalLockout: true,
  },
};

export type StageExecutionMode = "sequential" | "parallel_all" | "parallel_any";

export type StageStatus =
  | "pending"
  | "active"
  | "approved"
  | "rejected"
  | "changes_requested"
  | "skipped";

export type OverallApprovalStatus =
  | "in_review"
  | "approved"
  | "rejected"
  | "changes_requested";

export type DecisionAction = "approve" | "reject" | "request_changes";

export interface StageVote {
  approverRoleOrId: string;
  actorId: string;
  actorName: string;
  decision: DecisionAction;
  comment: string;
  decidedAt: string;
}

export interface WorkflowStage {
  id: string;
  itemId: string;
  stageOrder: number;
  name: string;
  executionMode: StageExecutionMode;
  status: StageStatus;
  requiredApprovers: string[];
  votes: StageVote[];
  slaHours: number;
  activatedAt: string | null;
  completedAt: string | null;
}

export type AttachmentPreviewKind = "document" | "pdf" | "image";

export interface AttachmentAsset {
  id: string;
  name: string;
  mimeType: string;
  previewKind: AttachmentPreviewKind;
  sizeBytes: number;
  uploadedBy: string;
  uploadedAt: string;
  documentText: string;
  previewMarkup: string;
  publicUrl?: string;
}

export interface ApprovalItemWorkflow {
  itemId: string;
  boardId: string;
  accountId: string;
  itemName: string;
  overallStatus: OverallApprovalStatus;
  currentStageIndex: number;
  targetStatusColumnId: string;
  mondayStatusLabel: string;
  amountCents: number;
  budgetCents: number;
  currency: string;
  dueDate: string;
  department: string;
  vendorTier: "Existing" | "Preferred" | "New" | "Strategic";
  counterparty: string;
  priority: "Low" | "Medium" | "High" | "Critical";
  category: string;
  submittedBy: string;
  attachments: AttachmentAsset[];
  stages: WorkflowStage[];
  reminderHours: number;
  nextReminderAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditEventRecord {
  seq: number;
  eventId: string;
  itemId: string;
  eventType:
    | "workflow_created"
    | "stage_decision"
    | "workflow_finalized"
    | "workflow_resubmitted"
    | "rule_compiled"
    | "attachment_verified"
    | "sla_reminder_triggered"
    | "monday_two_way_sync";
  actorId: string;
  actorName: string;
  stageId: string | null;
  decision: string;
  comment: string;
  payloadJson: string;
  prevHash: string;
  eventHash: string;
  mondaySyncStatus: "synced_live" | "sandbox_recorded" | "sync_failed" | "not_applicable";
  createdAt: string;
}

export interface AuditChainVerification {
  valid: boolean;
  checkedEvents: number;
  headHash: string;
  brokenAtSeq: number | null;
  brokenReason: string | null;
  verifiedAt: string;
}

// --- Typed JSON Rule AST (Zero eval) ---

export type RuleField =
  | "amount"
  | "budget"
  | "department"
  | "vendor_tier"
  | "currency"
  | "category"
  | "priority";

export type RuleOperator =
  | ">"
  | ">="
  | "<"
  | "<="
  | "=="
  | "!="
  | "in"
  | "contains";

export interface ConditionPredicate {
  kind: "predicate";
  field: RuleField;
  operator: RuleOperator;
  value: number | string | string[];
}

export interface ConditionGroup {
  kind: "group";
  op: "AND" | "OR";
  conditions: Array<ConditionGroup | ConditionPredicate>;
}

export type RuleConditionNode = ConditionGroup | ConditionPredicate;

export interface StageBlueprint {
  name: string;
  executionMode: StageExecutionMode;
  approvers: string[];
  slaHours: number;
}

export interface RoutingOutcome {
  mode: "auto_approve" | "require_approvals" | "block";
  stages: StageBlueprint[];
  targetStatusOnApprove: string;
  reason: string;
}

export interface RuleBranch {
  id: string;
  label: string;
  condition: RuleConditionNode;
  outcome: RoutingOutcome;
}

export interface RuleSetAST {
  version: "1.0";
  name: string;
  sourcePrompt: string;
  branches: RuleBranch[];
  defaultOutcome: RoutingOutcome;
}

export interface SampleBoardItem {
  itemId: string;
  itemName: string;
  amount: number; // Dollars (e.g., 18400)
  budget: number; // Dollars (e.g., 15000)
  currency: string;
  department: string;
  vendorTier: string;
  category: string;
  priority: string;
  dueDate: string;
  counterparty: string;
  currentStagesSummary?: string;
}

export interface RoutingProofRow {
  itemId: string;
  itemName: string;
  amountFormatted: string;
  department: string;
  vendorTier: string;
  beforeSummary: string;
  afterBranchId: string;
  afterBranchLabel: string;
  afterMode: RoutingOutcome["mode"];
  afterSummary: string;
  afterStages: StageBlueprint[];
  changed: boolean;
  impactNote: string;
}

export interface TokenLedgerSummary {
  accountId: string;
  monthKey: string;
  planId: SubscriptionPlanId;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  monthlyLimit: number;
  remainingTokens: number;
  requestCount: number;
  quotaExceeded: boolean;
}

export interface CompileRuleResponse {
  ast: RuleSetAST;
  compilerSource: "workers_ai" | "deterministic_fallback";
  validationPassed: boolean;
  proofTable: RoutingProofRow[];
  savedRuleId?: string;
  tokenLedger: TokenLedgerSummary;
}

// --- Attachment-vs-Board Cross-Check Verifier ---

export interface ExtractedLineItem {
  description: string;
  amountCents: number;
}

export interface ExtractedDocumentFields {
  totalAmountCents: number | null;
  currency: string | null;
  effectiveDate: string | null;
  dueDate: string | null;
  counterparty: string | null;
  paymentTerms: string | null;
  lineItems: ExtractedLineItem[];
  lineItemsSumCents: number | null;
}

export type DiscrepancySeverity = "blocked_warning" | "warning" | "matched";

export interface DiscrepancyFinding {
  code:
    | "BUDGET_EXCEEDED"
    | "AMOUNT_MISMATCH"
    | "LINE_ITEM_SUM_MISMATCH"
    | "CURRENCY_MISMATCH"
    | "DUE_DATE_CONFLICT"
    | "COUNTERPARTY_MISMATCH"
    | "ALL_CHECKS_MATCHED";
  severity: DiscrepancySeverity;
  field: string;
  attachmentValue: string;
  boardColumnValue: string;
  deltaFormatted: string;
  headline: string;
  detail: string;
}

export interface AttachmentCrossCheckResult {
  overallSeverity: DiscrepancySeverity;
  summaryBanner: string;
  extracted: ExtractedDocumentFields;
  findings: DiscrepancyFinding[];
  checkedAt: string;
}

export interface VerifyAttachmentResponse {
  attachmentName: string;
  extractionSource: "workers_ai_plus_deterministic" | "deterministic_verifier";
  crossCheck: AttachmentCrossCheckResult;
  copilotAnswer: string | null;
  tokenLedger: TokenLedgerSummary;
}

export interface ReminderPolicy {
  boardId: string;
  intervalHours: number;
  escalateToRole: string;
  notifyMondayBell: boolean;
  enabled: boolean;
  lastTriggeredAt: string | null;
  nextScheduledAt: string | null;
}

export interface MondaySyncLogEntry {
  id: string;
  itemId: string;
  operation: "create_update" | "change_simple_column_value" | "create_notification";
  targetColumnOrFeed: string;
  newValueSummary: string;
  graphqlQuery: string;
  variablesJson: string;
  deliveryMode: "synced_live" | "sandbox_recorded" | "sync_failed";
  createdAt: string;
}

export interface SubscriptionState {
  accountId: string;
  planId: SubscriptionPlanId;
  source: "monday_graphql" | "sandbox_toggle" | "polar" | "free";
  activeUsers: string[];
  maxUsers: number;
  monthlyAiTokens: number;
  zeroHistoricalLockoutGuarantee: true;
  updatedAt: string;
}
