import { env, exports } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import {
  fetchMondayAppSubscription,
  flipMondayStatusColumn,
  postMondayDecisionUpdate,
} from "../src/monday/graphql";
import {
  base64UrlEncodeString,
  signMondayJwtHs256,
  verifyMondayJwtHs256,
} from "../src/monday/jwt";

const TEST_SIGNING_SECRET = "monday-signing-secret-unit-test-only-32chars";

describe("Monday HS256 Web Crypto JWT, GraphQL Two-Way Sync & Marketplace Routes", () => {
  it.each([
    ["/", 200],
    ["/llms.txt", 200],
    ["/app.js", 200],
    ["/api/v1/health", 200],
    ["/unknown-endpoint", 404],
  ] as const)("returns GET headers and no body for HEAD %s", async (path, status) => {
    const url = `https://clearapprove.test${path}`;
    const ctx = createExecutionContext();
    const get = await worker.fetch(new Request(url), env, ctx);
    const head = await worker.fetch(new Request(url, { method: "HEAD" }), env, ctx);
    await waitOnExecutionContext(ctx);

    expect(head.status).toBe(status);
    expect(head.status).toBe(get.status);
    expect([...head.headers]).toEqual([...get.headers]);
    expect(head.body).toBeNull();
    expect(await head.text()).toBe("");
  });

  it("signs and verifies valid monday.com HS256 session JWTs (both Bearer and raw header formats)", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const token = await signMondayJwtHs256(
      {
        iat: nowSec,
        exp: nowSec + 3600,
        dat: {
          account_id: 99123,
          user_id: 4455,
          board_id: 7788,
          item_id: 1001,
          slug: "acme-corp",
          is_admin: true,
        },
      },
      TEST_SIGNING_SECRET
    );

    const verifiedBearer = await verifyMondayJwtHs256(
      `Bearer ${token}`,
      TEST_SIGNING_SECRET,
      { nowEpochSeconds: nowSec }
    );
    expect(verifiedBearer.dat?.account_id).toBe(99123);
    expect(verifiedBearer.dat?.board_id).toBe(7788);

    const verifiedRaw = await verifyMondayJwtHs256(token, TEST_SIGNING_SECRET, {
      nowEpochSeconds: nowSec,
    });
    expect(verifiedRaw.dat?.user_id).toBe(4455);
  });

  it("rejects tampered JWT payloads, wrong signing secrets, alg:none downgrade attacks, and expired tokens", async () => {
    const nowSec = 1_800_000_000;
    const valid = await signMondayJwtHs256(
      { exp: nowSec + 60, dat: { account_id: 1, is_admin: false } },
      TEST_SIGNING_SECRET
    );

    // 1. Wrong secret
    await expect(
      verifyMondayJwtHs256(valid, "wrong-secret", { nowEpochSeconds: nowSec })
    ).rejects.toThrow(/signature verification failed/i);

    // 2. Tampered payload elevating is_admin: true
    const [hdr, , sig] = valid.split(".");
    const forgedPayload = base64UrlEncodeString(
      JSON.stringify({ exp: nowSec + 60, dat: { account_id: 1, is_admin: true } })
    );
    await expect(
      verifyMondayJwtHs256(`${hdr}.${forgedPayload}.${sig}`, TEST_SIGNING_SECRET, {
        nowEpochSeconds: nowSec,
      })
    ).rejects.toThrow(/signature verification failed/i);

    // 3. alg: "none" downgrade attack
    const noneHeader = base64UrlEncodeString(JSON.stringify({ alg: "none", typ: "JWT" }));
    await expect(
      verifyMondayJwtHs256(`${noneHeader}.${forgedPayload}.fakesig`, TEST_SIGNING_SECRET, {
        nowEpochSeconds: nowSec,
      })
    ).rejects.toThrow(/strictly requires HS256/i);

    // 4. Expired token beyond 30s skew
    await expect(
      verifyMondayJwtHs256(valid, TEST_SIGNING_SECRET, {
        nowEpochSeconds: nowSec + 120,
      })
    ).rejects.toThrow(/expired/i);
  });

  it("enforces HS256 Authorization JWT on /api/v1/* whenever MONDAY_SIGNING_SECRET is configured on env", async () => {
    const envWithSecret: Env = {
      ...env,
      MONDAY_SIGNING_SECRET: TEST_SIGNING_SECRET,
    };

    // Missing header -> 401
    const ctx1 = createExecutionContext();
    const unauthRes = await worker.fetch(
      new Request("https://clearapprove.test/api/v1/board"),
      envWithSecret,
      ctx1
    );
    await waitOnExecutionContext(ctx1);
    expect(unauthRes.status).toBe(401);

    // Valid HS256 JWT -> 200
    const token = await signMondayJwtHs256(
      {
        exp: Math.floor(Date.now() / 1000) + 600,
        dat: { account_id: "jwt-acct-1", board_id: "jwt-board-1", user_id: "u-9" },
      },
      TEST_SIGNING_SECRET
    );
    const ctx2 = createExecutionContext();
    const authRes = await worker.fetch(
      new Request("https://clearapprove.test/api/v1/board", {
        headers: { Authorization: `Bearer ${token}` },
      }),
      envWithSecret,
      ctx2
    );
    await waitOnExecutionContext(ctx2);
    expect(authRes.status).toBe(200);
    const body = (await authRes.json()) as {
      session: { authMode: string; accountId: string };
    };
    expect(body.session.authMode).toBe("monday_jwt");
    expect(body.session.accountId).toBe("jwt-acct-1");
  });

  it("sends structured GraphQL v2 create_update, change_simple_column_value, and app_subscription calls", async () => {
    const calls: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: parsedBody,
      });

      const queryStr = String(parsedBody.query ?? "");
      if (queryStr.includes("create_update")) {
        return Response.json({ data: { create_update: { id: "upd-777" } } });
      }
      if (queryStr.includes("change_simple_column_value")) {
        return Response.json({
          data: { change_simple_column_value: { id: "1001", name: "SOW" } },
        });
      }
      return Response.json({
        data: {
          app_subscription: [{ plan_id: "enterprise_monthly", is_trial: false, max_units: -1 }],
        },
      });
    };

    const cfg = {
      apiUrl: "https://api.monday.com/v2",
      apiToken: "test-monday-oauth-token-not-real",
      fetchImpl: mockFetch,
    };

    const upd = await postMondayDecisionUpdate(cfg, {
      itemId: "1001",
      itemName: "PenTest SOW",
      stageName: "Stage 1 — Finance",
      actorName: "Jordan Patel",
      actorRole: "Finance Lead",
      decisionLabel: "Approved Stage 1",
      overallStatusLabel: "Stage 2: VP Legal",
      comment: "Budget verified.",
      auditHash: "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
    });
    expect(upd.logEntry.deliveryMode).toBe("synced_live");
    expect(upd.remoteId).toBe("upd-777");

    const col = await flipMondayStatusColumn(cfg, {
      boardId: "9988",
      itemId: "1001",
      columnId: "status",
      statusLabel: "Approved",
    });
    expect(col.logEntry.deliveryMode).toBe("synced_live");

    const sub = await fetchMondayAppSubscription(cfg);
    expect(sub.liveFound).toBe(true);
    expect(sub.planId).toBe("enterprise");

    expect(calls).toHaveLength(3);
    expect(calls[0].headers.get("API-Version")).toBe("2025-04");
  });

  it("handles monday.com webhook challenge handshake and create_item webhook events", async () => {
    const challengeRes = await exports.default.fetch(
      "https://clearapprove.test/api/v1/webhooks/monday",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challenge: "monday_webhook_challenge_token_123" }),
      }
    );
    expect(challengeRes.status).toBe(200);
    expect(await challengeRes.json()).toEqual({
      challenge: "monday_webhook_challenge_token_123",
    });

    const createItemRes = await exports.default.fetch(
      "https://clearapprove.test/api/v1/webhooks/monday",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event: {
            type: "create_item",
            boardId: "webhook-board",
            pulseId: "5501",
            pulseName: "New Vendor MSA via Webhook",
            userId: "u-webhook",
          },
        }),
      }
    );
    expect(createItemRes.status).toBe(200);
    const createdBody = (await createItemRes.json()) as {
      handled: boolean;
      workflow: { itemId: string };
    };
    expect(createdBody.handled).toBe(true);
    expect(createdBody.workflow.itemId).toBe("5501");
  });

  it("serves the configured IndexNow key for GET and HEAD", async () => {
    const key = env.INDEXNOW_KEY;
    expect(key).toMatch(/^[a-f0-9]{32}$/);
    const url = `https://clearapprove.test/${key}.txt`;
    for (const method of ["GET", "HEAD"]) {
      const response = await exports.default.fetch(url, { method });
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
      expect(await response.text()).toBe(method === "GET" ? key : "");
    }
  });

  it("serves all monday.com Marketplace routes (/, /item-view, /board-view, /pricing, /demo-video, /how-to-use, /privacy, /terms, /support, /llms.txt, /sitemap.xml, /robots.txt, manifest) with native billing compliance", async () => {
    const routes = [
      "/",
      "/item-view",
      "/board-view",
      "/pricing",
      "/monday-pricing",
      "/demo-video",
      "/how-to-use",
      "/privacy",
      "/terms",
      "/support",
    ];

    for (const host of ["clearapprove.pistacks.com", "clearapprove.preps.in"]) {
      for (const route of routes) {
        const res = await exports.default.fetch(`https://${host}${route}?review=1`, {
          redirect: "manual",
        });
        expect(res.status).toBe(200);
        expect(res.headers.has("Location")).toBe(false);
        expect(res.headers.get("Content-Security-Policy")).toContain(
          "frame-ancestors 'self' https://*.monday.com https://monday.com"
        );
        const html = await res.text();
        expect(html).toContain("ClearApprove for monday.com");
        const canonical = route === "/monday-pricing" ? "/pricing" : route;
        expect(html).toContain(`rel="canonical" href="https://clearapprove.pistacks.com${canonical}"`);
      }
    }

    const pricingHtml = await (
      await exports.default.fetch("https://clearapprove.test/pricing")
    ).text();
    expect(pricingHtml).toContain("Up to 3 users");
    expect(pricingHtml).toContain("$0/mo");
    expect(pricingHtml).toContain("Up to 15 users");
    expect(pricingHtml).toContain("$19/mo");
    expect(pricingHtml).toContain("Up to 50 users");
    expect(pricingHtml).toContain("$39/mo");
    expect(pricingHtml).toContain("Unlimited users");
    expect(pricingHtml).toContain("$79/mo");
    expect(pricingHtml).toContain("native monday.com Marketplace monetization");
    expect(pricingHtml.toLowerCase()).not.toContain("polar.sh");

    const howToHtml = await (
      await exports.default.fetch("https://clearapprove.test/how-to-use")
    ).text();
    expect(howToHtml).toContain("hello@pistacks.com");

    const demoHtml = await (
      await exports.default.fetch("https://clearapprove.test/demo-video")
    ).text();
    expect(demoHtml).toContain("STEP 1 OF 3");
    expect(demoHtml).toContain("STEP 2 OF 3");
    expect(demoHtml).toContain("STEP 3 OF 3");

    const llmsRes = await exports.default.fetch("https://clearapprove.test/llms.txt");
    expect(llmsRes.status).toBe(200);
    expect(await llmsRes.text()).toContain("13051650");

    const sitemapRes = await exports.default.fetch("https://clearapprove.test/sitemap.xml");
    expect(sitemapRes.status).toBe(200);
    expect(sitemapRes.headers.get("Content-Type")).toContain("application/xml");
    const sitemapXml = await sitemapRes.text();
    const locations = [...sitemapXml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
    expect(locations).toHaveLength(10);
    for (const location of locations) {
      expect(new URL(location).origin).toBe("https://clearapprove.pistacks.com");
    }
    expect(sitemapXml).not.toContain("preps.in");
    expect(sitemapXml).toContain("https://clearapprove.pistacks.com/pricing");
    expect(sitemapXml).toContain("https://clearapprove.pistacks.com/demo-video");

    const robotsRes = await exports.default.fetch("https://clearapprove.test/robots.txt");
    expect(robotsRes.status).toBe(200);
    expect(await robotsRes.text()).toContain("Sitemap: https://clearapprove.pistacks.com/sitemap.xml");

    const manifestRes = await exports.default.fetch(
      "https://clearapprove.test/monday-app-manifest.json"
    );
    expect(manifestRes.status).toBe(200);
    const manifest = (await manifestRes.json()) as {
      oauth: { scopes: string[] };
      monetization: { plans: unknown[] };
    };
    expect(manifest.oauth.scopes).toContain("boards:write");
    expect(manifest.oauth.scopes).toContain("updates:write");
    expect(manifest.monetization.plans).toHaveLength(4);
  });

  it("serves /api/v1/compile-rule, /api/v1/verify-attachment, and /api/v1/audit/export.csv end-to-end over HTTP", async () => {
    const compileRes = await exports.default.fetch(
      "https://clearapprove.test/api/v1/compile-rule",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt:
            "If Amount > 10000 or Vendor Tier is New, require Finance Lead then VP Legal; if under 1000 and Department is Engineering, auto-approve",
          preferDeterministicOnly: true,
        }),
      }
    );
    expect(compileRes.status).toBe(200);
    const compileData = (await compileRes.json()) as {
      validationPassed: boolean;
      proofTable: unknown[];
    };
    expect(compileData.validationPassed).toBe(true);
    expect(compileData.proofTable).toHaveLength(5);

    const verifyRes = await exports.default.fetch(
      "https://clearapprove.test/api/v1/verify-attachment",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attachmentName: "SOW.pdf",
          documentText: "Vendor: Cobalt Ridge Security LLC\nTotal Fee: $18,400.00 USD",
          itemColumns: { budget: 15_000, amount: 15_000, currency: "USD" },
          preferDeterministicOnly: true,
        }),
      }
    );
    expect(verifyRes.status).toBe(200);
    const verifyData = (await verifyRes.json()) as {
      crossCheck: { summaryBanner: string };
    };
    expect(verifyData.crossCheck.summaryBanner).toContain("+$3,400 (+22.7%)");

    const csvRes = await exports.default.fetch(
      "https://clearapprove.test/api/v1/audit/export.csv"
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("Content-Type")).toContain("text/csv");
    expect(csvRes.headers.get("X-ClearApprove-Chain-Valid")).toBe("true");
  });

  it("allows https://ops.pistacks.com in CSP, embeds /beacon.js, and emits funnel & verifier_fail telemetry", async () => {
    const pageRes = await exports.default.fetch("https://clearapprove.pistacks.com/board-view");
    const csp = pageRes.headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("script-src 'self' https://ops.pistacks.com");
    expect(csp).toContain("connect-src 'self' https://ops.pistacks.com");
    const pageHtml = await pageRes.text();
    expect(pageHtml).toContain('src="https://ops.pistacks.com/beacon.js" data-app="clearapprove-monday"');

    const bundleRes = await exports.default.fetch("https://clearapprove.test/app.js");
    expect(await bundleRes.text()).toContain("data-ops-report");

    const captured: any[] = [];
    const sentryEnvelopes: string[] = [];
    const origFetch = globalThis.fetch;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === "https://ops.pistacks.com/v1/ingest") {
        captured.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (urlStr.includes("o4511750465650688.ingest.de.sentry.io/api/4512593907089488/envelope/")) {
        sentryEnvelopes.push(String(init?.body ?? ""));
        return new Response(JSON.stringify({ id: "00000000000000000000000000000000" }), { status: 200 });
      }
      return origFetch(input as any, init);
    });

    try {
      const ctx = createExecutionContext();
      const res = await worker.fetch(
        new Request("https://clearapprove.pistacks.com/api/v1/verify-attachment", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-ops-telemetry-test": "1",
          },
          body: JSON.stringify({
            attachmentName: "OverBudget-SOW.pdf",
            documentText: "Vendor: Cobalt Ridge Security LLC\nTotal Fee: $18,400.00 USD",
            itemColumns: { budget: 15_000, amount: 15_000, currency: "USD" },
            preferDeterministicOnly: true,
          }),
        }),
        env,
        ctx
      );
      expect(res.status).toBe(200);
      await waitOnExecutionContext(ctx);

      expect(captured).toContainEqual(
        expect.objectContaining({
          app: "clearapprove-monday",
          kind: "funnel",
          stage: "real_run",
          route: "/api/v1/verify-attachment",
        })
      );
      expect(captured).toContainEqual(
        expect.objectContaining({
          app: "clearapprove-monday",
          kind: "friction",
          route: "/api/v1/verify-attachment",
          category: "verifier_fail",
          rule: "BUDGET_EXCEEDED",
        })
      );
      expect(sentryEnvelopes).toHaveLength(1);
      const sentryPayload = JSON.parse(sentryEnvelopes[0].split("\n")[2]);
      expect(sentryPayload.level).toBe("warning");
      expect(sentryPayload.tags).toMatchObject({
        app: "clearapprove-monday",
        rule: "BUDGET_EXCEEDED",
      });
    } finally {
      spy.mockRestore();
    }
  });
});

it("rejects GraphQL redirects and cancels their response bodies", async () => {
  const { fetchMondayAppSubscription } = await import("../src/monday/graphql");
  const cancel = vi.fn();
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(new ReadableStream({ cancel }), {
    status: 307, headers: { Location: "https://other.example" },
  }));
  expect(await fetchMondayAppSubscription({ apiToken: "fixture", fetchImpl })).toEqual({ liveFound: false });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(fetchImpl.mock.calls[0][1]?.redirect).toBe("manual");
  expect(cancel).toHaveBeenCalledOnce();
});
