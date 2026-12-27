import { presets, simulatePurchase } from "../shared/presets";
import { trackConversion } from "../shared/conversion";
import { extractPdfTextBounded } from "../intake/pdf-text";
import { MondaySdkBridge, type MondayIframeContext } from "./monday-bridge";
import type {
  ApprovalItemWorkflow,
  AttachmentAsset,
  AuditChainVerification,
  AuditEventRecord,
  CompileRuleResponse,
  DecisionAction,
  MondaySyncLogEntry,
  ReminderPolicy,
  SubscriptionPlanId,
  SubscriptionState,
  TokenLedgerSummary,
  VerifyAttachmentResponse,
} from "../shared/types";

interface BoardApiSnapshot {
  session: {
    authMode: "monday_jwt" | "sandbox";
    accountId: string;
    boardId: string;
  };
  workflows: ApprovalItemWorkflow[];
  auditVerification: AuditChainVerification;
  recentAuditEvents: AuditEventRecord[];
  syncLogs: MondaySyncLogEntry[];
  activeRule: { ruleId: string; ast: unknown; createdAt: string } | null;
  reminderPolicy: ReminderPolicy;
  subscription: SubscriptionState;
  tokenLedger: TokenLedgerSummary;
}

const PERSONAS: Record<string, { userId: string; userName: string; role: string }> = {
  "Finance Lead": { userId: "usr-finance-lead", userName: "Jordan Patel", role: "Finance Lead" },
  "VP Legal": { userId: "usr-vp-legal", userName: "camille.dupont", role: "VP Legal" },
  "Brand Director": { userId: "usr-brand-dir", userName: "Sora Takahashi", role: "Brand Director" },
  "Marketing Ops": { userId: "usr-mktg-ops", userName: "Avery Chen", role: "Marketing Ops" },
  "Department Head": { userId: "usr-dept-head", userName: "Elena Rostova", role: "Department Head" },
  "Procurement Lead": { userId: "usr-proc-1", userName: "Hannah Abbott", role: "Procurement Lead" },
};

function setupFeedback() {
  for (const form of document.querySelectorAll<HTMLFormElement>(".price-feedback form")) {
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const button = form.querySelector("button")!;
      const status = form.querySelector<HTMLElement>("[role=status]")!;
      if (button.disabled) return;
      button.disabled = true;
      status.textContent = "Sending…";
      try {
        const response = await fetch("/api/price-feedback", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Object.fromEntries(new FormData(form))),
        });
        if (!response.ok) throw new Error();
        form.reset();
        status.textContent = "Thanks for sharing your price.";
      } catch {
        status.textContent = "We couldn’t send your feedback. Please try again.";
      } finally {
        button.disabled = false;
      }
    });
  }
}

class ClearApproveClientApp {
  private bridge = new MondaySdkBridge();
  private mondayCtx!: MondayIframeContext;
  private snapshot: BoardApiSnapshot | null = null;
  private selectedItemId: string = "1001";
  private selectedRole: string = "Finance Lead";
  private activeAttachment: AttachmentAsset | null = null;
  private lastCompiledRulePrompt: string = "";
  private advisorBundlePromise: Promise<void> | null = null;

  private ensureAdvisorLoaded(): Promise<void> {
    if (typeof (window as unknown as { __mountClearApproveAdvisor?: unknown }).__mountClearApproveAdvisor === "function") {
      return Promise.resolve();
    }
    if (this.advisorBundlePromise) return this.advisorBundlePromise;
    this.advisorBundlePromise = new Promise<void>((resolve, reject) => {
      const root = document.getElementById("clearapprove-workspace");
      const version = root?.dataset.advisorV ?? "";
      const script = document.createElement("script");
      script.src = version ? `/advisor-chat.js?v=${encodeURIComponent(version)}` : "/advisor-chat.js";
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Failed to load Approval Advisor bundle."));
      document.head.appendChild(script);
    });
    return this.advisorBundlePromise;
  }

  private advisorMounted = false;

  private async openAdvisorStudio(options?: {
    initialAction?: "sample" | "upload";
    initialFiles?: File[];
  }): Promise<void> {
    const shell = document.getElementById("advisor-island-shell");
    const mount = document.getElementById("advisor-island-mount");
    if (!shell || !mount) return;
    shell.hidden = false;
    if (!this.advisorMounted) {
      mount.textContent = "Loading Approval Studio & Advisor…";
    }
    shell.scrollIntoView({ behavior: "smooth", block: "nearest" });
    try {
      await this.ensureAdvisorLoaded();
      const mountFn = (window as unknown as {
        __mountClearApproveAdvisor?: (
          el: HTMLElement,
          opts?: { initialAction?: "sample" | "upload"; initialFiles?: File[] }
        ) => void;
      }).__mountClearApproveAdvisor;
      if (mountFn) {
        if (!this.advisorMounted) {
          mount.textContent = "";
          this.advisorMounted = true;
        }
        mountFn(mount, options);
      }
    } catch (err) {
      if (!this.advisorMounted) {
        mount.textContent = err instanceof Error ? err.message : "Unable to start Approval Advisor.";
      }
    }
  }

  async boot(): Promise<void> {
    setupFeedback();
    const root = document.getElementById("clearapprove-workspace");
    if (!root) return;

    const telemetry = document.querySelector('script[data-app="clearapprove-monday"]');
    const send = (url: string, body: Blob) => navigator.sendBeacon(url, body);
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-preset]")) {
      const sample = presets.find(p => p.id === button.dataset.preset);
      if (!sample) continue;
      button.addEventListener("click", () => {
        const result = simulatePurchase(sample);
        this.showResult("Sample check · " + sample.label, result.title, result.detail, sample.id);
        if (telemetry) trackConversion("sample_run", sample.id, location.pathname, send);
      });
    }
    const heroUploadBtn = document.getElementById("btn-hero-upload-packet");
    const heroFileInput = document.getElementById("hero-packet-file-input") as HTMLInputElement | null;
    heroUploadBtn?.addEventListener("click", () => {
      heroFileInput?.click();
    });
    heroFileInput?.addEventListener("change", () => {
      const snapshot = Array.from(heroFileInput.files ?? []);
      heroFileInput.value = "";
      if (snapshot.length > 0) {
        if (telemetry) trackConversion("own_data", "hero_upload", location.pathname, send);
        void this.openAdvisorStudio({ initialAction: "upload", initialFiles: snapshot });
      }
    });

    document.getElementById("btn-hero-open-advisor")?.addEventListener("click", () => {
      if (telemetry) trackConversion("sample_run", "advisor_sample_packet", location.pathname, send);
      void this.openAdvisorStudio({ initialAction: "sample" });
    });

    document.getElementById("btn-hero-run-paste")?.addEventListener("click", () => {
      const pasteEl = document.getElementById("hero-paste-input") as HTMLTextAreaElement | null;
      const raw = pasteEl?.value.trim() ?? "";
      if (!raw) {
        pasteEl?.focus();
        return;
      }
      const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const looksTabular = lines.length >= 2 && (lines[0].includes("\t") || lines[0].includes(",") || lines[0].includes(";"));
      const normalized = looksTabular && lines[0].includes("\t") && !lines[0].includes(",")
        ? lines.map((l) => l.split("\t").map((cell) => `"${cell.replace(/"/g, '""')}"`).join(",")).join("\n")
        : raw;
      const filename = looksTabular ? "pasted-approval-rows.csv" : "pasted-vendor-quote.txt";
      const mimeType = looksTabular ? "text/csv" : "text/plain";
      const file = new File([normalized], filename, { type: mimeType });
      if (telemetry) trackConversion("own_data", "hero_paste", location.pathname, send);
      void this.openAdvisorStudio({ initialAction: "upload", initialFiles: [file] });
    });

    this.setupTabs();
    this.setupDialogDrawer();
    this.mondayCtx = await this.bridge.initializeContext();
    if (this.mondayCtx.itemId) {
      this.selectedItemId = this.mondayCtx.itemId;
    }

    this.bridge.onContextUpdate((upd) => {
      if (upd.itemId && upd.itemId !== this.selectedItemId) {
        this.selectedItemId = upd.itemId;
        this.renderAll();
      }
    });

    this.wireControls();
    if (root.dataset.requiresSession === "true" && !this.mondayCtx.sessionToken) {
      this.renderStandalonePreviewState();
      return;
    }
    await this.refreshBoard();

    // Pre-run the 5-item Plain-English Rule Compiler dry-run on Board View so reviewers see live proof immediately
    const ruleTextarea = document.getElementById("rule-prompt-input") as HTMLTextAreaElement | null;
    if (ruleTextarea && ruleTextarea.value.trim()) {
      await this.runRuleCompile(false, true);
    }
  }

  private showResult(source: string, title: string, detail: string, preset?: string): void {
    for (const button of document.querySelectorAll<HTMLButtonElement>("[data-preset]")) {
      button.setAttribute("aria-pressed", String(button.dataset.preset === preset));
    }
    const panel = document.getElementById("approval-result")!;
    document.getElementById("result-source")!.textContent = source;
    document.getElementById("result-title")!.textContent = title;
    document.getElementById("result-detail")!.textContent = detail;
    panel.hidden = false;
    const headerHeight = document.querySelector(".topbar")?.clientHeight ?? 0;
    panel.style.scrollMarginBlockStart = (headerHeight + 12) + "px";
    panel.scrollIntoView({ block: "nearest" });
  }

  private buildHeaders(background = false): Record<string, string> {
    const persona = PERSONAS[this.selectedRole] ?? PERSONAS["Finance Lead"];
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Monday-Account-Id": this.mondayCtx.accountId,
      "X-Monday-Board-Id": this.mondayCtx.boardId,
      "X-Monday-User-Id": persona.userId,
      "X-Monday-User-Name": persona.userName,
      "X-Monday-User-Role": persona.role,
    };
    if (background) headers["X-ClearApprove-Background"] = "1";
    if (this.mondayCtx.sessionToken) {
      headers.Authorization = `Bearer ${this.mondayCtx.sessionToken}`;
    }
    return headers;
  }

  private showStatusBanner(message: string, tone: "info" | "success" | "danger" | "warning"): void {
    const el = document.getElementById("live-status-banner");
    if (!el) return;
    el.className = `callout callout--${tone}`;
    el.hidden = false;
    el.textContent = message;
  }

  async refreshBoard(): Promise<void> {
    try {
      const res = await fetch(
        `/api/v1/board?accountId=${encodeURIComponent(this.mondayCtx.accountId)}&boardId=${encodeURIComponent(this.mondayCtx.boardId)}`,
        { headers: this.buildHeaders() }
      );
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error ?? `HTTP ${res.status}`);
      }
      this.snapshot = (await res.json()) as BoardApiSnapshot;
      if (
        this.snapshot.workflows.length > 0 &&
        !this.snapshot.workflows.some((w) => w.itemId === this.selectedItemId)
      ) {
        this.selectedItemId = this.snapshot.workflows[0].itemId;
      }
      this.renderAll();
    } catch (err) {
      this.showStatusBanner(
        `Unable to load board approval state right now: ${err instanceof Error ? err.message : String(err)}. Check your monday.com session or retry refresh.`,
        "danger"
      );
    }
  }

  private setupTabs(): void {
    const tablist = document.querySelector(".tabs-bar");
    if (!tablist) return;
    const tabs = Array.from(tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const panels = Array.from(document.querySelectorAll<HTMLElement>('[role="tabpanel"]'));

    const activateTab = (targetTab: HTMLButtonElement, moveFocus: boolean) => {
      for (const tab of tabs) {
        const isSelected = tab === targetTab;
        tab.setAttribute("aria-selected", isSelected ? "true" : "false");
        tab.tabIndex = isSelected ? 0 : -1;
      }
      for (const panel of panels) {
        const isActivePanel = panel.getAttribute("aria-labelledby") === targetTab.id;
        if (isActivePanel) {
          panel.removeAttribute("hidden");
        } else {
          panel.setAttribute("hidden", "until-found");
        }
      }
      if (moveFocus) {
        targetTab.focus();
      }
      targetTab.scrollIntoView({ block: "nearest", inline: "nearest" });
    };

    tabs.forEach((tab, idx) => {
      tab.addEventListener("click", () => activateTab(tab, false));
      tab.addEventListener("keydown", (ev) => {
        if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
          ev.preventDefault();
          const nextIdx =
            ev.key === "ArrowRight"
              ? (idx + 1) % tabs.length
              : (idx - 1 + tabs.length) % tabs.length;
          activateTab(tabs[nextIdx], true);
        }
      });
    });

    panels.forEach((panel) => {
      panel.addEventListener("beforematch", () => {
        const ownerId = panel.getAttribute("aria-labelledby");
        const matchingTab = tabs.find((t) => t.id === ownerId);
        if (matchingTab) activateTab(matchingTab, false);
      });
    });
  }

  private setupDialogDrawer(): void {
    const dialog = document.getElementById("attachment-preview-drawer") as HTMLDialogElement | null;
    if (!dialog) return;

    const closeBtn = document.getElementById("close-drawer-btn");
    closeBtn?.addEventListener("click", () => {
      dialog.close();
    });

    dialog.addEventListener("close", () => {
      dialog.returnValue = "";
    });

    // Fallback light-dismiss where native <dialog closedby="any"> is not yet implemented (e.g. Safari)
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      dialog.addEventListener("pointerdown", (e) => {
        pressedOutside = isOutside(e);
      });
      dialog.addEventListener("pointerup", (e) => {
        if (pressedOutside && isOutside(e)) dialog.close();
      });
    }
  }

  private wireControls(): void {
    const itemSelect = document.getElementById("context-item-select") as HTMLSelectElement | null;
    itemSelect?.addEventListener("change", () => {
      this.selectedItemId = itemSelect.value;
      this.renderAll();
    });

    const roleSelect = document.getElementById("context-role-select") as HTMLSelectElement | null;
    roleSelect?.addEventListener("change", () => {
      this.selectedRole = roleSelect.value;
      this.renderAll();
    });

    const planSelect = document.getElementById("context-plan-select") as HTMLSelectElement | null;
    planSelect?.addEventListener("change", async () => {
      await this.updatePlan(planSelect.value as SubscriptionPlanId);
    });

    document.getElementById("btn-compile-dryrun")?.addEventListener("click", () => {
      void this.runRuleCompile(false);
    });

    document.getElementById("btn-compile-activate")?.addEventListener("click", () => {
      void this.runRuleCompile(true);
    });

    document.getElementById("btn-verify-audit-chain")?.addEventListener("click", () => {
      void this.verifyChainExplicitly();
    });

    document.getElementById("btn-save-reminder")?.addEventListener("click", () => {
      void this.saveReminderSettings();
    });

    document.getElementById("btn-ask-copilot")?.addEventListener("click", () => {
      void this.askDrawerCopilot();
    });

    const localFileInput = document.getElementById("local-preview-file") as HTMLInputElement | null;
    localFileInput?.addEventListener("change", () => {
      const file = localFileInput.files?.[0];
      if (file) void this.previewLocalUploadedFile(file);
    });
  }

  private renderAll(): void {
    if (!this.snapshot) return;
    this.renderContextBar();
    this.renderActiveItemView();
    this.renderBoardQueueTable();
    this.renderAuditAndSyncTables();
    this.renderGovernanceAndPlanPanel();
  }

  private renderStandalonePreviewState(): void {
    const modeBadge = document.getElementById("sdk-connection-status");
    if (modeBadge) {
      modeBadge.className = "badge badge--matched";
      modeBadge.textContent = "Interactive Sample Mode";
    }

    const itemContainer = document.getElementById("item-approval-container");
    if (itemContainer) {
      itemContainer.innerHTML = `
        <div class="callout callout--info" style="margin-block-end:0.85rem;">
          <strong>Standalone preview mode:</strong> Open ClearApprove inside a monday.com board to connect live items and sync decisions automatically.
        </div>
        <p class="card__desc" style="margin-block-end:0.85rem;">Click any sample scenario above to see the quote check, approval stages, and routing decision immediately.</p>
        <div class="btn-row">
          ${presets
            .map(
              (sample) =>
                `<button type="button" class="btn" data-inline-preset="${escapeHtml(sample.id)}">Try sample: ${escapeHtml(sample.label)}</button>`
            )
            .join("")}
        </div>
      `;
      for (const btn of itemContainer.querySelectorAll<HTMLButtonElement>("[data-inline-preset]")) {
        const sample = presets.find((p) => p.id === btn.dataset.inlinePreset);
        if (!sample) continue;
        btn.addEventListener("click", () => {
          const result = simulatePurchase(sample);
          this.showResult("Sample · " + sample.label, result.title, result.detail, sample.id);
        });
      }
    }

    const boardTbody = document.getElementById("board-queue-tbody");
    if (boardTbody) {
      boardTbody.innerHTML = presets
        .map((sample) => {
          const result = simulatePurchase(sample);
          const amountText = `$${sample.amount.toLocaleString("en-US")} USD`;
          return `
            <tr>
              <th scope="row">${escapeHtml(sample.label)}</th>
              <td>${escapeHtml(amountText)}</td>
              <td>Operations • Sample</td>
              <td><span class="badge badge--${result.title === "Blocked for review" ? "warning" : "in_review"}">${escapeHtml(result.title)}</span></td>
              <td>${escapeHtml(sample.hint)}</td>
              <td><button type="button" class="btn" data-queue-preset="${escapeHtml(sample.id)}">Run sample</button></td>
            </tr>`;
        })
        .join("");
      for (const btn of boardTbody.querySelectorAll<HTMLButtonElement>("[data-queue-preset]")) {
        const sample = presets.find((p) => p.id === btn.dataset.queuePreset);
        if (!sample) continue;
        btn.addEventListener("click", () => {
          const result = simulatePurchase(sample);
          this.showResult("Sample · " + sample.label, result.title, result.detail, sample.id);
        });
      }
    }

    const auditBadge = document.getElementById("audit-integrity-badge");
    if (auditBadge) {
      auditBadge.className = "callout callout--info";
      auditBadge.textContent = "Connect ClearApprove inside monday.com to inspect your live board's tamper-evident approval log and export CSV records.";
    }
  }

  private renderContextBar(): void {
    if (!this.snapshot) return;
    const itemSelect = document.getElementById("context-item-select") as HTMLSelectElement | null;
    if (itemSelect) {
      itemSelect.innerHTML = this.snapshot.workflows
        .map(
          (w) =>
            `<option value="${escapeHtml(w.itemId)}" ${
              w.itemId === this.selectedItemId ? "selected" : ""
            }>#${escapeHtml(w.itemId)} — ${escapeHtml(w.itemName.trim())} (${escapeHtml(
              w.mondayStatusLabel
            )})</option>`
        )
        .join("");
    }

    const planSelect = document.getElementById("context-plan-select") as HTMLSelectElement | null;
    if (planSelect) {
      planSelect.value = this.snapshot.subscription.planId;
    }

    const modeBadge = document.getElementById("sdk-connection-status");
    if (modeBadge) {
      modeBadge.textContent = this.mondayCtx.inMondayIframe
        ? `Connected to monday.com iframe (Board ${this.mondayCtx.boardId})`
        : `Sandbox · Board ${this.mondayCtx.boardId}`;
    }
  }

  private getSelectedWorkflow(): ApprovalItemWorkflow | null {
    if (!this.snapshot) return null;
    return (
      this.snapshot.workflows.find((w) => w.itemId === this.selectedItemId) ??
      this.snapshot.workflows[0] ??
      null
    );
  }

  private renderActiveItemView(): void {
    const container = document.getElementById("item-approval-container");
    if (!container) return;

    const wf = this.getSelectedWorkflow();
    if (!wf) {
      container.innerHTML = `<div class="callout callout--info">No monday.com items currently have an approval workflow on this board. Submit an item from the Board Queue tab to initialize Stage 1 review and audit tracking.</div>`;
      return;
    }

    const amountStr = formatDollarsFromCents(wf.amountCents, wf.currency);
    const budgetStr = formatDollarsFromCents(wf.budgetCents, wf.currency);
    const activeStage = wf.stages.find((s) => s.status === "active");

    const attachmentsHtml =
      wf.attachments.length === 0
        ? `<div class="callout callout--info">No vendor files are attached to this monday.com item yet. Upload a local PDF, SOW, or creative proof inside the Inline Preview Drawer to cross-check numbers against board columns.</div>`
        : wf.attachments
            .map(
              (att) => `
          <div class="stage-card" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0.75rem;">
            <div>
              <strong>${escapeHtml(att.name)}</strong>
              <span class="field-hint" style="display:block;">${escapeHtml(att.mimeType)} • ${(
                att.sizeBytes / 1024
              ).toFixed(1)} KB • Uploaded by ${escapeHtml(att.uploadedBy)}</span>
            </div>
            <button type="button" class="btn btn--primary js-open-preview-btn" data-att-id="${escapeHtml(
              att.id
            )}">
              Inspect File Side-by-Side &amp; Run Budget Cross-Check (Zero Download)
            </button>
          </div>`
            )
            .join("");

    const stagesHtml = wf.stages
      .map((stg) => {
        const isCurrent = stg.status === "active";
        const modeText =
          stg.executionMode === "sequential"
            ? "Sequential Gate"
            : stg.executionMode === "parallel_all"
              ? `Parallel Unanimous (${stg.votes.filter((v) => v.decision === "approve").length}/${stg.requiredApprovers.length} signed)`
              : "Parallel First-Responder";

        const votesList =
          stg.votes.length === 0
            ? `<p class="field-hint" style="margin:0.4rem 0 0;">Awaiting sign-off from: <strong>${escapeHtml(
                stg.requiredApprovers.join(", ")
              )}</strong> (SLA: ${stg.slaHours}h)</p>`
            : `<ul style="margin:0.45rem 0 0;padding-inline-start:1.15rem;font-size:0.8rem;">` +
              stg.votes
                .map(
                  (v) =>
                    `<li><strong>${escapeHtml(v.actorName)}</strong> (${escapeHtml(
                      v.approverRoleOrId
                    )}) — <code>${escapeHtml(v.decision.toUpperCase())}</code>: "${escapeHtml(
                      v.comment || "Verified"
                    )}"</li>`
                )
                .join("") +
              `</ul>`;

        return `
          <div class="stage-card ${isCurrent ? "stage-card--active" : ""}">
            <div class="stage-card__top">
              <div>
                <strong>${escapeHtml(stg.name)}</strong>
                <span class="field-hint" style="margin-inline-start:0.5rem;">• ${escapeHtml(modeText)}</span>
              </div>
              <span class="badge badge--${escapeHtml(stg.status)}">${escapeHtml(
                stg.status.replace(/_/g, " ").toUpperCase()
              )}</span>
            </div>
            ${votesList}
          </div>
        `;
      })
      .join("");

    const canDecide = wf.overallStatus === "in_review" && Boolean(activeStage);

    container.innerHTML = `
      <div class="card__header">
        <div>
          <span class="field-hint">monday.com Item #${escapeHtml(wf.itemId)} • Counterparty: ${escapeHtml(
            wf.counterparty
          )} • Submitted by ${escapeHtml(wf.submittedBy)}</span>
          <h2 class="card__title">${escapeHtml(wf.itemName)}</h2>
        </div>
        <span class="badge badge--${escapeHtml(wf.overallStatus)}">monday.com Status Column: ${escapeHtml(
          wf.mondayStatusLabel
        )}</span>
      </div>

      <div class="meta-grid">
        <div class="meta-tile">
          <span class="meta-tile__label">Board Amount Column</span>
          <span class="meta-tile__val">${escapeHtml(amountStr)}</span>
        </div>
        <div class="meta-tile">
          <span class="meta-tile__label">Board Budget Column</span>
          <span class="meta-tile__val">${escapeHtml(budgetStr)}</span>
        </div>
        <div class="meta-tile">
          <span class="meta-tile__label">Department &amp; Vendor Tier</span>
          <span class="meta-tile__val">${escapeHtml(wf.department)} • ${escapeHtml(
            wf.vendorTier
          )}</span>
        </div>
        <div class="meta-tile">
          <span class="meta-tile__label">Board Due Date Column</span>
          <span class="meta-tile__val">${escapeHtml(wf.dueDate)}</span>
        </div>
      </div>

      <div id="inline-item-crosscheck-banner"></div>

      <section aria-label="Attached documents available for side-by-side inspection" style="margin-block-end:1rem;">
        <h3 style="font-size:0.9rem;margin:0 0 0.45rem;">Attached SOWs, Vendor Invoices &amp; Creative Proofs</h3>
        ${attachmentsHtml}
      </section>

      <section aria-label="Multi-stage approval pipeline" style="margin-block-end:1rem;">
        <h3 style="font-size:0.9rem;margin:0 0 0.45rem;">Sequential &amp; Parallel Stage Pipeline</h3>
        <div class="stage-list">${stagesHtml}</div>
      </section>

      <section aria-label="Record stage decision and sync to monday.com" style="border-block-start:1px solid var(--border);padding-block-start:0.95rem;">
        ${
          canDecide
            ? `
          <div class="field-group" style="margin-block-end:0.75rem;">
            <label class="field-label" for="decision-rationale-input">
              Approver Decision Rationale Note (Posted directly to monday.com Item Updates &amp; recorded in the tamper-evident audit log)
            </label>
            <span class="field-hint">
              Acting as <strong>${escapeHtml(this.selectedRole)}</strong> on <strong>${escapeHtml(
                activeStage!.name
              )}</strong>. Required when pausing for revisions or rejecting so the submitter knows what to change.
            </span>
            <textarea id="decision-rationale-input" rows="2" placeholder="Example: Verified SOW deliverables and approved Stage 1 budget allocation (or cite exact over-budget line item to revise)..."></textarea>
          </div>
          <label style="display:flex;align-items:center;gap:0.45rem;font-size:0.8rem;margin-block-end:0.75rem;">
            <input type="checkbox" id="admin-override-checkbox" />
            <span>Act with Workspace Admin Role Override (permits signing on behalf of another role when an approver is out of office — recorded explicitly in the audit log)</span>
          </label>
          <div class="btn-row">
            <button type="button" class="btn btn--success" id="btn-decide-approve">
              Approve Active Stage &amp; Sync Status to monday.com
            </button>
            <button type="button" class="btn btn--warning" id="btn-decide-changes">
              Pause Stage &amp; Return to Submitter for Revision
            </button>
            <button type="button" class="btn btn--danger" id="btn-decide-reject">
              Reject Request &amp; Flip monday.com Status to Rejected
            </button>
          </div>
        `
            : `
          <div class="callout callout--info" style="margin-block-end:0.75rem;">
            This workflow is currently <strong>${escapeHtml(
              wf.mondayStatusLabel
            )}</strong> and has no active stage awaiting votes. Reopen and resubmit below if revised documents or updated board budgets are ready for Stage 1 review.
          </div>
          <button type="button" class="btn btn--primary" id="btn-resubmit-workflow">
            Reopen &amp; Resubmit Item to Stage 1 Review (Preserves Prior Audit History)
          </button>
        `
        }
      </section>
    `;

    container.querySelectorAll<HTMLButtonElement>(".js-open-preview-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const attId = btn.dataset.attId;
        const found = wf.attachments.find((a) => a.id === attId);
        if (found) void this.openPreviewDrawer(wf, found);
      });
    });

    document.getElementById("btn-decide-approve")?.addEventListener("click", () => {
      void this.submitDecision(wf.itemId, "approve");
    });
    document.getElementById("btn-decide-changes")?.addEventListener("click", () => {
      void this.submitDecision(wf.itemId, "request_changes");
    });
    document.getElementById("btn-decide-reject")?.addEventListener("click", () => {
      void this.submitDecision(wf.itemId, "reject");
    });
    document.getElementById("btn-resubmit-workflow")?.addEventListener("click", () => {
      void this.resubmitItem(wf.itemId);
    });

    if (wf.attachments[0]) {
      void this.populateInlineCrossCheckBanner(wf, wf.attachments[0]);
    }
  }

  private async populateInlineCrossCheckBanner(
    wf: ApprovalItemWorkflow,
    att: AttachmentAsset
  ): Promise<void> {
    const slot = document.getElementById("inline-item-crosscheck-banner");
    if (!slot) return;
    try {
      const res = await fetch("/api/v1/verify-attachment", {
        method: "POST",
        headers: this.buildHeaders(true),
        body: JSON.stringify({
          accountId: this.mondayCtx.accountId,
          boardId: this.mondayCtx.boardId,
          attachmentName: att.name,
          documentText: att.documentText,
          preferDeterministicOnly: true,
          columns: {
            budgetCents: wf.budgetCents,
            amountCents: wf.amountCents,
            currency: wf.currency,
            dueDate: wf.dueDate,
            counterparty: wf.counterparty,
          },
        }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as VerifyAttachmentResponse;
      slot.innerHTML = `
        <div class="callout callout--${escapeHtml(data.crossCheck.overallSeverity)}">
          <strong>Attachment-vs-Board Cross-Check (${escapeHtml(att.name)}):</strong>
          ${escapeHtml(data.crossCheck.summaryBanner)}
        </div>
      `;
    } catch {
      // Non-blocking inline check
    }
  }

  private async submitDecision(itemId: string, decision: DecisionAction, fromDrawer = false): Promise<void> {
    const noteEl = document.getElementById(
      fromDrawer ? "drawer-rationale-input" : "decision-rationale-input"
    ) as HTMLTextAreaElement | null;
    const overrideEl = document.getElementById("admin-override-checkbox") as HTMLInputElement | null;
    const comment = noteEl?.value ?? "";

    try {
      const res = await fetch(`/api/v1/items/${encodeURIComponent(itemId)}/decide`, {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify({
          decision,
          comment,
          isAdminOverride: Boolean(overrideEl?.checked) || fromDrawer,
        }),
      });
      const body = (await res.json()) as {
        error?: string;
        workflow?: ApprovalItemWorkflow;
        auditEvent?: AuditEventRecord;
      };
      if (!res.ok) {
        throw new Error(body.error ?? `Decision failed (${res.status})`);
      }

      const msg = `Recorded ${decision.toUpperCase()} on item #${itemId}. Synced monday.com Status column to "${body.workflow?.mondayStatusLabel}" and saved to the tamper-evident audit trail.`;
      this.bridge.notifyMondayToast(msg, "success");

      if (fromDrawer) {
        const dialog = document.getElementById("attachment-preview-drawer") as HTMLDialogElement | null;
        dialog?.close();
      }
      this.showResult("Approval receipt · Item #" + itemId, body.workflow?.mondayStatusLabel ?? decision, msg);
      await this.refreshBoard();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.showStatusBanner(errMsg, "danger");
      this.bridge.notifyMondayToast(errMsg, "error");
    }
  }

  private async resubmitItem(itemId: string): Promise<void> {
    try {
      const res = await fetch(`/api/v1/items/${encodeURIComponent(itemId)}/resubmit`, {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify({
          note: "Resubmitted revised package for Stage 1 re-verification.",
        }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      this.showStatusBanner(
        `Reopened item #${itemId} at Stage 1 and flipped monday.com Status column to "In Review (Resubmitted)" while preserving all prior audit hashes.`,
        "success"
      );
      await this.refreshBoard();
    } catch (err) {
      this.showStatusBanner(err instanceof Error ? err.message : String(err), "danger");
    }
  }

  private async openPreviewDrawer(wf: ApprovalItemWorkflow, att: AttachmentAsset): Promise<void> {
    this.activeAttachment = att;
    const dialog = document.getElementById("attachment-preview-drawer") as HTMLDialogElement | null;
    if (!dialog) return;

    const titleEl = document.getElementById("drawer-title");
    if (titleEl) {
      titleEl.textContent = `Side-by-Side Preview & Cross-Check: ${att.name}`;
    }

    const docViewport = document.getElementById("drawer-document-viewport");
    if (docViewport) {
      docViewport.innerHTML = att.previewMarkup;
    }

    const findingsBox = document.getElementById("drawer-crosscheck-results");
    if (findingsBox) {
      findingsBox.innerHTML = `<div class="callout callout--info">Running penny-exact currency, budget, line-item sum, counterparty, and due-date cross-checks against monday.com item #${escapeHtml(
        wf.itemId
      )}…</div>`;
    }

    const answerBox = document.getElementById("drawer-copilot-answer");
    if (answerBox) {
      answerBox.innerHTML = "";
    }

    if (!dialog.open) {
      dialog.showModal();
    }

    // Wire drawer quick decision buttons
    const approveBtn = document.getElementById("drawer-approve-btn");
    const changesBtn = document.getElementById("drawer-changes-btn");
    if (approveBtn) {
      approveBtn.onclick = () => void this.submitDecision(wf.itemId, "approve", true);
    }
    if (changesBtn) {
      changesBtn.onclick = () => void this.submitDecision(wf.itemId, "request_changes", true);
    }

    await this.executeAttachmentVerification(wf, att);
  }

  private async executeAttachmentVerification(
    wf: ApprovalItemWorkflow,
    att: AttachmentAsset,
    question?: string
  ): Promise<void> {
    const findingsBox = document.getElementById("drawer-crosscheck-results");
    const answerBox = document.getElementById("drawer-copilot-answer");
    try {
      const res = await fetch("/api/v1/verify-attachment", {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify({
          accountId: this.mondayCtx.accountId,
          boardId: this.mondayCtx.boardId,
          itemId: wf.itemId,
          attachmentName: att.name,
          documentText: att.documentText,
          question,
          columns: {
            budgetCents: wf.budgetCents,
            amountCents: wf.amountCents,
            currency: wf.currency,
            dueDate: wf.dueDate,
            counterparty: wf.counterparty,
          },
        }),
      });
      const data = (await res.json()) as VerifyAttachmentResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? `Verification failed (${res.status})`);
      }

      if (findingsBox) {
        const firstFlag =
          data.crossCheck.findings.find((f) => f.code !== "ALL_CHECKS_MATCHED") ??
          data.crossCheck.findings[0];
        const flagBtnHtml =
          data.crossCheck.overallSeverity !== "matched"
            ? `<div style="margin-block-top:0.5rem;">
                <button type="button" class="btn" style="font-size:0.78rem;padding:0.3rem 0.65rem;" data-ops-report data-ops-rule="${escapeHtml(
                  firstFlag?.code || "ATTACHMENT_MISMATCH"
                )}" data-ops-detail="${escapeHtml(data.crossCheck.summaryBanner)}">
                  Flag parsing or cross-check edge case — reports anonymized rule code to PiStack engineering
                </button>
              </div>`
            : "";
        findingsBox.innerHTML =
          `<div class="callout callout--${escapeHtml(data.crossCheck.overallSeverity)}">
            <strong>${escapeHtml(data.crossCheck.summaryBanner)}</strong>
            ${flagBtnHtml}
          </div>` +
          data.crossCheck.findings
            .map(
              (f) => `
            <div class="stage-card" style="margin-block-end:0.55rem;">
              <div class="stage-card__top">
                <strong>${escapeHtml(f.field)} (${escapeHtml(f.code)})</strong>
                <span class="badge badge--${escapeHtml(f.severity)}">${escapeHtml(
                  f.deltaFormatted
                )}</span>
              </div>
              <p style="margin:0.35rem 0 0.2rem;font-size:0.82rem;">Attachment: <strong>${escapeHtml(
                f.attachmentValue
              )}</strong> vs Board Column: <strong>${escapeHtml(f.boardColumnValue)}</strong></p>
              <p class="field-hint" style="margin:0;">${escapeHtml(f.detail)}</p>
            </div>`
            )
            .join("");
      }

      if (answerBox && data.copilotAnswer) {
        answerBox.innerHTML = `
          <div class="callout callout--info" style="margin-block-start:0.65rem;">
            <strong>Document Q&A Answer:</strong> ${escapeHtml(data.copilotAnswer)}
            <span class="field-hint" style="display:block;margin-block-start:0.3rem;">
              Source: ${data.extractionSource === "deterministic_verifier" ? "Document checks" : "AI-assisted document checks"} • Remaining Monthly Attachment Check Allowance: ${data.tokenLedger.remainingTokens.toLocaleString(
                "en-US"
              )} / ${data.tokenLedger.monthlyLimit.toLocaleString("en-US")} tokens
            </span>
          </div>
        `;
      }
    } catch (err) {
      if (findingsBox) {
        findingsBox.innerHTML = `<div class="callout callout--danger">${escapeHtml(
          err instanceof Error ? err.message : String(err)
        )}</div>`;
      }
    }
  }

  private async askDrawerCopilot(): Promise<void> {
    const wf = this.getSelectedWorkflow();
    if (!wf || !this.activeAttachment) return;
    const input = document.getElementById("drawer-copilot-input") as HTMLInputElement | null;
    const q = input?.value.trim() ?? "";
    if (!q) {
      const answerBox = document.getElementById("drawer-copilot-answer");
      if (answerBox) {
        answerBox.innerHTML = `<div class="callout callout--warning">Type a specific contract or invoice question first (for example: "Does this SOW include automatic renewal or exceed our $15,000 budget?") to check the exact clause.</div>`;
      }
      return;
    }
    await this.executeAttachmentVerification(wf, this.activeAttachment, q);
  }

  private async previewLocalUploadedFile(file: File): Promise<void> {
    const wf = this.getSelectedWorkflow();
    if (!wf) return;
    const viewport = document.getElementById("drawer-document-viewport");
    if (!viewport) return;

    if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
      const blobUrl = URL.createObjectURL(file);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pdf = extractPdfTextBounded(bytes);
      const iframe = document.createElement("iframe");
      iframe.src = blobUrl;
      iframe.title = `Inline PDF preview of ${file.name}`;
      iframe.style.cssText =
        "inline-size:100%;block-size:62vh;border:1px solid var(--border);border-radius:8px;background:#fff;";
      viewport.replaceChildren(iframe);
      if (pdf.fullText.trim()) {
        const syntheticPdf: AttachmentAsset = {
          id: `local-pdf-${Date.now()}`,
          name: file.name,
          mimeType: "application/pdf",
          previewKind: "pdf",
          sizeBytes: file.size,
          uploadedBy: "Local Browser Inspector",
          uploadedAt: new Date().toISOString(),
          documentText: pdf.fullText,
          previewMarkup: "",
        };
        this.activeAttachment = syntheticPdf;
        await this.executeAttachmentVerification(wf, syntheticPdf);
      }
      return;
    }

    if (file.type.startsWith("image/")) {
      const blobUrl = URL.createObjectURL(file);
      viewport.innerHTML = `<figure class="doc-sheet"><img src="${blobUrl}" alt="Inline preview of ${escapeHtml(
        file.name
      )}" style="max-inline-size:100%;block-size:auto;display:block;margin-inline:auto;" /></figure>`;
      return;
    }

    const text = await file.text();
    const synthetic: AttachmentAsset = {
      id: `local-${Date.now()}`,
      name: file.name,
      mimeType: file.type || "text/plain",
      previewKind: "document",
      sizeBytes: file.size,
      uploadedBy: "Local Browser Inspector",
      uploadedAt: new Date().toISOString(),
      documentText: text,
      previewMarkup: `<article class="doc-sheet"><h3>${escapeHtml(
        file.name
      )}</h3><pre style="white-space:pre-wrap;font-size:0.8rem;">${escapeHtml(
        text.slice(0, 8000)
      )}</pre></article>`,
    };
    this.activeAttachment = synthetic;
    viewport.innerHTML = synthetic.previewMarkup;
    await this.executeAttachmentVerification(wf, synthetic);
  }

  private renderBoardQueueTable(): void {
    const tbody = document.getElementById("board-queue-tbody");
    if (!tbody || !this.snapshot) return;

    tbody.innerHTML = this.snapshot.workflows
      .map((wf) => {
        const stageSummary = wf.stages
          .map((s) => `${s.requiredApprovers.join(" + ")} [${s.status}]`)
          .join(" → ");
        return `
          <tr>
            <th scope="row">#${escapeHtml(wf.itemId)} — ${escapeHtml(wf.itemName.trim())}</th>
            <td>${escapeHtml(formatDollarsFromCents(wf.amountCents, wf.currency))} / Budget ${escapeHtml(
              formatDollarsFromCents(wf.budgetCents, wf.currency)
            )}</td>
            <td>${escapeHtml(wf.department)} (${escapeHtml(wf.vendorTier)})</td>
            <td><span class="badge badge--${escapeHtml(wf.overallStatus)}">${escapeHtml(
              wf.mondayStatusLabel
            )}</span></td>
            <td>${escapeHtml(stageSummary)}</td>
            <td>
              <button type="button" class="btn js-focus-item-btn" data-item-id="${escapeHtml(
                wf.itemId
              )}">
                Open Item Pipeline &amp; File Preview
              </button>
            </td>
          </tr>
        `;
      })
      .join("");

    tbody.querySelectorAll<HTMLButtonElement>(".js-focus-item-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.itemId) {
          this.selectedItemId = btn.dataset.itemId;
          this.renderAll();
          const itemTab = document.getElementById("tab-item-view") as HTMLButtonElement | null;
          itemTab?.click();
        }
      });
    });
  }

  private async runRuleCompile(saveRule: boolean, background = false): Promise<void> {
    const textarea = document.getElementById("rule-prompt-input") as HTMLTextAreaElement | null;
    const proofTbody = document.getElementById("routing-proof-tbody");
    const astPre = document.getElementById("compiled-ast-pre");
    const metaEl = document.getElementById("rule-compiler-meta");
    if (!textarea || !proofTbody) return;

    const prompt = textarea.value.trim();
    this.lastCompiledRulePrompt = prompt;

    try {
      const res = await fetch("/api/v1/compile-rule", {
        method: "POST",
        headers: this.buildHeaders(background),
        body: JSON.stringify({
          accountId: this.mondayCtx.accountId,
          boardId: this.mondayCtx.boardId,
          prompt,
          saveRule,
        }),
      });
      const data = (await res.json()) as CompileRuleResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? `Rule compiler error (${res.status})`);
      }

      if (metaEl) {
        metaEl.innerHTML = `Compiled via <strong>${data.compilerSource === "workers_ai" ? "AI assistance" : "policy rules"}</strong> • Policy Validation: <strong>PASSED</strong> • ${
          data.savedRuleId
            ? `Active Board Policy ID: <code>${escapeHtml(data.savedRuleId)}</code>`
            : "Dry-Run Preview (not yet activated on new items)"
        }`;
      }

      proofTbody.innerHTML = data.proofTable
        .map(
          (row) => `
          <tr>
            <th scope="row">#${escapeHtml(row.itemId)} — ${escapeHtml(row.itemName)}</th>
            <td>${escapeHtml(row.amountFormatted)}</td>
            <td>${escapeHtml(row.department)} • ${escapeHtml(row.vendorTier)}</td>
            <td>${escapeHtml(row.beforeSummary)}</td>
            <td><strong>${escapeHtml(row.afterSummary)}</strong></td>
            <td>
              <span class="badge badge--${
                row.afterMode === "auto_approve"
                  ? "approved"
                  : row.changed
                    ? "in_review"
                    : "matched"
              }">${escapeHtml(row.impactNote)}</span>
            </td>
          </tr>`
        )
        .join("");

      if (astPre) {
        astPre.textContent = JSON.stringify(data.ast, null, 2);
      }

      if (saveRule) {
        this.showStatusBanner(
          `Activated compiled routing policy (${data.savedRuleId}) for future monday.com items and recorded activation in the audit log.`,
          "success"
        );
        await this.refreshBoard();
      }
    } catch (err) {
      this.showStatusBanner(err instanceof Error ? err.message : String(err), "danger");
    }
  }

  private renderAuditAndSyncTables(): void {
    if (!this.snapshot) return;
    const badge = document.getElementById("audit-integrity-badge");
    if (badge) {
      const v = this.snapshot.auditVerification;
      badge.className = `callout callout--${v.valid ? "matched" : "danger"}`;
      badge.innerHTML = v.valid
        ? `<strong>Audit Log Verified Intact:</strong> ${v.checkedEvents} recorded events verified with zero tampering detected. Zero historical data lockouts on any subscription tier.`
        : `<strong>Tamper Alert at Event #${v.brokenAtSeq}:</strong> ${escapeHtml(
            v.brokenReason ?? "Digest mismatch"
          )}`;
    }

    const auditTbody = document.getElementById("audit-ledger-tbody");
    if (auditTbody) {
      auditTbody.innerHTML = this.snapshot.recentAuditEvents
        .map(
          (ev) => `
          <tr>
            <th scope="row">#${ev.seq} (${escapeHtml(ev.itemId)})</th>
            <td><code>${escapeHtml(ev.eventType)}</code> • <strong>${escapeHtml(
              ev.decision
            )}</strong></td>
            <td>${escapeHtml(ev.actorName)}</td>
            <td>${escapeHtml(ev.comment)}</td>
            <td><code title="Prev: ${escapeHtml(ev.prevHash)}">${escapeHtml(
              ev.eventHash.slice(0, 18)
            )}…</code></td>
            <td>${escapeHtml(ev.createdAt.replace("T", " ").slice(0, 19))} UTC</td>
          </tr>`
        )
        .join("");
    }

    const syncTbody = document.getElementById("monday-sync-tbody");
    if (syncTbody) {
      syncTbody.innerHTML =
        this.snapshot.syncLogs.length === 0
          ? `<tr><th scope="row">No outbound mutations yet</th><td colspan="4">Approve, request revisions, or reject any stage in the Item Pipeline tab to inspect exact two-way monday.com <code>create_update</code> and <code>change_simple_column_value</code> payloads here.</td></tr>`
          : this.snapshot.syncLogs
              .map(
                (log) => `
              <tr>
                <th scope="row">Item #${escapeHtml(log.itemId)}</th>
                <td><code>${escapeHtml(log.operation)}</code></td>
                <td>${escapeHtml(log.targetColumnOrFeed)}</td>
                <td>${escapeHtml(log.newValueSummary)}</td>
                <td><span class="badge badge--${
                  log.deliveryMode === "synced_live" ? "approved" : "in_review"
                }">${escapeHtml(log.deliveryMode)}</span></td>
              </tr>`
              )
              .join("");
    }
  }

  private renderGovernanceAndPlanPanel(): void {
    if (!this.snapshot) return;
    const subSummary = document.getElementById("subscription-ledger-summary");
    if (subSummary) {
      const sub = this.snapshot.subscription;
      const led = this.snapshot.tokenLedger;
      const seatLimitText = sub.maxUsers === -1 ? "Unlimited" : `${sub.maxUsers}`;
      subSummary.innerHTML = `
        <div class="meta-grid">
          <div class="meta-tile">
            <span class="meta-tile__label">Active monday.com Plan</span>
            <span class="meta-tile__val">${escapeHtml(sub.planId.toUpperCase())} (${escapeHtml(
              sub.source
            )})</span>
          </div>
          <div class="meta-tile">
            <span class="meta-tile__label">Active Decision Seats</span>
            <span class="meta-tile__val">${sub.activeUsers.length} / ${seatLimitText}</span>
          </div>
          <div class="meta-tile">
            <span class="meta-tile__label">Monthly Attachment Check Allowance (${escapeHtml(
              led.monthKey
            )})</span>
            <span class="meta-tile__val">${led.totalTokens.toLocaleString(
              "en-US"
            )} / ${led.monthlyLimit.toLocaleString("en-US")}</span>
          </div>
          <div class="meta-tile">
            <span class="meta-tile__label">Historical Audit Export Access</span>
            <span class="meta-tile__val" style="color:var(--success);">ALWAYS UNLOCKED</span>
          </div>
        </div>
      `;
    }

    const hrsInput = document.getElementById("reminder-hours-input") as HTMLInputElement | null;
    const roleInput = document.getElementById("reminder-role-input") as HTMLInputElement | null;
    if (hrsInput) hrsInput.value = String(this.snapshot.reminderPolicy.intervalHours);
    if (roleInput) roleInput.value = this.snapshot.reminderPolicy.escalateToRole;
  }

  private async updatePlan(planId: SubscriptionPlanId): Promise<void> {
    try {
      const res = await fetch("/api/v1/subscription", {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify({ planId }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.showStatusBanner(
        `Switched workspace subscription tier to "${planId.toUpperCase()}". Notice that historical audit trail inspection and CSV export remain 100% unlocked even on Free Starter.`,
        "info"
      );
      await this.refreshBoard();
    } catch (err) {
      this.showStatusBanner(err instanceof Error ? err.message : String(err), "danger");
    }
  }

  private async verifyChainExplicitly(): Promise<void> {
    await this.refreshBoard();
    if (this.snapshot?.auditVerification.valid) {
      this.showStatusBanner(
        `Verified all ${this.snapshot.auditVerification.checkedEvents} audit events: zero tampering detected.`,
        "success"
      );
    }
  }

  private async saveReminderSettings(): Promise<void> {
    const hrsInput = document.getElementById("reminder-hours-input") as HTMLInputElement | null;
    const roleInput = document.getElementById("reminder-role-input") as HTMLInputElement | null;
    const hours = Number(hrsInput?.value ?? 24);
    const role = roleInput?.value ?? "VP Finance";

    try {
      const res = await fetch("/api/v1/reminders", {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify({
          intervalHours: hours,
          escalateToRole: role,
          notifyMondayBell: true,
          enabled: true,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.showStatusBanner(
        `Scheduled SLA reminder every ${hours} hour(s) escalating overdue reviews to ${role} via monday.com Bell Notification.`,
        "success"
      );
      await this.refreshBoard();
    } catch (err) {
      this.showStatusBanner(err instanceof Error ? err.message : String(err), "danger");
    }
  }
}

function formatDollarsFromCents(cents: number, currency: string): string {
  const dollars = cents / 100;
  return `$${dollars.toLocaleString("en-US", {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
}

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

if (typeof document !== "undefined") {
  const app = new ClearApproveClientApp();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => void app.boot());
  } else {
    void app.boot();
  }
}
