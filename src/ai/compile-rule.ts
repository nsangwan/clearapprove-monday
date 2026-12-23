import { ApprovalWorkflowError } from "../shared/rpc";
import { dryRunRuleAST, validateRuleAST } from "../rules/ast";
import type {
  ConditionPredicate,
  RoutingOutcome,
  RuleBranch,
  RuleConditionNode,
  RuleField,
  RuleOperator,
  RuleSetAST,
  SampleBoardItem,
  StageBlueprint,
} from "../shared/types";

export interface AiRunFn {
  (
    model: string,
    inputs: {
      messages: Array<{ role: "system" | "user"; content: string }>;
      temperature?: number;
      max_tokens?: number;
    }
  ): Promise<unknown>;
}

export function estimateTokenCount(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function parseNumberLiteral(raw: string): number | null {
  if (!/^[$€£]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?[km]?$/i.test(raw)) return null;
  const cleaned = raw.replace(/[$€£,\s]/g, "").toLowerCase();
  const match = /^(-?\d+(?:\.\d+)?)(k|m)?$/.exec(cleaned);
  if (!match) return null;
  let val = Number(match[1]);
  if (!Number.isFinite(val)) return null;
  if (match[2] === "k") val *= 1_000;
  if (match[2] === "m") val *= 1_000_000;
  return Number.isFinite(val) ? val : null;
}

function parseSinglePredicate(expr: string): ConditionPredicate | null {
  const text = expr.trim().replace(/^if\s+/i, "").replace(/^when\s+/i, "").trim();
  if (!text) return null;

  // 1. Explicit numeric field comparisons: Amount / Budget
  const explicitNum =
    /^(amount|total|price|cost|spend|budget)\s*(>=|<=|>|<|==|!=|=|is\s+over|is\s+above|is\s+greater\s+than|exceeds|over|above|more\s+than|greater\s+than|at\s+least|is\s+under|is\s+below|is\s+less\s+than|under|below|less\s+than|at\s+most)\s*([$€£]?\s*\d[\d,.]*[km]?)$/i.exec(
      text
    );
  if (explicitNum) {
    const rawField = explicitNum[1].toLowerCase();
    const field: RuleField = rawField === "budget" ? "budget" : "amount";
    const opWord = explicitNum[2].toLowerCase().replace(/\s+/g, " ");
    const num = parseNumberLiteral(explicitNum[3]);
    if (num !== null) {
      return {
        kind: "predicate",
        field,
        operator: mapNumericOperator(opWord),
        value: num,
      };
    }
  }

  // 2. Implied "amount" comparison when written naturally like "under 1000" or "> 10000"
  const impliedNum =
    /^(>=|<=|>|<|over|above|exceeds|more\s+than|greater\s+than|at\s+least|under|below|less\s+than|at\s+most)\s*([$€£]?\s*\d[\d,.]*[km]?)$/i.exec(
      text
    );
  if (impliedNum) {
    const opWord = impliedNum[1].toLowerCase().replace(/\s+/g, " ");
    const num = parseNumberLiteral(impliedNum[2]);
    if (num !== null) {
      return {
        kind: "predicate",
        field: "amount",
        operator: mapNumericOperator(opWord),
        value: num,
      };
    }
  }

  // 3. Categorical field comparisons: Vendor Tier, Department, Currency, Priority, Category
  const catMatch =
    /^(vendor\s*tier|vendor|tier|department|dept|team|currency|priority|category)\s+(is\s+not|!=|!==|is\s+in|in|contains|is|==|=)\s+(.+)$/i.exec(
      text
    );
  if (catMatch) {
    const rawField = catMatch[1].toLowerCase().replace(/\s+/g, "_");
    let field: RuleField = "department";
    if (rawField.includes("vendor") || rawField === "tier") field = "vendor_tier";
    else if (rawField.includes("dept") || rawField === "department" || rawField === "team")
      field = "department";
    else if (rawField === "currency") field = "currency";
    else if (rawField === "priority") field = "priority";
    else if (rawField === "category") field = "category";

    const rawOp = catMatch[2].toLowerCase().replace(/\s+/g, " ");
    const rawVal = catMatch[3].trim().replace(/^["']|["']$/g, "");

    if (rawOp === "in" || rawOp === "is in") {
      const items = rawVal
        .replace(/^\[|\]$/g, "")
        .split(/\s*,\s*|\s+or\s+/i)
        .map((s) => s.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
      return {
        kind: "predicate",
        field,
        operator: "in",
        value: items,
      };
    }

    const operator: RuleOperator =
      rawOp === "is not" || rawOp === "!=" || rawOp === "!=="
        ? "!="
        : rawOp === "contains"
          ? "contains"
          : "==";

    return {
      kind: "predicate",
      field,
      operator,
      value: rawVal,
    };
  }

  return null;
}

function mapNumericOperator(opWord: string): RuleOperator {
  switch (opWord) {
    case ">":
    case "over":
    case "is over":
    case "above":
    case "is above":
    case "exceeds":
    case "more than":
    case "greater than":
    case "is greater than":
      return ">";
    case ">=":
    case "at least":
      return ">=";
    case "<":
    case "under":
    case "is under":
    case "below":
    case "is below":
    case "less than":
    case "is less than":
      return "<";
    case "<=":
    case "at most":
      return "<=";
    case "!=":
      return "!=";
    default:
      return "==";
  }
}

function parseConditionExpression(conditionText: string): RuleConditionNode | null {
  const cleaned = conditionText.trim().replace(/^if\s+/i, "").replace(/^when\s+/i, "").trim();
  if (!cleaned) return null;

  // Split top-level OR groups first, then AND inside each OR arm
  const orSegments = cleaned.split(/\s+or\s+/i).map((s) => s.trim()).filter(Boolean);

  const parsedOrChildren: RuleConditionNode[] = [];
  for (const orSeg of orSegments) {
    const andSegments = orSeg.split(/\s+and\s+/i).map((s) => s.trim()).filter(Boolean);
    const predicates: ConditionPredicate[] = [];
    for (const andSeg of andSegments) {
      const pred = parseSinglePredicate(andSeg);
      if (!pred) return null;
      if (typeof pred.value === "number") {
        const symbol = andSeg.match(/[$€£]/)?.[0];
        if (symbol) {
          const currency = symbol === "$" ? "USD" : symbol === "£" ? "GBP" : "EUR";
          predicates.push({ kind: "predicate", field: "currency", operator: "==", value: currency });
        }
      }
      predicates.push(pred);
    }
    // A symbol adds a currency equality. An incompatible explicit condition
    // would silently bypass this branch, potentially reaching auto-approval.
    const currencies = predicates.filter(p => p.field === "currency");
    const fixed = currencies.find(p => p.operator === "==");
    if (fixed) {
      const code = String(fixed.value).trim().toUpperCase();
      for (const { operator, value } of currencies) {
        const target = String(value).trim().toUpperCase();
        const matches = Array.isArray(value) ? value.some(v => v.trim().toUpperCase() === code)
          : operator === "!=" ? code !== target
          : operator === "contains" ? code.includes(target)
          : code === target;
        if (!matches) invalidPolicy("Use consistent currency symbols and currency conditions in each AND group.");
      }
    }
    if (predicates.length === 1) {
      parsedOrChildren.push(predicates[0]);
    } else if (predicates.length > 1) {
      parsedOrChildren.push({
        kind: "group",
        op: "AND",
        conditions: predicates,
      });
    }
  }

  if (parsedOrChildren.length === 0) return null;
  if (parsedOrChildren.length === 1) return parsedOrChildren[0];
  return {
    kind: "group",
    op: "OR",
    conditions: parsedOrChildren,
  };
}

function invalidPolicy(detail: string): never {
  throw new ApprovalWorkflowError("INVALID_RULE_PROMPT", detail, 422);
}

function parseActionOutcome(actionText: string, conditionSummary: string): RoutingOutcome {
  const cleaned = actionText.trim().replace(/^then\s+/i, "").replace(/\.$/, "").trim();

  if (/^(auto[-\s]?approve|automatically\s+approve|skip\s+approval)$/i.test(cleaned)) {
    return {
      mode: "auto_approve",
      stages: [],
      targetStatusOnApprove: "Approved",
      reason: `Auto-approved because ${conditionSummary}`,
    };
  }

  if (/^(block|reject(?:\s+immediately)?|deny|prohibit)$/i.test(cleaned)) {
    return {
      mode: "block",
      stages: [],
      targetStatusOnApprove: "Rejected",
      reason: `Blocked by policy when ${conditionSummary}`,
    };
  }

  const strippedVerb = cleaned
    .replace(/^(require\s+approval\s+from|require|route\s+to|assign\s+to|escalate\s+to|needs?)\s+/i, "")
    .trim();

  if (!strippedVerb || strippedVerb === cleaned || /\b(if|otherwise|else|block|reject|deny|prohibit|auto[-\s]?approve|automatically\s+approve|skip\s+approval)\b/i.test(strippedVerb)) {
    invalidPolicy("Use one action per clause, such as require CFO, block or auto-approve.");
  }

  const isParallelAll = /\bin\s+parallel\b|\bboth\b/i.test(strippedVerb);
  const isParallelAny = /\beither\b|\bany\s+of\b/i.test(strippedVerb);

  if (isParallelAll || isParallelAny) {
    const roleList = strippedVerb
      .replace(/\b(in\s+parallel|both|either|any\s+of)\b/gi, "")
      .split(/\s*(?:,|\band\b|\bor\b|\+)\s*/i)
      .map((r) => cleanApproverRole(r))
      .filter(Boolean);

    if (!roleList.length) invalidPolicy("Name the parallel approvers.");
    const approvers = roleList;
    return {
      mode: "require_approvals",
      stages: [
        {
          name: `Stage 1 — Parallel ${approvers.join(" + ")}`,
          executionMode: isParallelAny ? "parallel_any" : "parallel_all",
          approvers,
          slaHours: 24,
        },
      ],
      targetStatusOnApprove: "Approved",
      reason: `Parallel review required when ${conditionSummary}`,
    };
  }

  // Sequential chain split on "then", "->", "followed by"
  const stageTokens = strippedVerb
    .split(/\s*(?:\bthen\b|->|→|\bfollowed\s+by\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const stages: StageBlueprint[] = stageTokens.map((token, idx) => {
    const parallelRoles = token
      .split(/\s*(?:\+|\band\b)\s*/i)
      .map((r) => cleanApproverRole(r))
      .filter(Boolean);
    if (!parallelRoles.length) invalidPolicy("Name the approver for each stage.");
    const approvers = parallelRoles;
    return {
      name: `Stage ${idx + 1} — ${approvers.join(" + ")}`,
      executionMode: approvers.length > 1 ? "parallel_all" : "sequential",
      approvers,
      slaHours: idx === 0 ? 24 : 36,
    };
  });

  if (!stages.length) invalidPolicy("Name at least one approver.");

  return {
    mode: "require_approvals",
    stages,
    targetStatusOnApprove: "Approved",
    reason: `Routed through ${stages.length} stage(s) when ${conditionSummary}`,
  };
}

function cleanApproverRole(raw: string): string {
  return raw
    .replace(/\b(approval|review|sign[-\s]?off)\b/gi, "")
    .replace(/^[,.\s]+|[,.\s]+$/g, "")
    .trim();
}

// Evaluation stops at the first matching branch. A later, narrower tier is unreachable.
function shadows(first: RuleConditionNode, next: RuleConditionNode): boolean {
  if (JSON.stringify(first) === JSON.stringify(next)) return true;
  if (next.kind === "group" && next.op === "OR") return next.conditions.every(b => shadows(first, b));
  if (first.kind === "group") {
    return first.op === "AND"
      ? first.conditions.every(a => shadows(a, next))
      : first.conditions.some(a => shadows(a, next));
  }
  if (next.kind === "group") return next.conditions.some(b => shadows(first, b));
  if (first.kind !== "predicate" || next.kind !== "predicate" || first.field !== next.field ||
      typeof first.value !== "number" || typeof next.value !== "number") return false;
  const a = first.operator, b = next.operator;
  if ((a === ">" || a === ">=") && (b === ">" || b === ">=" || b === "==")) {
    return first.value < next.value || (first.value === next.value && (a === ">=" || b === ">"));
  }
  if ((a === "<" || a === "<=") && (b === "<" || b === "<=" || b === "==")) {
    return first.value > next.value || (first.value === next.value && (a === "<=" || b === "<"));
  }
  return false;
}

export function compileRuleDeterministically(prompt: string): RuleSetAST {
  const normalizedPrompt = prompt.trim();
  const rawClauses = normalizedPrompt
    .split(/\s*;\s*|\s*\n+\s*|\.\s+(?=if\b|when\b|otherwise\b|else\b)/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const branches: RuleBranch[] = [];
  let customDefault: RoutingOutcome | null = null;

  for (let i = 0; i < rawClauses.length; i++) {
    const clause = rawClauses[i];
    if (customDefault) invalidPolicy("Use only one otherwise clause and place it last.");

    if (/^(otherwise|else|default)\b/i.test(clause)) {
      const actionPart = clause.replace(/^(otherwise|else|default)[,:\s]*/i, "");
      customDefault = parseActionOutcome(actionPart, "no earlier branch matches");
      continue;
    }

    // A comma inside a grouped amount is never an action separator.
    const actionSplit =
      /^(.*?)(?:,\s*(?:then\s+)?|\s+then\s+)(?=(?:require|auto[-\s]?approve|automatically|skip|route|assign|escalate|block|reject|deny|prohibit|needs?)\b)(.+)$/i.exec(clause);
    if (!actionSplit) invalidPolicy(`Missing or unsupported action in clause ${i + 1}.`);
    const condPart = actionSplit[1].trim();
    const actionPart = actionSplit[2].trim();

    const conditionNode = parseConditionExpression(condPart);
    if (!conditionNode) invalidPolicy(`Invalid condition or amount in clause ${i + 1}.`);
    if (branches.some(branch => shadows(branch.condition, conditionNode))) {
      invalidPolicy(`Clause ${i + 1} is unreachable. Put narrower thresholds first and remove duplicates.`);
    }

    const cleanLabel = condPart.replace(/^if\s+/i, "").replace(/^when\s+/i, "").trim();
    const outcome = parseActionOutcome(actionPart, cleanLabel);

    branches.push({
      id: `branch-${branches.length + 1}`,
      label: cleanLabel,
      condition: conditionNode,
      outcome,
    });
  }

  if (!branches.length) invalidPolicy("Include at least one conditional approval rule.");

  const defaultOutcome: RoutingOutcome = customDefault ?? {
    mode: "require_approvals",
    stages: [
      {
        name: "Stage 1 — Department Manager Standard Gate",
        executionMode: "sequential",
        approvers: ["Department Manager"],
        slaHours: 24,
      },
    ],
    targetStatusOnApprove: "Approved",
    reason: "Standard single-stage department manager approval when no specialized rule matches.",
  };

  return {
    version: "1.0",
    name: `Compiled Policy (${branches.length} conditional branch${branches.length === 1 ? "" : "es"})`,
    sourcePrompt: normalizedPrompt,
    branches,
    defaultOutcome,
  };
}

function extractJsonObjectFromText(raw: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const candidate = fenced ? fenced[1].trim() : raw.trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("No JSON object found in Workers AI response.");
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

export async function compileApprovalRule(params: {
  prompt: string;
  sampleItems: SampleBoardItem[];
  aiRunner?: AiRunFn | null;
  modelId?: string;
  allowAiCall: boolean;
}): Promise<{
  ast: RuleSetAST;
  compilerSource: "workers_ai" | "deterministic_fallback";
  validationPassed: true;
  proofTable: ReturnType<typeof dryRunRuleAST>;
  promptTokensUsed: number;
  completionTokensUsed: number;
}> {
  const systemPrompt = [
    "You compile plain-English monday.com approval routing policies into a strict JSON RuleSetAST (version '1.0').",
    "Allowed fields: amount, budget, department, vendor_tier, currency, category, priority.",
    "Allowed operators: >, >=, <, <=, ==, !=, in, contains.",
    "Condition nodes have either { kind: 'predicate', field, operator, value } or { kind: 'group', op: 'AND' | 'OR', conditions: [...] }.",
    "Outcome has { mode: 'auto_approve' | 'require_approvals' | 'block', stages: [{ name, executionMode: 'sequential' | 'parallel_all' | 'parallel_any', approvers: string[], slaHours: number }], targetStatusOnApprove: 'Approved', reason: string }.",
    "Return ONLY valid JSON matching { version: '1.0', name, sourcePrompt, branches: [{ id, label, condition, outcome }], defaultOutcome }."
  ].join("\n");

  if (params.allowAiCall && params.aiRunner) {
    try {
      const model = params.modelId ?? "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
      const aiRaw = await params.aiRunner(model, {
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: params.prompt },
        ],
        temperature: 0.1,
        max_tokens: 900,
      });

      const responseObj = aiRaw as {
        response?: string | object;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const parsedCandidate =
        typeof responseObj?.response === "string"
          ? extractJsonObjectFromText(responseObj.response)
          : responseObj?.response;

      const validated = validateRuleAST(parsedCandidate);
      if (validated.valid) {
        const promptTokens =
          responseObj?.usage?.prompt_tokens ??
          estimateTokenCount(systemPrompt + params.prompt);
        const completionTokens =
          responseObj?.usage?.completion_tokens ??
          estimateTokenCount(JSON.stringify(validated.ast));

        return {
          ast: validated.ast,
          compilerSource: "workers_ai",
          validationPassed: true,
          proofTable: dryRunRuleAST(validated.ast, params.sampleItems),
          promptTokensUsed: promptTokens,
          completionTokensUsed: completionTokens,
        };
      }
    } catch {
      // Fall through cleanly to deterministic compiler
    }
  }

  const deterministicAst = compileRuleDeterministically(params.prompt);
  const check = validateRuleAST(deterministicAst);
  if (!check.valid) {
    invalidPolicy(check.errors.join("; "));
  }

  return {
    ast: check.ast,
    compilerSource: "deterministic_fallback",
    validationPassed: true,
    proofTable: dryRunRuleAST(check.ast, params.sampleItems),
    promptTokensUsed: 0,
    completionTokensUsed: 0,
  };
}
