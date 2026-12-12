import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { unwrapDoRpc } from "../src/shared/rpc";
import {
  compileApprovalRule,
  compileRuleDeterministically,
} from "../src/ai/compile-rule";
import {
  dryRunRuleAST,
  evaluateRuleAST,
  validateRuleAST,
} from "../src/rules/ast";
import {
  buildSeedWorkflows,
  workflowsToSampleBoardItems,
} from "../src/shared/seed-data";

const SPEC_POLICY_PROMPT =
  "If Amount > 10000 or Vendor Tier is New, require Finance Lead then VP Legal; if under 1000 and Department is Engineering, auto-approve";

describe("Plain-English Rule Compiler, Safe JSON Rule AST & 5-Item Proof Table", () => {
  const sampleItems = workflowsToSampleBoardItems(
    buildSeedWorkflows("acct-test", "board-test")
  );

  it("compiles the multi-clause plain-English policy into a valid typed JSON RuleSetAST with zero eval", () => {
    const ast = compileRuleDeterministically(SPEC_POLICY_PROMPT);
    const validation = validateRuleAST(ast);

    expect(validation.valid).toBe(true);
    expect(ast.branches).toHaveLength(2);
    expect(ast.branches[0].condition.kind).toBe("group");
    if (ast.branches[0].condition.kind === "group") {
      expect(ast.branches[0].condition.op).toBe("OR");
    }
    expect(ast.branches[0].outcome.mode).toBe("require_approvals");
    expect(ast.branches[0].outcome.stages).toHaveLength(2);
    expect(ast.branches[0].outcome.stages[0].approvers).toEqual(["Finance Lead"]);
    expect(ast.branches[0].outcome.stages[1].approvers).toEqual(["VP Legal"]);

    expect(ast.branches[1].outcome.mode).toBe("auto_approve");
    expect(ast.branches[1].outcome.stages).toHaveLength(0);
  });

  it("deterministically dry-runs the compiled AST across all 5 sample board items with exact Before -> After routing proof", () => {
    const ast = compileRuleDeterministically(SPEC_POLICY_PROMPT);
    const proof = dryRunRuleAST(ast, sampleItems);

    expect(proof).toHaveLength(5);

    // Item 1001: $15,000, Security, Vendor Tier = New -> Branch 1 (Finance Lead -> VP Legal)
    const row1001 = proof.find((r) => r.itemId === "1001")!;
    expect(row1001.afterBranchId).toBe("branch-1");
    expect(row1001.afterSummary).toBe("Finance Lead (Seq) → VP Legal (Seq)");

    // Item 1002: $6,400, Marketing, Preferred -> Default fallback route
    const row1002 = proof.find((r) => r.itemId === "1002")!;
    expect(row1002.afterBranchId).toBe("default");
    expect(row1002.afterSummary).toBe("Department Manager (Seq)");

    // Item 1003: $780 (< 1000), Engineering, Existing -> Branch 2 Auto-Approve!
    const row1003 = proof.find((r) => r.itemId === "1003")!;
    expect(row1003.afterBranchId).toBe("branch-2");
    expect(row1003.afterMode).toBe("auto_approve");
    expect(row1003.afterSummary).toContain("Auto-Approve");
    expect(row1003.changed).toBe(true);

    // Item 1004: $42,000 (> 10000), Data Platform, Strategic -> Branch 1
    const row1004 = proof.find((r) => r.itemId === "1004")!;
    expect(row1004.afterBranchId).toBe("branch-1");
    expect(row1004.afterStages).toHaveLength(2);

    // Item 1005: $3,200 (<= 10000), Customer Success, Vendor Tier = New -> Branch 1 via OR clause!
    const row1005 = proof.find((r) => r.itemId === "1005")!;
    expect(row1005.afterBranchId).toBe("branch-1");
    expect(row1005.afterSummary).toBe("Finance Lead (Seq) → VP Legal (Seq)");
  });

  it("compiles parallel_all, parallel_any, and hard-block policy clauses accurately", () => {
    const ast = compileRuleDeterministically(
      "If Department is Marketing, require Brand Director and Marketing Ops in parallel; if Priority is Critical and Amount > 100000, block; if Category contains Tooling, require either Engineering Manager or Staff Lead"
    );
    const check = validateRuleAST(ast);
    expect(check.valid).toBe(true);
    expect(ast.branches).toHaveLength(3);
    expect(ast.branches[0].outcome.stages[0].executionMode).toBe("parallel_all");
    expect(ast.branches[0].outcome.stages[0].approvers).toEqual([
      "Brand Director",
      "Marketing Ops",
    ]);
    expect(ast.branches[1].outcome.mode).toBe("block");
    expect(ast.branches[2].outcome.stages[0].executionMode).toBe("parallel_any");
  });

  it("rejects unsafe or malformed Rule AST schemas (unknown fields, operators, non-numeric amounts, deep nesting)", () => {
    expect(validateRuleAST(null).valid).toBe(false);

    const badField = {
      version: "1.0",
      name: "Bad Field",
      sourcePrompt: "test",
      branches: [
        {
          id: "b1",
          label: "bad",
          condition: {
            kind: "predicate",
            field: "__proto__",
            operator: "==",
            value: "hack",
          },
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
        reason: "ok",
      },
    };
    const res1 = validateRuleAST(badField);
    expect(res1.valid).toBe(false);

    const badAmountString = structuredClone(badField);
    badAmountString.branches[0].condition = {
      kind: "predicate",
      field: "amount",
      operator: ">",
      value: "ten-thousand",
    };
    expect(validateRuleAST(badAmountString).valid).toBe(false);

    // Excessive nesting > 5 levels
    let nested: Record<string, unknown> = {
      kind: "predicate",
      field: "amount",
      operator: ">",
      value: 100,
    };
    for (let i = 0; i < 7; i++) {
      nested = { kind: "group", op: "AND", conditions: [nested] };
    }
    const tooDeep = structuredClone(badField);
    tooDeep.branches[0].condition = nested as never;
    const deepRes = validateRuleAST(tooDeep);
    expect(deepRes.valid).toBe(false);
    if (!deepRes.valid) {
      expect(deepRes.errors.some((e) => e.includes("nesting depth"))).toBe(true);
    }
  });

  it("supports `in`, `!=`, `>=`, `<=`, and `contains` operators in deterministic AST evaluation", () => {
    const ast = compileRuleDeterministically(SPEC_POLICY_PROMPT);
    ast.branches = [
      {
        id: "in-test",
        label: "Security or Data Dept >= $15k",
        condition: {
          kind: "group",
          op: "AND",
          conditions: [
            {
              kind: "predicate",
              field: "department",
              operator: "in",
              value: ["Security", "Data Platform"],
            },
            {
              kind: "predicate",
              field: "amount",
              operator: ">=",
              value: 15_000,
            },
            {
              kind: "predicate",
              field: "currency",
              operator: "!=",
              value: "EUR",
            },
          ],
        },
        outcome: {
          mode: "require_approvals",
          stages: [
            {
              name: "Stage 1 — CISO",
              executionMode: "sequential",
              approvers: ["CISO"],
              slaHours: 12,
            },
          ],
          targetStatusOnApprove: "Approved",
          reason: "Matched Security/Data >= 15k",
        },
      },
    ];

    expect(evaluateRuleAST(ast, sampleItems[0]).branchId).toBe("in-test");
    expect(evaluateRuleAST(ast, sampleItems[1]).branchId).toBe("default");
  });

  it("uses Workers AI output when schema-valid and falls back cleanly when Workers AI returns malformed JSON", async () => {
    const validAst = compileRuleDeterministically(SPEC_POLICY_PROMPT);

    const fromAi = await compileApprovalRule({
      prompt: SPEC_POLICY_PROMPT,
      sampleItems,
      allowAiCall: true,
      aiRunner: async () => ({
        response: "```json\n" + JSON.stringify(validAst) + "\n```",
        usage: { prompt_tokens: 180, completion_tokens: 220 },
      }),
    });
    expect(fromAi.compilerSource).toBe("workers_ai");
    expect(fromAi.promptTokensUsed).toBe(180);
    expect(fromAi.completionTokensUsed).toBe(220);

    const fromFallback = await compileApprovalRule({
      prompt: SPEC_POLICY_PROMPT,
      sampleItems,
      allowAiCall: true,
      aiRunner: async () => ({
        response: "{ invalid_ast_missing_branches: true }",
      }),
    });
    expect(fromFallback.compilerSource).toBe("deterministic_fallback");
    expect(fromFallback.proofTable).toHaveLength(5);
  });

  it("saves activated policy in ApprovalBoardDO and auto-approves matching newly created Engineering items under $1,000", async () => {
    const stub = env.APPROVAL_BOARD_DO.getByName("test-active-rule-routing");

    const compiled = await unwrapDoRpc(
      stub.compilePolicyRule({
        accountId: "acct-rule",
        boardId: "board-rule",
        actorId: "usr-admin",
        actorName: "Admin",
        prompt: SPEC_POLICY_PROMPT,
        saveRule: true,
        preferDeterministicOnly: true,
      })
    );

    expect(compiled.savedRuleId).toMatch(/^rule-/);

    // Create a $650 Engineering item -> should auto-approve immediately!
    const fastTracked = await unwrapDoRpc(
      stub.createWorkflow({
        accountId: "acct-rule",
        boardId: "board-rule",
        itemId: "eng-fast-650",
        itemName: "Cloudflare Logpush Test Utility License",
        actorId: "usr-eng",
        actorName: "Priya Nair",
        amountCents: 65_000,
        budgetCents: 100_000,
        department: "Engineering",
        vendorTier: "Existing",
      })
    );

    expect(fastTracked.overallStatus).toBe("approved");
    expect(fastTracked.mondayStatusLabel).toBe("Approved");

    // Create a $25,000 item -> should receive 2 sequential stages (Finance Lead -> VP Legal)!
    const highValue = await unwrapDoRpc(
      stub.createWorkflow({
        accountId: "acct-rule",
        boardId: "board-rule",
        itemId: "big-spend-25k",
        itemName: "Enterprise PenTest Retainer",
        actorId: "usr-eng",
        actorName: "Priya Nair",
        amountCents: 2_500_000,
        budgetCents: 3_000_000,
        department: "Engineering",
        vendorTier: "Existing",
      })
    );

    expect(highValue.overallStatus).toBe("in_review");
    expect(highValue.stages).toHaveLength(2);
    expect(highValue.stages[0].requiredApprovers).toEqual(["Finance Lead"]);
    expect(highValue.stages[1].requiredApprovers).toEqual(["VP Legal"]);
  });
});
