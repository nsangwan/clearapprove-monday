import { buildUpgradeMetadata } from "./polar";
import { allowsTelemetry, OPS_APP } from "./opsTelemetry";
import { readBody } from "./readBody";

function post(token: string, endpoint: "price-feedback" | "real-runs", body: string) {
  return fetch("https://ops.pistacks.com/v1/evals/" + endpoint, {
    method: "POST", redirect: "manual",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body,
  });
}

export async function priceFeedback(request: Request, env: Env) {
  const token = env.OPS_EVAL_INGEST_TOKEN;
  const reply = (status: number) => Response.json({
    ok: status === 202,
    ...(status === 429 ? { upgrade: buildUpgradeMetadata(env) } : {}),
  }, { status });
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return reply(403);
  let data;
  try {
    const bytes = await readBody(request, 8192);
    if (!bytes) return reply(413);
    if (!/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type") ?? "")) return reply(400);
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    return reply(400);
  }
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      Object.keys(data).some(key => !["email", "targetPrice", "note"].includes(key))) return reply(400);
  const { email, targetPrice, note } = data;
  if (typeof email !== "string" || email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      typeof targetPrice !== "string" || !targetPrice.trim() || targetPrice.trim().length > 120 ||
      (note !== undefined && (typeof note !== "string" || note.trim().length > 1000))) return reply(400);
  if (!token) return reply(503);
  try {
    const response = await post(token, "price-feedback", JSON.stringify({
      app: OPS_APP, email: email.trim(), targetPrice: targetPrice.trim(), note: note?.trim(),
    }));
    return reply(response.ok ? 202 : response.status === 429 ? 429 : 502);
  } catch {
    return reply(502);
  }
}

const routes = {
  create: "/api/v1/items",
  decide: "/api/v1/items/:id/decide",
  resubmit: "/api/v1/items/:id/resubmit",
  compile: "/api/v1/compile-rule",
  verify: "/api/v1/verify-attachment",
  compile_approval_rule: "/mcp",
  evaluate_approval_routing: "/mcp",
} as const;

export interface Run {
  action: keyof typeof routes;
  items: readonly { itemId?: string }[];
  stages?: number;
  changed?: number;
  findings?: number;
  passed?: boolean;
}

function excluded(request: Request) {
  const h = request.headers;
  if (!allowsTelemetry(request) || new URL(request.url).protocol !== "https:" ||
      ["X-ClearApprove-Background", "X-ClearApprove-Sample", "X-PiStack-Sample", "X-PiStack-QA", "X-Preview"]
        .some(key => h.has(key)) ||
      /bot|preview|headless|playwright|curl|wget|python-urllib|uptime|monitor|phantomjs|gtmetrix/i.test(h.get("user-agent") ?? "") ||
      ["Purpose", "Sec-Purpose", "X-Purpose", "X-Moz"].some(key => /preview|prefetch|prerender/i.test(h.get(key) ?? ""))) return true;
  return [request.url, h.get("referer")].some(value => {
    if (!value) return false;
    const url = new URL(value);
    return /\.workers\.dev$|\.pages\.dev$|^preview\./i.test(url.hostname) ||
      ["qa", "internal", "preview", "sample", "replay", "demo"].some(key => url.searchParams.has(key));
  });
}

export function capture(ctx: ExecutionContext | undefined, request: Request, token: string | undefined, run: Run) {
  if (!ctx || !token) return;
  ctx.waitUntil(sendRun(request, token, run).catch(() => {}));
}

// Every monday board starts with five seeded workflows, even after real items arrive.
export function isRealItem(item: { itemId?: string }) {
  return !/^(?:100[1-5]|(?:sample|demo|preview)(?:[-_:].*)?)$/i.test(item.itemId ?? "");
}

async function sendRun(request: Request, token: string, run: Run) {
  if (excluded(request) || !run.items.length || !run.items.every(isRealItem)) return;
  const body = JSON.stringify({
    app: OPS_APP, runId: crypto.randomUUID(), route: routes[run.action],
    inputPayload: { action: run.action, itemCount: run.items.length },
    outputPayload: { stageCount: run.stages, changedCount: run.changed, findingCount: run.findings, passed: run.passed },
  });
  if (new TextEncoder().encode(body).length < 65536) await post(token, "real-runs", body);
}
