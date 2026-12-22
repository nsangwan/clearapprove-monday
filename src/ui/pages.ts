import { feedback, retention } from "./feedback";
import { presets } from "../shared/presets";
import { CLIENT_BUNDLE_ETAG } from "./client-bundle.generated";
import { CLEARAPPROVE_BASE_URL, renderDemoVideoBodyHtml, renderPricingBodyHtml, SUPPORT_EMAIL } from "./marketplace";

export const OPS_BEACON = '<script defer src="https://ops.pistacks.com/beacon.js" data-app="clearapprove-monday"></script>';

export type ActiveRouteKey =
  | "overview"
  | "item-view"
  | "board-view"
  | "pricing"
  | "demo-video"
  | "how-to-use"
  | "privacy"
  | "terms"
  | "support";

function renderDocumentShell(params: {
  title: string;
  description: string;
  activeRoute: ActiveRouteKey;
  bodyHtml: string;
  includeClientBundle?: boolean;
}): string {
  const navItem = (href: string, key: ActiveRouteKey, label: string) =>
    `<a class="nav-pill" href="${href}"${
      params.activeRoute === key ? ' aria-current="page"' : ""
    }>${label}</a>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(params.title)}</title>
  <meta name="description" content="${escapeHtml(params.description)}" />
  <link rel="canonical" href="${CLEARAPPROVE_BASE_URL}/${params.activeRoute === "overview" ? "" : params.activeRoute}" />
  <link rel="icon" href="data:," />
  <link rel="stylesheet" href="/styles.css" />
</head>
<body>
  <header class="topbar">
    <div class="topbar__inner">
      <a class="brand" href="/" aria-label="ClearApprove for monday.com Workspace Home">
        <span class="brand__mark" aria-hidden="true">CA</span>
        <span>
          <span class="brand__title">ClearApprove for monday.com</span>
          <span class="brand__subtitle">Inline Document Preview • Deterministic AI Cross-Check • Never-Locked SHA-256 Audit</span>
        </span>
      </a>
      <nav class="nav-links" aria-label="ClearApprove application views and monday.com Marketplace policies">
        ${navItem("/", "overview", "Live Workspace Overview")}
        ${navItem("/item-view", "item-view", "monday Item View")}
        ${navItem("/board-view", "board-view", "monday Board View & Rule Compiler")}
        ${navItem("/pricing", "pricing", "monday Pricing")}
        ${navItem("/demo-video", "demo-video", "3-Step Demo Walkthrough")}
        ${navItem("/how-to-use", "how-to-use", "How to Use Guide")}
        ${navItem("/privacy", "privacy", "Privacy Policy")}
        ${navItem("/terms", "terms", "Terms & Zero-Lockout SLA")}
        ${navItem("/support", "support", "Customer Support")}
      </nav>
    </div>
  </header>

  <main class="shell">
    ${params.bodyHtml}
  </main>

  <footer class="footer-bar">
    <span>${retention}</span>
    <span>ClearApprove for monday.com v1.0.0 • Powered by Cloudflare Workers, SQLite Durable Objects &amp; Deterministic Rule ASTs</span>
    <span>
      <a href="https://pistacks.com">PiStack</a> •
      <a href="/pricing">Native monday Pricing</a> •
      <a href="/demo-video">3-Step Demo Video</a> •
      <a href="/monday-app-manifest.json">Inspect monday-app-manifest.json</a> •
      <a href="/api/v1/audit/export.csv">Download Board SHA-256 Audit CSV (Always Unlocked)</a> •
      <a href="/privacy">Privacy Policy</a> •
      <a href="/how-to-use">How to Use</a> •
      <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>
    </span>
  </footer>
  ${
    params.includeClientBundle
      ? `<script src="/app.js?v=${encodeURIComponent(CLIENT_BUNDLE_ETAG)}" defer></script>`
      : ""
  }
  ${OPS_BEACON}
</body>
</html>`;
}

export function renderWorkspacePage(
  mode: "overview" | "item-view" | "board-view",
  requiresSession = false
): string {
  const defaultTab = mode === "board-view" ? "board" : "item";
  const defaultPrompt =
    "If Amount > 10000 or Vendor Tier is New, require Finance Lead then VP Legal; if under 1000 and Department is Engineering, auto-approve";

  const heroIntro =
    mode === "overview"
      ? `
    <section class="card purchase-demo">
      <div class="card__header">
        <strong>Operations &amp; Finance</strong>
        <span class="badge badge--in_review" id="sdk-connection-status">Connecting to monday.com…</span>
      </div>
      <h1>Route purchases and catch quote mismatches on monday.com</h1>
      <p>ClearApprove verifies attachments with AI, routes requests through multiple approval levels using deterministic rules, and seals each decision in an immutable approval receipt on your board.</p>
      <p><strong>Run a sample in one click.</strong> See the quote check and approval decision instantly. Your board stays unchanged.</p>
      <div class="purchase-options">
        ${presets.map(sample => `
          <button type="button" data-preset="${sample.id}" aria-controls="approval-result" aria-pressed="false">
            <strong>${sample.label}</strong><span>${sample.hint} →</span>
          </button>`).join("")}
      </div>
    </section>`
      : `<div style="display:flex;justify-content:space-between;align-items:center;margin-block-end:0.75rem;flex-wrap:wrap;gap:0.5rem;">
          <h1 style="margin:0;font-size:1.2rem;">${
            mode === "item-view"
              ? "ClearApprove Item Approval Pipeline & Inline Document Verifier"
              : "ClearApprove Board Queue, Plain-English Rule Compiler & SHA-256 Audit Ledger"
          }</h1>
          <span class="badge badge--in_review" id="sdk-connection-status">Connecting monday-sdk-js context…</span>
        </div>`;

  const bodyHtml = `
    <div id="clearapprove-workspace" data-requires-session="${requiresSession}">
      ${heroIntro}
      <section id="approval-result" class="card approval-result" hidden aria-label="Approval result">
        <div role="status">
          <strong id="result-source"></strong>
          <h2 id="result-title"></h2>
          <p id="result-detail"></p>
        </div>
        <aside>
          <h2>ClearApprove Pro</h2>
          <ul>
            <li>Multi-tier Finance, Legal &amp; Executive approval chains across unlimited monday.com boards</li>
            <li>Included Cloudflare Workers AI attachment and quote mismatch checks with 0 monday AI credits required</li>
            <li>Cryptographic SHA-256 audit trail and immutable approval certificates for SOC 2 and finance audits</li>
          </ul>
          <a class="btn btn--primary" href="/monday-pricing" data-upgrade-cta="post-approval-result">View Pro pricing on monday.com</a>
          ${feedback}
        </aside>
      </section>

      <div id="live-status-banner" class="callout callout--info" hidden></div>

      <section class="context-bar" aria-label="Active monday.com item, approver persona, and subscription tier controls">
        <div class="field-group">
          <label class="field-label" for="context-item-select">
            Selected monday.com Board Item (Switches active pipeline, attachments &amp; audit trail)
          </label>
          <select id="context-item-select">
            <option value="1001">#1001 — Q1 Cloud Security Penetration Test SOW (Loading…)</option>
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="context-role-select">
            Active Approver Role Persona (Tests sequential &amp; parallel stage authorization gates)
          </label>
          <select id="context-role-select">
            <option value="Finance Lead">Jordan Patel — Finance Lead (Stage 1 Gate)</option>
            <option value="VP Legal">Camille Dupont — VP Legal (Stage 2 Gate)</option>
            <option value="Brand Director">Sora Takahashi — Brand Director (Parallel Sign-Off 1/2)</option>
            <option value="Marketing Ops">Avery Chen — Marketing Ops (Parallel Sign-Off 2/2)</option>
            <option value="Department Head">Elena Rostova — Department Head</option>
            <option value="Procurement Lead">Hannah Abbott — Procurement Lead</option>
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="context-plan-select">
            monday.com Monetization Tier Simulator (Verifies seat caps &amp; zero historical audit lockout)
          </label>
          <select id="context-plan-select">
            <option value="free">Free Starter ($0/mo • ≤3 seats • Audit CSV Always Unlocked)</option>
            <option value="team">Team ($19/mo • ≤15 seats • 150k AI tokens/mo)</option>
            <option value="pro" selected>Pro ($39/mo • ≤50 seats • 500k AI tokens/mo)</option>
            <option value="enterprise">Enterprise ($79/mo • Unlimited seats • 2M AI tokens/mo)</option>
          </select>
        </div>
      </section>

      <div class="tabs-bar" role="tablist" aria-label="ClearApprove workflow sections">
        <button type="button" role="tab" id="tab-item-view" aria-selected="${
          defaultTab === "item" ? "true" : "false"
        }" tabindex="${defaultTab === "item" ? "0" : "-1"}">
          1. Item Pipeline &amp; Inline File Verifier
        </button>
        <button type="button" role="tab" id="tab-board-view" aria-selected="${
          defaultTab === "board" ? "true" : "false"
        }" tabindex="${defaultTab === "board" ? "0" : "-1"}">
          2. Board Queue &amp; Plain-English Rule Compiler
        </button>
        <button type="button" role="tab" id="tab-audit-view" aria-selected="false" tabindex="-1">
          3. SHA-256 Audit Ledger, Monday Two-Way Sync &amp; SLA Alarms
        </button>
      </div>

      <!-- TAB PANEL 1: ITEM VIEW -->
      <div role="tabpanel" id="panel-item-view" aria-labelledby="tab-item-view"${
        defaultTab === "item" ? "" : ' hidden="until-found"'
      }>
        <div class="tabpanel-inner">
          <div class="card" id="item-approval-container">
            <p class="card__desc">Loading active monday.com item approval stages, attachment cross-check status, and decision controls…</p>
          </div>
        </div>
      </div>

      <!-- TAB PANEL 2: BOARD VIEW & PLAIN-ENGLISH RULE COMPILER -->
      <div role="tabpanel" id="panel-board-view" aria-labelledby="tab-board-view"${
        defaultTab === "board" ? "" : ' hidden="until-found"'
      }>
        <div class="tabpanel-inner">
          <section class="card">
            <div class="card__header">
              <div>
                <h2 class="card__title">Board-Wide Approval Queue Across All monday.com Items</h2>
                <p class="card__desc">Compare item amounts against approved board budgets, inspect current sequential or parallel stage bottlenecks, and jump directly into side-by-side file review.</p>
              </div>
              <a class="btn" href="/api/v1/audit/export.csv">
                Download Full Board SHA-256 Audit CSV (Never Locked Out)
              </a>
            </div>
            <div tabindex="0" role="region" aria-labelledby="board-queue-caption" class="table-wrapper">
              <table class="data-table" style="--label-2:'Amount vs Budget';--label-3:'Dept & Tier';--label-4:'Monday Status';--label-5:'Stage Pipeline';--label-6:'Action';">
                <caption id="board-queue-caption">Live monday.com board approval queue with stage progress and synced status column values</caption>
                <thead>
                  <tr>
                    <th scope="col">monday.com Item</th>
                    <th scope="col">Amount vs Budget</th>
                    <th scope="col">Department &amp; Vendor Tier</th>
                    <th scope="col">Synced Status Column</th>
                    <th scope="col">Active Stage Pipeline</th>
                    <th scope="col">Inspect Item</th>
                  </tr>
                </thead>
                <tbody id="board-queue-tbody">
                  <tr><th scope="row">Loading board items…</th><td colspan="5">Fetching SQLite Durable Object workflows…</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="card">
            <div class="card__header">
              <div>
                <h2 class="card__title">Plain-English Approval Routing Rule Compiler + 5-Item Dry-Run Proof Table</h2>
                <p class="card__desc">
                  Describe your company's approval policy in plain English. ClearApprove compiles a strict, validated JSON Rule AST (zero <code>eval()</code>) via Cloudflare Workers AI + deterministic parser fallback and proves its exact Before → After routing impact across 5 board items before you activate it.
                </p>
              </div>
            </div>

            <div class="field-group" style="margin-block-end:0.8rem;">
              <label class="field-label" for="rule-prompt-input">
                Plain-English Approval Routing Policy (Supports numeric thresholds, OR/AND logic, Vendor Tier, Department, sequential "then" chains, parallel stages &amp; auto-approve)
              </label>
              <textarea id="rule-prompt-input" rows="3">${escapeHtml(defaultPrompt)}</textarea>
              <span class="field-hint" id="rule-compiler-meta">Ready to compile typed JSON Rule AST and dry-run against 5 board items.</span>
            </div>

            <div class="btn-row" style="margin-block-end:1rem;">
              <button type="button" class="btn btn--primary" id="btn-compile-dryrun">
                Compile Policy to Safe JSON AST &amp; Dry-Run Against 5 Board Items
              </button>
              <button type="button" class="btn btn--success" id="btn-compile-activate">
                Activate Compiled Policy on Board &amp; Seal Activation in SHA-256 Audit Trail
              </button>
            </div>

            <div tabindex="0" role="region" aria-labelledby="proof-table-caption" class="table-wrapper" style="margin-block-end:1rem;">
              <table class="data-table" style="--label-2:'Item Amount';--label-3:'Dept & Tier';--label-4:'Before Route';--label-5:'After Compiled Route';--label-6:'Policy Impact';">
                <caption id="proof-table-caption">Deterministic 5-item Before → After Routing Proof Table generated from compiled Rule AST</caption>
                <thead>
                  <tr>
                    <th scope="col">Board Item</th>
                    <th scope="col">Amount</th>
                    <th scope="col">Dept &amp; Vendor Tier</th>
                    <th scope="col">Before Route</th>
                    <th scope="col">After Compiled Route</th>
                    <th scope="col">Deterministic Impact Proof</th>
                  </tr>
                </thead>
                <tbody id="routing-proof-tbody">
                  <tr><th scope="row">Awaiting dry-run…</th><td colspan="5">Click "Compile Policy to Safe JSON AST &amp; Dry-Run Against 5 Board Items" to view item-by-item routing changes.</td></tr>
                </tbody>
              </table>
            </div>

            <details>
              <summary style="cursor:pointer;font-weight:700;font-size:0.84rem;">
                Inspect Compiled Typed JSON Rule AST (Validated schema, zero dynamic code execution)
              </summary>
              <pre class="code-box" id="compiled-ast-pre">{}</pre>
            </details>
          </section>
        </div>
      </div>

      <!-- TAB PANEL 3: AUDIT LEDGER, MONDAY TWO-WAY SYNC & SLA ALARMS -->
      <div role="tabpanel" id="panel-audit-view" aria-labelledby="tab-audit-view" hidden="until-found">
        <div class="tabpanel-inner">
          <section class="card">
            <div class="card__header">
              <div>
                <h2 class="card__title">Immutable SHA-256 Tamper-Evident Decision Audit Trail (Zero Historical Lockout)</h2>
                <p class="card__desc">Every submission, stage vote, attachment cross-check, policy change, and SLA escalation is chained cryptographically in your isolated SQLite Durable Object and exportable on every plan.</p>
              </div>
              <div class="btn-row">
                <button type="button" class="btn" id="btn-verify-audit-chain">
                  Re-Verify Entire SHA-256 Hash Chain from Genesis
                </button>
                <a class="btn btn--primary" href="/api/v1/audit/export.csv">
                  Export Verified SHA-256 Audit CSV (Always Unlocked)
                </a>
              </div>
            </div>

            <div id="audit-integrity-badge" class="callout callout--matched">
              Verifying cryptographic SHA-256 audit hash chain…
            </div>

            <div tabindex="0" role="region" aria-labelledby="audit-table-caption" class="table-wrapper">
              <table class="data-table" style="--label-2:'Event & Decision';--label-3:'Actor';--label-4:'Rationale';--label-5:'SHA-256 Seal';--label-6:'Timestamp';">
                <caption id="audit-table-caption">Tamper-evident SHA-256 chained approval audit log</caption>
                <thead>
                  <tr>
                    <th scope="col">Seq &amp; Item</th>
                    <th scope="col">Event &amp; Decision</th>
                    <th scope="col">Actor</th>
                    <th scope="col">Rationale / Outcome</th>
                    <th scope="col">SHA-256 Event Hash</th>
                    <th scope="col">Recorded At</th>
                  </tr>
                </thead>
                <tbody id="audit-ledger-tbody"></tbody>
              </table>
            </div>
          </section>

          <div class="grid-two" style="margin-block-start:1.1rem;">
            <section class="card">
              <h2 class="card__title">Automatic Two-Way monday.com GraphQL Sync Log</h2>
              <p class="card__desc" style="margin-block-end:0.8rem;">
                Records every outbound <code>create_update</code> audit note and <code>change_simple_column_value</code> Status column flip sent to <code>https://api.monday.com/v2</code>.
              </p>
              <div tabindex="0" role="region" aria-labelledby="sync-log-caption" class="table-wrapper">
                <table class="data-table" style="--label-2:'GraphQL Mutation';--label-3:'Target';--label-4:'Synced Value';--label-5:'Delivery';">
                  <caption id="sync-log-caption">Outbound monday.com GraphQL v2 mutation log</caption>
                  <thead>
                    <tr>
                      <th scope="col">Item</th>
                      <th scope="col">Mutation</th>
                      <th scope="col">Target</th>
                      <th scope="col">Synced Value</th>
                      <th scope="col">Mode</th>
                    </tr>
                  </thead>
                  <tbody id="monday-sync-tbody"></tbody>
                </table>
              </div>
            </section>

            <section class="card">
              <h2 class="card__title">Monetization Ledger &amp; Durable Object SLA Reminder Policy</h2>
              <p class="card__desc">Track monthly Workers AI token consumption and configure automated Durable Object alarm reminders for stalled stages.</p>
              <div id="subscription-ledger-summary"></div>

              <div class="field-group" style="margin-block-end:0.7rem;">
                <label class="field-label" for="reminder-hours-input">
                  Overdue Stage Reminder Interval in Hours (Triggers Durable Object <code>alarm()</code> &amp; monday.com Bell Notification)
                </label>
                <input type="number" id="reminder-hours-input" min="1" max="168" value="24" />
              </div>

              <div class="field-group" style="margin-block-end:0.85rem;">
                <label class="field-label" for="reminder-role-input">
                  Escalation Fallback Role (Notified alongside active approvers when SLA timer elapses)
                </label>
                <input type="text" id="reminder-role-input" value="VP Finance" />
              </div>

              <button type="button" class="btn btn--primary" id="btn-save-reminder">
                Save SLA Reminder Schedule &amp; Arm Durable Object Alarm
              </button>
            </section>
          </div>
        </div>
      </div>

      <!-- MODERN WEB GUIDANCE: Native <dialog> Side-by-Side Inline Document Preview & AI Verifier Drawer -->
      <dialog id="attachment-preview-drawer" class="preview-drawer" closedby="any" aria-labelledby="drawer-title">
        <header class="drawer-header">
          <div>
            <h1 id="drawer-title">Side-by-Side Document Preview &amp; Deterministic Column Verifier</h1>
            <span class="field-hint">Inspect SOWs, vendor invoices, and creative artwork inline without blind file downloads — press Escape or click Close when finished.</span>
          </div>
          <button type="button" class="btn" id="close-drawer-btn" autofocus>
            Close Document Preview &amp; Return to Item Pipeline
          </button>
        </header>

        <div class="drawer-body">
          <section class="drawer-pane drawer-pane--doc" aria-label="Inline document, PDF, and image preview">
            <div id="drawer-document-viewport"></div>
            <div class="card" style="margin-block-start:1rem;">
              <label class="field-label" for="local-preview-file">
                Test Any Local PDF, Image Proof, or Text Invoice Side-by-Side (Rendered locally &amp; cross-checked against this item's board columns)
              </label>
              <span class="field-hint" style="display:block;margin-block-end:0.45rem;">Select a <code>.pdf</code>, <code>.png</code>, <code>.svg</code>, or <code>.txt</code> invoice/SOW to preview inline and verify totals immediately.</span>
              <input type="file" id="local-preview-file" accept=".pdf,.txt,.md,.csv,.svg,.png,.jpg,.jpeg" />
            </div>
          </section>

          <section class="drawer-pane" aria-label="Deterministic column cross-check scorecard and Document Co-Pilot">
            <h2 style="margin-block-start:0;font-size:0.98rem;">1. Deterministic Attachment-vs-Board Cross-Check</h2>
            <div id="drawer-crosscheck-results"></div>

            <hr style="border:0;border-block-start:1px solid var(--border);margin-block:1rem;" />

            <h2 style="font-size:0.98rem;margin-block-end:0.35rem;">2. In-Drawer Document Co-Pilot Q&amp;A (Metered Token Ledger)</h2>
            <div class="field-group" style="margin-block-end:0.6rem;">
              <label class="field-label" for="drawer-copilot-input">
                Ask a Question Grounded in This Attached Document (Checks renewal clauses, line-item math &amp; schedule gaps)
              </label>
              <input type="text" id="drawer-copilot-input" value="Does this SOW include an automatic renewal clause or exceed our $15,000 board budget?" />
            </div>
            <button type="button" class="btn btn--primary" id="btn-ask-copilot">
              Verify Clause &amp; Answer from Attached Document
            </button>
            <div id="drawer-copilot-answer"></div>

            <hr style="border:0;border-block-start:1px solid var(--border);margin-block:1rem;" />

            <h2 style="font-size:0.98rem;margin-block-end:0.35rem;">3. Decide Right Beside the Document (Two-Way Monday Sync)</h2>
            <div class="field-group" style="margin-block-end:0.65rem;">
              <label class="field-label" for="drawer-rationale-input">
                Decision Rationale Note (Posted to monday.com Item Updates &amp; sealed into SHA-256 audit trail)
              </label>
              <textarea id="drawer-rationale-input" rows="2" placeholder="Example: Returning for revision — attached SOW totals $18,400 USD (+22.7% over $15,000 board Budget) and includes auto-renewal..."></textarea>
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn--warning" id="drawer-changes-btn">
                Return Item for Revision &amp; Post Discrepancy to monday.com
              </button>
              <button type="button" class="btn btn--success" id="drawer-approve-btn">
                Approve Active Stage &amp; Sync Status to monday.com
              </button>
            </div>
          </section>
        </div>
      </dialog>
    </div>
  `;

  const titles: Record<typeof mode, string> = {
    overview: "ClearApprove for monday.com — Approvals, Inline File Preview & SHA-256 Audit Trail",
    "item-view": "ClearApprove Item View — Inline SOW/Invoice Verifier & Multi-Stage Approvals",
    "board-view": "ClearApprove Board View — Approval Queue, Plain-English Rule Compiler & Audit Ledger",
  };

  return renderDocumentShell({
    title: titles[mode],
    description:
      "Multi-stage sequential and parallel approvals for monday.com with inline document preview, deterministic AI attachment-vs-column cross-checks, two-way status sync, and zero-lockout SHA-256 audit exports.",
    activeRoute: mode,
    bodyHtml,
    includeClientBundle: true,
  });
}

export function renderHowToUsePage(): string {
  const bodyHtml = `
    <article class="prose-doc">
      <span class="badge badge--approved">monday.com Marketplace Documentation • 3-Minute Setup</span>
      <h1>How to Use ClearApprove for monday.com</h1>
      <p>
        ClearApprove adds multi-stage sequential and parallel approvals, side-by-side SOW/invoice/proof previews, deterministic budget cross-checks, automatic two-way monday.com column &amp; update syncing, and permanent SHA-256 audit exports to any monday.com board.
      </p>

      <h2>Step 1 — Add ClearApprove Item View &amp; Board View to Your monday.com Board</h2>
      <ol>
        <li>Open your procurement, legal review, finance, or creative production board in monday.com.</li>
        <li>Click any item to open the Item Card, click <strong>+ Add View</strong>, and choose <strong>ClearApprove Item Approval &amp; Inline Document Verifier</strong> (loads <code>/item-view</code> via <code>monday-sdk-js</code>).</li>
        <li>At the top of your board, click <strong>+ Add View → Apps</strong> and add <strong>ClearApprove Board Queue, Rule Compiler &amp; Audit Ledger</strong> (loads <code>/board-view</code>).</li>
      </ol>

      <h2>Step 2 — Inspect Attached Files Side-by-Side (Zero Blind Downloads)</h2>
      <ul>
        <li>Open any item in ClearApprove and click <strong>Inspect File Side-by-Side &amp; Run Budget Cross-Check (Zero Download)</strong>.</li>
        <li>The inline preview drawer displays attached SOWs, PDFs, invoices, and creative SVG/PNG proofs on the left while deterministically comparing the extracted penny total, currency, line-item sum, counterparty, and delivery date against your monday.com board's <code>Budget</code>, <code>Amount</code>, and <code>Due Date</code> columns on the right.</li>
        <li>Use the <strong>In-Drawer Document Co-Pilot</strong> to check renewal clauses or payment terms without leaving monday.com.</li>
      </ul>

      <h2>Step 3 — Compile Plain-English Routing Policies with a 5-Item Proof Table</h2>
      <ol>
        <li>Open the <strong>Board Queue &amp; Plain-English Rule Compiler</strong> view.</li>
        <li>Type your routing policy in plain English, for example: <em>"If Amount &gt; 10000 or Vendor Tier is New, require Finance Lead then VP Legal; if under 1000 and Department is Engineering, auto-approve"</em>.</li>
        <li>Click <strong>Compile Policy to Safe JSON AST &amp; Dry-Run Against 5 Board Items</strong> to review the exact Before → After Routing Proof Table and verify that zero unsafe code exists.</li>
        <li>Click <strong>Activate Compiled Policy on Board &amp; Seal Activation in SHA-256 Audit Trail</strong> to route new monday.com items automatically.</li>
      </ol>

      <h2>Step 4 — Two-Way Sync to monday.com Item Updates &amp; Status Columns</h2>
      <p>
        Whenever an approver approves, pauses for revision, or rejects a stage, ClearApprove automatically invokes the monday.com GraphQL API v2 (<code>https://api.monday.com/v2</code>) to post a structured audit note via <code>create_update</code> (including the SHA-256 event hash) and flip the target board Status column via <code>change_simple_column_value</code>.
      </p>

      <h2>Step 5 — Export SHA-256 Tamper-Evident Audit Trails Anytime (Zero Lockout)</h2>
      <p>
        Click <strong>Export Verified SHA-256 Audit CSV (Always Unlocked)</strong> from the Board View or Audit Ledger tab at any time. Even if your team downgrades to the Free Starter tier (≤3 seats), 100% of your historical approval records and cryptographic hash verification remain readable and downloadable forever.
      </p>

      <h2>Reviewer Verification Checklist &amp; Engineering Support</h2>
      <ul>
        <li><strong>What Each Feature Is, What Happens on Use &amp; Why It Matters:</strong> The <em>Item View</em> renders attached files side-by-side and runs integer-cent column cross-checks so approvers catch SOW overages without blind downloads; the <em>Board View Rule Compiler</em> uses included Cloudflare Workers AI (0 monday AI credits) to compile zero-<code>eval()</code> JSON ASTs and display a 5-item Before &rarr; After routing proof table so bad rules never touch production items; the <em>SHA-256 Audit Ledger</em> seals every vote cryptographically in an isolated per-board SQLite Durable Object.</li>
        <li><strong>Zero-Login Animated Walkthrough:</strong> Visit <a href="/demo-video"><code>/demo-video</code></a> for an instant self-playing 3-step product walkthrough.</li>
        <li><strong>Direct Reviewer &amp; Customer Support Contact:</strong> <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> (PiStack Engineering Support).</li>
      </ul>

      <div class="btn-row" style="margin-block-start:1.5rem;">
        <a class="btn btn--primary" href="/item-view">Launch Interactive Item View Workspace</a>
        <a class="btn" href="/board-view">Launch Board Rule Compiler &amp; Proof Table</a>
        <a class="btn" href="/demo-video">Watch 3-Step Animated Demo Walkthrough</a>
      </div>
    </article>
  `;

  return renderDocumentShell({
    title: "How to Use — ClearApprove for monday.com",
    description: "Step-by-step setup and workflow documentation for ClearApprove on monday.com.",
    activeRoute: "how-to-use",
    bodyHtml,
  });
}

export function renderPrivacyPage(): string {
  const bodyHtml = `
    <article class="prose-doc">
      <span class="badge badge--in_review">Effective Date: December 12, 2026 • GDPR, CCPA &amp; SOC 2 Aligned</span>
      <h1>Privacy Policy — ClearApprove for monday.com</h1>
      <p>
        ClearApprove Systems ("ClearApprove", "we", "our") provides approval workflow orchestration, inline attachment verification, and tamper-evident audit logging for monday.com workspaces. This Privacy Policy explains exactly what data ClearApprove processes, how tenant isolation works, and your data control rights.
      </p>

      <h2>1. Data We Process from monday.com</h2>
      <ul>
        <li><strong>Workspace &amp; User Identifiers:</strong> monday.com <code>account_id</code>, <code>board_id</code>, <code>item_id</code>, <code>user_id</code>, display names, and role assignments verified via HS256-signed monday.com session JWTs.</li>
        <li><strong>Workflow &amp; Column Metadata:</strong> Item titles, status labels, numeric budget/amount values, currency codes, due dates, department tags, and approver rationale notes required to evaluate routing policies and cross-check attachments.</li>
        <li><strong>Attachment Inspection Content:</strong> Document text or file streams explicitly opened in the Inline Preview &amp; Attachment Cross-Check Verifier.</li>
      </ul>

      <h2>2. Strict Per-Board SQLite Durable Object Isolation</h2>
      <p>
        Each monday.com account and board pair is isolated inside its own dedicated Cloudflare SQLite Durable Object instance (<code>acct:{accountId}:board:{boardId}</code>) encrypted at rest and in transit via TLS 1.3. Cross-tenant queries are architecturally impossible.
      </p>

      <h2>3. AI Processing &amp; Zero Model Training Guarantee</h2>
      <p>
        When you invoke the Plain-English Rule Compiler (<code>/api/v1/compile-rule</code>) or AI Attachment Cross-Check &amp; Co-Pilot (<code>/api/v1/verify-attachment</code>), inference runs transiently on Cloudflare Workers AI (<code>@cf/meta/llama-3.3-70b-instruct-fp8-fast</code>). Prompts and attachment excerpts are <strong>never</strong> retained by model providers and are <strong>never</strong> used to train or fine-tune any AI model.
      </p>

      <h2>4. OAuth Scopes &amp; Least-Privilege Access</h2>
      <p>
        ClearApprove requests only the monday.com scopes required for approval synchronization: <code>boards:read</code>, <code>boards:write</code>, <code>updates:write</code>, <code>assets:read</code>, <code>users:read</code>, and <code>notifications:write</code>. We never store raw API tokens in client-side storage or logs.
      </p>

      <h2>5. Data Retention, Export &amp; Right to Erasure</h2>
      <ul>
        <li>Customers may export their complete SHA-256 audit log in CSV format at any time at zero cost, including after subscription cancellation or downgrade to the Free plan.</li>
        <li>Workspace administrators may request immediate cryptographic deletion of their board Durable Object storage upon app uninstallation or by contacting <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> (completed within 72 hours).</li>
      </ul>
    </article>
  `;

  return renderDocumentShell({
    title: "Privacy Policy — ClearApprove for monday.com",
    description: "Privacy Policy, tenant isolation, and zero-training AI guarantees for ClearApprove for monday.com.",
    activeRoute: "privacy",
    bodyHtml,
  });
}

export function renderTermsPage(): string {
  const bodyHtml = `
    <article class="prose-doc">
      <span class="badge badge--matched">Zero Historical Data Lockout Covenant Included</span>
      <h1>Terms of Service — ClearApprove for monday.com</h1>
      <p>
        These Terms of Service govern your organization's use of ClearApprove for monday.com, offered through the monday.com App Marketplace.
      </p>

      <h2>1. Native monday.com Monetization Tiers</h2>
      <ul>
        <li><strong>Free Starter ($0/month):</strong> Up to 3 active decision/submission users, 25,000 monthly AI tokens, unlimited sequential &amp; parallel stages, and permanent SHA-256 audit export.</li>
        <li><strong>Team ($19/month):</strong> Up to 15 active users, 150,000 monthly AI tokens, custom SLA overdue reminder alarms.</li>
        <li><strong>Pro ($39/month):</strong> Up to 50 active users, 500,000 monthly AI tokens, priority 8-business-hour support.</li>
        <li><strong>Enterprise ($79/month):</strong> Unlimited users across all boards, 2,000,000 monthly AI tokens, 2-business-hour SLA.</li>
      </ul>

      <h2>2. Contractual Zero Historical Audit Lockout Guarantee</h2>
      <p>
        Unlike legacy approval add-ons, ClearApprove contractually guarantees that downgrading your subscription plan or exceeding seat limits on Free Starter will <strong>never lock out read access or CSV export</strong> of your historical approval decisions and SHA-256 audit chain. Seat limits apply strictly to creating new workflows or casting new votes above your active tier allowance.
      </p>

      <h2>3. Deterministic Verification Responsibility</h2>
      <p>
        ClearApprove executes approval routing strictly through deterministic, schema-validated JSON Rule ASTs (zero dynamic code execution) and integer-cent financial comparisons. Final disbursement authority remains with your designated human approvers (or your explicitly activated auto-approve rules).
      </p>
    </article>
  `;

  return renderDocumentShell({
    title: "Terms of Service — ClearApprove for monday.com",
    description: "Terms of Service, native monday.com pricing tiers, and Zero Historical Audit Lockout Guarantee.",
    activeRoute: "terms",
    bodyHtml,
  });
}

export function renderSupportPage(): string {
  const bodyHtml = `
    <article class="prose-doc">
      <span class="badge badge--approved">24/7 Edge Health Monitoring • Live Workers Observability Traces Enabled</span>
      <h1>Customer Support &amp; SLA Center</h1>
      <p>
        Need assistance configuring multi-stage approvals, monday.com status column mappings, or SOC 2 audit exports? Our engineering support team responds directly with diagnostic trace context.
      </p>

      <h2>1. Contact Channels &amp; Response-Time SLAs</h2>
      <ul>
        <li><strong>Support Email:</strong> <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> (include your monday.com Account ID and Board ID).</li>
        <li><strong>Enterprise Plan ($79/mo):</strong> ≤ 2 business hours initial engineering response.</li>
        <li><strong>Pro Plan ($39/mo):</strong> ≤ 8 business hours initial response.</li>
        <li><strong>Team ($19/mo) &amp; Free Starter:</strong> ≤ 1 business day response.</li>
      </ul>

      <h2>2. Common Troubleshooting Checks</h2>
      <ul>
        <li><strong>Status column not flipping on final decision:</strong> Confirm the ClearApprove app has been granted <code>boards:write</code> and <code>updates:write</code> scopes and that the target column ID matches your board's Status column (default <code>status</code>).</li>
        <li><strong>Session token expired banner:</strong> Reload the monday.com browser tab so <code>monday-sdk-js</code> issues a fresh HS256 session JWT.</li>
        <li><strong>Monthly AI token quota reached:</strong> Deterministic Rule AST evaluation and deterministic penny/date attachment cross-checks continue operating at 100% accuracy with zero token usage even if your monthly Co-Pilot AI quota is exhausted.</li>
      </ul>
    </article>
  `;

  return renderDocumentShell({
    title: "Support & SLA — ClearApprove for monday.com",
    description: "Support channels, troubleshooting diagnostics, and response SLAs for ClearApprove.",
    activeRoute: "support",
    bodyHtml,
  });
}

export function renderPricingPage(): string {
  return renderDocumentShell({
    title: "Native monday.com Pricing — ClearApprove for monday.com",
    description:
      "ClearApprove native monday.com Marketplace seat-tier pricing ($0 Free, $19 Team, $39 Pro, $79 Enterprise) with zero external checkout links and zero historical audit lockout.",
    activeRoute: "pricing",
    includeClientBundle: true,
    bodyHtml: renderPricingBodyHtml(),
  });
}

export function renderDemoVideoPage(): string {
  return renderDocumentShell({
    title: "3-Step Animated Product Walkthrough — ClearApprove for monday.com",
    description:
      "Zero-login self-playing 3-step visual walkthrough of ClearApprove's plain-English rule compiler, deterministic 5-item routing proof table, inline SOW verifier, and SHA-256 monday.com sync.",
    activeRoute: "demo-video",
    includeClientBundle: true,
    bodyHtml: renderDemoVideoBodyHtml(),
  });
}

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderInvoiceFallback(plan?: { name: string; priceUsdMonthly: number }) {
  const subject = encodeURIComponent(`Wise B2B invoice for ${plan?.name ?? "ClearApprove"}`);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/styles.css">
<script src="/app.js?v=${encodeURIComponent(CLIENT_BUNDLE_ETAG)}" defer></script>
<title>${plan?.name ?? "ClearApprove"} | Wise B2B invoice</title><link rel="icon" href="data:,">
<style>
body{margin:0;background:#f2f6f6;color:#173538;font:16px/1.55 system-ui,sans-serif}
main{max-width:30rem;margin:clamp(24px,10vh,108px) auto;padding:clamp(22px,5vw,48px);background:white;border-top:5px solid #08766a;box-shadow:0 12px 40px #1735380d}
h1{font-size:1.7rem;line-height:1.2;margin:20px 0 4px}
strong,a{color:#08665d}p{margin:20px 0}
.email{display:inline-block;padding:12px 18px;border-radius:6px;background:#08665d;color:white;text-decoration:none;font-weight:600}
small{display:block;margin:10px 0 30px;color:#476366}
</style></head><body><main>
<strong>Wise B2B invoice</strong>
${plan ? `<h1>${plan.name}</h1>$${plan.priceUsdMonthly} USD per month` : "<h1>ClearApprove</h1>"}
<p>${plan ? "Card checkout is unavailable. " : ""}To request an invoice, email us your legal company name, billing country, monday.com account ID and requested plan (Pro or Enterprise).</p>
<a class="email" href="mailto:${SUPPORT_EMAIL}?subject=${subject}">Request an invoice</a>
${feedback}
<small>${SUPPORT_EMAIL} · Omit payment details.</small>
<a href="/">← Back to ClearApprove</a>
<small>${retention}</small>
</main></body></html>`;
}
