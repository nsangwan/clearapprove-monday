import { sha256Hex } from "../src/audit/hash-chain";
import { env } from "cloudflare:workers";
import { createExecutionContext, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { beforeEach, expect, it, vi } from "vitest";
import { ApprovalBoardDO } from "../src/do/ApprovalBoardDO";
import { signMondayJwtHs256 } from "../src/monday/jwt";
import worker from "../src/index";
import { applyChange } from "../src/polarWebhook";

const url = "https://clearapprove.pistacks.com/api/webhooks/polar";
const secret = "fixture-signing-key";
const custom_field_data = { monday_account_id: "123456" };
const order = { custom_field_data, id: "one", product_id: env.POLAR_PRODUCT_PRO_ID,
  customer: { id: "buyer", email: "Test@Example.org" } };
let raw: string;
beforeEach(() => {
  order.id = crypto.randomUUID();
  sub.id = crypto.randomUUID();
  raw = JSON.stringify({ type: "order.paid", data: order });
});

async function send(body = raw, options: {
  endpoint?: string; id?: string; offset?: number; configured?: string; signingKey?: string; signed?: string; signature?: string;
} = {}) {
  const id = options.id ?? crypto.randomUUID();
  const time = String(Math.floor(Date.now() / 1000) + (options.offset ?? 0));
  const encode = (value: string) => new TextEncoder().encode(value);
  const key = await crypto.subtle.importKey("raw", encode(options.signingKey ?? secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, encode(`${id}.${time}.${options.signed ?? body}`));
  const signature = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return worker.fetch(new Request(options.endpoint ?? url, { method: "POST", body, headers: {
    "webhook-id": id, "webhook-timestamp": time,
    "webhook-signature": options.signature ?? `v2,ignored v1,${signature}`,
  } }), { ...env, POLAR_WEBHOOK_SECRET: options.configured ?? secret }, createExecutionContext());
}

async function event(type: string, data: object, timestamp?: string) {
  expect((await send(JSON.stringify({ type, data, timestamp }))).status).toBe(200);
}

const read = (key: string) => env.POLAR_ENTITLEMENTS.get(key, "json");

it.each(["GET", "HEAD", "OPTIONS", "PUT", "DELETE"])("rejects %s before routing", async method => {
  const res = await worker.fetch(new Request(url, { method }), env, createExecutionContext());
  expect(res.status).toBe(405);
  expect(res.headers.get("Allow")).toBe("POST");
});

it("rejects unsigned requests", async () => {
  const res = await worker.fetch(new Request(url, { method: "POST", body: "{}" }),
    { ...env, POLAR_WEBHOOK_SECRET: secret }, createExecutionContext());
  expect(res.status).toBe(401);
});

it.each([{ configured: "" }, { configured: "wrong" }, { configured: "whsec_!" },
  { offset: -310 }, { offset: 310 }, { signed: "{}" }, { signature: "v1,invalid" }
])("fails closed for %j", async options => {
  expect((await send(raw, options)).status).toBe(401);
  expect(await read(`order:${order.id}`)).toBeNull();
});

it("caps streamed bytes without Content-Length and accepts exactly 256 KiB", async () => {
  const size = 256 * 1024;
  const body = new ReadableStream({
    start(c) {
      c.enqueue(new Uint8Array(size));
      c.enqueue(new Uint8Array(1));
      c.close();
    },
  });
  const res = await worker.fetch(new Request(url, { method: "POST", body }), env, createExecutionContext());
  expect(res.status).toBe(413);
  expect((await send(raw.padEnd(size + 1))).status).toBe(413);
  expect((await send(raw.padEnd(size))).status).toBe(200);
});

it.each([
  { product_id: "foreign", product: { name: "ClearApprove for monday.com — Pro" } },
  { product_id: undefined }, { product: { id: "other" } },
  { checkout_link: { url: env.POLAR_CHECKOUT_ENTERPRISE_URL } },
  { checkout_link_slug: "polar_cl_foreign" },
  { checkout: { product_id: "foreign" } },
])("ignores unscoped and conflicting products %j", async extra => {
  expect((await send(JSON.stringify({ type: "order.paid", data: { ...order, ...extra } }))).status).toBe(200);
  expect(await read(`order:${order.id}`)).toBeNull();
});

it.each(["clé-测试", "whsec_" + btoa(secret)])("accepts literal UTF-8 signing keys (%#)", async key => {
  expect((await send(raw, { configured: key, signingKey: key })).status).toBe(200);
  expect(await read(`order:${order.id}`)).toMatchObject({ state: "active" });
});

it("acknowledges unhandled signed events without granting access", async () => {
  await event("order.created", order);
  expect(await read(`order:${order.id}`)).toBeNull();
});

it("fulfills ordinary purchases with a whsec key and deduplicates concurrent deliveries", async () => {
  const options = { configured: "whsec_" + btoa(secret), id: "same" };
  const results = await Promise.all([send(raw, options), send(raw, options)]);
  expect(results.map(r => r.status)).toEqual([200, 200]);
  const record = await read(`order:${order.id}`);
  expect(record).toMatchObject({ state: "active", tier: "pro", customerId: "buyer", orderId: order.id,
    emailHash: "388c735eec8225c4ad7a507944dd0a975296baea383198aa87177f29af2c6f69" });
  expect(JSON.stringify(record)).not.toContain("@");
  await event("order.refunded", order);
  await event("order.paid", order);
  expect(await read(`order:${order.id}`)).toMatchObject({ state: "revoked" });
});

it("persists a refund even before payment", async () => {
  await event("order.refunded", order);
  await event("order.paid", order);
  expect(await read(`order:${order.id}`)).toMatchObject({ state: "revoked" });
});

const sub = { custom_field_data, id: "sub", product_id: env.POLAR_PRODUCT_ENTERPRISE_ID, status: "active" };
it("keeps scheduled cancellation bounded and ignores late active updates and linked payments", async () => {
  await event("subscription.created", sub);
  await event("subscription.active", sub);
  const end = new Date(Date.now() + 600000).toISOString();
  const scheduled = { ...sub, cancel_at_period_end: true, current_period_end: end };
  await event("subscription.updated", scheduled);
  await event("subscription.canceled", scheduled);
  await event("subscription.active", sub, "2020-01-01T00:00:00Z");
  await event("order.paid", { ...sub, id: "linked", subscription_id: sub.id });
  expect(await read(`subscription:${sub.id}`)).toMatchObject({ tier: "enterprise", state: "active", expiresAt: Date.parse(end) });
  expect(await read("order:linked")).toBeNull();
  await event("subscription.revoked", sub);
  await event("subscription.active", sub);
  expect(await read(`subscription:${sub.id}`)).toMatchObject({ state: "revoked" });
});

it("revokes linked subscriptions on refund", async () => {
  const linked = { ...order, product_id: sub.product_id, subscription_id: sub.id };
  await event("order.paid", linked);
  await event("order.refunded", linked);
  await event("subscription.created", sub);
  expect(await read(`subscription:${sub.id}`)).toMatchObject({ state: "revoked" });
});

it("suspends delinquent subscriptions and handles immediate cancellation", async () => {
  await event("subscription.updated", { ...sub, status: "past_due" });
  expect(await read(`subscription:${sub.id}`)).toMatchObject({ state: "suspended" });
  await event("subscription.canceled", { ...sub, cancel_at_period_end: false });
  expect(await read(`subscription:${sub.id}`)).toMatchObject({ state: "revoked" });
});

it("retries a failed KV mirror write without duplicating a completed delivery", async () => {
  await runInDurableObject(env.POLAR_PURCHASES.getByName("mock"), async (_, ctx) => {
    const memory = new Map<string, string>();
    const kv = { put: vi.fn(async (key: string, value: string) => { memory.set(key, value); })
      .mockRejectedValueOnce(new Error("unavailable")) };
    const change = { key: "order:test", state: "active", productId: "product", tier: "pro",
      expiresAt: null, occurredAt: 1, delivery: "event:test" } as const;
    expect(await applyChange(ctx.storage, kv, change)).toBe(false);
    expect(await applyChange(ctx.storage, kv, change)).toBe(true);
    expect(await applyChange(ctx.storage, kv, change)).toBe(true);
    expect(kv.put).toHaveBeenCalledTimes(2);
    expect(memory.get(change.key)).toBe(JSON.stringify(change));
  });
});

it("serves JSON health", async () => {
  const res = await worker.fetch(new Request("https://example.org/health"), env, createExecutionContext());
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ status: "ok" });
});

it("fails closed on an unbounded cancellation or an expired period", async () => {
  const canceled = { ...sub, cancel_at_period_end: true };
  await event("subscription.updated", canceled);
  expect(await read(`subscription:${sub.id}`)).toMatchObject({ state: "suspended" });
  await event("subscription.updated", { ...canceled, current_period_end: "2020-01-01T00:00:00Z" });
  await event("subscription.active", sub);
  expect(await read(`subscription:${sub.id}`)).toMatchObject({ state: "revoked" });
});

it("allows resuming before the scheduled end and clears the expiry alarm", async () => {
  const key = `subscription:${sub.id}`;
  const end = Date.now() + 600000;
  await event("subscription.updated", { ...sub, cancel_at_period_end: true, ends_at: new Date(end).toISOString() });
  const alarm = () => runInDurableObject(env.POLAR_PURCHASES.getByName(key), (_, ctx) => ctx.storage.getAlarm());
  expect(await alarm()).toBe(end);
  await event("subscription.updated", { ...sub, cancel_at_period_end: false });
  expect(await alarm()).toBeNull();
  expect(await read(key)).toMatchObject({ state: "active", expiresAt: null });
});

it("applies signed purchases to authenticated board limits immediately and falls back on revocation", async () => {
  const account = "682395";
  const field = { monday_account_id: account };
  const board = (id = account) => runInDurableObject(
    env.APPROVAL_BOARD_DO.getByName(`acct:${id}:board:paid`),
    async (_, ctx) => {
      const instance = new ApprovalBoardDO(ctx, { ...env, MONDAY_SIGNING_SECRET: "fixture" });
      const { subscription, tokenLedger } = await instance.getBoardSnapshot(id, "paid");
      return [subscription.source, subscription.planId, subscription.maxUsers, tokenLedger.monthlyLimit];
    }
  );
  expect(await board()).toEqual(["free", "free", 3, 25000]);
  await event("order.paid", { ...order, custom_field_data: field });
  expect(await board()).toEqual(["polar", "pro", 50, 500000]);
  await event("subscription.active", { ...sub, custom_field_data: field });
  expect(await board()).toEqual(["polar", "enterprise", -1, 2000000]);
  await event("subscription.updated", { ...sub, custom_field_data: { monday_account_id: "999" } });
  expect(await board("999")).toEqual(["free", "free", 3, 25000]);
  await event("subscription.revoked", { ...sub, custom_field_data: undefined });
  expect(await board()).toEqual(["polar", "pro", 50, 500000]);
  await event("order.refunded", { ...order, custom_field_data: undefined });
  expect(await board()).toEqual(["free", "free", 3, 25000]);
});

it("acknowledges unbound purchases and accepts a linked order without overriding subscription state", async () => {
  const data = { ...sub, custom_field_data: undefined };
  expect((await send(JSON.stringify({ type: "subscription.active", data }))).status).toBe(200);
  await event("order.paid", { ...order, custom_field_data: { monday_account_id: "111555" }, product_id: sub.product_id, subscription_id: sub.id });
  const account = env.POLAR_PURCHASES.getByName("account:111555");
  expect(await account.accountTier("111555")).toBe("enterprise");
  await event("subscription.updated", { ...data, status: "past_due" });
  expect(await account.accountTier("111555")).toBeUndefined();
});

it("requires a signed account and denies the sandbox upgrade route in production", async () => {
  const request = async (path: string, account_id?: string) => {
    const jwt = await signMondayJwtHs256({ dat: { account_id, user_id: "9" }, exp: Math.floor(Date.now()/1000)+60 }, secret);
    return worker.fetch(new Request("https://example.test/api/v1/" + path, {
      method: path === "board" ? "GET" : "POST",
      headers: { Authorization: "Bearer " + jwt, "X-Monday-Account-Id": "123456" },
    }), { ...env, MONDAY_SIGNING_SECRET: secret }, createExecutionContext());
  };
  expect((await request("board")).status).toBe(401);
  expect((await request("subscription", "123456")).status).toBe(403);
});

it("honors delayed lifecycle events even when a newer linked payment arrived first", async () => {
  const linked = { ...order, product_id: sub.product_id, subscription_id: sub.id };
  await event("order.paid", linked, "2026-01-03T00:00:00Z");
  const end = Date.now() + 600000;
  await event("subscription.updated", {
    ...sub, cancel_at_period_end: true, ends_at: new Date(end).toISOString(),
  }, "2026-01-01T00:00:00Z");
  expect(await read(`subscription:${sub.id}`)).toMatchObject({ expiresAt: end });
  await event("subscription.updated", { ...sub, status: "past_due" }, "2026-01-02T00:00:00Z");
  await event("order.paid", linked, "2026-01-04T00:00:00Z");
  expect(await read(`subscription:${sub.id}`)).toMatchObject({ state: "suspended" });
});

it("ignores foreign and stale native plans when resolving a production subscription", async () => {
  await runInDurableObject(env.APPROVAL_BOARD_DO.getByName("native-check"), async (_, ctx) => {
    const board = new ApprovalBoardDO(ctx, { ...env, MONDAY_SIGNING_SECRET: "fixture", MONDAY_API_TOKEN: "fixture" });
    const account = "618432";
    await board.setSubscriptionPlan(account, "enterprise", "monday_graphql");
    const response = (id: string, paid: boolean) => Response.json({ data: {
      me: { account: { id } }, app_subscription: paid ? [{ plan_id: "enterprise_monthly" }] : [],
    } });
    const spy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(response("123", true))
      .mockResolvedValueOnce(response(account, true))
      .mockResolvedValueOnce(response(account, false));
    try {
      expect((await board.getSubscriptionState(account)).planId).toBe("free");
      expect((await board.getSubscriptionState(account)).planId).toBe("enterprise");
      expect((await board.getSubscriptionState(account)).planId).toBe("free");
    } finally {
      spy.mockRestore();
    }
  });
});

it.each(["subscription_create", undefined])("reports each initial checkout once despite Ops outages (reason %s)", async billing_reason => {
  const paid = { ...order, paid: true, status: "paid", total_amount: 1900, billing_reason, checkout_id: "checkout-1" };
  const payment = env.POLAR_PURCHASES.getByName(`payment:${paid.id}`);
  await event("order.paid", { ...paid, total_amount: 0 });
  await event("order.paid", { ...paid, billing_reason: "subscription_cycle" });
  await event("order.paid", { ...paid, billing_reason: undefined, checkout_id: null,
    subscription: { checkout_id: "old-checkout" } });
  expect(await runDurableObjectAlarm(payment)).toBe(false);
  const spy = vi.spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(new Error("offline"))
    .mockImplementation(async () => new Response(null, { status: 503 }));
  try {
    await Promise.all([event("order.paid", paid), event("order.paid", paid)]);
    expect(spy).not.toHaveBeenCalled();
    for (let attempt = 0; attempt < 8; attempt++) {
      expect(await runDurableObjectAlarm(payment)).toBe(true);
    }
    expect(await read(`order:${paid.id}`)).toMatchObject({ state: "active" });
    spy.mockResolvedValueOnce(new Response(null, { status: 202 }));
    expect(await runDurableObjectAlarm(payment)).toBe(true);
    await event("order.paid", paid);
    expect(await runDurableObjectAlarm(payment)).toBe(false);
    expect(spy).toHaveBeenCalledTimes(9);
    const expectedKey = await sha256Hex(`clearapprove-monday:checkout_paid:${payment.id.toString()}`);
    for (const [target, init] of spy.mock.calls) {
      expect(target).toBe("https://ops.pistacks.com/v1/event");
      expect(init?.redirect).toBe("manual");
      expect(new Headers(init?.headers).has("User-Agent")).toBe(false);
      expect(new Headers(init?.headers).get("Idempotency-Key")).toBe(expectedKey);
      expect(JSON.parse(String(init?.body))).toEqual({
        app: "clearapprove-monday", kind: "funnel", stage: "checkout_paid",
        route: "/api/webhooks/polar", context: "pro", isBot: false,
        paid: true, order_id: await sha256Hex(paid.id), totalAmountCents: 1900,
      });
    }
  } finally {
    spy.mockRestore();
  }
});

it("does not queue payment telemetry from a preview hostname", async () => {
  const data = { ...order, paid: true, status: "paid", total_amount: 1900, billing_reason: "purchase" };
  const response = await send(JSON.stringify({ type: "order.paid", data }), {
    endpoint: "https://preview.workers.dev/api/webhooks/polar",
  });
  expect(response.status).toBe(200);
  expect(await runDurableObjectAlarm(env.POLAR_PURCHASES.getByName(`payment:${data.id}`))).toBe(false);
});

function checkoutOrder() {
  return { ...order, paid: true, status: "paid", total_amount: 1900, billing_reason: "purchase" };
}

it("rejects non-live and invalid paid evidence before scheduling", async () => {
  const payment = env.POLAR_PURCHASES.getByName(`payment:${order.id}`);
  for (const change of [
    { metadata: { totalAmountCents: 0 } }, { paid: "true" }, { paid: false }, { order_id: "other" }, { total_amount: "1900" },
    { total_amount: -1 }, { total_amount: 0.5 }, { total_amount: Number.MAX_SAFE_INTEGER + 1 },
    { total_amount: undefined }, { subtotal_amount: 1900, discount_amount: 1900 },
    { discount: { basis_points: 10000 } }, { metadata: { isInternal: true } },
    { checkout: { metadata: { environment: "sandbox" } } }, { is_test: true },
    { customer: { metadata: { source: "preview-build" } } }, { livemode: false },
  ]) await event("order.paid", { ...checkoutOrder(), ...change });
  const body = JSON.stringify({ type: "order.paid", data: checkoutOrder() });
  await send(body, { endpoint: url + "?synthetic=1" });
  await send(JSON.stringify({ type: "order.paid", metadata: { synthetic: true }, data: checkoutOrder() }));
  expect(await runDurableObjectAlarm(payment)).toBe(false);
});

it("discards tier-only alarms without reporting", async () => {
  const payment = env.POLAR_PURCHASES.getByName(`payment:${order.id}`);
  await runInDurableObject(payment, async (_, ctx) => {
    await ctx.storage.put("payment", "pro");
    await ctx.storage.setAlarm(Date.now() + 60000);
  });
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
  try {
    expect(await runDurableObjectAlarm(payment)).toBe(true);
    expect(await runDurableObjectAlarm(payment)).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});

it.each(["order.refunded", "subscription.revoked"])("cancels queued retries after %s despite replay", async type => {
  const paid = { ...checkoutOrder(), subscription_id: sub.id, product_id: sub.product_id };
  const payment = env.POLAR_PURCHASES.getByName(`payment:${order.id}`);
  const spy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  try {
    await event("order.paid", paid);
    expect(await runDurableObjectAlarm(payment)).toBe(true);
    await event(type, type === "order.refunded" ? paid : sub);
    await event("order.paid", paid);
    expect(await runDurableObjectAlarm(payment)).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
  }
});

it("rechecks revocation when the subscription arrived before its order", async () => {
  await event("subscription.active", sub);
  await event("order.paid", { ...checkoutOrder(), subscription_id: sub.id, product_id: sub.product_id });
  await event("subscription.revoked", sub);
  const payment = env.POLAR_PURCHASES.getByName(`payment:${order.id}`);
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
  try {
    expect(await runDurableObjectAlarm(payment)).toBe(true);
    expect(await runDurableObjectAlarm(payment)).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});
