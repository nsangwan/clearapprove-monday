import { sha256Hex } from "./audit/hash-chain";
import { isProductionRequest, reportPaidCheckout } from "./opsTelemetry";
import { DurableObject } from "cloudflare:workers";
import { DEFAULT_POLAR_ENTERPRISE_CHECKOUT_URL, DEFAULT_POLAR_PRO_CHECKOUT_URL } from "./polar";

const limit = 256 * 1024;
const encoder = new TextEncoder();
const events = new Set([
  "order.paid", "order.refunded", "subscription.created", "subscription.active",
  "subscription.updated", "subscription.canceled", "subscription.revoked",
]);

async function readBody(request: Request) {
  if (Number(request.headers.get("content-length")) > limit) return null;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const bytes = new Uint8Array(limit);
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return bytes.subarray(0, size);
    if (size + value.length > limit) {
      void reader.cancel().catch(() => {});
      return null;
    }
    bytes.set(value, size);
    size += value.length;
  }
}

function decode(value: string) {
  return Uint8Array.from(atob(value), c => c.charCodeAt(0));
}

async function authenticate(headers: Headers, body: Uint8Array, secret?: string) {
  const id = headers.get("webhook-id");
  const time = headers.get("webhook-timestamp");
  const signatures = headers.get("webhook-signature");
  if (!secret?.trim() || !id || !/^[\w-]{1,256}$/.test(id) || !signatures ||
      !time || !/^\d{10}$/.test(time) || Math.abs(Math.floor(Date.now() / 1000) - Number(time)) > 300) {
    return false;
  }
  const prefix = encoder.encode(`${id}.${time}.`);
  const message = new Uint8Array(prefix.length + body.length);
  message.set(prefix);
  message.set(body, prefix.length);
  const candidates = signatures.split(/\s+/)
    .filter(entry => /^v1,[A-Za-z0-9+/]{43}=$/.test(entry))
    .map(entry => entry.slice(3))
    .filter(value => btoa(atob(value)) === value)
    .map(decode);
  if (!candidates.length) return false;

  // Polar may use the entire configured secret as UTF-8, including the prefix.
  const keys = [encoder.encode(secret)];
  if (secret.startsWith("whsec_")) {
    try {
      const decoded = decode(secret.slice(6));
      if (decoded.length) keys.unshift(decoded);
    } catch {
      // A raw secret need not have a base64 suffix.
    }
  }
  let valid = false;
  for (const bytes of keys) {
    const key = await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const expected = await crypto.subtle.sign("HMAC", key, message);
    for (const signature of candidates) {
      valid = crypto.subtle.timingSafeEqual(expected, signature) || valid;
    }
  }
  return valid;
}

type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {};
}
function identifier(value: unknown) {
  return typeof value === "string" && /^[\w-]{1,128}$/.test(value) ? value : undefined;
}

function productFor(data: Fields, env: Env) {
  const product = fields(data.product);
  const id = identifier(data.product_id ?? product.id);
  const checkout = fields(data.checkout);
  const productIds = [product.id, checkout.product_id, fields(checkout.product).id];
  if (!id || productIds.some(other => other != null && other !== id)) return;
  // These IDs were resolved from the two public checkout links. Never authorize by
  // product name, metadata, or checkout slug alone.
  const products = [
    { tier: "pro", id: env.POLAR_PRODUCT_PRO_ID, url: DEFAULT_POLAR_PRO_CHECKOUT_URL },
    { tier: "enterprise", id: env.POLAR_PRODUCT_ENTERPRISE_ID, url: DEFAULT_POLAR_ENTERPRISE_CHECKOUT_URL },
  ] as const;
  const matches = products.filter(p => p.id === id);
  if (matches.length !== 1) return;
  const plan = matches[0];
  const slug = new URL(plan.url).pathname.slice(1);
  for (const link of [fields(checkout.checkout_link), fields(data.checkout_link)]) {
    if (link.url != null && link.url !== plan.url) return;
    if (link.slug != null && link.slug !== slug) return;
  }
  if (data.checkout_link_slug != null && data.checkout_link_slug !== slug) return;
  return { productId: id, tier: plan.tier };
}

type Entitlement = {
  key: string;
  productId: string;
  tier: "pro" | "enterprise";
  accountId?: string;
  customerId?: string;
  orderId?: string;
  emailHash?: string;
  state: "active" | "suspended" | "revoked";
  expiresAt: number | null;
  occurredAt: number;
  subscriptionEvent?: boolean;
  delivery: string;
};

function lifecycle(type: string, data: Fields): Pick<Entitlement, "state" | "expiresAt"> | undefined {
  const status = data.status;
  if (type === "order.refunded" || type === "subscription.revoked" ||
      status === "revoked" || status === "refunded" || data.ended_at != null) {
    return { state: "revoked", expiresAt: null };
  }
  if (type === "order.paid") return { state: "active", expiresAt: null };
  if (data.cancel_at_period_end != null && typeof data.cancel_at_period_end !== "boolean") return;
  const scheduled = data.cancel_at_period_end === true;
  if (!scheduled && (type === "subscription.canceled" || status === "canceled")) {
    return { state: "revoked", expiresAt: null };
  }
  if (scheduled) {
    const end = data.ends_at ?? data.current_period_end;
    const expiresAt = typeof end === "string" ? Date.parse(end) : NaN;
    if (!Number.isFinite(expiresAt)) return { state: "suspended", expiresAt: null };
    if (expiresAt <= Date.now()) return { state: "revoked", expiresAt };
    if (status === "active" || status === "trialing" || status === "canceled" || status == null) {
      return { state: "active", expiresAt };
    }
  }
  const active = status === "active" || status === "trialing" ||
    (status == null && type === "subscription.active");
  return { state: active ? "active" : "suspended", expiresAt: null };
}

// One writer per order or subscription. KV alone cannot serialize concurrent deliveries.
export class PolarPurchase extends DurableObject<Env> {
  // Account objects index purchase keys only. Check the authoritative purchase
  // on every read, including when a mirror write or index removal failed.
  async indexPurchase(key: string, active: boolean) {
    if (active) await this.ctx.storage.put(key, true);
    else await this.ctx.storage.delete(key);
  }

  async activeTier(accountId: string) {
    const current = await this.ctx.storage.get<Entitlement>("current");
    if (current?.accountId === accountId && current.state === "active" &&
        (current.expiresAt == null || current.expiresAt > Date.now())) return current.tier;
  }

  async accountTier(accountId: string): Promise<Entitlement["tier"] | undefined> {
    const keys = await this.ctx.storage.list<boolean>();
    let tier: Entitlement["tier"] | undefined;
    for (const key of keys.keys()) {
      const active = await this.env.POLAR_PURCHASES.getByName(key).activeTier(accountId);
      if (active === "enterprise") return active;
      if (active) tier = active;
    }
    return tier;
  }

  async apply(change: Entitlement) {
    return this.ctx.blockConcurrencyWhile(() =>
      applyChange(this.ctx.storage, this.env.POLAR_ENTITLEMENTS, change, this.env.POLAR_PURCHASES)
    );
  }

  // Use a separate object per order so reporting retries never replace a
  // subscription expiry alarm. Polar may redeliver with a new webhook ID.
  async queuePayment(tier: Entitlement["tier"]) {
    await this.ctx.storage.transaction(async tx => {
      if (await tx.get("reported") || await tx.getAlarm() !== null) return;
      await tx.put("payment", tier);
      await tx.setAlarm(Date.now() + 5000);
    });
  }

  async alarm() {
    await this.ctx.blockConcurrencyWhile(async () => {
      const tier = await this.ctx.storage.get<Entitlement["tier"]>("payment");
      if (tier) {
        if (!await this.ctx.storage.get("reported")) {
          try {
            // The payment DO is unique per order and stable across retries and deployments.
            const key = await sha256Hex(`clearapprove-monday:checkout_paid:${this.ctx.id.toString()}`);
            await reportPaidCheckout(tier, key);
          } catch {
            const attempts = (await this.ctx.storage.get<number>("attempts")) ?? 0;
            // Keep retrying through extended outages, capped at one attempt per hour.
            await this.ctx.storage.put("attempts", Math.min(attempts + 1, 7));
            await this.ctx.storage.setAlarm(Date.now() + Math.min(30000 * 2 ** attempts, 3600000));
            return;
          }
          await this.ctx.storage.put("reported", true);
        }
        return;
      }
      await flushPurchase(this.ctx.storage, this.env.POLAR_ENTITLEMENTS, this.env.POLAR_PURCHASES);
    });
  }
}

type Mirror = { put(key: string, value: string): Promise<unknown> };

export async function applyChange(
  storage: DurableObjectStorage,
  kv: Mirror,
  change: Entitlement,
  purchases?: Env["POLAR_PURCHASES"]
) {
  const prior = await storage.get<Entitlement>("current");
  const seen = await storage.get<boolean>(change.delivery);
  const terminal = prior?.state === "revoked" ||
    (prior?.expiresAt != null && prior.expiresAt <= Date.now());
  // Linked payments are provisional. The first subscription lifecycle event
  // wins even when it predates the payment or arrives out of order.
  const provisional = prior?.key.startsWith("subscription:") && prior.orderId &&
    !prior.subscriptionEvent && change.subscriptionEvent;
  const stale = prior && change.state !== "revoked" && (
    (!provisional && change.occurredAt < prior.occurredAt) ||
    (change.orderId && prior.key.startsWith("subscription:"))
  );
  if (!seen && !terminal && !stale) {
    const current = {
      ...change,
      accountId: prior?.accountId ?? change.accountId,
      emailHash: change.emailHash ?? prior?.emailHash,
      customerId: change.customerId ?? prior?.customerId,
      orderId: change.orderId ?? prior?.orderId,
    };
    await storage.put({ current, [change.delivery]: true, pending: true });
  }
  // A linked order may carry the field omitted from an earlier subscription
  // event. Bind once without changing the subscription lifecycle.
  if (prior && !prior.accountId && change.accountId && !terminal && stale && !seen) {
    await storage.put({ current: { ...prior, accountId: change.accountId }, pending: true });
  }
  return flushPurchase(storage, kv, purchases);
}

// Expire locally even if the final revoked webhook never arrives. Retry failed KV
// writes independently of Polar, always publishing the latest durable state.
async function flushPurchase(storage: DurableObjectStorage, kv: Mirror, purchases?: Env["POLAR_PURCHASES"]) {
  const current = await storage.get<Entitlement>("current");
  if (!current) return false;
  if (current.state === "active" && current.expiresAt != null && current.expiresAt <= Date.now()) {
    current.state = "revoked";
    await storage.put({ current, pending: true });
  }
  if (await storage.get<boolean>("pending")) {
    await storage.setAlarm(Date.now() + 30000);
    try {
      if (current.accountId && purchases) {
        await purchases.getByName(`account:${current.accountId}`)
          .indexPurchase(current.key, current.state === "active");
      }
      await kv.put(current.key, JSON.stringify(current));
    } catch {
      return false;
    }
    await storage.delete("pending");
  }
  if (current.state === "active" && current.expiresAt != null) {
    await storage.setAlarm(current.expiresAt);
  } else {
    await storage.deleteAlarm();
  }
  return true;
}

const reply = (status: number) => new Response(null, { status });

export async function handlePolarWebhook(request: Request, env: Env) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  try {
    const body = await readBody(request);
    if (!body) return reply(413);
    if (!await authenticate(request.headers, body, env.POLAR_WEBHOOK_SECRET)) return reply(401);
    let event: Fields;
    try {
      event = fields(JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(body)));
    } catch {
      return reply(400);
    }
    const type = event.type;
    if (typeof type !== "string") return reply(400);
    if (!events.has(type)) return reply(200);
    const data = fields(event.data);
    const plan = productFor(data, env);
    if (!plan) return reply(200);
    const id = identifier(data.id);
    const order = type.startsWith("order.");
    const sub = fields(data.subscription);
    const subscriptionId = order ? identifier(data.subscription_id ?? sub.id) : id;
    if (!id || (order && ((data.subscription_id != null && !subscriptionId) ||
        (sub.id != null && sub.id !== subscriptionId)))) return reply(400);
    const key = subscriptionId ? `subscription:${subscriptionId}` : `order:${id}`;
    const state = lifecycle(type, data);
    if (!state) return reply(400);
    const customer = fields(data.customer);
    const email = customer.email ?? data.customer_email;
    const emailHash = typeof email === "string" && email.trim()
      ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(email.trim().toLowerCase()))),
        byte => byte.toString(16).padStart(2, "0")).join("") : undefined;
    const timestamp = event.timestamp ?? data.modified_at ?? data.created_at;
    const occurredAt = typeof timestamp === "string" ? Date.parse(timestamp)
      : Number(request.headers.get("webhook-timestamp")) * 1000;
    if (!Number.isFinite(occurredAt)) return reply(400);
    const field = fields(data.custom_field_data).monday_account_id;
    const accountId = typeof field === "string" && /^[1-9]\d{0,19}$/.test(field.trim())
      ? field.trim() : undefined;
    const ok = await env.POLAR_PURCHASES.getByName(key).apply({
      ...plan, ...state, key, accountId, occurredAt, emailHash, subscriptionEvent: !order,
      delivery: `event:${request.headers.get("webhook-id")}`,
      customerId: identifier(data.customer_id ?? customer.id),
      orderId: order ? id : undefined,
    });
    // The 2026-10 webhook example omits billing_reason. Only the order's
    // own checkout ID links this payment to checkout, not the subscription's.
    const initialCheckout = data.billing_reason == null
      ? !!identifier(data.checkout_id)
      : data.billing_reason === "purchase" || data.billing_reason === "subscription_create";
    if (ok && isProductionRequest(request) && type === "order.paid" && data.paid === true && data.status === "paid" &&
        typeof data.total_amount === "number" && data.total_amount > 0 && initialCheckout) {
      await env.POLAR_PURCHASES.getByName(`payment:${id}`).queuePayment(plan.tier);
    }
    return reply(ok ? 200 : 503);
  } catch {
    // Never forward request data or storage exceptions to application telemetry.
    return reply(503);
  }
}
