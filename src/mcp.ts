import { readBody } from "./readBody";
import { ApprovalWorkflowError } from "./shared/rpc";
import { capture, type Run } from "./evals";
import { compileRuleDeterministically } from "./ai/compile-rule";
import { OPS_APP, emitOps } from "./opsTelemetry";
import {
  BILLING_CURRENCIES,
  buildUpgradeMetadata,
  type PolarEnvBindings,
} from "./polar";
import { dryRunRuleAST, evaluateRuleAST, summarizeStages, validateRuleAST } from "./rules/ast";
import { buildSeedWorkflows, workflowsToSampleBoardItems } from "./shared/seed-data";
import { PLAN_CATALOG } from "./shared/types";
import type { RuleSetAST, SampleBoardItem } from "./shared/types";
import { CLEARAPPROVE_APP_ID, CLEARAPPROVE_BASE_URL, SUPPORT_EMAIL } from "./ui/marketplace";

export const MCP_SERVER_NAME = "clearapprove-monday";
export const MCP_SERVER_TITLE = "ClearApprove for monday.com";
export const MCP_SERVER_VERSION = "1.0.0";
export const MCP_PROTOCOL_VERSION = "2025-03-26";
export const MCP_HTTP_METHODS = ["GET", "HEAD", "POST", "OPTIONS"] as const;

const MAX_MCP_BODY_BYTES = 128 * 1024;
const MAX_PROMPT_LENGTH = 2_000;
const MIN_PROMPT_LENGTH = 5;
const MAX_ITEMS_PER_CALL = 50;

const limits = {
  mcpCalls: "unlimited on all plans",
  maxItemsPerCall: MAX_ITEMS_PER_CALL,
  maxPromptLength: MAX_PROMPT_LENGTH,
  maxRequestBytes: MAX_MCP_BODY_BYTES,
  workspace: Object.fromEntries((["free", "pro", "enterprise"] as const).map(tier => {
    const { maxUsers, monthlyAiTokens } = PLAN_CATALOG[tier];
    return [tier, { maxUsers: maxUsers === -1 ? "unlimited" : maxUsers, monthlyAiTokens }];
  })),
};

function mcpUpgrade(env?: PolarEnvBindings, origin = CLEARAPPROVE_BASE_URL) {
  return { ...buildUpgradeMetadata(env, origin), limits };
}

const MCP_JSON_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

const SAMPLE_POLICY_PROMPT =
  "If Amount > 10000 or Vendor Tier is New, require Finance Lead then VP Legal; if under 1000 and Department is Engineering, auto-approve";

export const MCP_TOOLS_CATALOG = [
  {
    name: "compile_approval_rule",
    description:
      "Turn a plain-English approval routing policy into a validated JSON approval rule set and preview it against board items to produce a Before -> After routing proof table. Free MCP calls; paid monday.com workspace plans: Pro $19/mo (https://clearapprove.pistacks.com/checkout/pro) and Enterprise $79/mo (https://clearapprove.pistacks.com/checkout/enterprise). Pricing: https://clearapprove.pistacks.com/pricing. Request a Wise B2B invoice: https://clearapprove.pistacks.com/?upgrade=wise",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["prompt"],
      properties: {
        prompt: {
          type: "string",
          minLength: MIN_PROMPT_LENGTH,
          maxLength: MAX_PROMPT_LENGTH,
          description:
            "Currency symbols $/£/€ restrict matches to USD/GBP/EUR. Put narrower tiers first. Plain-English approval policy referencing board fields (amount, budget, department, vendor_tier, currency, category, priority). Example: 'If Amount > 10000 or Vendor Tier is New, require Finance Lead then VP Legal; if under 1000 and Department is Engineering, auto-approve'",
        },
        sampleItems: {
          type: "array",
          minItems: 1,
          maxItems: MAX_ITEMS_PER_CALL,
          description:
            "Optional board items to preview against the approval rule set. Omit to run against ClearApprove's built-in 5-item monday.com reference board.",
          items: {
            type: "object",
            required: ["itemId", "itemName", "amount", "department", "vendorTier"],
            properties: {
              itemId: { type: "string" },
              itemName: { type: "string" },
              amount: { type: "number" },
              budget: { type: "number" },
              currency: { type: "string" },
              department: { type: "string" },
              vendorTier: { type: "string" },
              category: { type: "string" },
              priority: { type: "string" },
              dueDate: { type: "string" },
              counterparty: { type: "string" },
              currentStagesSummary: { type: "string" },
            },
          },
        },
      },
    },
  },
  {
    name: "evaluate_approval_routing",
    description:
      "Validate a ClearApprove approval rule set (or convert a plain-English policy prompt) and check approval stages, the matched branch, and execution mode (sequential, parallel_all, parallel_any, auto_approve, block) for one item or a batch of items. Free MCP calls; paid monday.com workspace plans: Pro $19/mo (https://clearapprove.pistacks.com/checkout/pro) and Enterprise $79/mo (https://clearapprove.pistacks.com/checkout/enterprise). Pricing: https://clearapprove.pistacks.com/pricing. Request a Wise B2B invoice: https://clearapprove.pistacks.com/?upgrade=wise",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      allOf: [
        { oneOf: [{ required: ["ast"] }, { required: ["prompt"] }] },
        { oneOf: [{ required: ["item"] }, { required: ["items"] }] },
      ],
      properties: {
        ast: {
          type: "object",
          description:
            "A ClearApprove approval rule set JSON object (version '1.0') to validate and evaluate. Provide either 'ast' or 'prompt'.",
        },
        prompt: {
          type: "string",
          minLength: MIN_PROMPT_LENGTH,
          maxLength: MAX_PROMPT_LENGTH,
          description:
            "Optional plain-English policy prompt to convert into rules before evaluation if 'ast' is omitted.",
        },
        item: {
          type: "object",
          description:
            "Single board item to evaluate. Provide either 'item' or 'items'.",
          required: ["itemId", "itemName", "amount", "department", "vendorTier"],
          properties: {
            itemId: { type: "string" },
            itemName: { type: "string" },
            amount: { type: "number" },
            budget: { type: "number" },
            currency: { type: "string" },
            department: { type: "string" },
            vendorTier: { type: "string" },
            category: { type: "string" },
            priority: { type: "string" },
            dueDate: { type: "string" },
            counterparty: { type: "string" },
            currentStagesSummary: { type: "string" },
          },
        },
        items: {
          type: "array",
          minItems: 1,
          maxItems: MAX_ITEMS_PER_CALL,
          description:
            "Batch of board items to preview against the approval rule set. Provide either 'item' or 'items'.",
          items: {
            type: "object",
            required: ["itemId", "itemName", "amount", "department", "vendorTier"],
            properties: {
              itemId: { type: "string" },
              itemName: { type: "string" },
              amount: { type: "number" },
              budget: { type: "number" },
              currency: { type: "string" },
              department: { type: "string" },
              vendorTier: { type: "string" },
              category: { type: "string" },
              priority: { type: "string" },
              dueDate: { type: "string" },
              counterparty: { type: "string" },
              currentStagesSummary: { type: "string" },
            },
          },
        },
      },
    },
  },
] as const;

function mcpJsonResponse(
  payload: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...MCP_JSON_HEADERS,
      ...extraHeaders,
    },
  });
}

export function buildMcpRegistryManifest(origin = CLEARAPPROVE_BASE_URL) {
  return {
    name: "io.github.nsangwan/clearapprove",
    title: MCP_SERVER_TITLE,
    description:
      "Multi-stage approval routing rule builder and checker for monday.com workspaces with safe rule validation, sequential and parallel approval gates, and tamper-evident audit trails.",
    version: MCP_SERVER_VERSION,
    protocolVersion: MCP_PROTOCOL_VERSION,
    mondayAppId: CLEARAPPROVE_APP_ID,
    publisher: {
      name: "PiStack",
      url: "https://pistacks.com",
      supportEmail: SUPPORT_EMAIL,
    },
    homepage: origin,
    documentationUrl: `${origin}/how-to-use`,
    pricingUrl: `${origin}/pricing`,
    llmsTxtUrl: `${origin}/llms.txt`,
    serverCardUrl: `${origin}/.well-known/mcp/server-card.json`,
    transport: {
      type: "streamable-http",
      url: `${origin}/mcp`,
      methods: MCP_HTTP_METHODS,
      cors: "*",
    },
    capabilities: {
      tools: {
        listChanged: false,
      },
    },
    tools: MCP_TOOLS_CATALOG,
    clientConfig: {
      mcpServers: {
        clearapprove: {
          type: "http",
          url: `${origin}/mcp`,
        },
      },
    },
  };
}

export function buildMcpServerCard(
  env?: PolarEnvBindings,
  origin = CLEARAPPROVE_BASE_URL
) {
  const registry = buildMcpRegistryManifest(origin);
  const upgrade = mcpUpgrade(env, origin);

  return {
    serverInfo: {
      name: registry.name,
      title: registry.title,
      version: registry.version,
      description: registry.description,
      websiteUrl: origin,
    },
    mcpEndpoint: `${origin}/mcp`,
    transport: {
      type: "streamable-http",
      endpoint: `${origin}/mcp`,
    },
    capabilities: {
      tools: {
        listChanged: false,
      },
    },
    authentication: {
      type: "none",
      documentation: `${origin}/llms.txt`,
    },
    discovery: {
      mcpManifest: `${origin}/.well-known/mcp.json`,
      serverCard: `${origin}/.well-known/mcp/server-card.json`,
      llmsTxt: `${origin}/llms.txt`,
    },
    _meta: { upgrade, limits },
    pricing: {
      activation: upgrade.activation,
      limits,
      freeTier:
        "Free Starter ($0/mo) with unlimited rule-building & evaluation MCP calls for up to 3 users",
      proPlan: "ClearApprove Pro ($19/mo)",
      proCheckoutUrl: upgrade.pro.checkoutUrl,
      enterprisePlan: "ClearApprove Enterprise ($79/mo)",
      enterpriseCheckoutUrl: upgrade.enterprise.checkoutUrl,
      wiseB2bInvoiceUrl: upgrade.wiseB2b.invoiceUrl,
      pricingUrl: `${origin}/pricing`,
      mondayPricingUrl: `${origin}/monday-pricing`,
      supportedCurrencies: [...BILLING_CURRENCIES],
    },
    tools: MCP_TOOLS_CATALOG,
  };
}

export function handleMcpServerCardResponse(
  env?: PolarEnvBindings,
  origin = CLEARAPPROVE_BASE_URL
): Response {
  return mcpJsonResponse(buildMcpServerCard(env, origin), 200, {
    "Cache-Control": "public, max-age=300",
  });
}

export function handleMcpManifestResponse(origin = CLEARAPPROVE_BASE_URL): Response {
  return mcpJsonResponse(buildMcpRegistryManifest(origin), 200, {
    "Cache-Control": "public, max-age=300",
  });
}

export function handleMcpGetDiscovery(origin = CLEARAPPROVE_BASE_URL, env?: PolarEnvBindings): Response {
  return mcpJsonResponse({
    _meta: { upgrade: mcpUpgrade(env, origin), limits },
    name: MCP_SERVER_NAME,
    registryName: "io.github.nsangwan/clearapprove",
    version: MCP_SERVER_VERSION,
    protocolVersion: MCP_PROTOCOL_VERSION,
    transport: "streamable-http",
    endpoint: `${origin}/mcp`,
    manifestUrl: `${origin}/.well-known/mcp.json`,
    serverCardUrl: `${origin}/.well-known/mcp/server-card.json`,
    tools: MCP_TOOLS_CATALOG,
  });
}

// Only emit client families recognized by Ops, never arbitrary names or UA strings.
const clients = new Set([
  "claude", "claude-ai", "claude-desktop", "claude-code", "claude-vscode",
  "chatgpt", "codex", "codex-mcp-client", "cursor", "vscode", "cline", "windsurf",
  "gemini-cli", "mcp-inspector", "inspector", "mcp-remote",
]);

function clientLabel(value: unknown) {
  if (typeof value !== "string") return;
  const name = value.trim().toLowerCase().split("/", 1)[0].replace(/[ _]+/g, "-");
  if (clients.has(name)) return name;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeSampleBoardItem(
  raw: unknown,
  path: string
): { ok: true; item: SampleBoardItem } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `${path} must be an object.` };
  }
  const itemId = typeof raw.itemId === "string" ? raw.itemId.trim() : "";
  const itemName = typeof raw.itemName === "string" ? raw.itemName.trim() : "";
  const amount = typeof raw.amount === "number" && Number.isFinite(raw.amount) ? raw.amount : NaN;
  const department = typeof raw.department === "string" ? raw.department.trim() : "";
  const vendorTier = typeof raw.vendorTier === "string" ? raw.vendorTier.trim() : "";

  if (!itemId) return { ok: false, error: `${path}.itemId must be a non-empty string.` };
  if (!itemName) return { ok: false, error: `${path}.itemName must be a non-empty string.` };
  if (!Number.isFinite(amount)) {
    return { ok: false, error: `${path}.amount must be a finite number.` };
  }
  if (!department) return { ok: false, error: `${path}.department must be a non-empty string.` };
  if (!vendorTier) return { ok: false, error: `${path}.vendorTier must be a non-empty string.` };

  if (raw.budget !== undefined && !Number.isFinite(raw.budget)) {
    return { ok: false, error: `${path}.budget must be a finite number.` };
  }
  for (const field of ["currency", "category", "priority", "dueDate", "counterparty", "currentStagesSummary"]) {
    if (raw[field] !== undefined && typeof raw[field] !== "string") {
      return { ok: false, error: `${path}.${field} must be a string.` };
    }
  }

  const budget =
    typeof raw.budget === "number" && Number.isFinite(raw.budget) ? raw.budget : amount;
  const currency =
    typeof raw.currency === "string" && raw.currency.trim() ? raw.currency.trim().toUpperCase() : "USD";
  const category =
    typeof raw.category === "string" && raw.category.trim() ? raw.category.trim() : "General";
  const priority =
    typeof raw.priority === "string" && raw.priority.trim() ? raw.priority.trim() : "Medium";
  const dueDate =
    typeof raw.dueDate === "string" && raw.dueDate.trim() ? raw.dueDate.trim() : "2027-01-31";
  const counterparty =
    typeof raw.counterparty === "string" && raw.counterparty.trim()
      ? raw.counterparty.trim()
      : "Unspecified Vendor";
  const currentStagesSummary =
    typeof raw.currentStagesSummary === "string" && raw.currentStagesSummary.trim()
      ? raw.currentStagesSummary.trim()
      : undefined;

  return {
    ok: true,
    item: {
      itemId,
      itemName,
      amount,
      budget,
      currency,
      department,
      vendorTier,
      category,
      priority,
      dueDate,
      counterparty,
      ...(currentStagesSummary ? { currentStagesSummary } : {}),
    },
  };
}

function getDefaultSampleItems(): SampleBoardItem[] {
  return workflowsToSampleBoardItems(buildSeedWorkflows("mcp-public", "demo-board"));
}

export async function handleMcpPostJsonRpc(
  request: Request,
  ctx?: ExecutionContext,
  env?: PolarEnvBindings & Pick<Env, "OPS_EVAL_INGEST_TOKEN">
): Promise<Response> {
  const upgrade = mcpUpgrade(env);
  const errorMeta = { isError: true, upgrade, _meta: { upgrade, limits } };

  const bytes = await readBody(request, MAX_MCP_BODY_BYTES);
  if (bytes === null) {
    return mcpJsonResponse(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32600,
          message: `Request body exceeds ${MAX_MCP_BODY_BYTES} byte limit.`,
          data: {
            ...errorMeta,
            repairHint: { rule: "MCP_BODY_TOO_LARGE", recommendedAction: "Split items across requests under 128 KiB." },
          },
        },
      },
      413
    );
  }

  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return mcpJsonResponse({
      jsonrpc: "2.0", id: null,
      error: {
        code: -32600, message: "Expected application/json.",
        data: { ...errorMeta, repairHint: {
          rule: "MCP_CONTENT_TYPE", recommendedAction: "Send a JSON-RPC object with Content-Type application/json.",
        } },
      },
    }, 400);
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
    if (!isPlainObject(parsed)) {
      throw new Error("Expected JSON-RPC object.");
    }
    body = parsed;
  } catch {
    return mcpJsonResponse(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32700,
          message: "Parse error: invalid JSON body.",
          data: {
            ...errorMeta,
            repairHint: {
              rule: "MCP_PARSE_ERROR",
              recommendedAction:
                "Send a valid JSON-RPC 2.0 object with Content-Type: application/json.",
              examplePayload: {
                jsonrpc: "2.0",
                id: 1,
                method: "tools/call",
                params: {
                  name: "compile_approval_rule",
                  arguments: {
                    prompt: SAMPLE_POLICY_PROMPT,
                  },
                },
              },
            },
          },
        },
      },
      400
    );
  }

  const rpcId = body.id ?? null;
  const method = typeof body.method === "string" ? body.method : "";

  if (body.jsonrpc !== "2.0" || !method) {
    return mcpJsonResponse(
      {
        jsonrpc: "2.0",
        id: rpcId,
        error: {
          code: -32600,
          message: "Invalid Request: expected JSON-RPC 2.0 envelope with 'jsonrpc': '2.0' and 'method'.",
          data: {
            ...errorMeta,
            repairHint: {
              rule: "MCP_INVALID_REQUEST",
              recommendedAction:
                "Include jsonrpc: '2.0' and a supported method ('initialize', 'notifications/initialized', 'ping', 'resources/list', 'prompts/list', 'tools/list', or 'tools/call').",
              examplePayload: {
                jsonrpc: "2.0",
                id: 1,
                method: "tools/list",
              },
            },
          },
        },
      },
      400
    );
  }

  const params = isPlainObject(body.params) ? body.params : {};
  const info = isPlainObject(params.clientInfo) ? params.clientInfo : {};
  const client = clientLabel(info.name) ?? clientLabel(request.headers.get("user-agent")) ?? "unknown";
  const recordSuccess = (toolName: string, run?: Run) => {
    const meta = { upgrade, limits, toolName, client };
    if (typeof rpcId !== "string" && !Number.isFinite(rpcId)) return meta;
    if (typeof rpcId === "string" && /^(?:probe|synthetic|smoke|healthcheck)(?:[-_:]|$)/i.test(rpcId)) return meta;
    for (const flags of [body._meta, params._meta]) {
      if (isPlainObject(flags) && ["probe", "synthetic", "internal"].some(key =>
        flags[key] === true || flags[key] === 1 || flags[key] === "1" || flags[key] === "true"
      )) return meta;
    }
    if (run && !/^(?:sample|demo|qa|preview|internal)(?:[-_:]|$)/i.test(String(rpcId)) &&
        ![body._meta, params._meta].some(meta => isPlainObject(meta) &&
          ["sample", "demo", "qa", "preview"].some(key => meta[key]))) {
      capture(ctx, request, env?.OPS_EVAL_INGEST_TOKEN, run);
    }
    emitOps(ctx, request, {
      app: OPS_APP,
      kind: "funnel",
      stage: "mcp_call",
      route: "/mcp",
      toolName,
      client,
      clientInfo: { name: client },
      context: `tool:${toolName}`,
    });
    return meta;
  };

  if (method === "initialize") {
    const _meta = recordSuccess(method);
    return mcpJsonResponse({
      jsonrpc: "2.0",
      id: rpcId,
      result: {
        _meta,
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: MCP_SERVER_NAME,
          version: MCP_SERVER_VERSION,
        },
        instructions:
          "Use compile_approval_rule to turn plain-English approval policies into a validated JSON approval rule set with a Before -> After preview table, and evaluate_approval_routing to validate a rule set and check approval stages for one or more board items.",
      },
    });
  }

  if (method === "notifications/initialized") {
    return new Response(null, {
      status: 202,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (method === "ping" || method === "resources/list" || method === "prompts/list") {
    const entries = method === "resources/list" ? { resources: [] }
      : method === "prompts/list" ? { prompts: [] } : {};
    return mcpJsonResponse({ jsonrpc: "2.0", id: rpcId, result: { ...entries, _meta: recordSuccess(method) } });
  }

  if (method === "tools/list") {
    const _meta = recordSuccess(method);
    return mcpJsonResponse({
      jsonrpc: "2.0",
      id: rpcId,
      result: {
        tools: MCP_TOOLS_CATALOG,
        _meta,
      },
    });
  }

  if (method === "tools/call") {
    const toolName = typeof params.name === "string" ? params.name.trim() : "";
    const args = isPlainObject(params.arguments) ? params.arguments : {};

    const tool = MCP_TOOLS_CATALOG.find(entry => entry.name === toolName);
    if (tool && Object.keys(args).some(key => !Object.hasOwn(tool.inputSchema.properties, key))) {
      return mcpJsonResponse({
        jsonrpc: "2.0", id: rpcId,
        error: {
          code: -32602, message: "Unexpected tool argument.",
          data: { ...errorMeta, repairHint: {
            rule: "MCP_UNKNOWN_ARGUMENT",
            recommendedAction: `Use only these arguments: ${Object.keys(tool.inputSchema.properties).join(", ")}.`,
          } },
        },
      });
    }

    function compilePrompt(prompt: string) {
      let message: string;
      try {
        const result = validateRuleAST(compileRuleDeterministically(prompt));
        if (result.valid) return result;
        message = result.errors.join("; ");
      } catch (error) {
        if (!(error instanceof ApprovalWorkflowError)) throw error;
        message = error.message;
      }
      return mcpJsonResponse({
        jsonrpc: "2.0", id: rpcId,
        error: {
          code: -32602, message,
          data: { ...errorMeta, repairHint: {
            rule: "MCP_INVALID_POLICY",
            recommendedAction: message + " Separate rules with semicolons. Example: " + SAMPLE_POLICY_PROMPT,
          } },
        },
      });
    }

    if (toolName === "compile_approval_rule") {
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      if (prompt.length < MIN_PROMPT_LENGTH || prompt.length > MAX_PROMPT_LENGTH) {
        return mcpJsonResponse({
          jsonrpc: "2.0",
          id: rpcId,
          error: {
            code: -32602,
            message: `Invalid params: 'prompt' must be a string between ${MIN_PROMPT_LENGTH} and ${MAX_PROMPT_LENGTH} characters.`,
            data: {
              ...errorMeta,
              repairHint: {
                rule: "MCP_INVALID_PROMPT",
                recommendedAction:
                  "Provide a plain-English approval routing rule in arguments.prompt (5-2000 chars).",
                examplePayload: {
                  jsonrpc: "2.0",
                  id: 1,
                  method: "tools/call",
                  params: {
                    name: "compile_approval_rule",
                    arguments: {
                      prompt: SAMPLE_POLICY_PROMPT,
                    },
                  },
                },
              },
            },
          },
        });
      }

      let sampleItems: SampleBoardItem[];
      if (args.sampleItems !== undefined) {
        if (
          !Array.isArray(args.sampleItems) ||
          args.sampleItems.length === 0 ||
          args.sampleItems.length > MAX_ITEMS_PER_CALL
        ) {
          return mcpJsonResponse({
            jsonrpc: "2.0",
            id: rpcId,
            error: {
              code: -32602,
              message: `Invalid params: 'sampleItems' must be an array of 1 to ${MAX_ITEMS_PER_CALL} board items when provided.`,
              data: {
                ...errorMeta,
                repairHint: {
                  rule: "MCP_INVALID_SAMPLE_ITEMS",
                  recommendedAction:
                    "Omit 'sampleItems' to use ClearApprove's 5-item default board, or pass 1-50 item objects with itemId, itemName, amount, department, and vendorTier.",
                  examplePayload: {
                    jsonrpc: "2.0",
                    id: 1,
                    method: "tools/call",
                    params: {
                      name: "compile_approval_rule",
                      arguments: {
                        prompt: SAMPLE_POLICY_PROMPT,
                        sampleItems: [
                          {
                            itemId: "1001",
                            itemName: "Q1 PenTest SOW",
                            amount: 18400,
                            budget: 15000,
                            currency: "USD",
                            department: "Security",
                            vendorTier: "New",
                          },
                        ],
                      },
                    },
                  },
                },
              },
            },
          });
        }
        const normalized: SampleBoardItem[] = [];
        for (let i = 0; i < args.sampleItems.length; i++) {
          const check = normalizeSampleBoardItem(args.sampleItems[i], `sampleItems[${i}]`);
          if (!check.ok) {
            return mcpJsonResponse({
              jsonrpc: "2.0",
              id: rpcId,
              error: {
                code: -32602,
                message: `Invalid params: ${check.error}`,
                data: {
                  ...errorMeta,
                  repairHint: {
                    rule: "MCP_INVALID_SAMPLE_ITEM_SHAPE",
                    recommendedAction:
                      "Each sampleItem requires string itemId, itemName, department, vendorTier and finite numeric amount.",
                    examplePayload: {
                      jsonrpc: "2.0",
                      id: 1,
                      method: "tools/call",
                      params: {
                        name: "compile_approval_rule",
                        arguments: {
                          prompt: SAMPLE_POLICY_PROMPT,
                          sampleItems: [
                            {
                              itemId: "1001",
                              itemName: "Q1 PenTest SOW",
                              amount: 18400,
                              budget: 15000,
                              currency: "USD",
                              department: "Security",
                              vendorTier: "New",
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            });
          }
          normalized.push(check.item);
        }
        sampleItems = normalized;
      } else {
        sampleItems = getDefaultSampleItems();
      }

      const validation = compilePrompt(prompt);
      if (validation instanceof Response) return validation;

      const proofTable = dryRunRuleAST(validation.ast, sampleItems);
      const changedCount = proofTable.filter((row) => row.changed).length;
      const _meta = recordSuccess(toolName, args.sampleItems ? { action: "compile_approval_rule", items: sampleItems, changed: changedCount } : undefined);
      const structuredContent = {
        ast: validation.ast,
        validationPassed: true,
        evalFree: true,
        compilerSource: "rule_compiler",
        proofTable,
        summary: {
          branchCount: validation.ast.branches.length,
          evaluatedItems: proofTable.length,
          reroutedItems: changedCount,
        },
        upgrade,
        limits,
      };

      return mcpJsonResponse({
        jsonrpc: "2.0",
        id: rpcId,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(structuredContent, null, 2),
            },
          ],
          structuredContent,
          _meta,
        },
      });
    }

    if (toolName === "evaluate_approval_routing") {
      const hasAst = args.ast !== undefined;
      const hasPrompt = typeof args.prompt === "string" && args.prompt.trim().length > 0;
      const hasItem = args.item !== undefined;
      const hasItems = args.items !== undefined;

      const evalExamplePayload = {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "evaluate_approval_routing",
          arguments: {
            prompt: SAMPLE_POLICY_PROMPT,
            item: {
              itemId: "1001",
              itemName: "Q1 PenTest SOW",
              amount: 18400,
              budget: 15000,
              currency: "USD",
              department: "Security",
              vendorTier: "New",
            },
          },
        },
      };

      if ((!hasAst && !hasPrompt) || (hasAst && args.prompt !== undefined)) {
        return mcpJsonResponse({
          jsonrpc: "2.0",
          id: rpcId,
          error: {
            code: -32602,
            message:
              "Invalid params: provide either 'ast' (a RuleSetAST object) or 'prompt' (a plain-English approval policy).",
            data: {
              ...errorMeta,
              repairHint: {
                rule: "MCP_MISSING_RULE_SOURCE",
                recommendedAction:
                  "Pass either a compiled RuleSetAST in arguments.ast or a plain-English policy string in arguments.prompt.",
                examplePayload: evalExamplePayload,
              },
            },
          },
        });
      }

      if (hasItem === hasItems) {
        return mcpJsonResponse({
          jsonrpc: "2.0",
          id: rpcId,
          error: {
            code: -32602,
            message:
              "Invalid params: provide either 'item' (single board item) or 'items' (array of board items) to evaluate.",
            data: {
              ...errorMeta,
              repairHint: {
                rule: "MCP_MISSING_EVALUATION_ITEMS",
                recommendedAction:
                  "Provide a board item in arguments.item or an array of 1-50 items in arguments.items.",
                examplePayload: evalExamplePayload,
              },
            },
          },
        });
      }

      let validatedAst: RuleSetAST;
      let ruleSource: "provided_ast" | "compiled_prompt";

      if (hasAst) {
        const validation = validateRuleAST(args.ast);
        if (!validation.valid) {
          return mcpJsonResponse({
            jsonrpc: "2.0",
            id: rpcId,
            error: {
              code: -32602,
              message: `Invalid params: 'ast' failed RuleSetAST schema validation: ${validation.errors.join("; ")}`,
              data: {
                ...errorMeta,
                validationErrors: validation.errors,
                repairHint: {
                  rule: "MCP_INVALID_RULE_AST",
                  recommendedAction:
                    "Fix the RuleSetAST schema errors listed in validationErrors, or call compile_approval_rule first to generate a valid version '1.0' AST.",
                  examplePayload: evalExamplePayload,
                },
              },
            },
          });
        }
        validatedAst = validation.ast;
        ruleSource = "provided_ast";
      } else {
        const prompt = (args.prompt as string).trim();
        if (prompt.length < MIN_PROMPT_LENGTH || prompt.length > MAX_PROMPT_LENGTH) {
          return mcpJsonResponse({
            jsonrpc: "2.0",
            id: rpcId,
            error: {
              code: -32602,
              message: `Invalid params: 'prompt' must be between ${MIN_PROMPT_LENGTH} and ${MAX_PROMPT_LENGTH} characters.`,
              data: {
                ...errorMeta,
                repairHint: {
                  rule: "MCP_INVALID_PROMPT",
                  recommendedAction:
                    "Provide a plain-English approval policy string (5-2000 chars) in arguments.prompt.",
                  examplePayload: evalExamplePayload,
                },
              },
            },
          });
        }
        const validation = compilePrompt(prompt);
        if (validation instanceof Response) return validation;
        validatedAst = validation.ast;
        ruleSource = "compiled_prompt";
      }

      if (hasItem) {
        const check = normalizeSampleBoardItem(args.item, "item");
        if (!check.ok) {
          return mcpJsonResponse({
            jsonrpc: "2.0",
            id: rpcId,
            error: {
              code: -32602,
              message: `Invalid params: ${check.error}`,
              data: {
                ...errorMeta,
                repairHint: {
                  rule: "MCP_INVALID_ITEM_SHAPE",
                  recommendedAction:
                    "Provide item with string itemId, itemName, department, vendorTier and finite numeric amount.",
                  examplePayload: evalExamplePayload,
                },
              },
            },
          });
        }

        const evaluated = evaluateRuleAST(validatedAst, check.item);
        const stagesSummary = summarizeStages(evaluated.outcome.mode, evaluated.outcome.stages);
        const _meta = recordSuccess(toolName, { action: "evaluate_approval_routing", items: [check.item], stages: evaluated.outcome.stages.length });
        const structuredContent = {
          ruleSource,
          validationPassed: true,
          evalFree: true,
          itemId: check.item.itemId,
          itemName: check.item.itemName,
          matchedBranchId: evaluated.branchId,
          matchedBranchLabel: evaluated.branchLabel,
          outcome: evaluated.outcome,
          stagesSummary,
          upgrade,
          limits,
        };

        return mcpJsonResponse({
          jsonrpc: "2.0",
          id: rpcId,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify(structuredContent, null, 2),
              },
            ],
            structuredContent,
            _meta,
          },
        });
      }

      // Batch items evaluation
      if (
        !Array.isArray(args.items) ||
        args.items.length === 0 ||
        args.items.length > MAX_ITEMS_PER_CALL
      ) {
        return mcpJsonResponse({
          jsonrpc: "2.0",
          id: rpcId,
          error: {
            code: -32602,
            message: `Invalid params: 'items' must be a non-empty array of at most ${MAX_ITEMS_PER_CALL} board items.`,
            data: {
              ...errorMeta,
              repairHint: {
                rule: "MCP_INVALID_ITEMS_ARRAY",
                recommendedAction:
                  "Provide an array of 1-50 board items in arguments.items.",
                examplePayload: evalExamplePayload,
              },
            },
          },
        });
      }

      const normalizedItems: SampleBoardItem[] = [];
      for (let i = 0; i < args.items.length; i++) {
        const check = normalizeSampleBoardItem(args.items[i], `items[${i}]`);
        if (!check.ok) {
          return mcpJsonResponse({
            jsonrpc: "2.0",
            id: rpcId,
            error: {
              code: -32602,
              message: `Invalid params: ${check.error}`,
              data: {
                ...errorMeta,
                repairHint: {
                  rule: "MCP_INVALID_ITEM_SHAPE",
                  recommendedAction:
                    "Each item requires string itemId, itemName, department, vendorTier and finite numeric amount.",
                  examplePayload: evalExamplePayload,
                },
              },
            },
          });
        }
        normalizedItems.push(check.item);
      }

      const proofTable = dryRunRuleAST(validatedAst, normalizedItems);
      const _meta = recordSuccess(toolName, { action: "evaluate_approval_routing", items: normalizedItems,
        changed: proofTable.filter(row => row.changed).length });
      const structuredContent = {
        ruleSource,
        validationPassed: true,
        evalFree: true,
        evaluatedCount: proofTable.length,
        reroutedCount: proofTable.filter((r) => r.changed).length,
        proofTable,
        upgrade,
        limits,
      };

      return mcpJsonResponse({
        jsonrpc: "2.0",
        id: rpcId,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(structuredContent, null, 2),
            },
          ],
          structuredContent,
          _meta,
        },
      });
    }

    return mcpJsonResponse({
      jsonrpc: "2.0",
      id: rpcId,
      error: {
        code: -32602,
        message: `Unknown tool '${toolName}'. Available tools: compile_approval_rule, evaluate_approval_routing.`,
        data: {
          ...errorMeta,
          repairHint: {
            rule: "MCP_UNKNOWN_TOOL",
            recommendedAction:
              "Call tools/list to inspect schemas, or invoke 'compile_approval_rule' or 'evaluate_approval_routing'.",
            examplePayload: {
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: {
                name: "compile_approval_rule",
                arguments: {
                  prompt: SAMPLE_POLICY_PROMPT,
                },
              },
            },
          },
        },
      },
    });
  }

  return mcpJsonResponse({
    jsonrpc: "2.0",
    id: rpcId,
    error: {
      code: -32601,
      data: { ...errorMeta, repairHint: {
        rule: "MCP_UNKNOWN_METHOD", recommendedAction: "Use tools/list, then tools/call with a listed tool name.",
      } },
      message: `Method not found: '${method}'. Supported methods: initialize, notifications/initialized, ping, resources/list, prompts/list, tools/list, tools/call.`,
    },
  });
}
