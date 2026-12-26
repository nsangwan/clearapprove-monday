import { DurableObject } from "cloudflare:workers";
import { compileApprovalRule, type AiRunFn } from "../ai/compile-rule";
import {
  verifyAttachmentAndAnswer,
  type BoardColumnsForVerification,
} from "../ai/verify-attachment";
import {
  GENESIS_AUDIT_HASH,
  computeAuditEventHash,
  verifyAuditEventChain,
} from "../audit/hash-chain";
import {
  fetchMondayAppSubscription,
  flipMondayStatusColumn,
  postMondayDecisionUpdate,
  sendMondayApproverNotification,
} from "../monday/graphql";
import { evaluateRuleAST, validateRuleAST } from "../rules/ast";
import { buildSeedWorkflows, workflowsToSampleBoardItems } from "../shared/seed-data";
import {
  ApprovalWorkflowError,
  wrapDoRpc,
  type RpcOutcome,
} from "../shared/rpc";
import {
  PLAN_CATALOG,
  type ApprovalItemWorkflow,
  type AuditChainVerification,
  type AuditEventRecord,
  type CompileRuleResponse,
  type DecisionAction,
  type MondaySyncLogEntry,
  type OverallApprovalStatus,
  type ReminderPolicy,
  type RuleSetAST,
  type SampleBoardItem,
  type StageBlueprint,
  type SubscriptionPlanId,
  type SubscriptionState,
  type TokenLedgerSummary,
  type VerifyAttachmentResponse,
  type WorkflowStage,
} from "../shared/types";

export { ApprovalWorkflowError };

type WorkflowRow = {
  item_id: string;
  board_id: string;
  account_id: string;
  item_name: string;
  overall_status: OverallApprovalStatus;
  current_stage_index: number;
  target_status_column_id: string;
  monday_status_label: string;
  amount_cents: number;
  budget_cents: number;
  currency: string;
  due_date: string;
  department: string;
  vendor_tier: ApprovalItemWorkflow["vendorTier"];
  counterparty: string;
  priority: ApprovalItemWorkflow["priority"];
  category: string;
  submitted_by: string;
  attachments_json: string;
  stages_json: string;
  reminder_hours: number;
  next_reminder_at: string | null;
  created_at: string;
  updated_at: string;
};

type AuditRow = {
  seq: number;
  event_id: string;
  item_id: string;
  event_type: AuditEventRecord["eventType"];
  actor_id: string;
  actor_name: string;
  stage_id: string | null;
  decision: string;
  comment: string;
  payload_json: string;
  prev_hash: string;
  event_hash: string;
  monday_sync_status: AuditEventRecord["mondaySyncStatus"];
  created_at: string;
};

export class ApprovalBoardDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS workflows (
          item_id TEXT PRIMARY KEY,
          board_id TEXT NOT NULL,
          account_id TEXT NOT NULL,
          item_name TEXT NOT NULL,
          overall_status TEXT NOT NULL,
          current_stage_index INTEGER NOT NULL DEFAULT 0,
          target_status_column_id TEXT NOT NULL DEFAULT 'status',
          monday_status_label TEXT NOT NULL DEFAULT 'In Review',
          amount_cents INTEGER NOT NULL DEFAULT 0,
          budget_cents INTEGER NOT NULL DEFAULT 0,
          currency TEXT NOT NULL DEFAULT 'USD',
          due_date TEXT NOT NULL DEFAULT '',
          department TEXT NOT NULL DEFAULT 'General',
          vendor_tier TEXT NOT NULL DEFAULT 'Existing',
          counterparty TEXT NOT NULL DEFAULT '',
          priority TEXT NOT NULL DEFAULT 'Medium',
          category TEXT NOT NULL DEFAULT 'Operations',
          submitted_by TEXT NOT NULL DEFAULT 'Submitter',
          attachments_json TEXT NOT NULL DEFAULT '[]',
          stages_json TEXT NOT NULL DEFAULT '[]',
          reminder_hours INTEGER NOT NULL DEFAULT 24,
          next_reminder_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS audit_events (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          event_id TEXT NOT NULL UNIQUE,
          item_id TEXT NOT NULL,
          event_type TEXT NOT NULL,
          actor_id TEXT NOT NULL,
          actor_name TEXT NOT NULL,
          stage_id TEXT,
          decision TEXT NOT NULL,
          comment TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          prev_hash TEXT NOT NULL,
          event_hash TEXT NOT NULL,
          monday_sync_status TEXT NOT NULL DEFAULT 'not_applicable',
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_audit_item ON audit_events(item_id, seq);

        CREATE TABLE IF NOT EXISTS routing_rules (
          rule_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          source_prompt TEXT NOT NULL,
          ast_json TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          compiled_by TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS monday_sync_log (
          id TEXT PRIMARY KEY,
          item_id TEXT NOT NULL,
          operation TEXT NOT NULL,
          target_column_or_feed TEXT NOT NULL,
          new_value_summary TEXT NOT NULL,
          graphql_query TEXT NOT NULL,
          variables_json TEXT NOT NULL,
          delivery_mode TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS reminder_policy (
          board_id TEXT PRIMARY KEY,
          interval_hours INTEGER NOT NULL DEFAULT 24,
          escalate_to_role TEXT NOT NULL DEFAULT 'Finance Lead',
          notify_monday_bell INTEGER NOT NULL DEFAULT 1,
          enabled INTEGER NOT NULL DEFAULT 1,
          last_triggered_at TEXT,
          next_scheduled_at TEXT
        );

        CREATE TABLE IF NOT EXISTS subscription_state (
          account_id TEXT PRIMARY KEY,
          plan_id TEXT NOT NULL DEFAULT 'pro',
          source TEXT NOT NULL DEFAULT 'sandbox_toggle',
          active_users_json TEXT NOT NULL DEFAULT '[]',
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_token_ledger (
          month_key TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          prompt_tokens INTEGER NOT NULL DEFAULT 0,
          completion_tokens INTEGER NOT NULL DEFAULT 0,
          total_tokens INTEGER NOT NULL DEFAULT 0,
          limit_override INTEGER,
          request_count INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );
      `);
    });
  }

  private currentMonthKey(now: Date = new Date()): string {
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, "0");
    return `${y}-${m}`;
  }

  private deserializeWorkflow(row: WorkflowRow): ApprovalItemWorkflow {
    return {
      itemId: row.item_id,
      boardId: row.board_id,
      accountId: row.account_id,
      itemName: row.item_name,
      overallStatus: row.overall_status,
      currentStageIndex: row.current_stage_index,
      targetStatusColumnId: row.target_status_column_id,
      mondayStatusLabel: row.monday_status_label,
      amountCents: row.amount_cents,
      budgetCents: row.budget_cents,
      currency: row.currency,
      dueDate: row.due_date,
      department: row.department,
      vendorTier: row.vendor_tier,
      counterparty: row.counterparty,
      priority: row.priority,
      category: row.category,
      submittedBy: row.submitted_by,
      attachments: JSON.parse(row.attachments_json),
      stages: JSON.parse(row.stages_json),
      reminderHours: row.reminder_hours,
      nextReminderAt: row.next_reminder_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private saveWorkflowRow(wf: ApprovalItemWorkflow): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO workflows (
        item_id, board_id, account_id, item_name, overall_status, current_stage_index,
        target_status_column_id, monday_status_label, amount_cents, budget_cents,
        currency, due_date, department, vendor_tier, counterparty, priority, category,
        submitted_by, attachments_json, stages_json, reminder_hours, next_reminder_at,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET
        item_name = excluded.item_name,
        overall_status = excluded.overall_status,
        current_stage_index = excluded.current_stage_index,
        target_status_column_id = excluded.target_status_column_id,
        monday_status_label = excluded.monday_status_label,
        amount_cents = excluded.amount_cents,
        budget_cents = excluded.budget_cents,
        currency = excluded.currency,
        due_date = excluded.due_date,
        department = excluded.department,
        vendor_tier = excluded.vendor_tier,
        counterparty = excluded.counterparty,
        priority = excluded.priority,
        category = excluded.category,
        attachments_json = excluded.attachments_json,
        stages_json = excluded.stages_json,
        reminder_hours = excluded.reminder_hours,
        next_reminder_at = excluded.next_reminder_at,
        updated_at = excluded.updated_at`,
      wf.itemId,
      wf.boardId,
      wf.accountId,
      wf.itemName,
      wf.overallStatus,
      wf.currentStageIndex,
      wf.targetStatusColumnId,
      wf.mondayStatusLabel,
      wf.amountCents,
      wf.budgetCents,
      wf.currency,
      wf.dueDate,
      wf.department,
      wf.vendorTier,
      wf.counterparty,
      wf.priority,
      wf.category,
      wf.submittedBy,
      JSON.stringify(wf.attachments),
      JSON.stringify(wf.stages),
      wf.reminderHours,
      wf.nextReminderAt,
      wf.createdAt,
      wf.updatedAt
    );
  }

  private async appendAuditEvent(params: {
    itemId: string;
    eventType: AuditEventRecord["eventType"];
    actorId: string;
    actorName: string;
    stageId?: string | null;
    decision: string;
    comment: string;
    payload: Record<string, unknown>;
    mondaySyncStatus?: AuditEventRecord["mondaySyncStatus"];
    createdAt?: string;
  }): Promise<AuditEventRecord> {
    const lastRows = this.ctx.storage.sql
      .exec<{ event_hash: string }>(
        "SELECT event_hash FROM audit_events ORDER BY seq DESC LIMIT 1"
      )
      .toArray();

    const prevHash = lastRows[0]?.event_hash ?? GENESIS_AUDIT_HASH;
    const createdAt = params.createdAt ?? new Date().toISOString();
    const payloadJson = JSON.stringify(params.payload);
    const stageId = params.stageId ?? null;

    const eventHash = await computeAuditEventHash({
      prevHash,
      itemId: params.itemId,
      eventType: params.eventType,
      actorId: params.actorId,
      actorName: params.actorName,
      stageId,
      decision: params.decision,
      comment: params.comment,
      payloadJson,
      createdAt,
    });

    const eventId = crypto.randomUUID();
    const syncStatus = params.mondaySyncStatus ?? "not_applicable";

    const inserted = this.ctx.storage.sql
      .exec<{ seq: number }>(
        `INSERT INTO audit_events (
          event_id, item_id, event_type, actor_id, actor_name, stage_id,
          decision, comment, payload_json, prev_hash, event_hash, monday_sync_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING seq`,
        eventId,
        params.itemId,
        params.eventType,
        params.actorId,
        params.actorName,
        stageId,
        params.decision,
        params.comment,
        payloadJson,
        prevHash,
        eventHash,
        syncStatus,
        createdAt
      )
      .one();

    return {
      seq: inserted.seq,
      eventId,
      itemId: params.itemId,
      eventType: params.eventType,
      actorId: params.actorId,
      actorName: params.actorName,
      stageId,
      decision: params.decision,
      comment: params.comment,
      payloadJson,
      prevHash,
      eventHash,
      mondaySyncStatus: syncStatus,
      createdAt,
    };
  }

  private recordSyncLog(entry: MondaySyncLogEntry): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO monday_sync_log (
        id, item_id, operation, target_column_or_feed, new_value_summary,
        graphql_query, variables_json, delivery_mode, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.id,
      entry.itemId,
      entry.operation,
      entry.targetColumnOrFeed,
      entry.newValueSummary,
      entry.graphqlQuery,
      entry.variablesJson,
      entry.deliveryMode,
      entry.createdAt
    );
  }

  async ensureSeeded(accountId: string, boardId: string): Promise<void> {
    const countRow = this.ctx.storage.sql
      .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM workflows")
      .one();

    if (countRow.cnt > 0) {
      return;
    }

    const now = "2026-12-12T14:00:00.000Z";
    this.ctx.storage.sql.exec(
      `INSERT OR IGNORE INTO subscription_state (account_id, plan_id, source, active_users_json, updated_at)
       VALUES (?, 'pro', 'sandbox_toggle', '[]', ?)`,
      accountId,
      now
    );

    this.ctx.storage.sql.exec(
      `INSERT OR IGNORE INTO reminder_policy (
        board_id, interval_hours, escalate_to_role, notify_monday_bell, enabled, last_triggered_at, next_scheduled_at
      ) VALUES (?, 24, 'VP Finance', 1, 1, NULL, ?)`,
      boardId,
      "2026-12-13T14:00:00.000Z"
    );

    const seeds = buildSeedWorkflows(accountId, boardId);
    for (const wf of seeds) {
      this.saveWorkflowRow(wf);
      await this.appendAuditEvent({
        itemId: wf.itemId,
        eventType: "workflow_created",
        actorId: "system-seed",
        actorName: wf.submittedBy,
        stageId: wf.stages[0]?.id ?? null,
        decision: "submitted",
        comment: `Initialized ${wf.stages.length}-stage workflow (${wf.mondayStatusLabel}).`,
        payload: {
          amountCents: wf.amountCents,
          budgetCents: wf.budgetCents,
          currency: wf.currency,
          vendorTier: wf.vendorTier,
        },
        mondaySyncStatus: "sandbox_recorded",
        createdAt: now,
      });
    }
  }

  async getSubscriptionState(accountId: string): Promise<SubscriptionState> {
    // A shared API token only proves a native plan for its own account.
    if (this.env.MONDAY_API_TOKEN) {
      const liveSub = await fetchMondayAppSubscription({
        apiUrl: this.env.MONDAY_API_URL,
        apiToken: this.env.MONDAY_API_TOKEN,
      });
      if (liveSub.liveFound && liveSub.accountId === accountId && liveSub.planId) {
        return this.readSubscription(accountId, liveSub.planId);
      }
    }

    return this.readSubscription(accountId);
  }

  private async readSubscription(accountId: string, nativePlan?: SubscriptionPlanId): Promise<SubscriptionState> {
    const sandbox = !this.env.MONDAY_SIGNING_SECRET?.trim();
    const tier = !sandbox && /^[1-9]\d{0,19}$/.test(accountId)
      ? await this.env.POLAR_PURCHASES.getByName(`account:${accountId}`).accountTier(accountId)
      : undefined;
    const rows = this.ctx.storage.sql
      .exec<{
        account_id: string;
        plan_id: SubscriptionPlanId;
        source: "monday_graphql" | "sandbox_toggle";
        active_users_json: string;
        updated_at: string;
      }>("SELECT * FROM subscription_state WHERE account_id = ?", accountId)
      .toArray();

    if (!rows.length) {
      this.saveSubscriptionPlan(accountId, "pro", "sandbox_toggle");
      return this.readSubscription(accountId, nativePlan);
    }

    const row = rows[0];
    let source: SubscriptionState["source"] = nativePlan ? "monday_graphql" : sandbox ? row.source : "free";
    let def = PLAN_CATALOG[nativePlan ?? (sandbox ? row.plan_id : "free")];
    if (tier && PLAN_CATALOG[tier].monthlyAiTokens > def.monthlyAiTokens) {
      def = PLAN_CATALOG[tier];
      source = "polar";
    }
    const seats: string[] = JSON.parse(row.active_users_json);
    return {
      accountId: row.account_id,
      planId: def.planId,
      source,
      activeUsers: def.maxUsers === -1 ? seats : seats.slice(0, def.maxUsers),
      maxUsers: def.maxUsers,
      monthlyAiTokens: def.monthlyAiTokens,
      zeroHistoricalLockoutGuarantee: true,
      updatedAt: row.updated_at,
    };
  }

  async setSubscriptionPlan(
    accountId: string,
    planId: SubscriptionPlanId,
    source: "monday_graphql" | "sandbox_toggle" = "sandbox_toggle"
  ): Promise<RpcOutcome<SubscriptionState>> {
    return wrapDoRpc(() => {
      this.saveSubscriptionPlan(accountId, planId, source);
      return this.readSubscription(accountId);
    });
  }

  private saveSubscriptionPlan(
    accountId: string,
    planId: SubscriptionPlanId,
    source: "monday_graphql" | "sandbox_toggle" = "sandbox_toggle"
  ): void {
    if (!PLAN_CATALOG[planId]) {
      throw new ApprovalWorkflowError("INVALID_PLAN", `Unknown subscription plan "${planId}".`, 400);
    }
    const now = new Date().toISOString();
    this.ctx.storage.sql.exec(
      `INSERT INTO subscription_state (account_id, plan_id, source, active_users_json, updated_at)
       VALUES (?, ?, ?, '[]', ?)
       ON CONFLICT(account_id) DO UPDATE SET
         plan_id = excluded.plan_id,
         source = excluded.source,
         updated_at = excluded.updated_at`,
      accountId,
      planId,
      source,
      now
    );
  }

  private enforceSeatLimitForMutation(
    sub: SubscriptionState,
    actorId: string
  ): void {
    if (sub.maxUsers === -1) return;
    // Re-read and reserve synchronously after any plan lookup. On downgrade,
    // retain the earliest seats within the current plan for new mutations.
    const row = this.ctx.storage.sql.exec<{ active_users_json: string }>(
      "SELECT active_users_json FROM subscription_state WHERE account_id = ?", sub.accountId
    ).one();
    const seats: string[] = JSON.parse(row.active_users_json).slice(0, sub.maxUsers);
    if (seats.includes(actorId)) return;

    if (seats.length >= sub.maxUsers) {
      throw new ApprovalWorkflowError(
        "PLAN_SEAT_LIMIT_REACHED",
        `Your "${PLAN_CATALOG[sub.planId].name}" plan includes up to ${sub.maxUsers} active decision/submission seats (${seats.length} currently active). Upgrade to Pro ($19/mo, https://clearapprove.pistacks.com/checkout/pro) or Enterprise ($79/mo, https://clearapprove.pistacks.com/checkout/enterprise), or request a Wise B2B invoice (https://clearapprove.pistacks.com/?upgrade=wise). Pricing: https://clearapprove.pistacks.com/pricing. All historical approvals and audit CSV exports remain 100% unlocked.`,
        402
      );
    }

    const nextUsers = [...seats, actorId];
    this.ctx.storage.sql.exec(
      "UPDATE subscription_state SET active_users_json = ?, updated_at = ? WHERE account_id = ?",
      JSON.stringify(nextUsers),
      new Date().toISOString(),
      sub.accountId
    );
  }

  async getTokenLedger(
    accountId: string,
    monthKey: string = this.currentMonthKey()
  ): Promise<TokenLedgerSummary> {
    const sub = await this.getSubscriptionState(accountId);
    const planQuota = PLAN_CATALOG[sub.planId].monthlyAiTokens;

    const rows = this.ctx.storage.sql
      .exec<{
        month_key: string;
        account_id: string;
        prompt_tokens: number;
        completion_tokens: number;
        total_tokens: number;
        limit_override: number | null;
        request_count: number;
      }>("SELECT * FROM ai_token_ledger WHERE month_key = ?", monthKey)
      .toArray();

    if (rows.length === 0) {
      return {
        accountId,
        monthKey,
        planId: sub.planId,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        monthlyLimit: planQuota,
        remainingTokens: planQuota,
        requestCount: 0,
        quotaExceeded: false,
      };
    }

    const r = rows[0];
    const limit = r.limit_override !== null ? r.limit_override : planQuota;
    const remaining = Math.max(0, limit - r.total_tokens);

    return {
      accountId,
      monthKey,
      planId: sub.planId,
      promptTokens: r.prompt_tokens,
      completionTokens: r.completion_tokens,
      totalTokens: r.total_tokens,
      monthlyLimit: limit,
      remainingTokens: remaining,
      requestCount: r.request_count,
      quotaExceeded: r.total_tokens >= limit,
    };
  }

  async setMonthlyTokenLimitOverride(
    accountId: string,
    limit: number | null,
    monthKey: string = this.currentMonthKey()
  ): Promise<TokenLedgerSummary> {
    const now = new Date().toISOString();
    this.ctx.storage.sql.exec(
      `INSERT INTO ai_token_ledger (
        month_key, account_id, prompt_tokens, completion_tokens, total_tokens, limit_override, request_count, updated_at
      ) VALUES (?, ?, 0, 0, 0, ?, 0, ?)
      ON CONFLICT(month_key) DO UPDATE SET
        limit_override = excluded.limit_override,
        updated_at = excluded.updated_at`,
      monthKey,
      accountId,
      limit,
      now
    );
    return this.getTokenLedger(accountId, monthKey);
  }

  async recordAiTokenConsumption(params: {
    accountId: string;
    promptTokens: number;
    completionTokens: number;
    monthKey?: string;
  }): Promise<RpcOutcome<TokenLedgerSummary>> {
    return wrapDoRpc(() => this.recordAiTokenConsumptionInternal(params));
  }

  private async recordAiTokenConsumptionInternal(params: {
    accountId: string;
    promptTokens: number;
    completionTokens: number;
    monthKey?: string;
  }): Promise<TokenLedgerSummary> {
    const monthKey = params.monthKey ?? this.currentMonthKey();
    const ledger = await this.getTokenLedger(params.accountId, monthKey);
    const addTotal = Math.max(0, params.promptTokens) + Math.max(0, params.completionTokens);

    if (ledger.quotaExceeded || ledger.totalTokens + addTotal > ledger.monthlyLimit) {
      throw new ApprovalWorkflowError(
        "AI_TOKEN_QUOTA_EXCEEDED",
        `The monthly AI allowance for ${monthKey} has been reached. Upgrade to Pro ($19/mo, https://clearapprove.pistacks.com/checkout/pro) or Enterprise ($79/mo, https://clearapprove.pistacks.com/checkout/enterprise), or request a Wise B2B invoice (https://clearapprove.pistacks.com/?upgrade=wise). Approval rules and amount checks remain available.`,
        429
      );
    }

    const now = new Date().toISOString();
    this.ctx.storage.sql.exec(
      `INSERT INTO ai_token_ledger (
        month_key, account_id, prompt_tokens, completion_tokens, total_tokens, limit_override, request_count, updated_at
      ) VALUES (?, ?, ?, ?, ?, NULL, 1, ?)
      ON CONFLICT(month_key) DO UPDATE SET
        prompt_tokens = prompt_tokens + excluded.prompt_tokens,
        completion_tokens = completion_tokens + excluded.completion_tokens,
        total_tokens = total_tokens + excluded.total_tokens,
        request_count = request_count + 1,
        updated_at = excluded.updated_at`,
      monthKey,
      params.accountId,
      params.promptTokens,
      params.completionTokens,
      addTotal,
      now
    );

    return this.getTokenLedger(params.accountId, monthKey);
  }

  async listWorkflows(accountId: string, boardId: string): Promise<ApprovalItemWorkflow[]> {
    await this.ensureSeeded(accountId, boardId);
    const rows = this.ctx.storage.sql
      .exec<WorkflowRow>("SELECT * FROM workflows ORDER BY item_id ASC")
      .toArray();
    return rows.map((r) => this.deserializeWorkflow(r));
  }

  async getBoardSnapshot(accountId: string, boardId: string): Promise<{
    workflows: ApprovalItemWorkflow[];
    auditVerification: AuditChainVerification;
    recentAuditEvents: AuditEventRecord[];
    syncLogs: MondaySyncLogEntry[];
    activeRule: { ruleId: string; ast: RuleSetAST; createdAt: string } | null;
    reminderPolicy: ReminderPolicy;
    subscription: SubscriptionState;
    tokenLedger: TokenLedgerSummary;
  }> {
    const workflows = await this.listWorkflows(accountId, boardId);
    const auditVerification = await this.verifyAuditChain();
    const recentAuditEvents = this.listAuditEvents(undefined, 40);
    const syncLogs = this.listMondaySyncLogs(undefined, 25);
    const activeRule = this.getActiveRoutingRule();
    const reminderPolicy = this.getReminderPolicy(boardId);
    const subscription = await this.getSubscriptionState(accountId);
    const tokenLedger = await this.getTokenLedger(accountId);

    return {
      workflows,
      auditVerification,
      recentAuditEvents,
      syncLogs,
      activeRule,
      reminderPolicy,
      subscription,
      tokenLedger,
    };
  }

  async getItemDetail(
    accountId: string,
    boardId: string,
    itemId: string
  ): Promise<
    RpcOutcome<{
      workflow: ApprovalItemWorkflow;
      auditEvents: AuditEventRecord[];
      auditVerification: AuditChainVerification;
      syncLogs: MondaySyncLogEntry[];
      subscription: SubscriptionState;
      tokenLedger: TokenLedgerSummary;
    }>
  > {
    return wrapDoRpc(async () => {
      await this.ensureSeeded(accountId, boardId);
      const rows = this.ctx.storage.sql
        .exec<WorkflowRow>("SELECT * FROM workflows WHERE item_id = ?", itemId)
        .toArray();

      if (rows.length === 0) {
        throw new ApprovalWorkflowError(
          "ITEM_NOT_FOUND",
          `monday.com item #${itemId} does not have an approval workflow on board "${boardId}".`,
          404
        );
      }

      return {
        workflow: this.deserializeWorkflow(rows[0]),
        auditEvents: this.listAuditEvents(itemId, 100),
        auditVerification: await this.verifyAuditChain(),
        syncLogs: this.listMondaySyncLogs(itemId, 25),
        subscription: await this.getSubscriptionState(accountId),
        tokenLedger: await this.getTokenLedger(accountId),
      };
    });
  }

  listAuditEvents(itemId?: string, limit: number = 100): AuditEventRecord[] {
    const rows = itemId
      ? this.ctx.storage.sql
          .exec<AuditRow>(
            "SELECT * FROM audit_events WHERE item_id = ? ORDER BY seq DESC LIMIT ?",
            itemId,
            limit
          )
          .toArray()
      : this.ctx.storage.sql
          .exec<AuditRow>("SELECT * FROM audit_events ORDER BY seq DESC LIMIT ?", limit)
          .toArray();

    return rows.map((r) => ({
      seq: r.seq,
      eventId: r.event_id,
      itemId: r.item_id,
      eventType: r.event_type,
      actorId: r.actor_id,
      actorName: r.actor_name,
      stageId: r.stage_id,
      decision: r.decision,
      comment: r.comment,
      payloadJson: r.payload_json,
      prevHash: r.prev_hash,
      eventHash: r.event_hash,
      mondaySyncStatus: r.monday_sync_status,
      createdAt: r.created_at,
    }));
  }

  listMondaySyncLogs(itemId?: string, limit: number = 30): MondaySyncLogEntry[] {
    const rows = itemId
      ? this.ctx.storage.sql
          .exec<{
            id: string;
            item_id: string;
            operation: MondaySyncLogEntry["operation"];
            target_column_or_feed: string;
            new_value_summary: string;
            graphql_query: string;
            variables_json: string;
            delivery_mode: MondaySyncLogEntry["deliveryMode"];
            created_at: string;
          }>(
            "SELECT * FROM monday_sync_log WHERE item_id = ? ORDER BY created_at DESC LIMIT ?",
            itemId,
            limit
          )
          .toArray()
      : this.ctx.storage.sql
          .exec<{
            id: string;
            item_id: string;
            operation: MondaySyncLogEntry["operation"];
            target_column_or_feed: string;
            new_value_summary: string;
            graphql_query: string;
            variables_json: string;
            delivery_mode: MondaySyncLogEntry["deliveryMode"];
            created_at: string;
          }>("SELECT * FROM monday_sync_log ORDER BY created_at DESC LIMIT ?", limit)
          .toArray();

    return rows.map((r) => ({
      id: r.id,
      itemId: r.item_id,
      operation: r.operation,
      targetColumnOrFeed: r.target_column_or_feed,
      newValueSummary: r.new_value_summary,
      graphqlQuery: r.graphql_query,
      variablesJson: r.variables_json,
      deliveryMode: r.delivery_mode,
      createdAt: r.created_at,
    }));
  }

  async verifyAuditChain(): Promise<AuditChainVerification> {
    const rows = this.ctx.storage.sql
      .exec<AuditRow>("SELECT * FROM audit_events ORDER BY seq ASC")
      .toArray();

    const events: AuditEventRecord[] = rows.map((r) => ({
      seq: r.seq,
      eventId: r.event_id,
      itemId: r.item_id,
      eventType: r.event_type,
      actorId: r.actor_id,
      actorName: r.actor_name,
      stageId: r.stage_id,
      decision: r.decision,
      comment: r.comment,
      payloadJson: r.payload_json,
      prevHash: r.prev_hash,
      eventHash: r.event_hash,
      mondaySyncStatus: r.monday_sync_status,
      createdAt: r.created_at,
    }));

    return verifyAuditEventChain(events, GENESIS_AUDIT_HASH);
  }

  /**
   * ZERO HISTORICAL LOCKOUT GUARANTEE:
   * Exports full SHA-256 tamper-evident CSV regardless of active plan or seat count.
   */
  async exportAuditCsv(
    accountId: string,
    boardId: string,
    itemId?: string
  ): Promise<{
    csv: string;
    verification: AuditChainVerification;
    eventCount: number;
    planId: SubscriptionPlanId;
  }> {
    await this.ensureSeeded(accountId, boardId);
    const sub = await this.getSubscriptionState(accountId);
    const verification = await this.verifyAuditChain();

    const rows = itemId
      ? this.ctx.storage.sql
          .exec<AuditRow>(
            "SELECT * FROM audit_events WHERE item_id = ? ORDER BY seq ASC",
            itemId
          )
          .toArray()
      : this.ctx.storage.sql
          .exec<AuditRow>("SELECT * FROM audit_events ORDER BY seq ASC")
          .toArray();

    const header = [
      "seq",
      "event_id",
      "item_id",
      "event_type",
      "actor_id",
      "actor_name",
      "stage_id",
      "decision",
      "comment",
      "prev_hash",
      "event_hash",
      "chain_valid",
      "monday_sync_status",
      "created_at",
    ].join(",");

    const lines = rows.map((r) =>
      [
        r.seq,
        csvCell(r.event_id),
        csvCell(r.item_id),
        csvCell(r.event_type),
        csvCell(r.actor_id),
        csvCell(r.actor_name),
        csvCell(r.stage_id ?? ""),
        csvCell(r.decision),
        csvCell(r.comment),
        csvCell(r.prev_hash),
        csvCell(r.event_hash),
        verification.valid ? "VERIFIED_INTACT" : "TAMPER_ALERT",
        csvCell(r.monday_sync_status),
        csvCell(r.created_at),
      ].join(",")
    );

    return {
      csv: [header, ...lines].join("\n"),
      verification,
      eventCount: rows.length,
      planId: sub.planId,
    };
  }

  async createWorkflow(params: {
    accountId: string;
    boardId: string;
    itemId: string;
    itemName: string;
    actorId: string;
    actorName: string;
    amountCents: number;
    budgetCents: number;
    currency?: string;
    dueDate?: string;
    department?: string;
    vendorTier?: ApprovalItemWorkflow["vendorTier"];
    counterparty?: string;
    priority?: ApprovalItemWorkflow["priority"];
    category?: string;
    targetStatusColumnId?: string;
    stages?: StageBlueprint[];
  }): Promise<RpcOutcome<ApprovalItemWorkflow>> {
    return wrapDoRpc(() => this.createWorkflowInternal(params));
  }

  private async createWorkflowInternal(params: {
    accountId: string;
    boardId: string;
    itemId: string;
    itemName: string;
    actorId: string;
    actorName: string;
    amountCents: number;
    budgetCents: number;
    currency?: string;
    dueDate?: string;
    department?: string;
    vendorTier?: ApprovalItemWorkflow["vendorTier"];
    counterparty?: string;
    priority?: ApprovalItemWorkflow["priority"];
    category?: string;
    targetStatusColumnId?: string;
    stages?: StageBlueprint[];
  }): Promise<ApprovalItemWorkflow> {
    const sub = await this.getSubscriptionState(params.accountId);
    this.enforceSeatLimitForMutation(sub, params.actorId);

    const now = new Date().toISOString();
    const currency = (params.currency ?? "USD").toUpperCase();
    const department = params.department ?? "Operations";
    const vendorTier = params.vendorTier ?? "Existing";
    const priority = params.priority ?? "Medium";
    const category = params.category ?? "General";

    let blueprints: StageBlueprint[] = params.stages ?? [];
    let autoApprovedReason: string | null = null;
    let blockedReason: string | null = null;

    if (blueprints.length === 0) {
      const activeRule = this.getActiveRoutingRule();
      if (activeRule) {
        const sampleItem: SampleBoardItem = {
          itemId: params.itemId,
          itemName: params.itemName,
          amount: params.amountCents / 100,
          budget: params.budgetCents / 100,
          currency,
          department,
          vendorTier,
          category,
          priority,
          dueDate: params.dueDate ?? "",
          counterparty: params.counterparty ?? "",
        };
        const routed = evaluateRuleAST(activeRule.ast, sampleItem);
        if (routed.outcome.mode === "auto_approve") {
          autoApprovedReason = routed.outcome.reason;
        } else if (routed.outcome.mode === "block") {
          blockedReason = routed.outcome.reason;
        } else {
          blueprints = routed.outcome.stages;
        }
      }
    }

    if (blueprints.length === 0 && !autoApprovedReason && !blockedReason) {
      blueprints = [
        {
          name: "Stage 1 — Department Manager Review",
          executionMode: "sequential",
          approvers: ["Department Manager"],
          slaHours: 24,
        },
      ];
    }

    const stages: WorkflowStage[] = blueprints.map((bp, idx) => ({
      id: `stg-${params.itemId}-${idx + 1}`,
      itemId: params.itemId,
      stageOrder: idx + 1,
      name: bp.name,
      executionMode: bp.executionMode,
      status: idx === 0 ? "active" : "pending",
      requiredApprovers: bp.approvers,
      votes: [],
      slaHours: bp.slaHours ?? 24,
      activatedAt: idx === 0 ? now : null,
      completedAt: null,
    }));

    const overallStatus: OverallApprovalStatus = autoApprovedReason
      ? "approved"
      : blockedReason
        ? "rejected"
        : "in_review";
    const mondayStatusLabel =
      overallStatus === "approved"
        ? "Approved"
        : overallStatus === "rejected"
          ? "Rejected"
          : "In Review";

    const wf: ApprovalItemWorkflow = {
      itemId: params.itemId,
      boardId: params.boardId,
      accountId: params.accountId,
      itemName: params.itemName,
      overallStatus,
      currentStageIndex: 0,
      targetStatusColumnId: params.targetStatusColumnId ?? "status",
      mondayStatusLabel,
      amountCents: params.amountCents,
      budgetCents: params.budgetCents,
      currency,
      dueDate: params.dueDate ?? "2027-01-31",
      department,
      vendorTier,
      counterparty: params.counterparty ?? "Unspecified Vendor",
      priority,
      category,
      submittedBy: params.actorName,
      attachments: [],
      stages,
      reminderHours: 24,
      nextReminderAt:
        overallStatus === "in_review"
          ? new Date(Date.now() + 24 * 3_600_000).toISOString()
          : null,
      createdAt: now,
      updatedAt: now,
    };

    this.saveWorkflowRow(wf);

    await this.appendAuditEvent({
      itemId: wf.itemId,
      eventType: "workflow_created",
      actorId: params.actorId,
      actorName: params.actorName,
      stageId: stages[0]?.id ?? null,
      decision: autoApprovedReason
        ? "auto_approved"
        : blockedReason
          ? "policy_blocked"
          : "submitted",
      comment:
        autoApprovedReason ??
        blockedReason ??
        `Created ${stages.length}-stage approval workflow.`,
      payload: {
        amountCents: wf.amountCents,
        budgetCents: wf.budgetCents,
        stageCount: stages.length,
      },
    });

    return wf;
  }

  async submitStageDecision(params: {
    accountId: string;
    boardId: string;
    itemId: string;
    stageId?: string;
    actorId: string;
    actorName: string;
    actorRole: string;
    decision: DecisionAction;
    comment: string;
    isAdminOverride?: boolean;
  }): Promise<
    RpcOutcome<{
      workflow: ApprovalItemWorkflow;
      auditEvent: AuditEventRecord;
      syncLogs: MondaySyncLogEntry[];
    }>
  > {
    return wrapDoRpc(() => this.submitStageDecisionInternal(params));
  }

  private async submitStageDecisionInternal(params: {
    accountId: string;
    boardId: string;
    itemId: string;
    stageId?: string;
    actorId: string;
    actorName: string;
    actorRole: string;
    decision: DecisionAction;
    comment: string;
    isAdminOverride?: boolean;
  }): Promise<{
    workflow: ApprovalItemWorkflow;
    auditEvent: AuditEventRecord;
    syncLogs: MondaySyncLogEntry[];
  }> {
    await this.ensureSeeded(params.accountId, params.boardId);
    const sub = await this.getSubscriptionState(params.accountId);
    this.enforceSeatLimitForMutation(sub, params.actorId);

    const rows = this.ctx.storage.sql
      .exec<WorkflowRow>("SELECT * FROM workflows WHERE item_id = ?", params.itemId)
      .toArray();
    if (rows.length === 0) {
      throw new ApprovalWorkflowError(
        "ITEM_NOT_FOUND",
        `monday.com item #${params.itemId} was not found on board "${params.boardId}".`,
        404
      );
    }

    const wf = this.deserializeWorkflow(rows[0]);
    if (wf.overallStatus === "approved" || wf.overallStatus === "rejected") {
      throw new ApprovalWorkflowError(
        "WORKFLOW_ALREADY_FINALIZED",
        `Workflow for "${wf.itemName}" is already finalized (${wf.mondayStatusLabel}). Resubmit the item to open a new approval cycle.`,
        409
      );
    }

    const targetStage = params.stageId
      ? wf.stages.find((s) => s.id === params.stageId)
      : wf.stages.find((s) => s.status === "active");

    if (!targetStage) {
      throw new ApprovalWorkflowError(
        "STAGE_NOT_FOUND",
        "No active approval stage matched this decision request.",
        404
      );
    }

    if (targetStage.status !== "active") {
      throw new ApprovalWorkflowError(
        "STAGE_NOT_ACTIVE",
        `"${targetStage.name}" is currently "${targetStage.status}" and cannot accept out-of-turn decisions.`,
        409
      );
    }

    if (
      (params.decision === "reject" || params.decision === "request_changes") &&
      params.comment.trim().length < 3
    ) {
      throw new ApprovalWorkflowError(
        "COMMENT_REQUIRED",
        "A clear rationale note (at least 3 characters) is required when rejecting or requesting revisions so the submitter knows what to fix.",
        400
      );
    }

    const normalizedRole = params.actorRole.trim().toLowerCase();
    const matchedApproverSlot = targetStage.requiredApprovers.find(
      (req) => req.trim().toLowerCase() === normalizedRole
    );

    if (!matchedApproverSlot && !params.isAdminOverride) {
      throw new ApprovalWorkflowError(
        "ROLE_NOT_AUTHORIZED_FOR_STAGE",
        `Stage "${targetStage.name}" awaits [${targetStage.requiredApprovers.join(", ")}]. Your current role is "${params.actorRole}". Switch persona or enable Admin Override.`,
        403
      );
    }

    const effectiveSlot = matchedApproverSlot ?? targetStage.requiredApprovers[0];

    const duplicateByActor = targetStage.votes.some(
      (v) =>
        v.actorId === params.actorId ||
        (matchedApproverSlot &&
          v.approverRoleOrId.trim().toLowerCase() === normalizedRole)
    );

    if (duplicateByActor) {
      throw new ApprovalWorkflowError(
        "DUPLICATE_VOTE_BLOCKED",
        `Approver "${params.actorName}" (${effectiveSlot}) has already recorded a decision on "${targetStage.name}".`,
        409
      );
    }

    const now = new Date().toISOString();
    targetStage.votes.push({
      approverRoleOrId: effectiveSlot,
      actorId: params.actorId,
      actorName: params.actorName,
      decision: params.decision,
      comment: params.comment.trim(),
      decidedAt: now,
    });

    let decisionLabel = "Approved Stage";

    if (params.decision === "reject") {
      targetStage.status = "rejected";
      targetStage.completedAt = now;
      for (const st of wf.stages) {
        if (st.status === "pending") {
          st.status = "skipped";
        }
      }
      wf.overallStatus = "rejected";
      wf.mondayStatusLabel = "Rejected";
      wf.nextReminderAt = null;
      decisionLabel = "Rejected Request";
    } else if (params.decision === "request_changes") {
      targetStage.status = "changes_requested";
      wf.overallStatus = "changes_requested";
      wf.mondayStatusLabel = "Changes Requested";
      wf.nextReminderAt = null;
      decisionLabel = "Requested Revisions";
    } else {
      // decision === "approve"
      const stageSatisfied =
        targetStage.executionMode === "parallel_all"
          ? targetStage.requiredApprovers.every((req) =>
              targetStage.votes.some(
                (v) =>
                  v.decision === "approve" &&
                  v.approverRoleOrId.trim().toLowerCase() === req.trim().toLowerCase()
              )
            )
          : true;

      if (stageSatisfied) {
        targetStage.status = "approved";
        targetStage.completedAt = now;

        const nextStage = wf.stages.find(
          (s) => s.stageOrder > targetStage.stageOrder && s.status === "pending"
        );
        if (nextStage) {
          nextStage.status = "active";
          nextStage.activatedAt = now;
          wf.currentStageIndex = wf.stages.indexOf(nextStage);
          wf.overallStatus = "in_review";
          wf.mondayStatusLabel = `Stage ${nextStage.stageOrder}: ${nextStage.requiredApprovers.join(" + ")}`;
          decisionLabel = `Approved ${targetStage.name} → Unlocked ${nextStage.name}`;
        } else {
          wf.overallStatus = "approved";
          wf.mondayStatusLabel = "Approved";
          wf.nextReminderAt = null;
          decisionLabel = "Final Approval Granted";
        }
      } else {
        const approvedCount = targetStage.votes.filter((v) => v.decision === "approve").length;
        wf.mondayStatusLabel = `In Review (${approvedCount}/${targetStage.requiredApprovers.length} Parallel Sign-Offs)`;
        decisionLabel = `Recorded Parallel Sign-Off (${approvedCount}/${targetStage.requiredApprovers.length})`;
      }
    }

    wf.updatedAt = now;
    this.saveWorkflowRow(wf);

    // Compute preliminary audit event first so its immutable SHA-256 hash can be posted to Monday Item Updates!
    const mondayConfig = {
      apiUrl: this.env.MONDAY_API_URL,
      apiToken: this.env.MONDAY_API_TOKEN,
    };

    const auditEvent = await this.appendAuditEvent({
      itemId: wf.itemId,
      eventType:
        wf.overallStatus === "approved" || wf.overallStatus === "rejected"
          ? "workflow_finalized"
          : "stage_decision",
      actorId: params.actorId,
      actorName: params.actorName,
      stageId: targetStage.id,
      decision: params.decision,
      comment: params.comment.trim(),
      payload: {
        stageName: targetStage.name,
        actorRole: params.actorRole,
        overallStatus: wf.overallStatus,
        mondayStatusLabel: wf.mondayStatusLabel,
      },
      mondaySyncStatus: this.env.MONDAY_API_TOKEN ? "synced_live" : "sandbox_recorded",
      createdAt: now,
    });

    const [updateSync, columnSync] = await Promise.all([
      postMondayDecisionUpdate(mondayConfig, {
        itemId: wf.itemId,
        itemName: wf.itemName,
        stageName: targetStage.name,
        actorName: params.actorName,
        actorRole: params.actorRole,
        decisionLabel,
        overallStatusLabel: wf.mondayStatusLabel,
        comment: params.comment,
        auditHash: auditEvent.eventHash,
      }),
      flipMondayStatusColumn(mondayConfig, {
        boardId: wf.boardId,
        itemId: wf.itemId,
        columnId: wf.targetStatusColumnId,
        statusLabel: wf.mondayStatusLabel,
      }),
    ]);

    this.recordSyncLog(updateSync.logEntry);
    this.recordSyncLog(columnSync.logEntry);

    return {
      workflow: wf,
      auditEvent,
      syncLogs: [updateSync.logEntry, columnSync.logEntry],
    };
  }

  async resubmitWorkflow(params: {
    accountId: string;
    boardId: string;
    itemId: string;
    actorId: string;
    actorName: string;
    note: string;
    updatedAmountCents?: number;
  }): Promise<RpcOutcome<ApprovalItemWorkflow>> {
    return wrapDoRpc(() => this.resubmitWorkflowInternal(params));
  }

  private async resubmitWorkflowInternal(params: {
    accountId: string;
    boardId: string;
    itemId: string;
    actorId: string;
    actorName: string;
    note: string;
    updatedAmountCents?: number;
  }): Promise<ApprovalItemWorkflow> {
    await this.ensureSeeded(params.accountId, params.boardId);
    const rows = this.ctx.storage.sql
      .exec<WorkflowRow>("SELECT * FROM workflows WHERE item_id = ?", params.itemId)
      .toArray();
    if (rows.length === 0) {
      throw new ApprovalWorkflowError("ITEM_NOT_FOUND", `Item #${params.itemId} not found.`, 404);
    }

    const wf = this.deserializeWorkflow(rows[0]);
    const now = new Date().toISOString();

    if (typeof params.updatedAmountCents === "number" && params.updatedAmountCents >= 0) {
      wf.amountCents = params.updatedAmountCents;
    }

    wf.stages = wf.stages.map((stage, idx) => ({
      ...stage,
      status: idx === 0 ? "active" : "pending",
      votes: [],
      activatedAt: idx === 0 ? now : null,
      completedAt: null,
    }));
    wf.currentStageIndex = 0;
    wf.overallStatus = "in_review";
    wf.mondayStatusLabel = "In Review (Resubmitted)";
    wf.updatedAt = now;
    wf.nextReminderAt = new Date(Date.now() + wf.reminderHours * 3_600_000).toISOString();

    this.saveWorkflowRow(wf);

    const auditEvent = await this.appendAuditEvent({
      itemId: wf.itemId,
      eventType: "workflow_resubmitted",
      actorId: params.actorId,
      actorName: params.actorName,
      stageId: wf.stages[0]?.id ?? null,
      decision: "resubmitted",
      comment: params.note.trim() || "Resubmitted item for fresh Stage 1 review.",
      payload: { amountCents: wf.amountCents },
      createdAt: now,
    });

    const colSync = await flipMondayStatusColumn(
      { apiUrl: this.env.MONDAY_API_URL, apiToken: this.env.MONDAY_API_TOKEN },
      {
        boardId: wf.boardId,
        itemId: wf.itemId,
        columnId: wf.targetStatusColumnId,
        statusLabel: wf.mondayStatusLabel,
      }
    );
    this.recordSyncLog(colSync.logEntry);

    void auditEvent;
    return wf;
  }

  getActiveRoutingRule(): { ruleId: string; ast: RuleSetAST; createdAt: string } | null {
    const rows = this.ctx.storage.sql
      .exec<{ rule_id: string; ast_json: string; created_at: string }>(
        "SELECT rule_id, ast_json, created_at FROM routing_rules WHERE is_active = 1 ORDER BY created_at DESC LIMIT 1"
      )
      .toArray();
    if (rows.length === 0) return null;
    return {
      ruleId: rows[0].rule_id,
      ast: JSON.parse(rows[0].ast_json) as RuleSetAST,
      createdAt: rows[0].created_at,
    };
  }

  async compilePolicyRule(params: {
    accountId: string;
    boardId: string;
    actorId: string;
    actorName: string;
    prompt: string;
    sampleItems?: SampleBoardItem[];
    saveRule?: boolean;
    preferDeterministicOnly?: boolean;
  }): Promise<RpcOutcome<CompileRuleResponse>> {
    return wrapDoRpc(() => this.compilePolicyRuleInternal(params));
  }

  private async compilePolicyRuleInternal(params: {
    accountId: string;
    boardId: string;
    actorId: string;
    actorName: string;
    prompt: string;
    sampleItems?: SampleBoardItem[];
    saveRule?: boolean;
    preferDeterministicOnly?: boolean;
  }): Promise<CompileRuleResponse> {
    if (!params.prompt || params.prompt.trim().length < 5) {
      throw new ApprovalWorkflowError(
        "INVALID_RULE_PROMPT",
        "Enter a plain-English routing rule (at least 5 characters), for example: 'If Amount > 10000 or Vendor Tier is New, require Finance Lead then VP Legal'.",
        400
      );
    }

    const workflows = await this.listWorkflows(params.accountId, params.boardId);
    const items =
      params.sampleItems && params.sampleItems.length > 0
        ? params.sampleItems
        : workflowsToSampleBoardItems(workflows);

    const ledgerBefore = await this.getTokenLedger(params.accountId);
    const canUseAi =
      !params.preferDeterministicOnly &&
      !ledgerBefore.quotaExceeded &&
      ledgerBefore.remainingTokens >= 350 &&
      Boolean(this.env.AI);

    const aiRunner: AiRunFn | null = canUseAi
      ? (model, inputs) =>
          this.env.AI.run(model as Parameters<Ai["run"]>[0], inputs)
      : null;

    const compiled = await compileApprovalRule({
      prompt: params.prompt,
      sampleItems: items,
      aiRunner,
      modelId: this.env.AI_MODEL_ID,
      allowAiCall: canUseAi,
    });

    let updatedLedger = ledgerBefore;
    if (
      compiled.compilerSource === "workers_ai" &&
      compiled.promptTokensUsed + compiled.completionTokensUsed > 0
    ) {
      updatedLedger = await this.recordAiTokenConsumptionInternal({
        accountId: params.accountId,
        promptTokens: compiled.promptTokensUsed,
        completionTokens: compiled.completionTokensUsed,
      });
    }

    let savedRuleId: string | undefined;
    if (params.saveRule) {
      const check = validateRuleAST(compiled.ast);
      if (!check.valid) {
        throw new ApprovalWorkflowError(
          "INVALID_COMPILED_AST",
          check.errors.join("; "),
          400
        );
      }
      savedRuleId = `rule-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      this.ctx.storage.sql.exec("UPDATE routing_rules SET is_active = 0");
      this.ctx.storage.sql.exec(
        `INSERT INTO routing_rules (rule_id, name, source_prompt, ast_json, is_active, compiled_by, created_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
        savedRuleId,
        compiled.ast.name,
        params.prompt.trim(),
        JSON.stringify(compiled.ast),
        params.actorName,
        now
      );

      await this.appendAuditEvent({
        itemId: "BOARD_POLICY",
        eventType: "rule_compiled",
        actorId: params.actorId,
        actorName: params.actorName,
        decision: "policy_activated",
        comment: `Activated compiled routing rule (${compiled.ast.branches.length} branches).`,
        payload: {
          ruleId: savedRuleId,
          sourcePrompt: params.prompt.trim(),
          compilerSource: compiled.compilerSource,
        },
        createdAt: now,
      });
    }

    return {
      ast: compiled.ast,
      compilerSource: compiled.compilerSource,
      validationPassed: compiled.validationPassed,
      proofTable: compiled.proofTable,
      savedRuleId,
      tokenLedger: updatedLedger,
    };
  }

  async verifyAttachmentForItem(params: {
    accountId: string;
    boardId: string;
    actorId: string;
    actorName: string;
    itemId?: string;
    attachmentName: string;
    documentText: string;
    columns?: BoardColumnsForVerification;
    question?: string;
    preferDeterministicOnly?: boolean;
    enforceHardAiQuotaOnQuestion?: boolean;
  }): Promise<RpcOutcome<VerifyAttachmentResponse>> {
    return wrapDoRpc(() => this.verifyAttachmentForItemInternal(params));
  }

  private async verifyAttachmentForItemInternal(params: {
    accountId: string;
    boardId: string;
    actorId: string;
    actorName: string;
    itemId?: string;
    attachmentName: string;
    documentText: string;
    columns?: BoardColumnsForVerification;
    question?: string;
    preferDeterministicOnly?: boolean;
    enforceHardAiQuotaOnQuestion?: boolean;
  }): Promise<VerifyAttachmentResponse> {
    await this.ensureSeeded(params.accountId, params.boardId);

    let effectiveColumns: BoardColumnsForVerification = params.columns ?? {};
    if (params.itemId) {
      const rows = this.ctx.storage.sql
        .exec<WorkflowRow>("SELECT * FROM workflows WHERE item_id = ?", params.itemId)
        .toArray();
      if (rows.length > 0) {
        const wf = this.deserializeWorkflow(rows[0]);
        effectiveColumns = {
          budgetCents: effectiveColumns.budgetCents ?? (effectiveColumns.budgetDollars === undefined ? wf.budgetCents : undefined),
          amountCents: effectiveColumns.amountCents ?? (effectiveColumns.amountDollars === undefined ? wf.amountCents : undefined),
          budgetDollars: effectiveColumns.budgetDollars,
          amountDollars: effectiveColumns.amountDollars,
          currency: effectiveColumns.currency ?? wf.currency,
          dueDate: effectiveColumns.dueDate ?? wf.dueDate,
          counterparty: effectiveColumns.counterparty ?? wf.counterparty,
        };
      }
    }

    const ledgerBefore = await this.getTokenLedger(params.accountId);
    if (params.enforceHardAiQuotaOnQuestion && params.question && ledgerBefore.quotaExceeded) {
      throw new ApprovalWorkflowError(
        "AI_TOKEN_QUOTA_EXCEEDED",
        `The document Q&A allowance for ${ledgerBefore.monthKey} has been reached. Upgrade to Pro ($19/mo, https://clearapprove.pistacks.com/checkout/pro) or Enterprise ($79/mo, https://clearapprove.pistacks.com/checkout/enterprise), request a Wise B2B invoice (https://clearapprove.pistacks.com/?upgrade=wise), or wait for the monthly reset. Amount and date checks remain unlimited.`,
        429
      );
    }

    const canUseAi =
      !params.preferDeterministicOnly &&
      !ledgerBefore.quotaExceeded &&
      ledgerBefore.remainingTokens >= 300 &&
      Boolean(this.env.AI);

    const aiRunner: AiRunFn | null = canUseAi
      ? (model, inputs) =>
          this.env.AI.run(model as Parameters<Ai["run"]>[0], inputs)
      : null;

    const result = await verifyAttachmentAndAnswer({
      attachmentName: params.attachmentName,
      documentText: params.documentText,
      columns: effectiveColumns,
      question: params.question,
      aiRunner,
      modelId: this.env.AI_MODEL_ID,
      allowAiCall: canUseAi,
    });

    let updatedLedger = ledgerBefore;
    if (
      result.extractionSource === "workers_ai_plus_deterministic" &&
      result.promptTokensUsed + result.completionTokensUsed > 0
    ) {
      updatedLedger = await this.recordAiTokenConsumptionInternal({
        accountId: params.accountId,
        promptTokens: result.promptTokensUsed,
        completionTokens: result.completionTokensUsed,
      });
    }

    if (params.itemId) {
      await this.appendAuditEvent({
        itemId: params.itemId,
        eventType: "attachment_verified",
        actorId: params.actorId,
        actorName: params.actorName,
        decision: result.crossCheck.overallSeverity,
        comment: result.crossCheck.summaryBanner,
        payload: {
          attachmentName: params.attachmentName,
          findingsCount: result.crossCheck.findings.length,
          questionAsked: Boolean(params.question),
        },
      });
    }

    return {
      attachmentName: params.attachmentName,
      extractionSource: result.extractionSource,
      crossCheck: result.crossCheck,
      copilotAnswer: result.copilotAnswer,
      tokenLedger: updatedLedger,
    };
  }

  getReminderPolicy(boardId: string): ReminderPolicy {
    const rows = this.ctx.storage.sql
      .exec<{
        board_id: string;
        interval_hours: number;
        escalate_to_role: string;
        notify_monday_bell: number;
        enabled: number;
        last_triggered_at: string | null;
        next_scheduled_at: string | null;
      }>("SELECT * FROM reminder_policy WHERE board_id = ?", boardId)
      .toArray();

    if (rows.length === 0) {
      return {
        boardId,
        intervalHours: 24,
        escalateToRole: "VP Finance",
        notifyMondayBell: true,
        enabled: true,
        lastTriggeredAt: null,
        nextScheduledAt: null,
      };
    }

    const r = rows[0];
    return {
      boardId: r.board_id,
      intervalHours: r.interval_hours,
      escalateToRole: r.escalate_to_role,
      notifyMondayBell: Boolean(r.notify_monday_bell),
      enabled: Boolean(r.enabled),
      lastTriggeredAt: r.last_triggered_at,
      nextScheduledAt: r.next_scheduled_at,
    };
  }

  async configureReminderPolicy(params: {
    boardId: string;
    intervalHours: number;
    escalateToRole: string;
    notifyMondayBell: boolean;
    enabled: boolean;
  }): Promise<ReminderPolicy> {
    const safeHours = Math.max(1, Math.min(168, Math.round(params.intervalHours)));
    const nextAt = params.enabled
      ? new Date(Date.now() + safeHours * 3_600_000).toISOString()
      : null;

    this.ctx.storage.sql.exec(
      `INSERT INTO reminder_policy (
        board_id, interval_hours, escalate_to_role, notify_monday_bell, enabled, last_triggered_at, next_scheduled_at
      ) VALUES (?, ?, ?, ?, ?, NULL, ?)
      ON CONFLICT(board_id) DO UPDATE SET
        interval_hours = excluded.interval_hours,
        escalate_to_role = excluded.escalate_to_role,
        notify_monday_bell = excluded.notify_monday_bell,
        enabled = excluded.enabled,
        next_scheduled_at = excluded.next_scheduled_at`,
      params.boardId,
      safeHours,
      params.escalateToRole.trim() || "Finance Lead",
      params.notifyMondayBell ? 1 : 0,
      params.enabled ? 1 : 0,
      nextAt
    );

    if (params.enabled && nextAt) {
      await this.ctx.storage.setAlarm(Date.parse(nextAt));
    } else {
      await this.ctx.storage.deleteAlarm();
    }

    return this.getReminderPolicy(params.boardId);
  }

  override async alarm(): Promise<void> {
    const nowIso = new Date().toISOString();
    const policyRows = this.ctx.storage.sql
      .exec<{
        board_id: string;
        interval_hours: number;
        escalate_to_role: string;
        notify_monday_bell: number;
        enabled: number;
      }>("SELECT * FROM reminder_policy WHERE enabled = 1 LIMIT 1")
      .toArray();

    if (policyRows.length === 0) return;
    const policy = policyRows[0];

    const activeRows = this.ctx.storage.sql
      .exec<WorkflowRow>("SELECT * FROM workflows WHERE overall_status = 'in_review'")
      .toArray();

    for (const row of activeRows) {
      const wf = this.deserializeWorkflow(row);
      const activeStage = wf.stages.find((s) => s.status === "active");
      const targetRoles = activeStage
        ? activeStage.requiredApprovers.join(" + ")
        : policy.escalate_to_role;

      await this.appendAuditEvent({
        itemId: wf.itemId,
        eventType: "sla_reminder_triggered",
        actorId: "system-sla-alarm",
        actorName: "ClearApprove SLA Reminder Engine",
        stageId: activeStage?.id ?? null,
        decision: "reminder_dispatched",
        comment: `SLA reminder dispatched to ${targetRoles} (escalation fallback: ${policy.escalate_to_role}).`,
        payload: {
          intervalHours: policy.interval_hours,
          escalateToRole: policy.escalate_to_role,
        },
        createdAt: nowIso,
      });

      if (policy.notify_monday_bell) {
        const notif = await sendMondayApproverNotification(
          { apiUrl: this.env.MONDAY_API_URL, apiToken: this.env.MONDAY_API_TOKEN },
          {
            userId: targetRoles,
            itemId: wf.itemId,
            text: `[ClearApprove SLA Reminder] "${wf.itemName}" awaits ${targetRoles} review.`,
          }
        );
        this.recordSyncLog(notif.logEntry);
      }
    }

    if (activeRows.length > 0) {
      const nextTime = Date.now() + policy.interval_hours * 3_600_000;
      const nextIso = new Date(nextTime).toISOString();
      this.ctx.storage.sql.exec(
        "UPDATE reminder_policy SET last_triggered_at = ?, next_scheduled_at = ? WHERE board_id = ?",
        nowIso,
        nextIso,
        policy.board_id
      );
      await this.ctx.storage.setAlarm(nextTime);
    }
  }
}

function csvCell(value: string): string {
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}
