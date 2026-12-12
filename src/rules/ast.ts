import type {
  ConditionGroup,
  ConditionPredicate,
  RoutingOutcome,
  RoutingProofRow,
  RuleBranch,
  RuleConditionNode,
  RuleField,
  RuleOperator,
  RuleSetAST,
  SampleBoardItem,
  StageBlueprint,
  StageExecutionMode,
} from "../shared/types";

const ALLOWED_FIELDS: ReadonlySet<RuleField> = new Set([
  "amount",
  "budget",
  "department",
  "vendor_tier",
  "currency",
  "category",
  "priority",
]);

const NUMERIC_FIELDS: ReadonlySet<RuleField> = new Set(["amount", "budget"]);

const ALLOWED_OPERATORS: ReadonlySet<RuleOperator> = new Set([
  ">",
  ">=",
  "<",
  "<=",
  "==",
  "!=",
  "in",
  "contains",
]);

const ALLOWED_EXECUTION_MODES: ReadonlySet<StageExecutionMode> = new Set([
  "sequential",
  "parallel_all",
  "parallel_any",
]);

const MAX_CONDITION_DEPTH = 5;

export function validateRuleAST(
  candidate: unknown
): { valid: true; ast: RuleSetAST } | { valid: false; errors: string[] } {
  const errors: string[] = [];
  if (!candidate || typeof candidate !== "object") {
    return { valid: false, errors: ["AST root must be a JSON object."] };
  }

  const root = candidate as Record<string, unknown>;
  if (root.version !== "1.0") {
    errors.push(`AST version must be "1.0", received "${String(root.version)}".`);
  }
  if (typeof root.name !== "string" || !root.name.trim()) {
    errors.push("AST name must be a non-empty string.");
  }
  if (typeof root.sourcePrompt !== "string") {
    errors.push("AST sourcePrompt must be a string.");
  }
  if (!Array.isArray(root.branches) || root.branches.length === 0) {
    errors.push("AST branches must be a non-empty array.");
  } else {
    root.branches.forEach((branch, idx) => {
      validateBranch(branch, `branches[${idx}]`, errors);
    });
  }

  validateOutcome(root.defaultOutcome, "defaultOutcome", errors);

  if (errors.length > 0) {
    return { valid: false, errors };
  }
  return { valid: true, ast: candidate as RuleSetAST };
}

function validateBranch(branch: unknown, path: string, errors: string[]): void {
  if (!branch || typeof branch !== "object") {
    errors.push(`${path} must be an object.`);
    return;
  }
  const b = branch as Record<string, unknown>;
  if (typeof b.id !== "string" || !b.id.trim()) {
    errors.push(`${path}.id must be a non-empty string.`);
  }
  if (typeof b.label !== "string" || !b.label.trim()) {
    errors.push(`${path}.label must be a non-empty string.`);
  }
  validateConditionNode(b.condition, `${path}.condition`, 0, errors);
  validateOutcome(b.outcome, `${path}.outcome`, errors);
}

function validateConditionNode(
  node: unknown,
  path: string,
  depth: number,
  errors: string[]
): void {
  if (depth > MAX_CONDITION_DEPTH) {
    errors.push(`${path} exceeds maximum condition nesting depth (${MAX_CONDITION_DEPTH}).`);
    return;
  }
  if (!node || typeof node !== "object") {
    errors.push(`${path} must be a condition object.`);
    return;
  }
  const n = node as Record<string, unknown>;
  if (n.kind === "group") {
    if (n.op !== "AND" && n.op !== "OR") {
      errors.push(`${path}.op must be "AND" or "OR".`);
    }
    if (!Array.isArray(n.conditions) || n.conditions.length === 0) {
      errors.push(`${path}.conditions must be a non-empty array.`);
    } else {
      n.conditions.forEach((child, i) =>
        validateConditionNode(child, `${path}.conditions[${i}]`, depth + 1, errors)
      );
    }
    return;
  }

  if (n.kind === "predicate") {
    const field = n.field as RuleField;
    const op = n.operator as RuleOperator;
    if (!ALLOWED_FIELDS.has(field)) {
      errors.push(`${path}.field "${String(n.field)}" is not an allowed board field.`);
    }
    if (!ALLOWED_OPERATORS.has(op)) {
      errors.push(`${path}.operator "${String(n.operator)}" is not an allowed operator.`);
    }
    if (NUMERIC_FIELDS.has(field)) {
      if (op === ">" || op === ">=" || op === "<" || op === "<=" || op === "==" || op === "!=") {
        if (typeof n.value !== "number" || !Number.isFinite(n.value)) {
          errors.push(`${path}.value must be a finite number for numeric field "${field}".`);
        }
      } else {
        errors.push(`${path}.operator "${op}" is invalid for numeric field "${field}".`);
      }
    } else if (op === "in") {
      if (!Array.isArray(n.value) || n.value.some((v) => typeof v !== "string")) {
        errors.push(`${path}.value must be an array of strings for "in" operator.`);
      }
    } else if (typeof n.value !== "string" && typeof n.value !== "number") {
      errors.push(`${path}.value must be a string or number.`);
    }
    return;
  }

  errors.push(`${path}.kind must be "group" or "predicate".`);
}

function validateOutcome(outcome: unknown, path: string, errors: string[]): void {
  if (!outcome || typeof outcome !== "object") {
    errors.push(`${path} must be an outcome object.`);
    return;
  }
  const o = outcome as Record<string, unknown>;
  if (o.mode !== "auto_approve" && o.mode !== "require_approvals" && o.mode !== "block") {
    errors.push(`${path}.mode must be "auto_approve", "require_approvals", or "block".`);
  }
  if (!Array.isArray(o.stages)) {
    errors.push(`${path}.stages must be an array.`);
  } else {
    if (o.mode === "require_approvals" && o.stages.length === 0) {
      errors.push(`${path}.stages must include at least one stage when mode is "require_approvals".`);
    }
    o.stages.forEach((st, idx) => {
      if (!st || typeof st !== "object") {
        errors.push(`${path}.stages[${idx}] must be an object.`);
        return;
      }
      const s = st as Record<string, unknown>;
      if (typeof s.name !== "string" || !s.name.trim()) {
        errors.push(`${path}.stages[${idx}].name must be a non-empty string.`);
      }
      if (!ALLOWED_EXECUTION_MODES.has(s.executionMode as StageExecutionMode)) {
        errors.push(`${path}.stages[${idx}].executionMode is invalid.`);
      }
      if (
        !Array.isArray(s.approvers) ||
        s.approvers.length === 0 ||
        s.approvers.some((a) => typeof a !== "string" || !a.trim())
      ) {
        errors.push(`${path}.stages[${idx}].approvers must be a non-empty string array.`);
      }
    });
  }
  if (typeof o.targetStatusOnApprove !== "string" || !o.targetStatusOnApprove.trim()) {
    errors.push(`${path}.targetStatusOnApprove must be a non-empty string.`);
  }
  if (typeof o.reason !== "string" || !o.reason.trim()) {
    errors.push(`${path}.reason must be a non-empty string.`);
  }
}

function readItemField(item: SampleBoardItem, field: RuleField): string | number {
  switch (field) {
    case "amount":
      return item.amount;
    case "budget":
      return item.budget;
    case "department":
      return item.department;
    case "vendor_tier":
      return item.vendorTier;
    case "currency":
      return item.currency;
    case "category":
      return item.category;
    case "priority":
      return item.priority;
  }
}

export function evaluateConditionNode(
  node: RuleConditionNode,
  item: SampleBoardItem
): boolean {
  if (node.kind === "group") {
    return evaluateGroup(node, item);
  }
  return evaluatePredicate(node, item);
}

function evaluateGroup(group: ConditionGroup, item: SampleBoardItem): boolean {
  if (group.op === "AND") {
    return group.conditions.every((child) => evaluateConditionNode(child, item));
  }
  return group.conditions.some((child) => evaluateConditionNode(child, item));
}

function evaluatePredicate(pred: ConditionPredicate, item: SampleBoardItem): boolean {
  const actual = readItemField(item, pred.field);

  if (NUMERIC_FIELDS.has(pred.field)) {
    const actualNum = Number(actual);
    const targetNum = Number(pred.value);
    switch (pred.operator) {
      case ">":
        return actualNum > targetNum;
      case ">=":
        return actualNum >= targetNum;
      case "<":
        return actualNum < targetNum;
      case "<=":
        return actualNum <= targetNum;
      case "==":
        return actualNum === targetNum;
      case "!=":
        return actualNum !== targetNum;
      default:
        return false;
    }
  }

  const actualStr = String(actual).trim().toLowerCase();
  if (pred.operator === "in" && Array.isArray(pred.value)) {
    return pred.value.some((candidate) => candidate.trim().toLowerCase() === actualStr);
  }

  const expectedStr = String(pred.value).trim().toLowerCase();
  switch (pred.operator) {
    case "==":
      return actualStr === expectedStr;
    case "!=":
      return actualStr !== expectedStr;
    case "contains":
      return actualStr.includes(expectedStr);
    default:
      return false;
  }
}

export function evaluateRuleAST(
  ast: RuleSetAST,
  item: SampleBoardItem
): {
  matchedBranch: RuleBranch | null;
  branchId: string;
  branchLabel: string;
  outcome: RoutingOutcome;
} {
  for (const branch of ast.branches) {
    if (evaluateConditionNode(branch.condition, item)) {
      return {
        matchedBranch: branch,
        branchId: branch.id,
        branchLabel: branch.label,
        outcome: branch.outcome,
      };
    }
  }

  return {
    matchedBranch: null,
    branchId: "default",
    branchLabel: "Default Fallback Route",
    outcome: ast.defaultOutcome,
  };
}

export function summarizeStages(
  mode: RoutingOutcome["mode"],
  stages: StageBlueprint[]
): string {
  if (mode === "auto_approve") {
    return "Auto-Approve Immediately (0 manual gates)";
  }
  if (mode === "block") {
    return "Blocked — Requires Policy Exception";
  }
  return stages
    .map((s) => {
      const modeLabel =
        s.executionMode === "sequential"
          ? "Seq"
          : s.executionMode === "parallel_all"
            ? "Parallel-All"
            : "Parallel-Any";
      return `${s.approvers.join(" + ")} (${modeLabel})`;
    })
    .join(" → ");
}

export function dryRunRuleAST(
  ast: RuleSetAST,
  items: SampleBoardItem[]
): RoutingProofRow[] {
  return items.map((item) => {
    const beforeSummary =
      item.currentStagesSummary && item.currentStagesSummary.trim().length > 0
        ? item.currentStagesSummary
        : "Department Manager (Seq)";

    const evaluated = evaluateRuleAST(ast, item);
    const afterSummary = summarizeStages(evaluated.outcome.mode, evaluated.outcome.stages);
    const changed = normalizeRouteText(beforeSummary) !== normalizeRouteText(afterSummary);

    let impactNote = "Unchanged approval path";
    if (changed) {
      if (evaluated.outcome.mode === "auto_approve") {
        impactNote = `Fast-tracked via "${evaluated.branchLabel}" — eliminates manual wait`;
      } else if (evaluated.outcome.mode === "block") {
        impactNote = `Hard-blocked by "${evaluated.branchLabel}"`;
      } else {
        impactNote = `Rerouted by "${evaluated.branchLabel}" (${evaluated.outcome.stages.length} stage${evaluated.outcome.stages.length === 1 ? "" : "s"})`;
      }
    }

    const formattedAmount = `$${item.amount.toLocaleString("en-US", {
      minimumFractionDigits: item.amount % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    })} ${item.currency}`;

    return {
      itemId: item.itemId,
      itemName: item.itemName,
      amountFormatted: formattedAmount,
      department: item.department,
      vendorTier: item.vendorTier,
      beforeSummary,
      afterBranchId: evaluated.branchId,
      afterBranchLabel: evaluated.branchLabel,
      afterMode: evaluated.outcome.mode,
      afterSummary,
      afterStages: evaluated.outcome.stages,
      changed,
      impactNote,
    };
  });
}

function normalizeRouteText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}
