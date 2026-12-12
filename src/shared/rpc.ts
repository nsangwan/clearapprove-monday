export class ApprovalWorkflowError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number = 400) {
    super(message);
    this.name = "ApprovalWorkflowError";
    this.code = code;
    this.status = status;
  }
}

export type RpcOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; status: number; error: string };

export async function wrapDoRpc<T>(fn: () => Promise<T>): Promise<RpcOutcome<T>> {
  try {
    const value = await fn();
    return { ok: true, value };
  } catch (err) {
    if (err instanceof ApprovalWorkflowError) {
      return {
        ok: false,
        code: err.code,
        status: err.status,
        error: err.message,
      };
    }
    throw err;
  }
}

export async function unwrapDoRpc<T>(promise: Promise<RpcOutcome<T>>): Promise<T> {
  const outcome = await promise;
  if (!outcome.ok) {
    throw new ApprovalWorkflowError(outcome.code, outcome.error, outcome.status);
  }
  return outcome.value;
}
