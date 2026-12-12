export interface MondayIframeContext {
  inMondayIframe: boolean;
  sessionToken: string | null;
  accountId: string;
  boardId: string;
  itemId: string | null;
  userId: string;
  theme: string;
}

interface PendingSdkRequest {
  resolve: (data: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Lightweight monday-sdk-js postMessage protocol client with zero external iframe lockups.
 * Works identically inside a live monday.com Item/Board View iframe AND standalone in any browser.
 */
export class MondaySdkBridge {
  private readonly pending = new Map<string, PendingSdkRequest>();
  private readonly inIframe: boolean;
  private contextListeners: Array<(ctx: Partial<MondayIframeContext>) => void> = [];

  constructor() {
    this.inIframe = typeof window !== "undefined" && window.self !== window.top;
    if (typeof window !== "undefined") {
      window.addEventListener("message", (ev) => this.handleParentMessage(ev));
    }
  }

  isEmbeddedInMonday(): boolean {
    return this.inIframe;
  }

  onContextUpdate(cb: (ctx: Partial<MondayIframeContext>) => void): void {
    this.contextListeners.push(cb);
  }

  private handleParentMessage(event: MessageEvent): void {
    const payload = event.data;
    if (!payload || typeof payload !== "object") return;

    const reqId = typeof payload.requestId === "string" ? payload.requestId : null;
    if (reqId && this.pending.has(reqId)) {
      const entry = this.pending.get(reqId)!;
      clearTimeout(entry.timer);
      this.pending.delete(reqId);
      entry.resolve(payload.data);
      return;
    }

    if (payload.method === "events" && payload.type === "context" && payload.data) {
      const d = payload.data as Record<string, unknown>;
      const mapped: Partial<MondayIframeContext> = {
        boardId: d.boardId ? String(d.boardId) : undefined,
        itemId: d.itemId ? String(d.itemId) : undefined,
        theme: typeof d.theme === "string" ? d.theme : undefined,
      };
      for (const listener of this.contextListeners) {
        listener(mapped);
      }
    }
  }

  private callParent(method: string, args?: unknown, timeoutMs: number = 900): Promise<unknown> {
    if (!this.inIframe || typeof window === "undefined") {
      return Promise.resolve(null);
    }

    const requestId = `ca-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve(null);
      }, timeoutMs);

      this.pending.set(requestId, { resolve, timer });
      window.parent.postMessage(
        {
          method,
          args,
          requestId,
          version: "0.5.6",
        },
        "*"
      );
    });
  }

  async initializeContext(): Promise<MondayIframeContext> {
    const url = new URL(window.location.href);
    const defaultBoard = url.searchParams.get("boardId") ?? "board-procurement-2027";
    const defaultAccount = url.searchParams.get("accountId") ?? "demo-acct-100";
    const defaultItem = url.searchParams.get("itemId");

    if (!this.inIframe) {
      return {
        inMondayIframe: false,
        sessionToken: null,
        accountId: defaultAccount,
        boardId: defaultBoard,
        itemId: defaultItem,
        userId: "usr-finance-lead",
        theme: "light",
      };
    }

    // Subscribe to context changes inside monday.com
    void this.callParent("listen", { type: "context" }, 400);

    const [rawCtx, rawToken] = await Promise.all([
      this.callParent("get", "context", 900),
      this.callParent("get", "sessionToken", 900),
    ]);

    const ctxObj = (rawCtx && typeof rawCtx === "object" ? rawCtx : {}) as Record<string, unknown>;
    const userObj = (ctxObj.user && typeof ctxObj.user === "object" ? ctxObj.user : {}) as Record<
      string,
      unknown
    >;
    const acctObj = (
      ctxObj.account && typeof ctxObj.account === "object" ? ctxObj.account : {}
    ) as Record<string, unknown>;

    const boardIds = Array.isArray(ctxObj.boardIds) ? ctxObj.boardIds : [];

    return {
      inMondayIframe: true,
      sessionToken: typeof rawToken === "string" && rawToken.length > 10 ? rawToken : null,
      accountId: String(acctObj.id ?? ctxObj.accountId ?? defaultAccount),
      boardId: String(ctxObj.boardId ?? boardIds[0] ?? defaultBoard),
      itemId: ctxObj.itemId ? String(ctxObj.itemId) : defaultItem,
      userId: String(userObj.id ?? "usr-finance-lead"),
      theme: typeof ctxObj.theme === "string" ? ctxObj.theme : "light",
    };
  }

  notifyMondayToast(message: string, type: "success" | "error" | "info" = "success"): void {
    if (!this.inIframe) return;
    void this.callParent("execute", {
      type: "notice",
      params: { message, type, timeout: 5000 },
    });
  }
}
