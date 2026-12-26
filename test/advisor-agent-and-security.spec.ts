import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import type { WorkspaceSummaryState } from "../src/shared/workspace-types";

describe("Pillar 2 — ApprovalAdvisorAgent Auth, Isolation, CAS & Authenticated Exports", () => {
  it("blocks /agents/* for disallowed DO bindings, invalid IDs, missing session cookies, and bad origins", async () => {
    const ctx = createExecutionContext();

    // Attempt to reach ApprovalBoardDO or PolarPurchase via /agents/*
    const r1 = await worker.fetch(
      new Request("https://clearapprove.pistacks.com/agents/approval-board-do/acct1"),
      env,
      ctx
    );
    expect(r1.status).toBe(400);

    const r2 = await worker.fetch(
      new Request("https://clearapprove.pistacks.com/agents/polar-purchase/acct1"),
      env,
      ctx
    );
    expect(r2.status).toBe(400);

    // Valid workspace ID format without session cookie -> 401
    const prodEnv: Env = { ...env, MONDAY_SIGNING_SECRET: "unit-test-signing-secret-32bytes!!" };
    const wsId = `ws-${crypto.randomUUID()}`;
    const r3 = await worker.fetch(
      new Request(`https://clearapprove.pistacks.com/agents/approval-advisor/${wsId}`),
      prodEnv,
      ctx
    );
    expect(r3.status).toBe(401);

    // Cross-origin attempt -> 403
    const r4 = await worker.fetch(
      new Request(`https://clearapprove.pistacks.com/agents/approval-advisor/${wsId}`, {
        headers: { Origin: "https://evil.example.com" },
      }),
      prodEnv,
      ctx
    );
    expect(r4.status).toBe(403);

    await waitOnExecutionContext(ctx);
  });

  it("issues signed HttpOnly workspace session, enforces CAS revisions, supports clearChat, exports, and revocation", async () => {
    const ctx = createExecutionContext();

    // 1. Issue server-controlled session (with signing secret configured on prod host)
    const prodEnv: Env = { ...env, MONDAY_SIGNING_SECRET: "unit-test-signing-secret-32bytes!!" };
    const sessRes = await worker.fetch(
      new Request("https://clearapprove.pistacks.com/api/workspace/session", {
        method: "POST",
      }),
      prodEnv,
      ctx
    );
    expect(sessRes.status).toBe(200);
    const setCookie = sessRes.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain("ca_ws_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    const cookiePair = setCookie.split(";")[0];

    const sessionData = (await sessRes.json()) as { workspaceId: string };
    expect(sessionData.workspaceId).toMatch(/^ws-/);

    // 2. Load sample packet via DO RPC and verify CAS conflict protection
    const stub = env.APPROVAL_ADVISOR.getByName(sessionData.workspaceId) as unknown as {
      getWorkspaceState(): Promise<WorkspaceSummaryState>;
      loadSamplePacket(p: { workspaceId: string; expectedRevision: number }): Promise<WorkspaceSummaryState>;
      clearChat(): Promise<{ cleared: true }>;
    };

    const initial = await stub.getWorkspaceState();
    expect(initial.revision).toBe(1);

    // Stale revision rejected
    let conflictMsg = "";
    try {
      await stub.loadSamplePacket({ workspaceId: sessionData.workspaceId, expectedRevision: 999 });
    } catch (e) {
      conflictMsg = e instanceof Error ? e.message : String(e);
    }
    expect(conflictMsg).toMatch(/REVISION_CONFLICT/);

    // Valid CAS succeeds
    const loaded = await stub.loadSamplePacket({
      workspaceId: sessionData.workspaceId,
      expectedRevision: 1,
    });
    expect(loaded.revision).toBe(2);
    expect(loaded.items.length).toBe(3);
    expect(loaded.auditVerification.valid).toBe(true);

    // clearChat preserves items & audit trail
    const cleared = await stub.clearChat();
    expect(cleared.cleared).toBe(true);
    const afterClear = await stub.getWorkspaceState();
    expect(afterClear.items.length).toBe(3);
    expect(afterClear.auditEventCount).toBeGreaterThan(0);

    // 3. Authenticated exports require valid session cookie
    const unauthExport = await worker.fetch(
      new Request(
        `https://clearapprove.pistacks.com/api/workspace/${sessionData.workspaceId}/export/workbook.xlsx`
      ),
      prodEnv,
      ctx
    );
    expect(unauthExport.status).toBe(401);

    const authXlsx = await worker.fetch(
      new Request(
        `https://clearapprove.pistacks.com/api/workspace/${sessionData.workspaceId}/export/workbook.xlsx`,
        { headers: { Cookie: cookiePair } }
      ),
      prodEnv,
      ctx
    );
    expect(authXlsx.status).toBe(200);
    expect(authXlsx.headers.get("Content-Type")).toContain("spreadsheetml.sheet");
    expect((await authXlsx.arrayBuffer()).byteLength).toBeGreaterThan(1000);

    const authHtml = await worker.fetch(
      new Request(
        `https://clearapprove.pistacks.com/api/workspace/${sessionData.workspaceId}/export/evidence-report.html`,
        { headers: { Cookie: cookiePair } }
      ),
      prodEnv,
      ctx
    );
    expect(authHtml.status).toBe(200);
    expect(authHtml.headers.get("Content-Security-Policy")).toContain("default-src 'none'");

    // 4. Revoke session -> subsequent export immediately returns 401
    const revokeRes = await worker.fetch(
      new Request("https://clearapprove.pistacks.com/api/workspace/session/revoke", {
        method: "POST",
        headers: { Cookie: cookiePair },
      }),
      prodEnv,
      ctx
    );
    expect(revokeRes.status).toBe(200);

    const afterRevokeExport = await worker.fetch(
      new Request(
        `https://clearapprove.pistacks.com/api/workspace/${sessionData.workspaceId}/export/audit.csv`,
        { headers: { Cookie: cookiePair } }
      ),
      prodEnv,
      ctx
    );
    expect(afterRevokeExport.status).toBe(401);

    await waitOnExecutionContext(ctx);
  });

  it("serves /advisor-chat.js with ETag and preserves /api/v1/* JWT enforcement when MONDAY_SIGNING_SECRET is set", async () => {
    const ctx = createExecutionContext();
    const res = await worker.fetch(
      new Request("https://clearapprove.pistacks.com/advisor-chat.js"),
      env,
      ctx
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("ETag")).toBeTruthy();

    const prodEnv: Env = { ...env, MONDAY_SIGNING_SECRET: "strict-prod-secret-32-bytes-long!" };
    const boardRes = await worker.fetch(
      new Request("https://clearapprove.pistacks.com/api/v1/board"),
      prodEnv,
      ctx
    );
    expect(boardRes.status).toBe(401);

    await waitOnExecutionContext(ctx);
  });
});
