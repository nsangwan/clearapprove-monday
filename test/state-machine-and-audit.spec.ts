import { env } from "cloudflare:workers";
import { runDurableObjectAlarm } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  GENESIS_AUDIT_HASH,
  verifyAuditEventChain,
} from "../src/audit/hash-chain";
import { unwrapDoRpc } from "../src/shared/rpc";

describe("ApprovalBoardDO State Machine, Tamper-Evident Audit & Zero Lockout", () => {
  it("progresses a 2-stage sequential workflow from Stage 1 to Stage 2 to Final Approved", async () => {
    const stub = env.APPROVAL_BOARD_DO.getByName("test-seq-progression");

    // Stage 1 on seeded item 1001 requires Finance Lead
    const step1 = await unwrapDoRpc(
      stub.submitStageDecision({
        accountId: "acct-seq",
        boardId: "board-seq",
        itemId: "1001",
        actorId: "usr-fin-1",
        actorName: "Jordan Patel",
        actorRole: "Finance Lead",
        decision: "approve",
        comment: "Approved Stage 1 after budget reallocation memo.",
      })
    );

    expect(step1.workflow.overallStatus).toBe("in_review");
    expect(step1.workflow.stages[0].status).toBe("approved");
    expect(step1.workflow.stages[1].status).toBe("active");
    expect(step1.syncLogs).toHaveLength(2);

    // Stage 2 requires VP Legal
    const step2 = await unwrapDoRpc(
      stub.submitStageDecision({
        accountId: "acct-seq",
        boardId: "board-seq",
        itemId: "1001",
        actorId: "usr-legal-1",
        actorName: "Camille Dupont",
        actorRole: "VP Legal",
        decision: "approve",
        comment: "Approved Stage 2 with 45-day renewal reminder logged.",
      })
    );

    expect(step2.workflow.overallStatus).toBe("approved");
    expect(step2.workflow.mondayStatusLabel).toBe("Approved");
    expect(step2.workflow.stages[1].status).toBe("approved");
  });

  it("blocks out-of-turn voting on pending Stage 2 before Stage 1 completes", async () => {
    const stub = env.APPROVAL_BOARD_DO.getByName("test-out-of-turn");
    await stub.ensureSeeded("acct-oot", "board-oot");

    await expect(
      unwrapDoRpc(
        stub.submitStageDecision({
          accountId: "acct-oot",
          boardId: "board-oot",
          itemId: "1001",
          stageId: "stg-1001-2",
          actorId: "usr-legal-1",
          actorName: "Camille Dupont",
          actorRole: "VP Legal",
          decision: "approve",
          comment: "Trying to jump ahead of Stage 1.",
        })
      )
    ).rejects.toThrow(/cannot accept out-of-turn decisions/i);
  });

  it("blocks unauthorized role voting unless explicit Admin Override is enabled", async () => {
    const stub = env.APPROVAL_BOARD_DO.getByName("test-role-auth");
    await stub.ensureSeeded("acct-role", "board-role");

    await expect(
      unwrapDoRpc(
        stub.submitStageDecision({
          accountId: "acct-role",
          boardId: "board-role",
          itemId: "1001",
          actorId: "usr-mktg",
          actorName: "Liam O'Connor",
          actorRole: "Marketing Ops",
          decision: "approve",
          comment: "Wrong department role.",
        })
      )
    ).rejects.toThrow(/awaits \[Finance Lead\]/i);

    const overridden = await unwrapDoRpc(
      stub.submitStageDecision({
        accountId: "acct-role",
        boardId: "board-role",
        itemId: "1001",
        actorId: "usr-admin-1",
        actorName: "Workspace Admin",
        actorRole: "Workspace Admin",
        decision: "approve",
        comment: "Admin override while Finance Lead is on parental leave.",
        isAdminOverride: true,
      })
    );

    expect(overridden.workflow.stages[0].status).toBe("approved");
  });

  it("requires unanimous votes on parallel_all stages and blocks duplicate voting", async () => {
    const stub = env.APPROVAL_BOARD_DO.getByName("test-parallel-all");
    await stub.ensureSeeded("acct-par", "board-par");

    // Item 1002 requires parallel_all from ["Brand Director", "Marketing Ops"]
    const vote1 = await unwrapDoRpc(
      stub.submitStageDecision({
        accountId: "acct-par",
        boardId: "board-par",
        itemId: "1002",
        actorId: "usr-brand-1",
        actorName: "Sora Takahashi",
        actorRole: "Brand Director",
        decision: "approve",
        comment: "Typography and CMYK bleed approved.",
      })
    );

    expect(vote1.workflow.overallStatus).toBe("in_review");
    expect(vote1.workflow.stages[0].status).toBe("active");
    expect(vote1.workflow.mondayStatusLabel).toContain("1/2 Parallel Sign-Offs");

    // Duplicate vote by Brand Director must be blocked
    await expect(
      unwrapDoRpc(
        stub.submitStageDecision({
          accountId: "acct-par",
          boardId: "board-par",
          itemId: "1002",
          actorId: "usr-brand-1",
          actorName: "Sora Takahashi",
          actorRole: "Brand Director",
          decision: "approve",
          comment: "Voting twice.",
        })
      )
    ).rejects.toThrow(/already recorded a decision/i);

    // Second distinct approver completes quorum
    const vote2 = await unwrapDoRpc(
      stub.submitStageDecision({
        accountId: "acct-par",
        boardId: "board-par",
        itemId: "1002",
        actorId: "usr-mops-1",
        actorName: "Avery Chen",
        actorRole: "Marketing Ops",
        decision: "approve",
        comment: "GDPR QR link verified.",
      })
    );

    expect(vote2.workflow.overallStatus).toBe("approved");
    expect(vote2.workflow.mondayStatusLabel).toBe("Approved");
  });

  it("completes a parallel_any stage immediately on the first eligible approver", async () => {
    const stub = env.APPROVAL_BOARD_DO.getByName("test-parallel-any");
    await unwrapDoRpc(
      stub.createWorkflow({
        accountId: "acct-any",
        boardId: "board-any",
        itemId: "2050",
        itemName: "Urgent Hotfix SSL Certificate Purchase",
        actorId: "usr-1",
        actorName: "DevOps Submitter",
        amountCents: 45_000,
        budgetCents: 50_000,
        stages: [
          {
            name: "Stage 1 — Fast-Response Security or Infra Lead",
            executionMode: "parallel_any",
            approvers: ["Security Lead", "Infra Lead"],
            slaHours: 4,
          },
        ],
      })
    );

    const outcome = await unwrapDoRpc(
      stub.submitStageDecision({
        accountId: "acct-any",
        boardId: "board-any",
        itemId: "2050",
        actorId: "usr-infra",
        actorName: "Infra Lead",
        actorRole: "Infra Lead",
        decision: "approve",
        comment: "Approved immediately by Infra Lead.",
      })
    );

    expect(outcome.workflow.overallStatus).toBe("approved");
    expect(outcome.workflow.stages[0].status).toBe("approved");
  });

  it("enforces non-empty rationale on reject, skips remaining stages, and blocks post-finalization edits", async () => {
    const stub = env.APPROVAL_BOARD_DO.getByName("test-reject-flow");
    await stub.ensureSeeded("acct-rej", "board-rej");

    await expect(
      unwrapDoRpc(
        stub.submitStageDecision({
          accountId: "acct-rej",
          boardId: "board-rej",
          itemId: "1001",
          actorId: "usr-fin-1",
          actorName: "Jordan Patel",
          actorRole: "Finance Lead",
          decision: "reject",
          comment: "  ",
        })
      )
    ).rejects.toThrow(/rationale note/i);

    const rejected = await unwrapDoRpc(
      stub.submitStageDecision({
        accountId: "acct-rej",
        boardId: "board-rej",
        itemId: "1001",
        actorId: "usr-fin-1",
        actorName: "Jordan Patel",
        actorRole: "Finance Lead",
        decision: "reject",
        comment: "Rejected: attached SOW exceeds approved Q1 budget by +$3,400 (+22.7%).",
      })
    );

    expect(rejected.workflow.overallStatus).toBe("rejected");
    expect(rejected.workflow.mondayStatusLabel).toBe("Rejected");
    expect(rejected.workflow.stages[0].status).toBe("rejected");
    expect(rejected.workflow.stages[1].status).toBe("skipped");

    await expect(
      unwrapDoRpc(
        stub.submitStageDecision({
          accountId: "acct-rej",
          boardId: "board-rej",
          itemId: "1001",
          actorId: "usr-fin-1",
          actorName: "Jordan Patel",
          actorRole: "Finance Lead",
          decision: "approve",
          comment: "Trying to vote after final rejection.",
        })
      )
    ).rejects.toThrow(/already finalized/i);
  });

  it("supports request_changes followed by resubmitWorkflow while preserving historical audit events", async () => {
    const stub = env.APPROVAL_BOARD_DO.getByName("test-resubmit-flow");
    await stub.ensureSeeded("acct-resub", "board-resub");

    const paused = await unwrapDoRpc(
      stub.submitStageDecision({
        accountId: "acct-resub",
        boardId: "board-resub",
        itemId: "1001",
        actorId: "usr-fin-1",
        actorName: "Jordan Patel",
        actorRole: "Finance Lead",
        decision: "request_changes",
        comment: "Remove $3,400 add-on to fit $15,000 board Budget.",
      })
    );

    expect(paused.workflow.overallStatus).toBe("changes_requested");
    expect(paused.workflow.mondayStatusLabel).toBe("Changes Requested");

    const resubmitted = await unwrapDoRpc(
      stub.resubmitWorkflow({
        accountId: "acct-resub",
        boardId: "board-resub",
        itemId: "1001",
        actorId: "usr-submitter",
        actorName: "Maya Lin",
        note: "Uploaded revised $15,000 SOW without optional add-on.",
        updatedAmountCents: 1_500_000,
      })
    );

    expect(resubmitted.overallStatus).toBe("in_review");
    expect(resubmitted.stages[0].status).toBe("active");
    expect(resubmitted.stages[0].votes).toHaveLength(0);

    const detail = await unwrapDoRpc(
      stub.getItemDetail("acct-resub", "board-resub", "1001")
    );
    expect(detail.auditEvents.length).toBeGreaterThanOrEqual(3);
    expect(detail.auditVerification.valid).toBe(true);
  });

  it("verifies intact SHA-256 audit hash chain and catches both payload tampering and broken prevHash links", async () => {
    const stub = env.APPROVAL_BOARD_DO.getByName("test-sha256-chain");
    await unwrapDoRpc(
      stub.submitStageDecision({
        accountId: "acct-hash",
        boardId: "board-hash",
        itemId: "1004",
        actorId: "usr-dept-1",
        actorName: "Elena Rostova",
        actorRole: "Department Head",
        decision: "approve",
        comment: "Snowflake commit approved.",
      })
    );

    const snapshot = await stub.getBoardSnapshot("acct-hash", "board-hash");
    expect(snapshot.auditVerification.valid).toBe(true);
    expect(snapshot.auditVerification.checkedEvents).toBeGreaterThanOrEqual(6);

    const chronological = [...snapshot.recentAuditEvents].sort((a, b) => a.seq - b.seq);
    const intactCheck = await verifyAuditEventChain(chronological, GENESIS_AUDIT_HASH);
    expect(intactCheck.valid).toBe(true);

    // 1. Tamper a single character in event #2's comment
    const tamperedComment = chronological.map((e, idx) =>
      idx === 1 ? { ...e, comment: e.comment + " [TAMPERED]" } : e
    );
    const tamperResult = await verifyAuditEventChain(tamperedComment, GENESIS_AUDIT_HASH);
    expect(tamperResult.valid).toBe(false);
    expect(tamperResult.brokenAtSeq).toBe(chronological[1].seq);
    expect(tamperResult.brokenReason).toContain("SHA-256 payload digest mismatch");

    // 2. Break prevHash link by deleting event #2
    const deletedMiddle = chronological.filter((_, idx) => idx !== 1);
    const linkResult = await verifyAuditEventChain(deletedMiddle, GENESIS_AUDIT_HASH);
    expect(linkResult.valid).toBe(false);
    expect(linkResult.brokenAtSeq).toBe(chronological[2].seq);
    expect(linkResult.brokenReason).toContain("Previous-hash link broken");
  });

  it("enforces Free Starter <=3 seat limit on new mutations while NEVER locking out historical audit CSV export", async () => {
    const stub = env.APPROVAL_BOARD_DO.getByName("test-zero-lockout");
    await stub.ensureSeeded("acct-free", "board-free");
    await unwrapDoRpc(stub.setSubscriptionPlan("acct-free", "free"));

    // Seats 1, 2, 3 succeed
    for (let i = 1; i <= 3; i++) {
      await unwrapDoRpc(
        stub.createWorkflow({
          accountId: "acct-free",
          boardId: "board-free",
          itemId: `free-item-${i}`,
          itemName: `Free Plan Test Item ${i}`,
          actorId: `seat-user-${i}`,
          actorName: `User ${i}`,
          amountCents: 50_000,
          budgetCents: 60_000,
        })
      );
    }

    // 4th distinct seat is blocked from creating new workflows on Free plan
    await expect(
      unwrapDoRpc(
        stub.createWorkflow({
          accountId: "acct-free",
          boardId: "board-free",
          itemId: "free-item-4",
          itemName: "Fourth Seat Over Limit",
          actorId: "seat-user-4",
          actorName: "User 4",
          amountCents: 50_000,
          budgetCents: 60_000,
        })
      )
    ).rejects.toThrow(/includes up to 3 active decision\/submission seats/i);

    // ZERO LOCKOUT GUARANTEE: Historical audit export & verification STILL succeed 100%!
    const exported = await stub.exportAuditCsv("acct-free", "board-free");
    expect(exported.planId).toBe("free");
    expect(exported.verification.valid).toBe(true);
    expect(exported.eventCount).toBeGreaterThanOrEqual(8);
    expect(exported.csv).toContain("VERIFIED_INTACT");
    expect(exported.csv).toContain("free-item-3");
  });

  it("isolates state across separate board Durable Object instances and fires SLA reminder alarms", async () => {
    const boardA = env.APPROVAL_BOARD_DO.getByName("acct:1:board:alpha");
    const boardB = env.APPROVAL_BOARD_DO.getByName("acct:1:board:beta");

    await unwrapDoRpc(
      boardA.createWorkflow({
        accountId: "1",
        boardId: "alpha",
        itemId: "alpha-only-99",
        itemName: "Board Alpha Exclusive Contract",
        actorId: "u1",
        actorName: "Alpha Owner",
        amountCents: 100_000,
        budgetCents: 120_000,
      })
    );

    const listB = await boardB.listWorkflows("1", "beta");
    expect(listB.some((w) => w.itemId === "alpha-only-99")).toBe(false);

    // Configure SLA reminder alarm on boardA and trigger it immediately with runDurableObjectAlarm
    await boardA.configureReminderPolicy({
      boardId: "alpha",
      intervalHours: 12,
      escalateToRole: "CFO Escalation",
      notifyMondayBell: true,
      enabled: true,
    });

    const ran = await runDurableObjectAlarm(boardA);
    expect(ran).toBe(true);

    const snapA = await boardA.getBoardSnapshot("1", "alpha");
    expect(
      snapA.recentAuditEvents.some((ev) => ev.eventType === "sla_reminder_triggered")
    ).toBe(true);
    expect(
      snapA.syncLogs.some((log) => log.operation === "create_notification")
    ).toBe(true);
  });
});

it("serializes final-seat admission and limits existing users after downgrade", async () => {
  const stub = env.APPROVAL_BOARD_DO.getByName("downgrade-seats");
  const accountId = "seat-test";
  const boardId = "seat-board";
  await stub.ensureSeeded(accountId, boardId);
  const create = (actorId: string) => unwrapDoRpc(stub.createWorkflow({
    accountId, boardId, itemId: crypto.randomUUID(), itemName: "Seat check",
    actorId, actorName: actorId, amountCents: 100, budgetCents: 200,
  }));
  await unwrapDoRpc(stub.setSubscriptionPlan(accountId, "free"));
  await create("one");
  await create("two");
  const results = await Promise.allSettled([create("three"), create("four")]);
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  await unwrapDoRpc(stub.setSubscriptionPlan(accountId, "pro"));
  await create("five");
  await unwrapDoRpc(stub.setSubscriptionPlan(accountId, "free"));
  await expect(create("five")).rejects.toThrow(/includes up to 3/);
  await create("one");
});
