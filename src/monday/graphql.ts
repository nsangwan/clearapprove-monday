import { fetchWithoutRedirect } from "../fetchWithoutRedirect";
import type { MondaySyncLogEntry, SubscriptionPlanId } from "../shared/types";

export const DEFAULT_MONDAY_API_URL = "https://api.monday.com/v2";
export const MONDAY_API_VERSION = "2025-04";

export interface MondayClientConfig {
  apiUrl?: string;
  apiToken?: string;
  fetchImpl?: typeof fetch;
}

export interface MondayGraphqlEnvelope<TData> {
  data?: TData;
  errors?: Array<{ message: string }>;
  account_id?: number;
}

export interface MondaySyncCallResult {
  logEntry: MondaySyncLogEntry;
  remoteId?: string;
  errorMessage?: string;
}

export const MUTATION_CREATE_UPDATE = `mutation ClearApprovePostDecisionUpdate($itemId: ID!, $body: String!) {
  create_update(item_id: $itemId, body: $body) {
    id
    created_at
  }
}`;

export const MUTATION_CHANGE_SIMPLE_COLUMN = `mutation ClearApproveFlipStatusColumn($boardId: ID!, $itemId: ID!, $columnId: String!, $value: String!) {
  change_simple_column_value(board_id: $boardId, item_id: $itemId, column_id: $columnId, value: $value, create_labels_if_missing: true) {
    id
    name
  }
}`;

export const MUTATION_CREATE_NOTIFICATION = `mutation ClearApproveSendApproverReminder($userId: ID!, $targetId: ID!, $text: String!) {
  create_notification(user_id: $userId, target_id: $targetId, text: $text, target_type: Project) {
    text
  }
}`;

export const QUERY_APP_SUBSCRIPTION = `query ClearApproveCheckMonetization {
  me { account { id } }
  app_subscription {
    plan_id
    is_trial
    renewal_date
    days_left
    max_units
  }
}`;

async function executeMondayGraphql<TData>(
  config: MondayClientConfig,
  query: string,
  variables: Record<string, unknown>
): Promise<{ delivered: boolean; data?: TData; error?: string }> {
  if (!config.apiToken || !config.apiToken.trim()) {
    return { delivered: false };
  }

  const fetchFn = config.fetchImpl ?? fetch;
  const endpoint = config.apiUrl ?? DEFAULT_MONDAY_API_URL;

  try {
    const response = await fetchWithoutRedirect(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: config.apiToken.trim(),
        "API-Version": MONDAY_API_VERSION,
      },
      body: JSON.stringify({ query, variables }),
    }, fetchFn);

    if (!response.ok) {
      return {
        delivered: false,
        error: `monday.com GraphQL HTTP ${response.status}`,
      };
    }

    const payload = (await response.json()) as MondayGraphqlEnvelope<TData>;
    if (payload.errors && payload.errors.length > 0) {
      return {
        delivered: false,
        error: payload.errors.map((e) => e.message).join("; "),
      };
    }

    return { delivered: true, data: payload.data };
  } catch (err) {
    return {
      delivered: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function formatMondayDecisionUpdateHtml(params: {
  itemName: string;
  stageName: string;
  actorName: string;
  actorRole: string;
  decisionLabel: string;
  overallStatusLabel: string;
  comment: string;
  auditHash: string;
}): string {
  const safeComment = params.comment.trim() || "No additional note provided.";
  return [
    `<p><strong>[ClearApprove Two-Way Audit Sync]</strong> — <strong>${escapeHtml(params.decisionLabel)}</strong></p>`,
    `<ul>`,
    `<li><strong>Item:</strong> ${escapeHtml(params.itemName)}</li>`,
    `<li><strong>Stage:</strong> ${escapeHtml(params.stageName)}</li>`,
    `<li><strong>Decided By:</strong> ${escapeHtml(params.actorName)} (${escapeHtml(params.actorRole)})</li>`,
    `<li><strong>Board Status Synced To:</strong> ${escapeHtml(params.overallStatusLabel)}</li>`,
    `<li><strong>Approver Rationale:</strong> ${escapeHtml(safeComment)}</li>`,
    `<li><strong>Immutable SHA-256 Audit Seal:</strong> <code>${escapeHtml(params.auditHash)}</code></li>`,
    `</ul>`,
  ].join("\n");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function postMondayDecisionUpdate(
  config: MondayClientConfig,
  params: {
    itemId: string;
    itemName: string;
    stageName: string;
    actorName: string;
    actorRole: string;
    decisionLabel: string;
    overallStatusLabel: string;
    comment: string;
    auditHash: string;
  }
): Promise<MondaySyncCallResult> {
  const body = formatMondayDecisionUpdateHtml(params);
  const variables = { itemId: params.itemId, body };
  const res = await executeMondayGraphql<{ create_update?: { id: string } }>(
    config,
    MUTATION_CREATE_UPDATE,
    variables
  );

  const deliveryMode: MondaySyncLogEntry["deliveryMode"] = res.delivered
    ? "synced_live"
    : res.error
      ? "sync_failed"
      : "sandbox_recorded";

  return {
    remoteId: res.data?.create_update?.id,
    errorMessage: res.error,
    logEntry: {
      id: crypto.randomUUID(),
      itemId: params.itemId,
      operation: "create_update",
      targetColumnOrFeed: "Item Updates Feed",
      newValueSummary: `${params.decisionLabel} by ${params.actorName} (SHA-256 ${params.auditHash.slice(0, 12)}…)`,
      graphqlQuery: MUTATION_CREATE_UPDATE,
      variablesJson: JSON.stringify(variables),
      deliveryMode,
      createdAt: new Date().toISOString(),
    },
  };
}

export async function flipMondayStatusColumn(
  config: MondayClientConfig,
  params: {
    boardId: string;
    itemId: string;
    columnId: string;
    statusLabel: string;
  }
): Promise<MondaySyncCallResult> {
  const variables = {
    boardId: params.boardId,
    itemId: params.itemId,
    columnId: params.columnId,
    value: params.statusLabel,
  };

  const res = await executeMondayGraphql<{
    change_simple_column_value?: { id: string; name: string };
  }>(config, MUTATION_CHANGE_SIMPLE_COLUMN, variables);

  const deliveryMode: MondaySyncLogEntry["deliveryMode"] = res.delivered
    ? "synced_live"
    : res.error
      ? "sync_failed"
      : "sandbox_recorded";

  return {
    remoteId: res.data?.change_simple_column_value?.id,
    errorMessage: res.error,
    logEntry: {
      id: crypto.randomUUID(),
      itemId: params.itemId,
      operation: "change_simple_column_value",
      targetColumnOrFeed: `Column "${params.columnId}"`,
      newValueSummary: params.statusLabel,
      graphqlQuery: MUTATION_CHANGE_SIMPLE_COLUMN,
      variablesJson: JSON.stringify(variables),
      deliveryMode,
      createdAt: new Date().toISOString(),
    },
  };
}

export async function sendMondayApproverNotification(
  config: MondayClientConfig,
  params: {
    userId: string;
    itemId: string;
    text: string;
  }
): Promise<MondaySyncCallResult> {
  const variables = {
    userId: params.userId,
    targetId: params.itemId,
    text: params.text,
  };
  const res = await executeMondayGraphql<{ create_notification?: { text: string } }>(
    config,
    MUTATION_CREATE_NOTIFICATION,
    variables
  );

  const deliveryMode: MondaySyncLogEntry["deliveryMode"] = res.delivered
    ? "synced_live"
    : res.error
      ? "sync_failed"
      : "sandbox_recorded";

  return {
    errorMessage: res.error,
    logEntry: {
      id: crypto.randomUUID(),
      itemId: params.itemId,
      operation: "create_notification",
      targetColumnOrFeed: `Monday Bell Notification (${params.userId})`,
      newValueSummary: params.text,
      graphqlQuery: MUTATION_CREATE_NOTIFICATION,
      variablesJson: JSON.stringify(variables),
      deliveryMode,
      createdAt: new Date().toISOString(),
    },
  };
}

export async function fetchMondayAppSubscription(
  config: MondayClientConfig
): Promise<{
  liveFound: boolean;
  accountId?: string;
  planId?: SubscriptionPlanId;
  maxUnits?: number;
  isTrial?: boolean;
}> {
  const res = await executeMondayGraphql<{
    me?: { account?: { id?: string | number } };
    app_subscription?: Array<{
      plan_id: string;
      is_trial: boolean;
      max_units?: number;
    }>;
  }>(config, QUERY_APP_SUBSCRIPTION, {});

  const sub = res.data?.app_subscription?.[0];
  if (!res.delivered || !sub) {
    return { liveFound: false };
  }

  const normalized = sub.plan_id.toLowerCase();
  let planId: SubscriptionPlanId = "free";
  if (normalized.includes("enterprise")) planId = "enterprise";
  else if (normalized.includes("pro")) planId = "pro";
  else if (normalized.includes("team")) planId = "team";

  return {
    liveFound: true,
    accountId: String(res.data?.me?.account?.id ?? ""),
    planId,
    maxUnits: sub.max_units,
    isTrial: sub.is_trial,
  };
}
