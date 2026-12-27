import { feedback, retention } from "./feedback";
import { presets } from "../shared/presets";
import { ADVISOR_BUNDLE_ETAG } from "./advisor-bundle.generated";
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
      <a class="brand" href="/" aria-label="ClearApprove for monday.com Home">
        <span class="brand__mark" aria-hidden="true">CA</span>
        <span>
          <span class="brand__title">ClearApprove for monday.com</span>
          <span class="brand__subtitle">Attachment-vs-Column Quote Checks &amp; Multi-Stage Approvals</span>
        </span>
      </a>
      <nav class="nav-links" aria-label="ClearApprove views and documentation">
        ${navItem("/", "overview", "Overview")}
        ${navItem("/item-view", "item-view", "Item View")}
        ${navItem("/board-view", "board-view", "Board Rules")}
        ${navItem("/pricing", "pricing", "Pricing")}
        ${navItem("/demo-video", "demo-video", "3-Step Demo")}
        ${navItem("/how-to-use", "how-to-use", "Setup Guide")}
      </nav>
    </div>
  </header>

  <main class="shell">
    ${params.bodyHtml}
  </main>

  <footer class="footer-bar">
    <span>${retention}</span>
    <span>ClearApprove for monday.com</span>
    <span>
      <a href="https://hub.pistacks.com">by PiStack</a> ·
      <a href="/pricing">Pricing</a> ·
      <a href="/api/v1/audit/export.csv">Audit CSV Export (Always Unlocked)</a> ·
      <a href="/how-to-use">How to Use</a> ·
      <a href="/privacy">Privacy</a> ·
      <a href="/terms">Terms</a> ·
      <a href="/support">Support</a> ·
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
    <section class="studio-hero purchase-demo" aria-label="Quote check and approval routing demo">
      <div class="studio-hero__grid" style="grid-template-columns:minmax(0,1fr);max-inline-size:860px;">
        <div>
          <div class="studio-kicker">
            <span>QUOTE CHECK &amp; APPROVAL ROUTING</span>
            <span>·</span>
            <span id="sdk-connection-status">Sample mode ready</span>
          </div>
          <h1>Catch vendor quotes that exceed your budget before you approve them</h1>
          <p>Try a 1-click sample below, upload a vendor quote or approval spreadsheet, or paste rows directly to catch over-budget totals, missing POs, and auto-renewal terms.</p>
          <div class="btn-row" style="margin-block:0.9rem 0.65rem;">
            <button type="button" class="btn btn--primary" id="btn-hero-open-advisor">
              Try Sample Approval Packet
            </button>
            <button type="button" class="btn" id="btn-hero-upload-packet">
              Upload Quote or Spreadsheet
            </button>
            <input type="file" id="hero-packet-file-input" multiple accept=".xlsx,.csv,.tsv,.pdf,.txt,.md" hidden aria-hidden="true" tabindex="-1" />
          </div>
          <details style="margin-block:0.35rem 0.85rem;">
            <summary style="cursor:pointer;font-weight:600;font-size:0.86rem;">Or paste vendor quote text or spreadsheet rows</summary>
            <div style="margin-block-start:0.55rem;display:grid;gap:0.5rem;">
              <label class="field-label" for="hero-paste-input">Paste rows from Excel / Google Sheets or vendor SOW / invoice text</label>
              <textarea id="hero-paste-input" rows="3" placeholder="Paste vendor quote text (e.g. Total Fee: $18,400.00 USD, 12-month auto-renewal) or spreadsheet rows..."></textarea>
              <div class="btn-row">
                <button type="button" class="btn btn--primary" id="btn-hero-run-paste">Check Pasted Quote or Rows</button>
              </div>
            </div>
          </details>
          <div class="purchase-options">
            ${presets.map(sample => `
              <button type="button" data-preset="${sample.id}" aria-controls="approval-result" aria-pressed="false">
                <strong>${escapeHtml(sample.label)}</strong><span>Quick check: ${escapeHtml(sample.hint)} →</span>
              </button>`).join("")}
          </div>
          <details style="margin-block-start:0.85rem;">
            <summary style="cursor:pointer;font-weight:600;font-size:0.84rem;">See example caught SOW mismatch (+$3,400 held before sign-off)</summary>
            <aside class="board-specimen" style="margin-block-start:0.6rem;" aria-label="Caught board vs SOW mismatch specimen">
              <div class="board-specimen__bar">
                <span class="board-specimen__title">Item #1001 · Cobalt Ridge PenTest SOW</span>
                <span class="badge badge--blocked_warning">+$3,400 Overage Held</span>
              </div>
              <div class="board-specimen__body">
                <div class="diff-pair">
                  <div class="diff-col">
                    <small>Board Budget Column</small>
                    <strong>$15,000.00 USD</strong>
                  </div>
                  <div class="diff-col diff-col--flag">
                    <small>Attached SOW Total</small>
                    <strong>$18,400.00 USD</strong>
                  </div>
                </div>
                <div class="diff-verdict">
                  <strong>Caught before Stage 1 sign-off (+22.7% over budget):</strong> Missing PO flagged &amp; 12-month auto-renewal surfaced inline before approval.
                </div>
              </div>
            </aside>
          </details>
        </div>
      </div>
    </section>`
      : `<div style="display:flex;justify-content:space-between;align-items:center;margin-block-end:0.75rem;flex-wrap:wrap;gap:0.5rem;">
          <h1 style="margin:0;font-size:1.22rem;">${
            mode === "item-view"
              ? "ClearApprove Item Approval Pipeline & Side-by-Side Quote Verifier"
              : "ClearApprove Board Queue, Plain-English Rule Builder & Audit Log"
          }</h1>
          <span class="badge badge--matched" id="sdk-connection-status">Sample mode ready</span>
        </div>`;

  const bodyHtml = `
    <div id="clearapprove-workspace" data-requires-session="${requiresSession}" data-advisor-v="${encodeURIComponent(ADVISOR_BUNDLE_ETAG)}">
      ${heroIntro}
      <section id="advisor-island-shell" class="card" hidden aria-label="Approval Packet Studio and Streaming Advisor" style="margin-block-end:1.1rem;">
        <div id="advisor-island-mount"></div>
      </section>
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
            <li>Automatic attachment and quote mismatch checks with 0 monday AI credits required</li>
            <li>Tamper-evident approval trail and exportable certificates for finance reviews and audits</li>
          </ul>
          <a class="btn btn--primary" href="/monday-pricing" data-upgrade-cta="post-approval-result">View Pro pricing on monday.com</a>
          ${feedback}
        </aside>
      </section>

      <div id="live-status-banner" class="callout callout--info" hidden></div>

      ${mode === "overview" ? '<details class="card" id="overview-full-studio" style="margin-block-top:0.85rem;"><summary style="cursor:pointer;font-weight:700;font-size:0.92rem;">Open full multi-stage item pipeline, policy builder &amp; audit log</summary><div style="margin-block-start:0.95rem;">' : ""}
      <details class="card" style="margin-block-end:1rem;"><summary style="cursor:pointer;font-weight:600;">Switch sample board item or preview approver stage</summary><section class="context-bar" style="margin-block-start:0.85rem;" aria-label="Sample board item and role preview controls">
        <div class="field-group">
          <label class="field-label" for="context-item-select">
            Selected monday.com Board Item
          </label>
          <select id="context-item-select">
            <option value="1001">#1001 — Q1 Cloud Security Penetration Test SOW</option>
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="context-role-select">
            Preview Approver Stage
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
            Workspace Plan Tier (Audit CSV stays unlocked on every plan)
          </label>
          <select id="context-plan-select">
            <option value="free">Free Starter ($0/mo • Up to 3 seats • Audit CSV Unlocked)</option>
            <option value="pro" selected>Pro ($19/mo • Up to 50 seats • Priority support)</option>
            <option value="enterprise">Enterprise ($79/mo • Unlimited seats • 2-hour SLA)</option>
          </select>
        </div>
      </section></details>

      <div class="tabs-bar" role="tablist" aria-label="ClearApprove workflow sections">
        <button type="button" role="tab" id="tab-item-view" aria-selected="${
          defaultTab === "item" ? "true" : "false"
        }" tabindex="${defaultTab === "item" ? "0" : "-1"}">
          1. Item &amp; Quote Check
        </button>
        <button type="button" role="tab" id="tab-board-view" aria-selected="${
          defaultTab === "board" ? "true" : "false"
        }" tabindex="${defaultTab === "board" ? "0" : "-1"}">
          2. Board Queue &amp; Routing Rules
        </button>
        <button type="button" role="tab" id="tab-audit-view" aria-selected="false" tabindex="-1">
          3. Audit Trail &amp; Sync Log
        </button>
      </div>

      <!-- TAB PANEL 1: ITEM VIEW -->
      <div role="tabpanel" id="panel-item-view" aria-labelledby="tab-item-view"${
        defaultTab === "item" ? "" : ' hidden="until-found"'
      }>
        <div class="tabpanel-inner">
          <div class="card" id="item-approval-container">
            <p class="card__desc">Click any 1-click sample above to inspect quote-vs-column checks and approval routing, or open ClearApprove inside monday.com to connect your live board.</p>
          </div>
        </div>
      </div>

      <!-- TAB PANEL 2: BOARD VIEW & PLAIN-ENGLISH RULE BUILDER -->
      <div role="tabpanel" id="panel-board-view" aria-labelledby="tab-board-view"${
        defaultTab === "board" ? "" : ' hidden="until-found"'
      }>
        <div class="tabpanel-inner">
          <section class="card">
            <div class="card__header">
              <div>
                <h2 class="card__title">Board-Wide Approval Queue</h2>
                <p class="card__desc">Compare requested amounts against board budgets, track active sign-off stages, and open side-by-side SOW review.</p>
              </div>
              <a class="btn" href="/api/v1/audit/export.csv">
                Export Audit CSV (Always Unlocked)
              </a>
            </div>
            <div tabindex="0" role="region" aria-labelledby="board-queue-caption" class="table-wrapper">
              <table class="data-table" style="--label-2:'Amount vs Budget';--label-3:'Dept & Tier';--label-4:'Monday Status';--label-5:'Stage Pipeline';--label-6:'Action';">
                <caption id="board-queue-caption">monday.com board approval queue with stage progress and synced status labels</caption>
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
                  <tr><th scope="row">Open inside monday.com</th><td colspan="5">Run a sample above to test routing, or open ClearApprove inside a monday.com board to inspect live items.</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="card">
            <div class="card__header">
              <div>
                <h2 class="card__title">Plain-English Approval Policy Builder + 5-Item Before → After Preview</h2>
                <p class="card__desc">
                  Write your approval thresholds in plain English and preview the exact Before → After routing impact across 5 items before activating on your board.
                </p>
              </div>
            </div>

            <div class="field-group" style="margin-block-end:0.8rem;">
              <label class="field-label" for="rule-prompt-input">
                Plain-English Approval Routing Policy
              </label>
              <textarea id="rule-prompt-input" rows="3">${escapeHtml(defaultPrompt)}</textarea>
              <span class="field-hint" id="rule-compiler-meta">Ready to preview your routing policy across 5 sample items.</span>
            </div>

            <div class="btn-row" style="margin-block-end:1rem;">
              <button type="button" class="btn btn--primary" id="btn-compile-dryrun">
                Preview Policy Across 5 Board Items
              </button>
              <button type="button" class="btn btn--success" id="btn-compile-activate">
                Activate Policy on Board
              </button>
            </div>

            <div tabindex="0" role="region" aria-labelledby="proof-table-caption" class="table-wrapper" style="margin-block-end:1rem;">
              <table class="data-table" style="--label-2:'Item Amount';--label-3:'Dept & Tier';--label-4:'Before Route';--label-5:'After Route';--label-6:'Policy Impact';">
                <caption id="proof-table-caption">5-item Before → After Routing Preview</caption>
                <thead>
                  <tr>
                    <th scope="col">Board Item</th>
                    <th scope="col">Amount</th>
                    <th scope="col">Dept &amp; Vendor Tier</th>
                    <th scope="col">Before Route</th>
                    <th scope="col">After Route</th>
                    <th scope="col">Routing Impact</th>
                  </tr>
                </thead>
                <tbody id="routing-proof-tbody">
                  <tr><th scope="row">Awaiting preview…</th><td colspan="5">Click "Preview Policy Across 5 Board Items" to view item-by-item routing changes.</td></tr>
                </tbody>
              </table>
            </div>

            <details>
              <summary style="cursor:pointer;font-weight:700;font-size:0.84rem;">
                Inspect Validated Rule JSON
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
                <h2 class="card__title">Tamper-Evident Decision Audit Log (Zero Historical Lockout)</h2>
                <p class="card__desc">Every submission, stage vote, quote check, and overdue reminder is recorded in your isolated board log and exportable on every plan.</p>
              </div>
              <div class="btn-row">
                <button type="button" class="btn" id="btn-verify-audit-chain">
                  Verify Complete Audit Trail
                </button>
                <a class="btn btn--primary" href="/api/v1/audit/export.csv">
                  Export Audit CSV (Always Unlocked)
                </a>
              </div>
            </div>

            <div id="audit-integrity-badge" class="callout callout--matched">
              Open ClearApprove inside monday.com to verify your live board&apos;s audit log.
            </div>

            <div tabindex="0" role="region" aria-labelledby="audit-table-caption" class="table-wrapper">
              <table class="data-table" style="--label-2:'Event & Decision';--label-3:'Actor';--label-4:'Rationale';--label-5:'Integrity Seal';--label-6:'Timestamp';">
                <caption id="audit-table-caption">Tamper-evident approval audit log</caption>
                <thead>
                  <tr>
                    <th scope="col">Seq &amp; Item</th>
                    <th scope="col">Event &amp; Decision</th>
                    <th scope="col">Actor</th>
                    <th scope="col">Rationale / Outcome</th>
                    <th scope="col">Integrity Seal</th>
                    <th scope="col">Recorded At</th>
                  </tr>
                </thead>
                <tbody id="audit-ledger-tbody"></tbody>
              </table>
            </div>
          </section>

          <div class="grid-two" style="margin-block-start:1.1rem;">
            <section class="card">
              <h2 class="card__title">Two-Way monday.com Sync Log</h2>
              <p class="card__desc" style="margin-block-end:0.8rem;">
                Records every Item Update audit note and Status column flip synced back to <code>monday.com</code>.
              </p>
              <div tabindex="0" role="region" aria-labelledby="sync-log-caption" class="table-wrapper">
                <table class="data-table" style="--label-2:'Sync Action';--label-3:'Target';--label-4:'Synced Value';--label-5:'Delivery';">
                  <caption id="sync-log-caption">Outbound monday.com board sync log</caption>
                  <thead>
                    <tr>
                      <th scope="col">Item</th>
                      <th scope="col">Action</th>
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
              <h2 class="card__title">Plan Usage &amp; Overdue Stage Reminders</h2>
              <p class="card__desc">Configure automatic reminders when an approval stage sits idle past your SLA window.</p>
              <div id="subscription-ledger-summary"></div>

              <div class="field-group" style="margin-block-end:0.7rem;">
                <label class="field-label" for="reminder-hours-input">
                  Overdue Stage Reminder Interval (Hours)
                </label>
                <input type="number" id="reminder-hours-input" min="1" max="168" value="24" />
              </div>

              <div class="field-group" style="margin-block-end:0.85rem;">
                <label class="field-label" for="reminder-role-input">
                  Escalation Fallback Role
                </label>
                <input type="text" id="reminder-role-input" value="VP Finance" />
              </div>

              <button type="button" class="btn btn--primary" id="btn-save-reminder">
                Save SLA Reminder Schedule
              </button>
            </section>
          </div>
        </div>
      </div>

      ${mode === "overview" ? "</div></details>" : ""}
      <!-- Native <dialog> Side-by-Side Inline Document Preview Drawer -->
      <dialog id="attachment-preview-drawer" class="preview-drawer" closedby="any" aria-labelledby="drawer-title">
        <header class="drawer-header">
          <div>
            <h1 id="drawer-title">Side-by-Side Document Preview &amp; Quote Check</h1>
            <span class="field-hint">Inspect SOWs, vendor invoices, and proofs inline without blind downloads — press Escape or click Close when finished.</span>
          </div>
          <button type="button" class="btn" id="close-drawer-btn" autofocus>
            Close Document Preview
          </button>
        </header>

        <div class="drawer-body">
          <section class="drawer-pane drawer-pane--doc" aria-label="Inline document, PDF, and image preview">
            <div id="drawer-document-viewport"></div>
            <div class="card" style="margin-block-start:1rem;">
              <label class="field-label" for="local-preview-file">
                Test Any Local PDF, Image Proof, or Text Invoice Side-by-Side
              </label>
              <span class="field-hint" style="display:block;margin-block-end:0.45rem;">Select a <code>.pdf</code>, <code>.png</code>, <code>.svg</code>, or <code>.txt</code> invoice/SOW to verify totals against this item's columns.</span>
              <input type="file" id="local-preview-file" accept=".pdf,.txt,.md,.csv,.svg,.png,.jpg,.jpeg" />
            </div>
          </section>

          <section class="drawer-pane" aria-label="Quote check scorecard and document Q&amp;A">
            <h2 style="margin-block-start:0;font-size:0.98rem;">1. Attachment-vs-Board Quote Check</h2>
            <div id="drawer-crosscheck-results"></div>

            <hr style="border:0;border-block-start:1px solid var(--border);margin-block:1rem;" />

            <h2 style="font-size:0.98rem;margin-block-end:0.35rem;">2. In-Drawer Document Q&amp;A</h2>
            <div class="field-group" style="margin-block-end:0.6rem;">
              <label class="field-label" for="drawer-copilot-input">
                Ask a Question Grounded in This Attached Document
              </label>
              <input type="text" id="drawer-copilot-input" value="Does this SOW include an automatic renewal clause or exceed our $15,000 board budget?" />
            </div>
            <button type="button" class="btn btn--primary" id="btn-ask-copilot">
              Check Clause in Attached Document
            </button>
            <div id="drawer-copilot-answer"></div>

            <hr style="border:0;border-block-start:1px solid var(--border);margin-block:1rem;" />

            <h2 style="font-size:0.98rem;margin-block-end:0.35rem;">3. Decide Beside the Document (Two-Way monday.com Sync)</h2>
            <div class="field-group" style="margin-block-end:0.65rem;">
              <label class="field-label" for="drawer-rationale-input">
                Decision Rationale Note (Synced to monday.com Item Updates &amp; Audit Log)
              </label>
              <textarea id="drawer-rationale-input" rows="2" placeholder="Example: Returning for revision — attached SOW totals $18,400 USD (+22.7% over $15,000 board Budget) and includes auto-renewal..."></textarea>
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn--warning" id="drawer-changes-btn">
                Return Item for Revision
              </button>
              <button type="button" class="btn btn--success" id="drawer-approve-btn">
                Approve Active Stage &amp; Sync Status
              </button>
            </div>
          </section>
        </div>
      </dialog>
    </div>
  `;

  const titles: Record<typeof mode, string> = {
    overview: "ClearApprove for monday.com — Quote Mismatch Checks, Multi-Stage Approvals & Audit Trail",
    "item-view": "ClearApprove Item View — Side-by-Side SOW Verifier & Multi-Stage Approvals",
    "board-view": "ClearApprove Board View — Approval Queue, Plain-English Policy Builder & Audit Log",
  };

  return renderDocumentShell({
    title: titles[mode],
    description:
      "Catch quote-vs-column mismatches on monday.com before approving purchases, route sequential or parallel sign-offs, and keep a tamper-evident audit trail.",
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
        ClearApprove adds multi-stage sequential and parallel approvals, side-by-side SOW/invoice previews, automatic budget cross-checks, two-way monday.com column &amp; update syncing, and permanent audit exports to any monday.com board.
      </p>

      <h2>Step 1 — Add ClearApprove Item View &amp; Board View to Your monday.com Board</h2>
      <ol>
        <li>Open your procurement, legal review, finance, or creative production board in monday.com.</li>
        <li>Click any item to open the Item Card, click <strong>+ Add View</strong>, and choose <strong>ClearApprove Item Approval &amp; Quote Verifier</strong> (loads <code>/item-view</code>).</li>
        <li>At the top of your board, click <strong>+ Add View → Apps</strong> and add <strong>ClearApprove Board Queue &amp; Policy Builder</strong> (loads <code>/board-view</code>).</li>
      </ol>

      <h2>Step 2 — Inspect Attached Files Side-by-Side (Zero Blind Downloads)</h2>
      <ul>
        <li>Open any item in ClearApprove and click <strong>Inspect File Side-by-Side &amp; Run Budget Cross-Check</strong>.</li>
        <li>The inline preview drawer displays attached SOWs, PDFs, invoices, and creative proofs on the left while comparing extracted totals, currency, line-item math, counterparty, and delivery dates against your monday.com board's <code>Budget</code>, <code>Amount</code>, and <code>Due Date</code> columns on the right.</li>
        <li>Use <strong>In-Drawer Document Q&amp;A</strong> to inspect renewal clauses or payment terms without leaving monday.com.</li>
      </ul>

      <h2>Step 3 — Build Plain-English Routing Policies with a 5-Item Preview Table</h2>
      <ol>
        <li>Open the <strong>Board Queue &amp; Routing Rules</strong> tab.</li>
        <li>Type your routing policy in plain English, for example: <em>"If Amount &gt; 10000 or Vendor Tier is New, require Finance Lead then VP Legal; if under 1000 and Department is Engineering, auto-approve"</em>.</li>
        <li>Click <strong>Preview Policy Across 5 Board Items</strong> to inspect the exact Before → After Routing Preview Table.</li>
        <li>Click <strong>Activate Policy on Board</strong> to route new monday.com items automatically.</li>
      </ol>

      <h2>Step 4 — Two-Way Sync to monday.com Item Updates &amp; Status Columns</h2>
      <p>
        Whenever an approver approves, pauses for revision, or rejects a stage, ClearApprove posts a structured audit note to monday.com Item Updates (including the SHA-256 verification seal) and updates the target board Status column automatically.
      </p>

      <h2>Step 5 — Export Tamper-Evident Audit Trails Anytime (Zero Lockout)</h2>
      <p>
        Click <strong>Export Audit CSV (Always Unlocked)</strong> from the Board View or Audit Trail tab at any time. Even if your team downgrades to the Free Starter tier (≤3 seats), 100% of your historical approval records remain readable and downloadable.
      </p>

      <h2>Support &amp; Walkthrough</h2>
      <ul>
        <li><strong>Animated Walkthrough:</strong> Visit <a href="/demo-video"><code>/demo-video</code></a> for a self-playing 3-step product walkthrough.</li>
        <li><strong>Engineering Support Contact:</strong> <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</li>
      </ul>

      <div class="btn-row" style="margin-block-start:1.5rem;">
        <a class="btn btn--primary" href="/item-view">Open Item View</a>
        <a class="btn" href="/board-view">Open Board Policy Builder</a>
        <a class="btn" href="/demo-video">Watch 3-Step Demo</a>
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
      <span class="badge badge--in_review">Effective Date: December 12, 2026 • GDPR &amp; CCPA Aligned</span>
      <h1>Privacy Policy — ClearApprove for monday.com</h1>
      <p>
        ClearApprove ("we", "our") provides approval workflow routing, inline attachment verification, and tamper-evident audit logging for monday.com workspaces.
      </p>

      <h2>1. Data We Process from monday.com</h2>
      <ul>
        <li><strong>Workspace &amp; User Identifiers:</strong> monday.com <code>account_id</code>, <code>board_id</code>, <code>item_id</code>, <code>user_id</code>, display names, and role assignments verified via HS256-signed monday.com session JWTs.</li>
        <li><strong>Workflow &amp; Column Metadata:</strong> Item titles, status labels, numeric budget/amount values, currency codes, due dates, department tags, and approver rationale notes required to evaluate routing policies and cross-check attachments.</li>
        <li><strong>Attachment Inspection Content:</strong> Document text or file streams explicitly opened in the Side-by-Side Quote Verifier.</li>
      </ul>

      <h2>2. Strict Per-Board Storage Isolation</h2>
      <p>
        Each monday.com account and board pair is isolated inside its own dedicated per-board database encrypted at rest and in transit via TLS 1.3.
      </p>

      <h2>3. Zero Model Training Guarantee</h2>
      <p>
        Prompts and attachment excerpts processed during rule building or document Q&amp;A are transient, never retained by model providers, and never used to train or fine-tune any AI model.
      </p>

      <h2>4. OAuth Scopes &amp; Least-Privilege Access</h2>
      <p>
        ClearApprove requests only the monday.com scopes required for approval synchronization: <code>boards:read</code>, <code>boards:write</code>, <code>updates:write</code>, <code>assets:read</code>, <code>users:read</code>, and <code>notifications:write</code>.
      </p>

      <h2>5. Data Retention, Export &amp; Right to Erasure</h2>
      <ul>
        <li><strong>Standalone Web Workspaces:</strong> Uploaded approval registers, vendor quotes, and Advisor chat transcripts in standalone web sessions are stored in an isolated session container with automatic 7-day inactivity cleanup and one-click immediate deletion (<strong>Delete Workspace</strong>).</li>
        <li>Customers may export their complete audit log in CSV, Excel, JSON, or printable HTML format at any time at zero cost, including after subscription cancellation or downgrade to the Free plan.</li>
        <li>Workspace administrators may request immediate deletion of board storage upon uninstallation or by emailing <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> (completed within 72 hours).</li>
      </ul>
    </article>
  `;

  return renderDocumentShell({
    title: "Privacy Policy — ClearApprove for monday.com",
    description: "Privacy Policy, per-board tenant isolation, and zero-training guarantees for ClearApprove for monday.com.",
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

      <h2>1. Workspace Plans</h2>
      <ul>
        <li><strong>Free Starter ($0/month):</strong> Up to 3 active decision/submission users, unlimited sequential &amp; parallel stages, and permanent audit export.</li>
        <li><strong>Pro ($19/month):</strong> Up to 50 active users, multi-department routing rules, document Q&amp;A, and priority 8-business-hour support.</li>
        <li><strong>Enterprise ($79/month):</strong> Unlimited users across all boards, full audit export &amp; verification API, and 2-business-hour SLA.</li>
      </ul>

      <h2>2. Contractual Zero Historical Audit Lockout Guarantee</h2>
      <p>
        Downgrading your subscription plan or exceeding seat limits on Free Starter will <strong>never lock out read access or CSV export</strong> of your historical approval decisions and audit history. Seat limits apply solely to creating new workflows or casting new votes above your active tier allowance.
      </p>

      <h2>3. Approval Verification Responsibility</h2>
      <p>
        ClearApprove routes items through schema-validated policy rules and financial comparisons. Final disbursement authority remains with your designated human approvers (or explicitly activated auto-approve rules).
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
      <span class="badge badge--approved">Engineering Support &amp; SLA Center</span>
      <h1>Customer Support &amp; SLA Center</h1>
      <p>
        Need assistance configuring multi-stage approvals, monday.com status column mappings, or audit exports? Contact our engineering support desk directly.
      </p>

      <h2>1. Contact Channels &amp; Response-Time SLAs</h2>
      <ul>
        <li><strong>Support Email:</strong> <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> (include your monday.com Account ID and Board ID).</li>
        <li><strong>Enterprise Plan ($79/mo):</strong> ≤ 2 business hours initial engineering response.</li>
        <li><strong>Pro Plan ($19/mo):</strong> ≤ 8 business hours initial response.</li>
        <li><strong>Free Starter ($0/mo):</strong> ≤ 1 business day response.</li>
      </ul>

      <h2>2. Common Troubleshooting Checks</h2>
      <ul>
        <li><strong>Status column not flipping on final decision:</strong> Confirm ClearApprove has <code>boards:write</code> and <code>updates:write</code> scopes and that the target column ID matches your board's Status column.</li>
        <li><strong>Session token expired banner:</strong> Reload the monday.com browser tab so your session refreshes automatically.</li>
        <li><strong>Monthly document Q&amp;A limit reached:</strong> Automated approval routing and quote-vs-column amount checks continue operating normally even if your monthly document Q&amp;A allowance is used.</li>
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
      "ClearApprove pricing ($0 Free, $19 Pro, $79 Enterprise) with zero historical audit lockout.",
    activeRoute: "pricing",
    includeClientBundle: true,
    bodyHtml: renderPricingBodyHtml(),
  });
}

export function renderDemoVideoPage(): string {
  return renderDocumentShell({
    title: "3-Step Animated Product Walkthrough — ClearApprove for monday.com",
    description:
      "Zero-login self-playing 3-step visual walkthrough of ClearApprove's plain-English policy builder, 5-item routing preview table, inline SOW verifier, and monday.com sync.",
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
body{margin:0;background:#f3f5fa;color:#141829;font:16px/1.55 system-ui,sans-serif}
main{max-width:30rem;margin:clamp(24px,10vh,108px) auto;padding:clamp(22px,5vw,48px);background:white;border-top:5px solid #4338ca;box-shadow:0 12px 40px #14182914}
h1{font-size:1.7rem;line-height:1.2;margin:20px 0 4px}
strong,a{color:#4338ca}p{margin:20px 0}
.email{display:inline-block;padding:12px 18px;border-radius:6px;background:#4338ca;color:white;text-decoration:none;font-weight:600}
small{display:block;margin:10px 0 30px;color:#4a536b}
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
