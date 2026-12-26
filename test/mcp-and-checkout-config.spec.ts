import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import {
  DEFAULT_POLAR_ENTERPRISE_CHECKOUT_URL,
  DEFAULT_POLAR_PRO_CHECKOUT_URL,
  WISE_B2B_INVOICE_URL,
  checkoutTarget,
  resolveCheckoutConfig,
  validatePolarCheckoutUrl,
} from "../src/polar";

const PRO = "https://clearapprove.pistacks.com/checkout/pro";
const ENTERPRISE = "https://clearapprove.pistacks.com/checkout/enterprise";
const TEST_SIGNING_SECRET = "monday-signing-secret-mcp-test-32chars";
const SPEC_POLICY_PROMPT =
  "If Amount > 10000 or Vendor Tier is New, require Finance Lead then VP Legal; if under 1000 and Department is Engineering, auto-approve";

function envWithMondaySecret(): Env {
  return {
    ...env,
    MONDAY_SIGNING_SECRET: TEST_SIGNING_SECRET,
  };
}

async function callWorker(
  request: Request<unknown, IncomingRequestCfProperties>,
  customEnv: Env = env
): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await worker.fetch(request, customEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("Polar Checkout Config, MCP Discovery & Stateless POST /mcp", () => {
  it("serves GET and HEAD /.well-known/mcp/server-card.json publicly with required headers and zero Set-Cookie", async () => {
    const securedEnv = envWithMondaySecret();
    const url = "https://clearapprove.pistacks.com/.well-known/mcp/server-card.json";

    const getRes = await callWorker(new Request(url, { method: "GET" }), securedEnv);
    const headRes = await callWorker(new Request(url, { method: "HEAD" }), securedEnv);

    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(getRes.headers.get("cache-control")).toBe("public, max-age=300");
    expect(getRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(getRes.headers.get("set-cookie")).toBeNull();

    expect(headRes.status).toBe(200);
    expect([...headRes.headers]).toEqual([...getRes.headers]);
    expect(headRes.body).toBeNull();
    expect(await headRes.text()).toBe("");

    const card = (await getRes.json()) as {
      mcpEndpoint: string;
      authentication: { type: string };
      pricing: {
        proCheckoutUrl: string;
        enterpriseCheckoutUrl: string;
        wiseB2bInvoiceUrl: string;
      };
      tools: Array<{ name: string }>;
    };

    expect(card.mcpEndpoint).toBe("https://clearapprove.pistacks.com/mcp");
    expect(card.authentication.type).toBe("none");
    expect(card.pricing.proCheckoutUrl).toBe(PRO);
    expect(card.pricing.enterpriseCheckoutUrl).toBe(ENTERPRISE);
    expect(card.pricing.wiseB2bInvoiceUrl).toBe(WISE_B2B_INVOICE_URL);
    expect(card.tools.map((t) => t.name)).toEqual([
      "compile_approval_rule",
      "evaluate_approval_routing",
    ]);
  });

  it("serves GET and HEAD /llms.txt documenting POST /mcp, server-card, Polar checkout, and Wise B2B", async () => {
    const url = "https://clearapprove.pistacks.com/llms.txt";
    const getRes = await callWorker(new Request(url, { method: "GET" }));
    const headRes = await callWorker(new Request(url, { method: "HEAD" }));

    expect(getRes.status).toBe(200);
    expect(headRes.status).toBe(200);
    expect([...headRes.headers]).toEqual([...getRes.headers]);
    expect(headRes.body).toBeNull();

    const text = await getRes.text();
    expect(text).toContain("POST https://clearapprove.pistacks.com/mcp");
    expect(text).toContain("https://clearapprove.pistacks.com/.well-known/mcp/server-card.json");
    expect(text).toContain(PRO);
    expect(text).toContain(ENTERPRISE);
    expect(text).toContain(WISE_B2B_INVOICE_URL);
    expect(text).toContain("$19/mo");
    expect(text).toContain("$79/mo");
  });

  it("serves public GET /api/v1/config with tracked checkout URLs even when MONDAY_SIGNING_SECRET is set", async () => {
    const securedEnv = envWithMondaySecret();

    // /api/v1/config must be publicly accessible (200), not 401
    const configRes = await callWorker(
      new Request("https://clearapprove.pistacks.com/api/v1/config"),
      securedEnv
    );
    expect(configRes.status).toBe(200);
    expect(configRes.headers.get("cache-control")).toBe("no-store");
    expect(configRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(configRes.headers.get("set-cookie")).toBeNull();

    const configBody = (await configRes.json()) as ReturnType<typeof resolveCheckoutConfig>;
    expect(configBody.checkout.pro).toBe(PRO);
    expect(configBody.checkout.enterprise).toBe(ENTERPRISE);
    expect(configBody.checkout.wiseB2b).toBe(WISE_B2B_INVOICE_URL);
    expect(configBody.plans.pro.priceUsdMonthly).toBe(19);
    expect(configBody.plans.enterprise.priceUsdMonthly).toBe(79);
    expect(configBody.currencies).toEqual(["USD", "EUR", "GBP", "CAD"]);

    // Protected monday.com routes still enforce HS256 JWT auth (401)
    const boardRes = await callWorker(
      new Request("https://clearapprove.pistacks.com/api/v1/board"),
      securedEnv
    );
    expect(boardRes.status).toBe(401);
  });

  it("validates Polar checkout URL overrides strictly and fails closed on unsafe hosts", () => {
    expect(validatePolarCheckoutUrl(DEFAULT_POLAR_PRO_CHECKOUT_URL)).toBe(
      DEFAULT_POLAR_PRO_CHECKOUT_URL
    );
    expect(validatePolarCheckoutUrl("https://sandbox.polar.sh/polar_cl_test123")).toBe(
      "https://sandbox.polar.sh/polar_cl_test123"
    );
    expect(validatePolarCheckoutUrl("http://buy.polar.sh/polar_cl_insecure")).toBeNull();
    expect(validatePolarCheckoutUrl("https://evil.example.com/polar_cl_phish")).toBeNull();
    expect(validatePolarCheckoutUrl("https://user:pass@buy.polar.sh/polar_cl_creds")).toBeNull();
    expect(validatePolarCheckoutUrl("https://buy.polar.sh/")).toBeNull();

    expect(checkoutTarget({ POLAR_CHECKOUT_PRO_URL: "https://evil.example.com/nope" }, "pro")).toBeNull();
    expect(checkoutTarget({}, "enterprise")).toBeNull();
  });

  it("handles POST /mcp initialize, notifications/initialized, ping, and tools/list publicly without monday.com JWT", async () => {
    const securedEnv = envWithMondaySecret();
    const mcpUrl = "https://clearapprove.pistacks.com/mcp";

    const initRes = await callWorker(
      new Request(mcpUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      }),
      securedEnv
    );
    expect(initRes.status).toBe(200);
    expect(initRes.headers.get("set-cookie")).toBeNull();
    const initJson = (await initRes.json()) as {
      result: { protocolVersion: string; serverInfo: { name: string } };
    };
    expect(initJson.result.protocolVersion).toBe("2025-03-26");
    expect(initJson.result.serverInfo.name).toBe("clearapprove-monday");

    const notifRes = await callWorker(
      new Request(mcpUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      }),
      securedEnv
    );
    expect(notifRes.status).toBe(202);

    const pingRes = await callWorker(
      new Request(mcpUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
      }),
      securedEnv
    );
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toMatchObject({ jsonrpc: "2.0", id: 2, result: { _meta: { toolName: "ping" } } });

    const listRes = await callWorker(
      new Request(mcpUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
      }),
      securedEnv
    );
    expect(listRes.status).toBe(200);
    const listRaw = await listRes.text();
    for (const banned of [
      "deterministic", "AI tokens", "Workers AI", "synthetic", "fictitious",
      "zero-eval",
      "RuleSetAST",
      "workbench",
      "co-pilot",
      "non-summing",
      "Socrata",
      "strictly unbundled",
      "evidence graph",
      "discrepancy sheet",
      "SHA-256",
      "SQLite",
      "Durable Object",
    ]) {
      expect(listRaw.toLowerCase()).not.toContain(banned.toLowerCase());
    }
    const listJson = JSON.parse(listRaw) as {
      result: { tools: Array<{ name: string; description: string }> };
    };
    expect(listJson.result.tools.map((t) => t.name)).toEqual([
      "compile_approval_rule",
      "evaluate_approval_routing",
    ]);
    for (const tool of listJson.result.tools) {
      expect(tool.description).toContain("$19/mo");
      expect(tool.description).toContain("$79/mo");
      expect(tool.description).toContain("https://clearapprove.pistacks.com/pricing");
      expect(tool.description).toContain("https://clearapprove.pistacks.com/checkout/pro");
      expect(tool.description).toContain("https://clearapprove.pistacks.com/checkout/enterprise");
    }
  });

  it("executes compile_approval_rule and evaluate_approval_routing via real AST compiler/evaluator with upgrade metadata", async () => {
    const securedEnv = envWithMondaySecret();
    const mcpUrl = "https://clearapprove.pistacks.com/mcp";

    // 1. compile_approval_rule
    const compileRes = await callWorker(
      new Request(mcpUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 10,
          method: "tools/call",
          params: {
            name: "compile_approval_rule",
            arguments: { prompt: SPEC_POLICY_PROMPT },
          },
        }),
      }),
      securedEnv
    );
    expect(compileRes.status).toBe(200);
    const compileJson = (await compileRes.json()) as {
      result: {
        structuredContent: {
          ast: { version: string; branches: unknown[] };
          validationPassed: boolean;
          evalFree: boolean;
          proofTable: Array<{ itemId: string; afterBranchId: string; afterMode: string }>;
          upgrade: {
            pro: { checkoutUrl: string; priceUsdMonthly: number };
            enterprise: { checkoutUrl: string; priceUsdMonthly: number };
            wiseB2b: { invoiceUrl: string };
          };
        };
        _meta: {
          upgrade: {
            pro: { checkoutUrl: string };
            enterprise: { checkoutUrl: string };
            wiseB2b: { invoiceUrl: string };
          };
        };
      };
    };

    const compiled = compileJson.result.structuredContent;
    expect(compiled.validationPassed).toBe(true);
    expect(compiled.evalFree).toBe(true);
    expect(compiled.ast.version).toBe("1.0");
    expect(compiled.ast.branches).toHaveLength(2);
    expect(compiled.proofTable).toHaveLength(5);
    expect(compiled.proofTable.find((r) => r.itemId === "1003")?.afterMode).toBe("auto_approve");
    expect(compiled.upgrade.pro.checkoutUrl).toBe(PRO);
    expect(compiled.upgrade.pro.priceUsdMonthly).toBe(19);
    expect(compiled.upgrade.enterprise.checkoutUrl).toBe(ENTERPRISE);
    expect(compiled.upgrade.enterprise.priceUsdMonthly).toBe(79);
    expect(compiled.upgrade.wiseB2b.invoiceUrl).toBe(WISE_B2B_INVOICE_URL);
    expect(compileJson.result._meta.upgrade.pro.checkoutUrl).toBe(PRO);

    // 2. evaluate_approval_routing using the compiled AST on a single item
    const evalRes = await callWorker(
      new Request(mcpUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 11,
          method: "tools/call",
          params: {
            name: "evaluate_approval_routing",
            arguments: {
              ast: compiled.ast,
              item: {
                itemId: "2001",
                itemName: "Q2 SOC 2 Audit",
                amount: 14500,
                department: "Security",
                vendorTier: "New",
              },
            },
          },
        }),
      }),
      securedEnv
    );
    expect(evalRes.status).toBe(200);
    const evalJson = (await evalRes.json()) as {
      result: {
        structuredContent: {
          ruleSource: string;
          matchedBranchId: string;
          stagesSummary: string;
          upgrade: { pro: { checkoutUrl: string }; enterprise: { checkoutUrl: string } };
        };
      };
    };
    expect(evalJson.result.structuredContent.ruleSource).toBe("provided_ast");
    expect(evalJson.result.structuredContent.matchedBranchId).toBe("branch-1");
    expect(evalJson.result.structuredContent.stagesSummary).toBe(
      "Finance Lead (Seq) → VP Legal (Seq)"
    );
    expect(evalJson.result.structuredContent.upgrade.pro.checkoutUrl).toBe(
      PRO
    );
    expect(evalJson.result.structuredContent.upgrade.enterprise.checkoutUrl).toBe(
      ENTERPRISE
    );
  });

  it("returns -32700 with repairHint and live upgrade URLs on malformed JSON", async () => {
    const res = await callWorker(
      new Request("https://clearapprove.pistacks.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not-valid-json",
      })
    );
    expect(res.status).toBe(400);
    const json = (await res.json()) as {
      error: {
        code: number;
        data: {
          repairHint: { rule: string; examplePayload: Record<string, unknown> };
          upgrade: {
            pro: { checkoutUrl: string };
            enterprise: { checkoutUrl: string };
            wiseB2b: { invoiceUrl: string };
          };
        };
      };
    };
    expect(json.error.code).toBe(-32700);
    expect(json.error.data.repairHint.rule).toBe("MCP_PARSE_ERROR");
    expect(json.error.data.repairHint.examplePayload).toBeTruthy();
    expect(json.error.data.upgrade.pro.checkoutUrl).toBe(PRO);
    expect(json.error.data.upgrade.enterprise.checkoutUrl).toBe(
      ENTERPRISE
    );
    expect(json.error.data.upgrade.wiseB2b.invoiceUrl).toBe(WISE_B2B_INVOICE_URL);
  });

  it("returns -32602 with repairHint and live upgrade URLs on missing args or invalid RuleSetAST", async () => {
    const mcpUrl = "https://clearapprove.pistacks.com/mcp";

    // Missing prompt on compile_approval_rule
    const missingPromptRes = await callWorker(
      new Request(mcpUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 20,
          method: "tools/call",
          params: { name: "compile_approval_rule", arguments: {} },
        }),
      })
    );
    expect(missingPromptRes.status).toBe(200);
    const missingJson = (await missingPromptRes.json()) as {
      error: {
        code: number;
        data: {
          repairHint: { rule: string; examplePayload: Record<string, unknown> };
          upgrade: {
            pro: { checkoutUrl: string };
            enterprise: { checkoutUrl: string };
            wiseB2b: { invoiceUrl: string };
          };
        };
      };
    };
    expect(missingJson.error.code).toBe(-32602);
    expect(missingJson.error.data.repairHint.rule).toBe("MCP_INVALID_PROMPT");
    expect(missingJson.error.data.repairHint.examplePayload).toBeTruthy();
    expect(missingJson.error.data.upgrade.pro.checkoutUrl).toBe(PRO);
    expect(missingJson.error.data.upgrade.enterprise.checkoutUrl).toBe(
      ENTERPRISE
    );
    expect(missingJson.error.data.upgrade.wiseB2b.invoiceUrl).toBe(WISE_B2B_INVOICE_URL);

    // Invalid AST with disallowed field on evaluate_approval_routing
    const badAstRes = await callWorker(
      new Request(mcpUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 21,
          method: "tools/call",
          params: {
            name: "evaluate_approval_routing",
            arguments: {
              ast: {
                version: "1.0",
                name: "Bad",
                sourcePrompt: "test",
                branches: [
                  {
                    id: "b1",
                    label: "bad",
                    condition: { kind: "predicate", field: "__proto__", operator: "==", value: "x" },
                    outcome: {
                      mode: "auto_approve",
                      stages: [],
                      targetStatusOnApprove: "Approved",
                      reason: "bad",
                    },
                  },
                ],
                defaultOutcome: {
                  mode: "auto_approve",
                  stages: [],
                  targetStatusOnApprove: "Approved",
                  reason: "bad",
                },
              },
              item: {
                itemId: "1",
                itemName: "Test",
                amount: 100,
                department: "Engineering",
                vendorTier: "Existing",
              },
            },
          },
        }),
      })
    );
    const badAstJson = (await badAstRes.json()) as {
      error: {
        code: number;
        data: {
          validationErrors: string[];
          repairHint: { rule: string };
          upgrade: { pro: { checkoutUrl: string } };
        };
      };
    };
    expect(badAstJson.error.code).toBe(-32602);
    expect(badAstJson.error.data.repairHint.rule).toBe("MCP_INVALID_RULE_AST");
    expect(badAstJson.error.data.validationErrors.length).toBeGreaterThan(0);
    expect(badAstJson.error.data.upgrade.pro.checkoutUrl).toBe(PRO);
  });

  it("emits non-blocking zero-PII mcp_call telemetry to ops.pistacks.com via ctx.waitUntil", async () => {
    const captured: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "https://ops.pistacks.com/v1/ingest" && typeof init?.body === "string") {
        captured.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
      }
      return new Response("ok", { status: 200 });
    });

    try {
      const res = await callWorker(
        new Request("https://clearapprove.pistacks.com/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-ops-telemetry-test": "1",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 30,
            method: "tools/call",
            params: {
              name: "compile_approval_rule",
              arguments: { prompt: SPEC_POLICY_PROMPT },
            },
          }),
        })
      );
      expect(res.status).toBe(200);
      expect(captured).toHaveLength(1);
      expect(captured[0].body).toMatchObject({
        app: "clearapprove-monday",
        kind: "funnel",
        stage: "mcp_call",
        route: "/mcp",
        context: "tool:compile_approval_rule", toolName: "compile_approval_rule",
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

it("routes checkout and Wise intake without cookies or caller-controlled destinations", async () => {
  const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  for (const plan of ["pro", "enterprise"] as const) {
    const expectedBase = plan === "pro" ? DEFAULT_POLAR_PRO_CHECKOUT_URL : DEFAULT_POLAR_ENTERPRISE_CHECKOUT_URL;
    const res1 = await callWorker(new Request("https://example.test/checkout/" + plan + "?url=https://example.org"));
    const res2 = await callWorker(new Request("https://example.test/checkout/" + plan + "?url=https://example.org"));
    expect(res1.status).toBe(307);
    expect(res2.status).toBe(307);
    const loc1 = new URL(res1.headers.get("Location") ?? "");
    const loc2 = new URL(res2.headers.get("Location") ?? "");
    expect(`${loc1.origin}${loc1.pathname}`).toBe(expectedBase);
    expect(`${loc2.origin}${loc2.pathname}`).toBe(expectedBase);
    const ref1 = loc1.searchParams.get("reference_id") ?? "";
    const ref2 = loc2.searchParams.get("reference_id") ?? "";
    expect(ref1).toMatch(uuidV4);
    expect(ref2).toMatch(uuidV4);
    expect(ref1).not.toBe(ref2);
    expect(loc1.searchParams.has("url")).toBe(false);
    expect(res1.headers.has("set-cookie")).toBe(false);
  }
  const wise = await callWorker(new Request(WISE_B2B_INVOICE_URL));
  expect(await wise.text()).toContain("hello@pistacks.com");
});

it.each(["initialize", "tools/list"])("exposes workspace allowances separately from free MCP in %s", async method => {
  const response = await callWorker(new Request("https://example.test/mcp", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", method, id: 1 }),
  }));
  expect(await response.json()).toMatchObject({ result: { _meta: {
    upgrade: { pro: { checkoutUrl: PRO } },
    limits: { maxItemsPerCall: 50, workspace: {
      free: { monthlyAiTokens: 25000 }, pro: { maxUsers: 50 }, enterprise: { maxUsers: "unlimited" },
    } },
  } } });
});

it("does not count GET discovery or schema-invalid arguments as tool runs", async () => {
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
  try {
    const url = "https://clearapprove.pistacks.com/mcp";
    const headers = { "x-ops-telemetry-test": "1" };
    const discovery = await callWorker(new Request(url, { headers }));
    expect(await discovery.json()).toMatchObject({ _meta: {
      upgrade: { pro: { startUrl: "https://clearapprove.pistacks.com/checkout/pro" } },
      limits: { workspace: { free: { maxUsers: 3 } } },
    } });
    const item = { itemId: "1", itemName: "Paper", amount: 12, department: "IT", vendorTier: "New" };
    for (const [method, name, args] of [
      ["notifications/initialized"],
      ["tools/call", "compile_approval_rule", { prompt: 42 }],
      ["tools/call", "evaluate_approval_routing", { items: [item, { ...item, amount: "12" }] }],
      ["tools/call", "compile_approval_rule", { sampleItems: "invalid" }],
      ["tools/call", "compile_approval_rule", { sampleItem: [item] }],
      ["tools/call", "evaluate_approval_routing", { item, items: [] }],
      ["tools/call", "evaluate_approval_routing", { item: { ...item, budget: "12" } }],
    ] as const) {
      const response = await callWorker(new Request(url, {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method, params: { name, arguments: { prompt: SPEC_POLICY_PROMPT, ...args } },
        }),
      }));
      if (name) expect(await response.json()).toMatchObject({
        error: { code: -32602, data: { _meta: { upgrade: { pro: { checkoutUrl: PRO } } }, repairHint: { recommendedAction: expect.any(String) } } },
      });
    }
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});

const navigation = {
  "x-ops-telemetry-test": "1", "User-Agent": "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Safari/605.1.15",
  "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document", "Sec-Fetch-User": "?1",
  "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": "192.0.2.42", Accept: "text/html",
};

it("redirects without counting or setting cookies for inactive, automated or speculative visits", async () => {
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
  try {
    for (const [name, value] of [
      ["CF-Connecting-IP", ""], ["Referer", "https://example.org/"],
      ["Sec-Fetch-Site", "none"], ["Sec-Fetch-Site", "cross-site"], ["Sec-Fetch-Site", "same-site"], ["HEAD", ""], ["Sec-Fetch-User", ""], ["Sec-Fetch-User", "?0"], ["Sec-Fetch-Site", "unknown"],
      ["Sec-Fetch-Mode", "cors"], ["Sec-Fetch-Dest", "iframe"], ["Sec-Purpose", "prefetch"],
      ["Purpose", "prerender"], ["X-Moz", "prefetch"], ["User-Agent", "Mozilla/5.0 Googlebot"],
      ["User-Agent", "curl/8"], ["x-pistack-internal", "1"],
    ]) {
      const headers = new Headers(navigation);
      if (value) headers.set(name, value);
      else headers.delete(name);
      const response = await callWorker(new Request(PRO, { method: name === "HEAD" ? "HEAD" : "GET", headers }));
      expect(response.status).toBe(307);
      expect(response.headers.has("Set-Cookie")).toBe(false);
    }
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});

it("deduplicates across plans and aliases for 30 seconds and scrubs both referrer copies", async () => {
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
  try {
    const headers = { ...navigation, Referer: "https://user:pass@clearapprove.pistacks.com/pricing?private=1#fragment" };
    const first = await callWorker(new Request(PRO, { headers }));
    const cookie = first.headers.get("Set-Cookie");
    expect(cookie).toBe("__Host-clearapprove_checkout=1; Path=/; Max-Age=30; HttpOnly; Secure; SameSite=Lax");
    for (const url of [PRO, ENTERPRISE, PRO.replace("/checkout", "/api/checkout"), ENTERPRISE.replace("/checkout", "/api/checkout")]) {
      const repeat = await callWorker(new Request(url, {
        headers: { ...headers, Cookie: "other=1; " + cookie?.split(";")[0] },
      }));
      expect(repeat.status).toBe(307);
      expect(repeat.headers.has("Set-Cookie")).toBe(false);
    }
    expect(spy).toHaveBeenCalledTimes(1);
    const init = spy.mock.calls[0][1];
    expect(new Headers(init?.headers).get("Referer")).toBe("https://clearapprove.pistacks.com/pricing");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      stage: "upgrade_click", ipHash: expect.stringMatching(/^[0-9a-f]{16}$/), route: "/checkout/pro", referrer: "https://clearapprove.pistacks.com/pricing",
    });
    await callWorker(new Request(PRO, { headers: { ...headers, Referer: "invalid?private=1" } }));
    const next = spy.mock.calls[1][1];
    expect(new Headers(next?.headers).has("Referer")).toBe(false);
    expect(JSON.parse(String(next?.body))).not.toHaveProperty("referrer");
  } finally {
    spy.mockRestore();
  }
});

it.each(["/checkout/pro", "/checkout/enterprise", "/api/checkout/pro", "/api/checkout/enterprise"])(
  "tracks %s once and negotiates unconfigured browser and JSON responses", async path => {
    const url = "https://clearapprove.preps.in" + path;
    const headers = navigation;
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    try {
      const pro = path.endsWith("/pro");
      const redirect = await callWorker(new Request(url, { headers }));
      expect(redirect.status).toBe(307);
      const loc = new URL(redirect.headers.get("Location") ?? "");
      expect(`${loc.origin}${loc.pathname}`).toBe(pro ? env.POLAR_CHECKOUT_PRO_URL : env.POLAR_CHECKOUT_ENTERPRISE_URL);
      expect(loc.searchParams.get("reference_id")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      const disabled = { ...env };
      Reflect.deleteProperty(disabled, "POLAR_CHECKOUT_PRO_URL");
      Reflect.deleteProperty(disabled, "POLAR_CHECKOUT_ENTERPRISE_URL");
      const browser = await callWorker(new Request(url, { headers }), disabled);
      expect(browser.status).toBe(200);
      expect(browser.headers.get("Content-Type")).toContain("text/html");
      const html = await browser.text();
      for (const part of ["Wise B2B", "mailto:", 'href="/"', pro ? "$19" : "$79"]) expect(html).toContain(part);
      const api = await callWorker(new Request(url, { headers: { ...headers, Accept: "application/json" } }), disabled);
      expect(api.status).toBe(503);
      expect(await api.json()).toEqual({ error: "Checkout unavailable" });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(spy.mock.calls[0][1]?.body))).toMatchObject({ route: pro ? "/checkout/pro" : "/checkout/enterprise", stage: "upgrade_click", ipHash: expect.stringMatching(/^[0-9a-f]{16}$/) });
    } finally {
      spy.mockRestore();
    }
  }
);

it("excludes probes, crawlers, previews, notifications and malformed JSON", async () => {
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
  const origin = "https://clearapprove.pistacks.com";
  const params = { name: "compile_approval_rule", arguments: { prompt: SPEC_POLICY_PROMPT } };
  const post = (id?: string) => JSON.stringify({ id, jsonrpc: "2.0", method: "tools/call", params });
  try {
    for (const [host, suffix, extra] of [
      ["https://clearapprove.pistacks.com.example", "", {}], [origin, "?internal=1", {}],
      [origin, "", { "x-pistack-synthetic": "true" }], [origin, "", { "x-pistack-internal": "1" }],
      [origin, "", { "User-Agent": "PiStackVerifier" }], [origin, "", { "User-Agent": "GPTBot/1.0" }],
      [origin, "?probe=1", {}],
    ] as const) {
      const headers = { "x-ops-telemetry-test": "1", ...extra };
      await callWorker(new Request(host + "/mcp" + suffix, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: post("real") }));
      await callWorker(new Request(host + "/checkout/pro" + suffix, { headers }));
      expect(await (await callWorker(new Request(host + "/" + suffix, { headers }))).text()).not.toContain("/beacon.js");
    }
    const marked = JSON.stringify({ jsonrpc: "2.0", method: "tools/call", id: 5,
      params: { ...params, _meta: { synthetic: true } } });
    for (const body of ["{", post(), post("probe-123"), marked]) {
      await callWorker(new Request(origin + "/mcp", { method: "POST", headers: { "x-ops-telemetry-test": "1", "Content-Type": "application/json" }, body }));
    }
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});

it("returns the same upgrade metadata across discovery, success and repair", async () => {
  const call = async (method: string, prompt?: string) => {
    const params = { name: "compile_approval_rule", arguments: { prompt } };
    const response = await callWorker(new Request("https://clearapprove.pistacks.com/mcp", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method, jsonrpc: "2.0", id: 3, params }),
    }));
    const result = await response.json<{ result?: { _meta: unknown }; error?: { data: { _meta: unknown } } }>();
    expect(JSON.stringify(result)).not.toMatch(/workbench|deterministic|co-pilot|non-summing|evidence graph|discrepancy sheet/i);
    const metadata = (result.result?._meta ?? result.error?.data._meta) as { upgrade: unknown; limits: unknown };
    return { upgrade: metadata.upgrade, limits: metadata.limits };
  };
  const meta = await call("initialize");
  expect(meta).toMatchObject({ upgrade: {
    pro: { checkoutUrl: PRO, priceUsdMonthly: 19 }, enterprise: { checkoutUrl: ENTERPRISE, priceUsdMonthly: 79 },
    wiseB2b: { invoiceUrl: WISE_B2B_INVOICE_URL },
    limits: { workspace: { free: { maxUsers: 3 }, pro: { maxUsers: 50 }, enterprise: { maxUsers: "unlimited" } } },
  } });
  const card = await callWorker(new Request("https://clearapprove.preps.in/.well-known/mcp/server-card.json"));
  expect((await card.json<{ _meta: unknown }>())._meta).toEqual(meta);
  expect(JSON.stringify(meta)).not.toContain("polar.sh");
  expect(meta).toMatchObject({ upgrade: {
    pro: { startUrl: PRO }, enterprise: { startUrl: ENTERPRISE },
    wiseB2b: { invoiceUrl: "https://clearapprove.pistacks.com/?upgrade=wise" },
  } });
  for (const method of ["tools/list", "ping", "resources/list", "prompts/list"]) {
    expect(await call(method)).toEqual(meta);
  }
  expect(await call("tools/call", SPEC_POLICY_PROMPT)).toEqual(meta);
  expect(await call("tools/call", "x")).toEqual(meta);
});

describe("Procurement policy validation", () => {
  // UK Contracts Finder, Gilbert Ward Academy PCSA, published 1 March 2024.
  const award = {
    itemId: "ocds-b5fd17-305c650b-7826-462e-90b4-e79f569f68bb",
    itemName: " Gilbert Ward Academy - Temp Works (PCSA) (con_24450) ",
    amount: 100818.37, currency: "GBP", department: "Department For Education",
    vendorTier: " New ", counterparty: "Module-AR Limited", purchaseOrder: "PO-12",
  };
  function request(prompt: string, item?: typeof award, type = "application/json") {
    return callWorker(new Request("https://example.test/mcp", {
      method: "POST", headers: { "Content-Type": type },
      body: JSON.stringify({
        id: "probe-182", jsonrpc: "2.0", method: "tools/call",
        params: { name: item ? "evaluate_approval_routing" : "compile_approval_rule", arguments: { prompt, item } },
      }),
    }));
  }

  it.each([
    "If Amuont > 500, auto-approve",
    "If Amount > 500 and Departmnt is IT, auto-approve",
    "If Amount > 12,50, block",
    "If Amount > 100, require CFO; if Ammount < 50, auto-approve",
    "If Amount >= 1000, auto-approve; if Amount >= 1000, block",
    "If Amount > 1000, auto-approve; if Amount > £10,000, block",
    "If Amount > 500, require CFO then auto-approve",
    "If Amount > 500, requre CFO",
    "If Amount > 500, require CFO then skip approval",
    "If Amount > 500, require CFO then automatically approve",
    "If Currency is EUR and Amount > $100, block; otherwise auto-approve",
    "If Amount > £1,000 and Amount < €2,000, auto-approve",
  ])("rejects incomplete or unreachable rules in both tools — %s", async prompt => {
    for (const item of [undefined, award]) {
      expect(await (await request(prompt, item)).json()).toMatchObject({
        error: { code: -32602, data: {
          repairHint: { recommendedAction: expect.any(String) }, _meta: { upgrade: expect.any(Object) },
        } },
      });
    }
  });

  it.each([
    ["GBP", "Director"], ["EUR", "Treasury"], ["USD", "Finance"],
  ])("respects grouped currency boundaries for %s", async (currency, role) => {
    const prompt = "If Amount > £100,818.37, block; if Amount >= £100,818.37, then require Director; " +
      "if Amount >= € 100,818.37, require Treasury; if Amount >= $100,818.37, require Finance";
    const response = await request(prompt, { ...award, currency });
    expect(await response.json()).toMatchObject({ result: { structuredContent: {
      itemName: award.itemName.trim(), outcome: { stages: [{ approvers: [role] }] },
    } } });
  });

  it("rejects non-JSON media before routing", async () => {
    const response = await request(SPEC_POLICY_PROMPT, award, "text/csv");
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: -32600, data: {
      repairHint: { rule: "MCP_CONTENT_TYPE" }, _meta: { upgrade: expect.any(Object) },
    } } });
  });
});

it.each([
  ...["initialize", "tools/list", "resources/list", "prompts/list", "ping"].map(method =>
    [method, "codex-mcp-client", "Codex/2", "codex-mcp-client"]),
  ["initialize", "Claude Desktop", "cursor/1", "claude-desktop"],
  ["tools/list", "private@example.org", "Codex/2", "codex"],
  ["tools/list", "private@example.org", "private@example.org", "unknown"],
  ["tools/call", "", "Cursor/1.2 private@example.org", "cursor"],
])("attributes %s using only known client labels (%s)", async (method, name, ua, client) => {
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
  try {
    const params = { clientInfo: { name }, name: "evaluate_approval_routing", arguments: {
      prompt: SPEC_POLICY_PROMPT, item: { itemId: "1001", itemName: "Paper", amount: 12, department: "IT", vendorTier: "New" },
    } };
    const response = await callWorker(new Request("https://clearapprove.pistacks.com/mcp", {
      method: "POST", headers: { "x-ops-telemetry-test": "1", "Content-Type": "application/json",
        "User-Agent": ua, Referer: "https://example.org/private" },
      body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 2 }),
    }));
    const toolName = method === "tools/call" ? params.name : method;
    const payload = await response.json();
    expect(JSON.stringify(payload)).not.toMatch(/workbench|deterministic|co-pilot|non-summing|evidence graph|discrepancy sheet/i);
    expect(payload).toMatchObject({ result: {
      _meta: { toolName, client, upgrade: {
        pro: { price: "$19/mo", checkoutUrl: PRO },
        enterprise: { price: "$79/mo", checkoutUrl: ENTERPRISE },
        wiseB2b: { invoiceUrl: WISE_B2B_INVOICE_URL },
      } },
      ...(method === "resources/list" && { resources: [] }),
      ...(method === "prompts/list" && { prompts: [] }),
    } });
    expect(spy).toHaveBeenCalledTimes(1);
    const init = spy.mock.calls[0][1];
    expect(JSON.parse(String(init?.body))).toMatchObject({
      stage: "mcp_call", toolName, client, clientInfo: { name: client },
    });
    expect(JSON.stringify(init)).not.toMatch(/private|Paper|Finance Lead|1\.2/);
  } finally {
    spy.mockRestore();
  }
});

it.each([["iframe", "/item-view"], ["document", "/"]])("counts activated same-origin result pricing in a %s from %s", async (dest, source) => {
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
  try {
    for (const site of ["none", "same-origin"]) {
      await callWorker(new Request("https://clearapprove.pistacks.com/monday-pricing", {
        headers: { ...navigation, "Sec-Fetch-Dest": dest, "Sec-Fetch-Site": site, Referer: "https://clearapprove.pistacks.com" + source },
      }));
    }
    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(spy.mock.calls[0][1]?.body))).toMatchObject({
      stage: "upgrade_click", route: "/monday-pricing", context: "post-approval-result", ipHash: expect.stringMatching(/^[a-f0-9]{16}$/),
    });
  } finally {
    spy.mockRestore();
  }
});

it("returns canonical Pro ($19/mo) and Enterprise ($79/mo) recovery links and upgrade metadata on 402 PLAN_SEAT_LIMIT_REACHED", async () => {
  const accountId = "9900402";
  const boardId = "8800402";
  const baseHeaders = {
    "Content-Type": "application/json",
    "X-Monday-Account-Id": accountId,
    "X-Monday-Board-Id": boardId,
  };
  await callWorker(new Request("https://clearapprove.pistacks.com/api/v1/subscription", {
    method: "POST",
    headers: { ...baseHeaders, "X-Monday-User-Id": "seat-1" },
    body: JSON.stringify({ planId: "free" }),
  }));
  for (const i of [1, 2, 3]) {
    const res = await callWorker(new Request("https://clearapprove.pistacks.com/api/v1/items", {
      method: "POST",
      headers: { ...baseHeaders, "X-Monday-User-Id": `seat-${i}` },
      body: JSON.stringify({
        itemId: `seat-item-${i}`,
        itemName: `Seat Item ${i}`,
        amountCents: 10000,
        budgetCents: 20000,
      }),
    }));
    expect(res.status).toBe(201);
  }
  const blocked = await callWorker(new Request("https://clearapprove.pistacks.com/api/v1/items", {
    method: "POST",
    headers: { ...baseHeaders, "X-Monday-User-Id": "seat-4" },
    body: JSON.stringify({
      itemId: "seat-item-4",
      itemName: "Seat Item 4",
      amountCents: 10000,
      budgetCents: 20000,
    }),
  }));
  expect(blocked.status).toBe(402);
  const body = (await blocked.json()) as {
    code: string;
    error: string;
    upgrade?: {
      pro: { checkoutUrl: string; price: string };
      enterprise: { checkoutUrl: string; price: string };
      wiseB2b: { invoiceUrl: string };
      pricingUrl: string;
    };
  };
  checkRecovery(body);
  expect(body.code).toBe("PLAN_SEAT_LIMIT_REACHED");
  expect(body.error).toContain("Pro ($19/mo");
  expect(body.error).toContain("Enterprise ($79/mo");
  expect(body.error).toContain(PRO);
  expect(body.error).toContain(ENTERPRISE);
  expect(body.error).toContain(WISE_B2B_INVOICE_URL);
  expect(body.error).not.toContain("$39/mo");
  expect(body.error).not.toContain("Team ($19/mo)");
  expect(body.upgrade?.pro.checkoutUrl).toBe(PRO);
  expect(body.upgrade?.pro.price).toBe("$19/mo");
  expect(body.upgrade?.enterprise.checkoutUrl).toBe(ENTERPRISE);
  expect(body.upgrade?.enterprise.price).toBe("$79/mo");
  expect(body.upgrade?.wiseB2b.invoiceUrl).toBe(WISE_B2B_INVOICE_URL);
  expect(body.upgrade?.pricingUrl).toBe("https://clearapprove.pistacks.com/pricing");
});

function checkRecovery(body: unknown) {
  expect(body).toMatchObject({ upgrade: {
    pro: { checkoutUrl: PRO, price: "$19/mo" },
    enterprise: { checkoutUrl: ENTERPRISE, price: "$79/mo" },
    wiseB2b: { invoiceUrl: WISE_B2B_INVOICE_URL },
    recovery: { guidance: expect.stringContaining("receipt"), contactUrl: expect.stringMatching(/^mailto:/) },
  } });
  expect(JSON.stringify(body)).not.toMatch(/workbench|deterministic|non-summing|Socrata|strictly unbundled|evidence graph|discrepancy sheet|co-pilot|Workers AI|buy\.polar\.sh/i);
}

it("includes recovery on a 429 without forwarding the upstream response", async () => {
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("private", { status: 429 }));
  try {
    const response = await callWorker(new Request("https://clearapprove.pistacks.com/api/price-feedback", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "buyer@example.org", targetPrice: "$19" }),
    }), { ...env, OPS_EVAL_INGEST_TOKEN: "fixture" });
    expect(response.status).toBe(429);
    checkRecovery(await response.json());
  } finally {
    spy.mockRestore();
  }
});

it("issues a fresh UUIDv4 for every checkout alias and ignores supplied references", async () => {
  const refs = new Set<string>();
  for (const plan of ["pro", "polar", "19", "enterprise", "79"]) {
    const target = ["enterprise", "79"].includes(plan) ? env.POLAR_CHECKOUT_ENTERPRISE_URL : env.POLAR_CHECKOUT_PRO_URL;
    for (const prefix of ["", "/api"]) for (const suffix of ["", "/"]) {
      const url = `https://clearapprove.pistacks.com${prefix}/checkout/${plan}${suffix}?reference_id=provided`;
      for (let i = 0; i < 2; i++) {
        const response = await callWorker(new Request(url, { headers: { "X-Pistack-Synthetic": "1" } }));
        expect(response.status).toBe(307);
        const loc = new URL(response.headers.get("location")!);
        expect(loc.origin + loc.pathname).toBe(target);
        const ref = loc.searchParams.get("reference_id")!;
        expect(ref).toMatch(/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/);
        refs.add(ref);
      }
    }
  }
  expect(refs.size).toBe(40);
});
