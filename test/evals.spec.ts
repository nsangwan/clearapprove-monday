import { signMondayJwtHs256 } from "../src/monday/jwt";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, expect, it, vi } from "vitest";
import worker from "../src/index";
import { capture } from "../src/evals";

const origin = "https://clearapprove.pistacks.com";
const endpoint = origin + "/api/price-feedback";
const bindings = { ...env, OPS_EVAL_INGEST_TOKEN: "fixture" };
const feedback = { email: "buyer@example.org", targetPrice: "$12", note: "Monthly" };
const headers = { "Content-Type": "application/json" };
afterEach(() => { vi.restoreAllMocks(); });

it.each(["GET", "HEAD", "OPTIONS", "PATCH", "DELETE"])("rejects feedback %s", async method => {
  const response = await worker.fetch(new Request(endpoint, { method }), bindings, createExecutionContext());
  expect(response.status).toBe(405);
  expect(response.headers.get("Allow")).toBe("POST");
});

it.each(["", "{", "null", "{}", '{"targetPrice":"12"}', '{"email":"a@b.com"}',
  JSON.stringify({ ...feedback, targetPrice: "  " }), JSON.stringify({ ...feedback, email: "x" }),
  JSON.stringify({ ...feedback, app: "other" }), JSON.stringify({ ...feedback, note: 12 }),
])("rejects malformed feedback %s", async body => {
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
  const res = await worker.fetch(new Request(endpoint, { method: "POST", headers, body }), bindings, createExecutionContext());
  expect(res.status).toBe(400);
  expect(spy).not.toHaveBeenCalled();
});

it("caps streamed feedback at 8192 bytes even without Content-Length", async () => {
  const body = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(8192)); c.enqueue(new Uint8Array(1)); c.close(); } });
  const request: Parameters<typeof worker.fetch>[0] = new Request(endpoint, { method: "POST", headers, body });
  expect((await worker.fetch(request, bindings, createExecutionContext())).status).toBe(413);
});

it("only posts allowlisted feedback and never forwards credentials or upstream content", async () => {
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("private"));
  const request = (): Parameters<typeof worker.fetch>[0] => new Request(endpoint, {
    method: "POST", headers: { ...headers, Authorization: "Bearer client", Cookie: "user=x" },
    body: JSON.stringify(feedback),
  });
  expect((await worker.fetch(request(), { ...env, OPS_EVAL_INGEST_TOKEN: undefined }, createExecutionContext())).status).toBe(503);
  const ctx = createExecutionContext();
  const res = await worker.fetch(request(), bindings, ctx);
  await waitOnExecutionContext(ctx);
  expect(res.status).toBe(202);
  expect(await res.json()).toEqual({ ok: true });
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy).toHaveBeenCalledWith("https://ops.pistacks.com/v1/evals/price-feedback", {
    method: "POST", redirect: "manual", headers: { ...headers, Authorization: "Bearer fixture" },
    body: JSON.stringify({ app: "clearapprove-monday", ...feedback }),
  });
});

const item = { itemId: "private-id", itemName: "Private board", department: "buyer@example.org", amount: 275, vendorTier: "New" };
const prompt = "If Amount > 10000 or Vendor Tier is New, require Finance Lead then VP Legal";
async function compile(sampleItems?: typeof item[]) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(origin + "/mcp", {
    method: "POST", headers: { ...headers, Authorization: "Bearer monday-fixture" },
    body: JSON.stringify({ id: 3, jsonrpc: "2.0", method: "tools/call",
      params: { name: "compile_approval_rule", arguments: { prompt, sampleItems } } }),
  }), bindings, ctx);
  expect(await response.json()).toHaveProperty("result");
  await waitOnExecutionContext(ctx);
}

it("captures only aggregate MCP results, excluding the default proof board and seeded rows", async () => {
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
  await compile();
  await compile([{ ...item, itemId: "1001" }]);
  expect(spy).not.toHaveBeenCalled();
  await compile([item]);
  expect(spy).toHaveBeenCalledTimes(1);
  const [url, init] = spy.mock.calls[0];
  expect(url).toBe("https://ops.pistacks.com/v1/evals/real-runs");
  expect(init?.headers).toEqual({ ...headers, Authorization: "Bearer fixture" });
  const body = String(init?.body);
  expect(new TextEncoder().encode(body).length).toBeLessThan(65536);
  expect(JSON.parse(body)).toEqual({
    app: "clearapprove-monday", runId: expect.stringMatching(/^[a-f0-9-]{36}$/), route: "/mcp",
    inputPayload: { action: "compile_approval_rule", itemCount: 1 },
    outputPayload: { changedCount: expect.any(Number) },
  });
});

it("skips QA, internal, background, preview, bot and missing token traffic", async () => {
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
  const ctx = createExecutionContext();
  const run = { action: "decide", items: [item] } as const;
  for (const query of ["qa", "internal", "preview", "sample"]) {
    capture(ctx, new Request(origin + "/?" + query + "=1"), "fixture", run);
  }
  for (const [key, value] of [["X-PiStack-Internal", "1"], ["X-ClearApprove-Background", "1"],
    ["User-Agent", "Googlebot"], ["Sec-Purpose", "prefetch"], ["X-Preview", "1"], ["Referer", origin + "/?qa=1"]]) {
    capture(ctx, new Request(origin, { headers: { [key]: value } }), "fixture", run);
  }
  capture(ctx, new Request("https://preview.workers.dev"), "fixture", run);
  capture(ctx, new Request(origin), undefined, run);
  await waitOnExecutionContext(ctx);
  expect(spy).not.toHaveBeenCalled();
});

it("defers delivery with waitUntil and isolates delivery failures", async () => {
  const ctx = createExecutionContext();
  const wait = vi.spyOn(ctx, "waitUntil");
  const spy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  expect(capture(ctx, new Request(origin + "/api/v1/items/private-id/decide"), "fixture",
    { action: "decide", items: [item], stages: 2 })).toBeUndefined();
  expect(wait).toHaveBeenCalledOnce();
  await waitOnExecutionContext(ctx);
  expect(String(spy.mock.calls[0][1]?.body)).not.toContain("private-id");
});

it("summarizes a signed board operation without sending user fields or JWTs", async () => {
  const secret = "fixture-signing-key-for-local-tests";
  const jwt = await signMondayJwtHs256({
    exp: Math.floor(Date.now() / 1000) + 600,
    dat: { account_id: "private-account", board_id: "private-board", user_id: "private-user" },
  }, secret);
  const ctx = createExecutionContext();
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
  const res = await worker.fetch(new Request(origin + "/api/v1/compile-rule", {
    method: "POST", headers: { ...headers, Authorization: "Bearer " + jwt },
    body: JSON.stringify({ prompt, sampleItems: [item, { ...item, itemId: "1001" }], preferDeterministicOnly: true }),
  }), { ...bindings, MONDAY_SIGNING_SECRET: secret }, ctx);
  await waitOnExecutionContext(ctx);
  expect(res.status).toBe(200);
  expect(spy).toHaveBeenCalledOnce();
  expect(JSON.parse(String(spy.mock.calls[0][1]?.body))).toEqual({
    app: "clearapprove-monday", runId: expect.any(String), route: "/api/v1/compile-rule",
    inputPayload: { action: "compile", itemCount: 1 },
    outputPayload: { passed: true, changedCount: expect.any(Number) },
  });
});

it.each(["/", "/board-view", "/item-view", "/pricing", "/monday-pricing", "/demo-video",
  "/?upgrade=wise", "/checkout/pro", "/checkout/enterprise"])("renders collapsed feedback on %s", async path => {
  const res = await worker.fetch(new Request(origin + path), {
    ...env, POLAR_CHECKOUT_PRO_URL: "", POLAR_CHECKOUT_ENTERPRISE_URL: "", POLAR_CHECKOUT_URL: "",
  } as unknown as Env, createExecutionContext());
  const html = await res.text();
  expect(html).toContain(`<details class="price-feedback">
  <summary>Need a lower price? Tell us what's fair.</summary>`);
  expect(html).toContain("30 days");
  expect(html).toContain('/app.js?v=');
});
