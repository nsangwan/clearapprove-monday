import { routeAgentRequest } from "agents";
import { ApprovalAdvisorAgent } from "./agents/ApprovalAdvisorAgent";
import { buildAuditEvidenceReportHtml } from "./deliverables/audit-certificate";
import { buildOwaspSafeAuditCsv } from "./deliverables/csv-export";
import { buildEscalationDraftsMarkdown } from "./deliverables/escalation-drafts";
import { buildApprovalWorkbookXlsx } from "./deliverables/xlsx-workbook";
import { capture, isRealItem, priceFeedback, type Run } from "./evals";
import { handlePolarWebhook } from "./polarWebhook";
export { PolarPurchase } from "./polarWebhook";
import manifestJson from "../monday-app-manifest.json";
import { ApprovalBoardDO } from "./do/ApprovalBoardDO";
import type { BoardColumnsForVerification } from "./ai/verify-attachment";
import {
  handleMcpGetDiscovery,
  handleMcpManifestResponse,
  handleMcpPostJsonRpc,
  handleMcpServerCardResponse,
} from "./mcp";
import { MondayJwtError, resolveRequestSession } from "./monday/jwt";
import { activationInstructions, buildUpgradeMetadata, checkoutTarget, resolveCheckoutConfig } from "./polar";
import { ApprovalWorkflowError, unwrapDoRpc } from "./shared/rpc";
import type {
  ApprovalItemWorkflow,
  DecisionAction,
  SampleBoardItem,
  StageBlueprint,
  SubscriptionPlanId,
} from "./shared/types";
import type { WorkspaceSessionClaims } from "./shared/workspace-types";
import { ADVISOR_BUNDLE_ETAG, ADVISOR_BUNDLE_JS } from "./ui/advisor-bundle.generated";
import { CLIENT_BUNDLE_ETAG, CLIENT_BUNDLE_JS } from "./ui/client-bundle.generated";
import { buildLlmsTxt, buildRobotsTxt, buildSitemapXml } from "./ui/marketplace";
import {
  OPS_BEACON,
  renderDemoVideoPage,
  renderInvoiceFallback,
  renderHowToUsePage,
  renderPricingPage,
  renderPrivacyPage,
  renderSupportPage,
  renderTermsPage,
  renderWorkspacePage,
} from "./ui/pages";
import { APP_STYLES_CSS } from "./ui/styles";
import { OPS_APP, allowsTelemetry, emitOps, sanitizeOpsMessage, trackCheckout } from "./opsTelemetry";
import {
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  isAllowedAgentOrigin,
  parseCookieValue,
  resolveWorkspaceSessionSecret,
  signWorkspaceSessionToken,
  verifyWorkspaceRequestSession,
  verifyWorkspaceSessionToken,
  WORKSPACE_ID_RE,
  WORKSPACE_SESSION_COOKIE,
  WORKSPACE_SESSION_TTL_MS,
} from "./workspace/session";

export { ApprovalBoardDO, ApprovalAdvisorAgent };

function buildHtmlSecurityHeaders(requestUrl: string): Record<string, string> {
  const host = new URL(requestUrl).hostname;
  const isLocalDev = host === "localhost" || host === "127.0.0.1";
  const wsOrigins = isLocalDev
    ? "ws://localhost:* ws://127.0.0.1:* wss://clearapprove.pistacks.com wss://clearapprove.preps.in"
    : "wss://clearapprove.pistacks.com wss://clearapprove.preps.in";
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy":
      `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' https://ops.pistacks.com; connect-src 'self' https://ops.pistacks.com https://api.monday.com ${wsOrigins}; worker-src 'self'; frame-src 'self' blob:; frame-ancestors 'self' https://*.monday.com https://monday.com;`,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Authorization, Mcp-Session-Id, X-Monday-Account-Id, X-Monday-Board-Id, X-Monday-User-Id, X-Monday-User-Name, X-Monday-User-Role",
};

function jsonResponse(payload: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return Response.json(payload, {
    status,
    headers: {
      ...CORS_HEADERS,
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function getBoardStub(env: Env, accountId: string, boardId: string) {
  const doName = `acct:${accountId}:board:${boardId}`;
  return env.APPROVAL_BOARD_DO.getByName(doName);
}

const SESSION_ISSUANCE_WINDOW_MS = 10 * 60 * 1000;
const SESSION_ISSUANCE_MAX_PER_IP = 10;

async function checkSessionIssuanceRateLimit(request: Request, env: Env): Promise<boolean> {
  const ip =
    request.headers.get("CF-Connecting-IP") ??
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ??
    "local";
  if (ip === "local") return true;
  const limiter = env.APPROVAL_ADVISOR.getByName("rate-limit-global") as unknown as {
    checkCoordinatedRateLimit(p: {
      bucketKey: string;
      windowMs: number;
      maxRequests: number;
    }): Promise<boolean>;
  };
  return limiter.checkCoordinatedRateLimit({
    bucketKey: `sess:${ip}`,
    windowMs: SESSION_ISSUANCE_WINDOW_MS,
    maxRequests: SESSION_ISSUANCE_MAX_PER_IP,
  });
}

const router = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext, head = false): Promise<Response> {
    const startMs = Date.now();
    const htmlSecurityHeaders = buildHtmlSecurityHeaders(request.url);
    const htmlResponse = (html: string) => new Response(
      allowsTelemetry(request) ? html : html.replace(OPS_BEACON, ""),
      { headers: htmlSecurityHeaders }
    );
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/api/price-feedback") return priceFeedback(request, env);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // --- Isolated Cloudflare Agents Route (/agents/approval-advisor/:id/*) ---
    if (pathname.startsWith("/agents/")) {
      const agentMatch = /^\/agents\/approval-advisor\/([^/]+)(?:\/.*)?$/.exec(pathname);
      if (!agentMatch || !WORKSPACE_ID_RE.test(agentMatch[1])) {
        return jsonResponse({ error: "Invalid agent route or workspace ID.", code: "INVALID_AGENT_ROUTE" }, 400);
      }
      const targetWorkspaceId = agentMatch[1];
      const verifyAgentAccess = async (req: Request): Promise<Response | void> => {
        if (!isAllowedAgentOrigin(req)) {
          return jsonResponse({ error: "Origin not allowed.", code: "FORBIDDEN_ORIGIN" }, 403);
        }
        const claims = await verifyWorkspaceRequestSession(req, targetWorkspaceId, env);
        if (!claims) {
          return jsonResponse({ error: "Valid workspace session required.", code: "UNAUTHORIZED_WORKSPACE" }, 401);
        }
        const advisorStub = env.APPROVAL_ADVISOR.getByName(targetWorkspaceId) as unknown as {
          verifyMembership(sessionId: string): Promise<boolean>;
        };
        const active = await advisorStub.verifyMembership(claims.sessionId);
        if (!active) {
          return jsonResponse({ error: "Workspace session expired or revoked.", code: "SESSION_REVOKED" }, 401);
        }
      };

      // Strictly restricted env binding: APPROVAL_BOARD_DO, POLAR_PURCHASES, POLAR_ENTITLEMENTS are unreachable!
      const agentResponse = await routeAgentRequest(
        request,
        { APPROVAL_ADVISOR: env.APPROVAL_ADVISOR },
        {
          onBeforeConnect: verifyAgentAccess,
          onBeforeRequest: verifyAgentAccess,
        }
      );
      return agentResponse ?? jsonResponse({ error: "Agent not found.", code: "AGENT_NOT_FOUND" }, 404);
    }

    // --- Standalone Workspace Session & Authenticated Deliverable Exports ---
    if (pathname === "/api/workspace/session" && request.method === "POST") {
      if (!isAllowedAgentOrigin(request)) {
        return jsonResponse({ error: "Origin not allowed.", code: "FORBIDDEN_ORIGIN" }, 403);
      }
      const secret = resolveWorkspaceSessionSecret(env, request.url);
      const existingToken = parseCookieValue(request.headers.get("Cookie"), WORKSPACE_SESSION_COOKIE);
      const existingClaims = await verifyWorkspaceSessionToken(existingToken, secret);
      if (existingClaims) {
        const advisorStub = env.APPROVAL_ADVISOR.getByName(existingClaims.workspaceId) as unknown as {
          verifyMembership(sessionId: string): Promise<boolean>;
        };
        if (await advisorStub.verifyMembership(existingClaims.sessionId)) {
          return jsonResponse({
            workspaceId: existingClaims.workspaceId,
            actorName: existingClaims.actorName,
            expiresAt: existingClaims.expiresAt,
          });
        }
      }

      if (!(await checkSessionIssuanceRateLimit(request, env))) {
        return jsonResponse(
          { error: "Too many workspace sessions created recently. Please retry in a few minutes.", code: "RATE_LIMITED", upgrade: buildUpgradeMetadata(env) },
          429
        );
      }

      const now = Date.now();
      const claims: WorkspaceSessionClaims = {
        workspaceId: `ws-${crypto.randomUUID()}`,
        sessionId: `sess-${crypto.randomUUID()}`,
        actorId: `owner-${crypto.randomUUID().slice(0, 8)}`,
        actorName: "Workspace Owner",
        role: "Workspace Owner",
        issuedAt: now,
        expiresAt: now + WORKSPACE_SESSION_TTL_MS,
      };
      const advisorStub = env.APPROVAL_ADVISOR.getByName(claims.workspaceId) as unknown as {
        initializeSession(c: WorkspaceSessionClaims): Promise<unknown>;
      };
      await advisorStub.initializeSession(claims);
      const token = await signWorkspaceSessionToken(claims, secret);
      return jsonResponse(
        {
          workspaceId: claims.workspaceId,
          actorName: claims.actorName,
          expiresAt: claims.expiresAt,
        },
        200,
        {
          "Set-Cookie": buildSessionCookieHeader(token, request.url),
          "Cache-Control": "no-store",
        }
      );
    }

    if (pathname === "/api/workspace/session/revoke" && request.method === "POST") {
      const secret = resolveWorkspaceSessionSecret(env, request.url);
      const existingToken = parseCookieValue(request.headers.get("Cookie"), WORKSPACE_SESSION_COOKIE);
      const existingClaims = await verifyWorkspaceSessionToken(existingToken, secret);
      if (existingClaims) {
        const advisorStub = env.APPROVAL_ADVISOR.getByName(existingClaims.workspaceId) as unknown as {
          revokeSession(): Promise<void>;
        };
        await advisorStub.revokeSession();
      }
      return jsonResponse(
        { revoked: true },
        200,
        {
          "Set-Cookie": buildClearSessionCookieHeader(request.url),
          "Cache-Control": "no-store",
        }
      );
    }

    const wsDeleteMatch = /^\/api\/workspace\/([^/]+)$/.exec(pathname);
    if (wsDeleteMatch && request.method === "DELETE") {
      const wsId = wsDeleteMatch[1];
      const claims = await verifyWorkspaceRequestSession(request, wsId, env);
      if (!claims) {
        return jsonResponse({ error: "Unauthorized workspace session.", code: "UNAUTHORIZED_WORKSPACE" }, 401);
      }
      const advisorStub = env.APPROVAL_ADVISOR.getByName(wsId) as unknown as {
        verifyMembership(sessionId: string): Promise<boolean>;
        deleteWorkspaceData(): Promise<void>;
      };
      if (!(await advisorStub.verifyMembership(claims.sessionId))) {
        return jsonResponse({ error: "Session revoked or expired.", code: "SESSION_REVOKED" }, 401);
      }
      await advisorStub.deleteWorkspaceData();
      return jsonResponse(
        { deleted: true, workspaceId: wsId },
        200,
        {
          "Set-Cookie": buildClearSessionCookieHeader(request.url),
          "Cache-Control": "no-store",
        }
      );
    }

    const wsExportMatch = /^\/api\/workspace\/([^/]+)\/export\/(workbook\.xlsx|audit\.csv|evidence-report\.html|escalations\.md|canonical-audit\.json)$/.exec(
      pathname
    );
    if (wsExportMatch && request.method === "GET") {
      const wsId = wsExportMatch[1];
      const kind = wsExportMatch[2];
      const claims = await verifyWorkspaceRequestSession(request, wsId, env);
      if (!claims) {
        return jsonResponse({ error: "Unauthorized workspace session.", code: "UNAUTHORIZED_WORKSPACE" }, 401);
      }
      const advisorStub = env.APPROVAL_ADVISOR.getByName(wsId) as unknown as {
        verifyMembership(sessionId: string): Promise<boolean>;
        getExportBundle(sessionId: string): Promise<{
          state: import("./shared/workspace-types").WorkspaceSummaryState;
          auditEvents: import("./shared/types").AuditEventRecord[];
          canonical: import("./shared/workspace-types").CanonicalAuditExport;
        }>;
      };
      if (!(await advisorStub.verifyMembership(claims.sessionId))) {
        return jsonResponse({ error: "Session revoked or expired.", code: "SESSION_REVOKED" }, 401);
      }
      const bundle = await advisorStub.getExportBundle(claims.sessionId);
      const shortId = wsId.slice(0, 11);

      if (kind === "workbook.xlsx") {
        const xlsxBytes = buildApprovalWorkbookXlsx({
          state: bundle.state,
          auditEvents: bundle.auditEvents,
        });
        return new Response(xlsxBytes, {
          status: 200,
          headers: {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="clearapprove-matrix-${shortId}.xlsx"`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      if (kind === "audit.csv") {
        const csv = buildOwaspSafeAuditCsv({
          events: bundle.auditEvents,
          verification: bundle.state.auditVerification,
          snapshotRevision: bundle.state.revision,
        });
        return new Response(csv, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="clearapprove-audit-${shortId}.csv"`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      if (kind === "evidence-report.html") {
        const html = buildAuditEvidenceReportHtml({
          state: bundle.state,
          auditEvents: bundle.auditEvents,
        });
        return new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Disposition": `attachment; filename="clearapprove-audit-report-${shortId}.html"`,
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none';",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      if (kind === "escalations.md") {
        const md = buildEscalationDraftsMarkdown(bundle.state);
        return new Response(md, {
          status: 200,
          headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            "Content-Disposition": `attachment; filename="clearapprove-escalations-${shortId}.md"`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      return jsonResponse(bundle.canonical, 200, {
        "Content-Disposition": `attachment; filename="clearapprove-canonical-audit-${shortId}.json"`,
        "Cache-Control": "no-store",
      });
    }

    try {
      // --- Static & Marketplace HTML Routes ---
      if (request.method === "GET") {
        if (pathname === "/" && url.searchParams.get("upgrade") === "wise") {
          return new Response(renderInvoiceFallback(), {
            headers: { ...htmlSecurityHeaders, "Cache-Control": "no-store" },
          });
        }
        const checkout = /^\/(?:api\/)?checkout\/(pro|enterprise|polar|19|79)\/?$/.exec(pathname);
        if (checkout) {
          const plan = checkout[1] === "enterprise" || checkout[1] === "79" ? "enterprise" : "pro";
          const target = checkoutTarget(env, plan);
          if (!target) {
            const headers = { "Cache-Control": "no-store", Vary: "Accept" };
            if (/\bapplication\/(?:[\w.-]+\+)?json\b/i.test(request.headers.get("Accept") ?? "")) {
              return jsonResponse({ error: "Checkout unavailable" }, 503, headers);
            }
            return new Response(renderInvoiceFallback(resolveCheckoutConfig().plans[plan]), {
              headers: { ...htmlSecurityHeaders, ...headers },
            });
          }
          const redirectUrl = new URL(target);
          redirectUrl.searchParams.set("reference_id", crypto.randomUUID());
          return new Response(null, {
            status: 307,
            headers: { Location: redirectUrl.href, "Cache-Control": "no-store", ...(head ? {} : trackCheckout(ctx, request, `/checkout/${plan}`)) },
          });
        }
        if (pathname === "/") {
          return htmlResponse(renderWorkspacePage("overview", !!env.MONDAY_SIGNING_SECRET?.trim()));
        }
        if (pathname === "/item-view") {
          return htmlResponse(renderWorkspacePage("item-view", !!env.MONDAY_SIGNING_SECRET?.trim()));
        }
        if (pathname === "/board-view") {
          return htmlResponse(renderWorkspacePage("board-view", !!env.MONDAY_SIGNING_SECRET?.trim()));
        }
        if (pathname === "/pricing" || pathname === "/monday-pricing") {
          if (!head && pathname === "/monday-pricing") trackCheckout(ctx, request, pathname);
          return htmlResponse(renderPricingPage());
        }
        if (pathname === "/demo-video") {
          return htmlResponse(renderDemoVideoPage());
        }
        if (pathname === "/how-to-use") {
          return htmlResponse(renderHowToUsePage());
        }
        if (pathname === "/privacy") {
          return htmlResponse(renderPrivacyPage());
        }
        if (pathname === "/terms") {
          return htmlResponse(renderTermsPage());
        }
        if (pathname === "/support") {
          return htmlResponse(renderSupportPage());
        }
        const indexNowKey = env.INDEXNOW_KEY || "b6a5f17afa597c5df6d1c07f5b063228";
        if (pathname === `/${indexNowKey}.txt`) {
          return new Response(indexNowKey, {
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
              "Cache-Control": "public, max-age=3600",
              "X-Content-Type-Options": "nosniff",
            },
          });
        }
        if (pathname === "/robots.txt") {
          return new Response(buildRobotsTxt(), {
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
              "Cache-Control": "public, max-age=3600",
              "X-Content-Type-Options": "nosniff",
            },
          });
        }
        if (pathname === "/sitemap.xml") {
          return new Response(buildSitemapXml(), {
            headers: {
              "Content-Type": "application/xml; charset=utf-8",
              "Cache-Control": "public, max-age=3600",
              "X-Content-Type-Options": "nosniff",
            },
          });
        }
        if (pathname === "/llms.txt") {
          return new Response(buildLlmsTxt(resolveCheckoutConfig().checkout, activationInstructions(env)), {
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
              "Cache-Control": "public, max-age=3600",
              "X-Content-Type-Options": "nosniff",
            },
          });
        }
        if (pathname === "/.well-known/mcp/server-card.json") {
          return handleMcpServerCardResponse(env);
        }
        if (pathname === "/.well-known/mcp.json" || pathname === "/mcp.json") {
          return handleMcpManifestResponse();
        }
        if (pathname === "/mcp") {
          return handleMcpGetDiscovery(undefined, env);
        }
        if (pathname === "/styles.css") {
          return new Response(APP_STYLES_CSS, {
            headers: {
              "Content-Type": "text/css; charset=utf-8",
              "Cache-Control": "public, max-age=300",
              "X-Content-Type-Options": "nosniff",
            },
          });
        }
        if (pathname === "/app.js") {
          return new Response(CLIENT_BUNDLE_JS, {
            headers: {
              "Content-Type": "application/javascript; charset=utf-8",
              ETag: `"${CLIENT_BUNDLE_ETAG}"`,
              "Cache-Control": "public, max-age=300",
              "X-Content-Type-Options": "nosniff",
            },
          });
        }
        if (pathname === "/advisor-chat.js") {
          return new Response(ADVISOR_BUNDLE_JS, {
            headers: {
              "Content-Type": "application/javascript; charset=utf-8",
              ETag: `"${ADVISOR_BUNDLE_ETAG}"`,
              "Cache-Control": "public, max-age=300",
              "X-Content-Type-Options": "nosniff",
            },
          });
        }
        if (pathname === "/monday-app-manifest.json") {
          return jsonResponse(manifestJson);
        }
        if (pathname === "/health" || pathname === "/api/v1/health") {
          return jsonResponse({
            status: "ok",
            app: env.APP_NAME,
            version: env.APP_VERSION,
            aiModel: env.AI_MODEL_ID,
            jwtVerificationConfigured: Boolean(env.MONDAY_SIGNING_SECRET),
          });
        }
        if (pathname === "/api/v1/config") {
          return jsonResponse(resolveCheckoutConfig(), 200, {
            "Cache-Control": "no-store",
          });
        }
      }

      // --- Public Stateless Streamable HTTP MCP Endpoint (Zero monday.com JWT Auth) ---
      if (pathname === "/mcp" && request.method === "POST") {
        return await handleMcpPostJsonRpc(request, ctx, env);
      }

      // --- monday.com Integration Webhook Endpoint (handles challenge handshake + item events) ---
      if (pathname === "/api/v1/webhooks/monday" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        if (typeof body.challenge === "string") {
          // monday.com webhook registration challenge handshake
          return jsonResponse({ challenge: body.challenge });
        }

        const session = await resolveRequestSession(request, env.MONDAY_SIGNING_SECRET);
        const eventObj = (body.event && typeof body.event === "object" ? body.event : {}) as Record<
          string,
          unknown
        >;
        const boardId = String(eventObj.boardId ?? session.boardId);
        const stub = getBoardStub(env, session.accountId, boardId);

        if (eventObj.type === "create_item" && eventObj.pulseId) {
          const wf = await unwrapDoRpc(
            stub.createWorkflow({
              accountId: session.accountId,
              boardId,
              itemId: String(eventObj.pulseId),
              itemName: String(eventObj.pulseName ?? `Monday Item #${eventObj.pulseId}`),
              actorId: session.authMode === "monday_jwt" ? session.userId : String(eventObj.userId ?? session.userId),
              actorName: session.userName,
              amountCents: 250_000,
              budgetCents: 300_000,
            })
          );
          return jsonResponse({ handled: true, eventType: "create_item", workflow: wf });
        }

        return jsonResponse({ handled: true, accountId: session.accountId, boardId });
      }

      // --- Authenticated / Sandbox API Routes ---
      if (pathname.startsWith("/api/v1/")) {
        const session = await resolveRequestSession(request, env.MONDAY_SIGNING_SECRET);

        const background = request.headers.get("X-ClearApprove-Background") === "1";
        const recordRun = (run: Run) => {
          if (background) return;
          if (session.authMode === "monday_jwt") capture(ctx, request, env.OPS_EVAL_INGEST_TOKEN, run);
          emitOps(ctx, request, {
            app: OPS_APP,
            kind: "funnel",
            stage: "real_run",
            route: pathname,
          });
        };

        if (pathname === "/api/v1/board" && request.method === "GET") {
          const stub = getBoardStub(env, session.accountId, session.boardId);
          const snapshot = await stub.getBoardSnapshot(session.accountId, session.boardId);
          return jsonResponse({
            session: {
              authMode: session.authMode,
              accountId: session.accountId,
              boardId: session.boardId,
            },
            ...snapshot,
          });
        }

        if (pathname === "/api/v1/items" && request.method === "POST") {
          const body = (await request.json()) as {
            boardId?: string;
            itemId: string;
            itemName: string;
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
          };
          const boardId = body.boardId ?? session.boardId;
          const stub = getBoardStub(env, session.accountId, boardId);
          const wf = await unwrapDoRpc(
            stub.createWorkflow({
              accountId: session.accountId,
              boardId,
              itemId: String(body.itemId),
              itemName: body.itemName,
              actorId: session.userId,
              actorName: session.userName,
              amountCents: body.amountCents,
              budgetCents: body.budgetCents,
              currency: body.currency,
              dueDate: body.dueDate,
              department: body.department,
              vendorTier: body.vendorTier,
              counterparty: body.counterparty,
              priority: body.priority,
              category: body.category,
              targetStatusColumnId: body.targetStatusColumnId,
              stages: body.stages,
            })
          );
          recordRun({ action: "create", items: [wf], stages: wf.stages.length });
          return jsonResponse({ workflow: wf }, 201);
        }

        const itemDetailMatch = /^\/api\/v1\/items\/([^/]+)$/.exec(pathname);
        if (itemDetailMatch && request.method === "GET") {
          const itemId = decodeURIComponent(itemDetailMatch[1]);
          const stub = getBoardStub(env, session.accountId, session.boardId);
          const detail = await unwrapDoRpc(
            stub.getItemDetail(session.accountId, session.boardId, itemId)
          );
          return jsonResponse(detail);
        }

        const decideMatch = /^\/api\/v1\/items\/([^/]+)\/decide$/.exec(pathname);
        if (decideMatch && request.method === "POST") {
          const itemId = decodeURIComponent(decideMatch[1]);
          const body = (await request.json()) as {
            boardId?: string;
            stageId?: string;
            decision: DecisionAction;
            comment?: string;
            actorRole?: string;
            isAdminOverride?: boolean;
          };
          const boardId = body.boardId ?? session.boardId;
          const stub = getBoardStub(env, session.accountId, boardId);
          const outcome = await unwrapDoRpc(
            stub.submitStageDecision({
              accountId: session.accountId,
              boardId,
              itemId,
              stageId: body.stageId,
              actorId: session.userId,
              actorName: session.userName,
              actorRole: body.actorRole ?? session.userRole,
              decision: body.decision,
              comment: body.comment ?? "",
              isAdminOverride: body.isAdminOverride,
            })
          );
          recordRun({ action: "decide", items: [outcome.workflow], stages: outcome.workflow.stages.length });
          return jsonResponse(outcome);
        }

        const resubmitMatch = /^\/api\/v1\/items\/([^/]+)\/resubmit$/.exec(pathname);
        if (resubmitMatch && request.method === "POST") {
          const itemId = decodeURIComponent(resubmitMatch[1]);
          const body = (await request.json().catch(() => ({}))) as {
            boardId?: string;
            note?: string;
            updatedAmountCents?: number;
          };
          const boardId = body.boardId ?? session.boardId;
          const stub = getBoardStub(env, session.accountId, boardId);
          const wf = await unwrapDoRpc(
            stub.resubmitWorkflow({
              accountId: session.accountId,
              boardId,
              itemId,
              actorId: session.userId,
              actorName: session.userName,
              note: body.note ?? "Resubmitted item for Stage 1 review.",
              updatedAmountCents: body.updatedAmountCents,
            })
          );
          recordRun({ action: "resubmit", items: [wf], stages: wf.stages.length });
          return jsonResponse({ workflow: wf });
        }

        if (pathname === "/api/v1/compile-rule" && request.method === "POST") {
          const body = (await request.json()) as {
            accountId?: string;
            boardId?: string;
            prompt: string;
            sampleItems?: SampleBoardItem[];
            saveRule?: boolean;
            preferDeterministicOnly?: boolean;
          };
          const accountId = session.authMode === "monday_jwt" ? session.accountId : body.accountId ?? session.accountId;
          const boardId = body.boardId ?? session.boardId;
          const stub = getBoardStub(env, accountId, boardId);
          const compiled = await unwrapDoRpc(
            stub.compilePolicyRule({
              accountId,
              boardId,
              actorId: session.userId,
              actorName: session.userName,
              prompt: body.prompt,
              sampleItems: body.sampleItems,
              saveRule: body.saveRule,
              preferDeterministicOnly: body.preferDeterministicOnly,
            })
          );
          const realRows = compiled.proofTable.filter(isRealItem);
          recordRun({
            action: "compile", items: realRows, passed: compiled.validationPassed,
            changed: realRows.filter(row => row.changed).length,
          });
          if (!background && !compiled.validationPassed) {
            emitOps(ctx, request, {
              app: OPS_APP,
              kind: "friction",
              route: pathname,
              category: "verifier_fail",
              rule: "RULE_AST_INVALID",
              message: "Rule AST failed deterministic schema verification",
            });
          }
          return jsonResponse(compiled);
        }

        if (pathname === "/api/v1/verify-attachment" && request.method === "POST") {
          const body = (await request.json()) as {
            accountId?: string;
            boardId?: string;
            itemId?: string;
            attachmentName?: string;
            documentText: string;
            columns?: BoardColumnsForVerification;
            itemColumns?: {
              budget?: number;
              amount?: number;
              budgetCents?: number;
              amountCents?: number;
              currency?: string;
              dueDate?: string;
              counterparty?: string;
            };
            question?: string;
            preferDeterministicOnly?: boolean;
            enforceHardAiQuotaOnQuestion?: boolean;
          };

          if (!body.documentText || !body.documentText.trim()) {
            throw new ApprovalWorkflowError(
              "MISSING_DOCUMENT_TEXT",
              "Provide attached SOW, invoice, or contract text in `documentText` so ClearApprove can extract totals and cross-check board columns.",
              400
            );
          }

          const accountId = session.authMode === "monday_jwt" ? session.accountId : body.accountId ?? session.accountId;
          const boardId = body.boardId ?? session.boardId;
          const normalizedColumns: BoardColumnsForVerification | undefined =
            body.columns ??
            (body.itemColumns
              ? {
                  budgetDollars: body.itemColumns.budget,
                  amountDollars: body.itemColumns.amount,
                  budgetCents: body.itemColumns.budgetCents,
                  amountCents: body.itemColumns.amountCents,
                  currency: body.itemColumns.currency,
                  dueDate: body.itemColumns.dueDate,
                  counterparty: body.itemColumns.counterparty,
                }
              : undefined);

          const stub = getBoardStub(env, accountId, boardId);
          const verified = await unwrapDoRpc(
            stub.verifyAttachmentForItem({
              accountId,
              boardId,
              actorId: session.userId,
              actorName: session.userName,
              itemId: body.itemId,
              attachmentName: body.attachmentName ?? "Attached-Document.pdf",
              documentText: body.documentText,
              columns: normalizedColumns,
              question: body.question,
              preferDeterministicOnly: body.preferDeterministicOnly,
              enforceHardAiQuotaOnQuestion: body.enforceHardAiQuotaOnQuestion,
            })
          );
          recordRun({ action: "verify", items: [body], findings: verified.crossCheck.findings.length,
            passed: verified.crossCheck.overallSeverity === "matched" });
          if (!background && verified.crossCheck.overallSeverity !== "matched") {
            const firstFinding =
              verified.crossCheck.findings.find((f) => f.code !== "ALL_CHECKS_MATCHED") ??
              verified.crossCheck.findings[0];
            emitOps(ctx, request, {
              app: OPS_APP,
              kind: "friction",
              route: pathname,
              category: "verifier_fail",
              rule: firstFinding?.code || "ATTACHMENT_MISMATCH",
              message: sanitizeOpsMessage(verified.crossCheck.summaryBanner),
            });
          }
          return jsonResponse(verified);
        }

        if (pathname === "/api/v1/audit/verify" && request.method === "GET") {
          const stub = getBoardStub(env, session.accountId, session.boardId);
          const verification = await stub.verifyAuditChain();
          return jsonResponse(verification);
        }

        if (pathname === "/api/v1/audit/export.csv" && request.method === "GET") {
          const itemId = url.searchParams.get("itemId") ?? undefined;
          const stub = getBoardStub(env, session.accountId, session.boardId);
          const exported = await stub.exportAuditCsv(
            session.accountId,
            session.boardId,
            itemId
          );
          return new Response(exported.csv, {
            status: 200,
            headers: {
              ...CORS_HEADERS,
              "Content-Type": "text/csv; charset=utf-8",
              "Content-Disposition": `attachment; filename="clearapprove-audit-${session.boardId}.csv"`,
              "X-ClearApprove-Chain-Valid": String(exported.verification.valid),
              "X-ClearApprove-Head-Hash": exported.verification.headHash,
              "X-ClearApprove-Plan": exported.planId,
              "X-Content-Type-Options": "nosniff",
            },
          });
        }

        if (pathname === "/api/v1/subscription" && request.method === "POST") {
          if (session.authMode !== "sandbox") return jsonResponse({ error: "Sandbox only" }, 403);
          const body = (await request.json()) as { planId: SubscriptionPlanId };
          const stub = getBoardStub(env, session.accountId, session.boardId);
          const sub = await unwrapDoRpc(
            stub.setSubscriptionPlan(session.accountId, body.planId, "sandbox_toggle")
          );
          return jsonResponse({ subscription: sub });
        }

        if (pathname === "/api/v1/reminders" && request.method === "POST") {
          const body = (await request.json()) as {
            intervalHours: number;
            escalateToRole: string;
            notifyMondayBell?: boolean;
            enabled?: boolean;
          };
          const stub = getBoardStub(env, session.accountId, session.boardId);
          const policy = await stub.configureReminderPolicy({
            boardId: session.boardId,
            intervalHours: body.intervalHours,
            escalateToRole: body.escalateToRole,
            notifyMondayBell: body.notifyMondayBell ?? true,
            enabled: body.enabled ?? true,
          });
          return jsonResponse({ reminderPolicy: policy });
        }
      }

      ctx.waitUntil(
        Promise.resolve().then(() => {
          console.log(
            JSON.stringify({
              message: "route_not_found",
              method: request.method,
              path: pathname,
              durationMs: Date.now() - startMs,
            })
          );
        })
      );

      return jsonResponse(
        {
          error: `Route ${request.method} ${pathname} does not exist. Visit / for the ClearApprove workspace or /how-to-use for API and monday.com documentation.`,
          code: "ROUTE_NOT_FOUND",
        },
        404
      );
    } catch (error) {
      if (error instanceof MondayJwtError) {
        console.error(
          JSON.stringify({
            message: "monday_jwt_auth_rejected",
            code: error.code,
            path: pathname,
            durationMs: Date.now() - startMs,
          })
        );
        return jsonResponse(
          {
            error: error.message,
            code: error.code,
          },
          401
        );
      }

      if (error instanceof ApprovalWorkflowError) {
        if (pathname === "/api/v1/compile-rule" || pathname === "/api/v1/verify-attachment") {
          emitOps(ctx, request, {
            app: OPS_APP,
            kind: "friction",
            route: pathname,
            category: "verifier_fail",
            rule: error.code,
            message: sanitizeOpsMessage(error.message),
          });
        }
        console.error(
          JSON.stringify({
            message: "workflow_domain_error",
            code: error.code,
            status: error.status,
            path: pathname,
            durationMs: Date.now() - startMs,
          })
        );
        const includeUpgrade = error.status === 402 || error.status === 429;
        return jsonResponse(
          {
            error: error.message,
            code: error.code,
            ...(includeUpgrade ? { upgrade: buildUpgradeMetadata(env) } : {}),
          },
          error.status
        );
      }

      const errMsg = error instanceof Error ? error.message : String(error);
      emitOps(ctx, request, {
        app: OPS_APP,
        kind: "error",
        route: pathname,
        errorName: error instanceof Error ? error.name : "Error",
        message: sanitizeOpsMessage(errMsg),
        stack: error instanceof Error ? error.stack : undefined,
      });
      console.error(
        JSON.stringify({
          message: "unhandled_worker_error",
          error: errMsg,
          path: pathname,
          durationMs: Date.now() - startMs,
        })
      );
      return jsonResponse(
        {
          error:
            "ClearApprove could not complete your request. Check the audit trail before trying again.",
          code: "INTERNAL_ERROR",
        },
        500
      );
    }
  },
};

export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname === "/api/webhooks/polar") {
      return handlePolarWebhook(request, env);
    }
    if (request.method !== "HEAD") {
      return router.fetch(request, env, ctx);
    }

    const response = await router.fetch(new Request(request, { method: "GET" }), env, ctx, true);
    return new Response(null, response);
  },
} satisfies ExportedHandler<Env>;
