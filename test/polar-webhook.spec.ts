import { env } from "cloudflare:workers";
import { createExecutionContext, runInDurableObject } from "cloudflare:test";
import { beforeEach, expect, it, vi } from "vitest";
import worker from "../src/index";
import { applyChange } from "../src/polarWebhook";

const url = "https://clearapprove.pistacks.com/api/webhooks/polar";
const secret = "fixture-signing-key";
const order = { id: "one", product_id: env.POLAR_PRODUCT_PRO_ID,
  customer: { id: "buyer", email: "Test@Example.org" } };
let raw: string;
beforeEach(() => {
  order.id = crypto.randomUUID();
  sub.id = crypto.randomUUID();
  raw = JSON.stringify({ type: "order.paid", data: order });
});

async function send(body = raw, options: {
  id?: string; offset?: number; configured?: string; signed?: string; signature?: string;
} = {}) {
  const id = options.id ?? crypto.randomUUID();
  const time = String(Math.floor(Date.now() / 1000) + (options.offset ?? 0));
  const encode = (value: string) => new TextEncoder().encode(value);
  const key = await crypto.subtle.importKey("raw", encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, encode(`${id}.${time}.${options.signed ?? body}`));
  const signature = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return worker.fetch(new Request(url, { method: "POST", body, headers: {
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
  expect((await send(JSON.stringify({ type: "order.paid", data: { ...order, ...extra } }))).status).toBe(204);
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

const sub = { id: "sub", product_id: env.POLAR_PRODUCT_ENTERPRISE_ID, status: "active" };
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
