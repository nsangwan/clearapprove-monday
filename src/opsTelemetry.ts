import { sha256Hex } from "./audit/hash-chain";
import { fetchWithoutRedirect } from "./fetchWithoutRedirect";
export const OPS_INGEST_URL = "https://ops.pistacks.com/v1/ingest";
export const OPS_APP = "clearapprove-monday";
export const SENTRY_DSN =
  "https://b3fd1dcd26cddf9f902c90889f5a3044@o4511750465650688.ingest.de.sentry.io/4512593907089488";

export type OpsEventPayload =
  | {
      app: string;
      kind: "error";
      route: string;
      errorName: string;
      message: string;
      stack?: string;
    }
  | {
      app: string;
      kind: "funnel";
      stage: "pageview" | "real_run" | "mcp_call" | "upgrade_click" | "checkout_paid";
      route: string;
      toolName?: string;
      client?: string;
      clientInfo?: { name: string };
      context?: string;
    }
  | {
      app: string;
      kind: "friction";
      route: string;
      category: "verifier_fail" | "user_report" | "client_friction";
      rule: string;
      message: string;
      context?: string;
    };

export interface SentryStackFrame {
  filename: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
}

export function sanitizeOpsMessage(raw: string, maxLen = 240): string {
  return String(raw || "")
    .replace(/\b(?:Bearer\s+)[A-Za-z0-9._-]+/gi, "[redacted_key]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, "[iban]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function parseSentryDsn(dsn: string): { dsn: string; endpoint: string } | null {
  if (!dsn) return null;
  try {
    const u = new URL(dsn);
    const publicKey = u.username;
    const projectId = u.pathname.replace(/^\/+/, "").trim();
    if (!publicKey || !u.host || !projectId) return null;
    return {
      dsn,
      endpoint: `${u.protocol}//${u.host}/api/${projectId}/envelope/?sentry_key=${encodeURIComponent(publicKey)}&sentry_version=7`,
    };
  } catch {
    return null;
  }
}

export function parseStackFrames(stack?: string): SentryStackFrame[] {
  if (!stack) return [];
  const frames: SentryStackFrame[] = [];
  for (const rawLine of stack.split("\n")) {
    const line = rawLine.trim();
    const m1 = /^at\s+(.+?)\s+\((.+):(\d+):(\d+)\)$/.exec(line);
    if (m1) {
      frames.push({
        function: m1[1],
        filename: m1[2],
        lineno: Number(m1[3]),
        colno: Number(m1[4]),
        in_app: !m1[2].includes("node_modules"),
      });
      continue;
    }
    const m2 = /^at\s+(.+):(\d+):(\d+)$/.exec(line);
    if (m2) {
      frames.push({
        function: "<anonymous>",
        filename: m2[1],
        lineno: Number(m2[2]),
        colno: Number(m2[3]),
        in_app: !m2[1].includes("node_modules"),
      });
    }
  }
  return frames.reverse();
}

function sanitizeRequestUrl(rawUrl: string): string {
  if (!rawUrl) return "";
  try {
    const u = new URL(rawUrl);
    return /^https?:$/.test(u.protocol) ? `${u.origin}${u.pathname}` : "";
  } catch {
    return "";
  }
}

async function reportSentryEvent(
  event: OpsEventPayload,
  request?: Request,
  dsnOverride?: string
): Promise<void> {
  if (event.kind !== "error" && event.kind !== "friction") return;
  const parsed = parseSentryDsn(dsnOverride ?? SENTRY_DSN);
  if (!parsed) return;

  const eventId = crypto.randomUUID().replace(/-/g, "");
  const nowIso = new Date().toISOString();
  const ua = request?.headers.get("user-agent");

  const basePayload: Record<string, unknown> = {
    event_id: eventId,
    timestamp: nowIso,
    platform: "javascript",
    environment: "production",
    server_name: "clearapprove.pistacks.com",
    transaction: event.route,
    sdk: { name: "pistack.workers.envelope", version: "1.0.0" },
    ...(request
      ? {
          request: {
            url: sanitizeRequestUrl(request.url),
            method: request.method,
            ...(ua ? { headers: { "User-Agent": ua } } : {}),
          },
        }
      : {}),
  };

  let sentryEvent: Record<string, unknown>;
  if (event.kind === "error") {
    const frames = parseStackFrames(event.stack);
    sentryEvent = {
      ...basePayload,
      level: "error",
      tags: {
        app: event.app,
        route: event.route,
        kind: "error",
      },
      exception: {
        values: [
          {
            type: event.errorName || "Error",
            value: event.message,
            ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
          },
        ],
      },
    };
  } else {
    sentryEvent = {
      ...basePayload,
      level: "warning",
      message: {
        formatted: `[${event.app}] ${event.rule}: ${event.message}`,
      },
      fingerprint: [event.app, event.category, event.rule],
      tags: {
        app: event.app,
        rule: event.rule,
        category: event.category,
        route: event.route,
      },
      ...(event.context ? { extra: { context: event.context } } : {}),
    };
  }

  const envelopeHeader = JSON.stringify({
    event_id: eventId,
    sent_at: nowIso,
    dsn: parsed.dsn,
    sdk: { name: "pistack.workers.envelope", version: "1.0.0" },
  });
  const itemHeader = JSON.stringify({ type: "event" });
  const envelopeBody = `${envelopeHeader}\n${itemHeader}\n${JSON.stringify(sentryEvent)}`;

  await fetchWithoutRedirect(parsed.endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-sentry-envelope" },
    body: envelopeBody,
  }).catch(() => {});
}

function rawProcessIsTest(): boolean {
  const proc = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process;
  return Boolean(proc?.env?.VITEST || proc?.env?.NODE_ENV === "test");
}

const productionHosts = new Set(["clearapprove.pistacks.com", "clearapprove.preps.in"]);

export function isProductionRequest(request: Request) {
  return productionHosts.has(new URL(request.url).hostname);
}

export function allowsTelemetry(request: Request) {
  if (!isProductionRequest(request)) return false;
  const { headers } = request;
  const { searchParams } = new URL(request.url);
  const enabled = (value: string | null) => /^(1|true|yes)$/i.test(value ?? "");
  return !(["internal", "synthetic", "probe", "smoke"].some(key => enabled(searchParams.get(key))) ||
      ["x-pistack-internal", "x-pistack-synthetic", "x-pistack-probe", "x-synthetic", "x-probe"]
        .some(key => enabled(headers.get(key))) ||
      /bot\b|crawl|spider|slurp|pistack[-_ ]?verifier|synthetic|probe|health[-_ ]?check|headlesschrome|lighthouse|monitoring|facebookexternalhit/i.test(headers.get("user-agent") ?? "") ||
      /prefetch|prerender/i.test([headers.get("purpose"), headers.get("sec-purpose")].join(" ")));
}

export function shouldSkipOpsFetch(request?: Request): boolean {
  if (request && !allowsTelemetry(request)) return true;
  const testOverride = request?.headers.get("x-ops-telemetry-test") === "1";
  if (request?.headers.get("x-vitest")) {
    return true;
  }
  const metaEnv = (import.meta as unknown as { env?: { VITEST?: unknown; MODE?: string } }).env;
  const g = globalThis as Record<string, unknown>;
  const testing = metaEnv?.VITEST || metaEnv?.MODE === "test" ||
    g.__vitest_worker__ || g.__vitest_environment__ || rawProcessIsTest();
  return testing ? !testOverride : testOverride;
}

const checkoutCookie = "__Host-clearapprove_checkout";

export function trackCheckout(ctx: ExecutionContext, request: Request, route: "/monday-pricing" | "/checkout/pro" | "/checkout/enterprise"): Record<string, string> {
  const h = request.headers;
  const ua = h.get("user-agent") ?? "";
  const pricing = route === "/monday-pricing";
  const dest = h.get("sec-fetch-dest");
  const origin = new URL(request.url).origin;
  const ref = sanitizeRequestUrl(h.get("referer") ?? "");
  if (request.method !== "GET" || shouldSkipOpsFetch(request) || !h.get("cf-connecting-ip") ||
      (ref && new URL(ref).origin !== origin) ||
      h.get("sec-fetch-mode") !== "navigate" || (dest !== "document" && !(pricing && dest === "iframe")) ||
      h.get("sec-fetch-user") !== "?1" ||
      h.get("sec-fetch-site") !== "same-origin" ||
      !/^Mozilla\/5\.0\b/i.test(ua) || /bot|headless|preview|curl|wget|python/i.test(ua) ||
      (request.cf?.botManagement as { verifiedBot?: boolean } | undefined)?.verifiedBot ||
      ["purpose", "sec-purpose", "x-purpose", "x-moz", "x-request-purpose"].some(name =>
        /prefetch|prerender|preview/i.test(h.get(name) ?? "")) ||
      h.get("cookie")?.split(";").some(pair => pair.trim().startsWith(checkoutCookie + "="))) return {};

  if (pricing) {
    if (!["/", "/item-view", "/board-view"].some(path => ref === origin + path)) return {};
  }
  emitOps(ctx, request, {
    app: OPS_APP, kind: "funnel", stage: "upgrade_click", route,
    context: pricing ? "post-approval-result" : "polar_redirect",
  });
  if (pricing) return {};
  return { "Set-Cookie": checkoutCookie + "=1; Path=/; Max-Age=30; HttpOnly; Secure; SameSite=Lax" };
}

// A verified payment is a conversion even though Polar sends it server-side.
export async function reportPaidCheckout(tier: "pro" | "enterprise", idempotencyKey: string, orderDigest: string, totalAmountCents: number) {
  const response = await fetchWithoutRedirect("https://ops.pistacks.com/v1/event", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({
      app: OPS_APP, kind: "funnel", stage: "checkout_paid", route: "/api/webhooks/polar",
      context: tier, isBot: false, paid: true, order_id: orderDigest, totalAmountCents,
    }),
  });
  void response.body?.cancel().catch(() => {});
  if (!response.ok) throw new Error("Checkout telemetry unavailable");
}

export async function reportOps(event: OpsEventPayload, request?: Request): Promise<void> {
  if (shouldSkipOpsFetch(request)) return;
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const mcp = event.kind === "funnel" && event.stage === "mcp_call";
    // Ops treats absent/short UAs as bots. Preserve automation classification without forwarding identifiers.
    const rawUA = request?.headers.get("user-agent") ?? "";
    const automated = /bot|bingpreview|headless|curl|wget|python-urllib|gtmetrix/i.test(rawUA);
    const ua = mcp ? (automated ? "ClearApproveBot" : "ClearApprove-MCP") : rawUA;
    if (ua) headers["User-Agent"] = ua;
    const ref = mcp ? "" : sanitizeRequestUrl(request?.headers.get("referer") ?? "");
    if (ref) headers["Referer"] = ref;

    const ip = request?.headers.get("cf-connecting-ip");
    const payload = { ...event, ...(ref && { referrer: ref }) };
    if (event.kind === "funnel" && event.stage === "upgrade_click" && ip) {
      const day = new Date().toISOString().slice(0, 10);
      const digest = await sha256Hex(`${OPS_APP}:${day}:${ip}`);
      Object.assign(payload, { ipHash: digest.slice(0, 16) });
    }
    const opsTask = fetchWithoutRedirect(OPS_INGEST_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    }).catch(() => {});

    const sentryTask = reportSentryEvent(event, request).catch(() => {});
    await Promise.allSettled([opsTask, sentryTask]);
  } catch {
    // Telemetry must never disrupt request handling
  }
}

export function emitOps(
  ctx: Pick<ExecutionContext, "waitUntil"> | undefined,
  request: Request | undefined,
  event: OpsEventPayload
): void {
  const promise = reportOps(event, request).catch(() => {});
  if (ctx && typeof ctx.waitUntil === "function") {
    try {
      ctx.waitUntil(promise);
    } catch {
      // Ignore synthetic test execution contexts
    }
  }
}
