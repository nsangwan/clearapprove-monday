import { env, exports } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { trackConversion, trackUpgrade } from "../src/shared/conversion";
import { presets, simulatePurchase } from "../src/shared/presets";

describe("Approval simulations and native plans", () => {
  it("runs three overview presets with mismatch checks taking precedence over fast-track", async () => {
    const html = await (await exports.default.fetch("https://clearapprove.test/")).text();
    expect(html.match(/data-preset=/g)).toHaveLength(3);
    for (const sample of presets) {
      expect(html).toContain(`<button type="button" data-preset="${sample.id}"`);
      expect(html.indexOf(`data-preset="${sample.id}"`)).toBeLessThan(html.indexOf('class="context-bar"'));
    }
    expect(presets.map(p => simulatePurchase(p).title)).toEqual(["CFO → Legal", "Auto-approved", "Blocked for review"]);
    expect(simulatePurchase(presets[2]).detail).toMatch(/Missing purchase order.*\+\$600/);
    expect(simulatePurchase({ ...presets[1], quote: presets[2].quote }).title).toBe("Blocked for review");
  });

  it.each(["/", "/item-view", "/board-view", "/pricing", "/monday-pricing"])(
    "keeps %s native and gates the Pro offer on a result", async path => {
      const html = await (await exports.default.fetch("https://clearapprove.test" + path)).text();
      expect(html).not.toMatch(/(?:polar\.sh|stripe\.com|stripe\.link)/i);
      if (path !== "/") expect(html).not.toContain("data-preset=");
      if (path.endsWith("pricing")) return;
      const panel = html.split('id="approval-result"')[1].split("</section>")[0];
      expect(panel).toContain("hidden");
      expect(panel).toContain("ClearApprove Pro");
      expect(panel).toContain("unlimited monday.com boards");
      expect(panel).toContain("Cloudflare Workers AI");
      expect(panel).toContain("0 monday AI credits");
      expect(panel).toContain("immutable approval certificates for SOC 2");
      expect(panel).toContain('href="/monday-pricing" data-upgrade-cta="post-approval-result"');
    }
  );

  it("sends one beacon per action and stops the delegated upgrade handler", async () => {
    const send = vi.fn((_url: string, _body: Blob) => true);
    const stopPropagation = vi.fn();
    trackConversion("sample_run", "equipment", "/", send);
    trackUpgrade({ stopPropagation }, "/item-view", send);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    const events = await Promise.all(send.mock.calls.map(async ([url, body]) => {
      expect(url).toBe("https://ops.pistacks.com/v1/beacon");
      return JSON.parse(await body.text());
    }));
    expect(events).toEqual([
      expect.objectContaining({ stage: "sample_run", context: "equipment" }),
      { app: "clearapprove-monday", kind: "funnel", route: "/item-view", stage: "upgrade_click", context: "post-approval-result" },
    ]);
  });

  it("falls back once when the browser declines a beacon", () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    try {
      trackUpgrade({ stopPropagation: vi.fn() }, "/", () => false);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith("https://ops.pistacks.com/v1/beacon", expect.objectContaining({
        method: "POST", keepalive: true, body: expect.stringContaining("upgrade_click"),
      }));
    } finally {
      spy.mockRestore();
    }
  });

  it("excludes automatic checks and counts a user-initiated check once", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    try {
      for (const background of ["1", "0"]) {
        const ctx = createExecutionContext();
        const res = await worker.fetch(new Request("https://clearapprove.preps.in/api/v1/verify-attachment", {
          method: "POST",
          headers: { "x-ops-telemetry-test": "1", "X-ClearApprove-Background": background },
          body: JSON.stringify({ documentText: "Total Fee: $1,800.00 USD", columns: { amountCents: 180000 }, preferDeterministicOnly: true }),
        }), env, ctx);
        await waitOnExecutionContext(ctx);
        expect(res.status).toBe(200);
        expect(spy).toHaveBeenCalledTimes(background === "1" ? 0 : 1);
      }
      expect(JSON.parse(String(spy.mock.calls[0][1]?.body))).toMatchObject({ stage: "real_run" });
    } finally {
      spy.mockRestore();
    }
  });
});
