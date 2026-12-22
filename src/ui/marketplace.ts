import { feedback } from "./feedback";
/**
 * monday.com Marketplace Native Pricing, Self-Playing HTML5/SVG Demo Walkthrough,
 * and Crawler/LLM Discovery Routes for ClearApprove (App ID 13051650).
 */

export const CLEARAPPROVE_BASE_URL = "https://clearapprove.pistacks.com";
export const CLEARAPPROVE_APP_ID = "13051650";
export const SUPPORT_EMAIL = "hello@pistacks.com";

export function renderPricingBodyHtml(): string {
  return `
    <article class="prose-doc" style="max-inline-size:1080px;">
      <span class="badge badge--approved">100% Native monday.com Marketplace Monetization • App ID ${CLEARAPPROVE_APP_ID}</span>
      <h1>ClearApprove Pricing for monday.com Workspaces</h1>
      <p>
        ClearApprove is billed exclusively through <strong>native monday.com Marketplace monetization</strong>.
        Subscriptions, seat upgrades, free trials, and consolidated tax invoices are managed directly inside your monday.com workspace
        (<strong>Admin &rarr; Billing &rarr; Apps</strong>) with zero external checkout forms and <strong>0 monday.com AI credits consumed</strong>.
      </p>

      <div class="callout callout--matched">
        <strong>Contractual Zero Historical Audit Lockout Guarantee:</strong> Downgrading to Free ($0/mo) or reaching your active seat cap never locks read access or CSV export of your historical approval decisions and SHA-256 hash chain.
      </div>

      <div tabindex="0" role="region" aria-labelledby="monday-pricing-caption" class="table-wrapper" style="margin-block:1.25rem 0;">
        <table class="data-table" style="--label-2:'Active Users';--label-3:'Monthly Price';--label-4:'Included Workers AI';--label-5:'What Happens on Use & Why It Matters';">
          <caption id="monday-pricing-caption">Native monday.com seat-tier pricing plans billed directly through monday.com Marketplace monetization</caption>
          <thead>
            <tr>
              <th scope="col">monday.com Plan Tier</th>
              <th scope="col">Seat Allowance</th>
              <th scope="col">Monthly Price (USD)</th>
              <th scope="col">Included Workers AI</th>
              <th scope="col">What Is Included &amp; Why It Matters</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Free</th>
              <td>Up to 3 users</td>
              <td><strong>$0/mo</strong></td>
              <td>25,000 tokens/mo (0 monday credits)</td>
              <td>Sequential &amp; parallel approval stages, side-by-side inline PDF/SOW preview, deterministic penny cross-checks, two-way Status &amp; Item Update sync, and permanent SHA-256 CSV audit export.</td>
            </tr>
            <tr>
              <th scope="row">Team</th>
              <td>Up to 15 users</td>
              <td><strong>$19/mo</strong></td>
              <td>150,000 tokens/mo (0 monday credits)</td>
              <td>Plain-English AI Rule Compiler with 5-item Before &rarr; After dry-run proof table, custom Durable Object SLA overdue reminder alarms, and bell notifications.</td>
            </tr>
            <tr>
              <th scope="row">Pro</th>
              <td>Up to 50 users</td>
              <td><strong>$39/mo</strong></td>
              <td>500,000 tokens/mo (0 monday credits)</td>
              <td>Multi-department conditional routing ASTs, In-Drawer Document Co-Pilot clause Q&amp;A across SOWs and vendor contracts, and priority 8-business-hour engineering support.</td>
            </tr>
            <tr>
              <th scope="row">Enterprise</th>
              <td>Unlimited users</td>
              <td><strong>$79/mo</strong></td>
              <td>2,000,000 tokens/mo (0 monday credits)</td>
              <td>Unlimited approvers and submitters across all monday.com boards, SOC 2 / ISO 27001 cryptographic SHA-256 audit verification API, and 2-business-hour response SLA.</td>
            </tr>
          </tbody>
        </table>
      </div>

      ${feedback}
      <h2>How Native monday.com Billing Works</h2>
      <ul>
        <li><strong>Upgrade or Change Plans Inside monday.com:</strong> Open ClearApprove inside your monday.com workspace and select your seat tier in monday.com's native plan selector — charges appear on your existing monday.com invoice.</li>
        <li><strong>Included AI Compilation &amp; Deterministic Runtime:</strong> Cloudflare Workers AI rule compilation is included in every tier at zero monday.com AI credit cost. Live approval routing and penny cross-checks run 100% deterministically even if your monthly Co-Pilot token allowance is exhausted.</li>
        <li><strong>Questions or Procurement Review:</strong> Contact PiStack engineering directly at <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</li>
      </ul>

      <div class="btn-row" style="margin-block-start:1.4rem;">
        <a class="btn btn--primary" href="/demo-video">Watch 3-Step Animated Product Walkthrough (Zero Login)</a>
        <a class="btn" href="/how-to-use">Read Reviewer &amp; Setup Verification Guide</a>
      </div>
    </article>
  `;
}

export function renderDemoVideoBodyHtml(): string {
  return `
    <style>
      .demo-stage {
        max-inline-size: 1120px;
        margin-inline: auto;
      }
      .demo-controls {
        display: flex;
        flex-wrap: wrap;
        gap: 0.55rem;
        margin-block: 1rem 1.25rem;
        align-items: center;
      }
      .demo-radio {
        position: absolute;
        opacity: 0;
        pointer-events: none;
      }
      .demo-pill-label {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        padding: 0.55rem 0.95rem;
        border-radius: 999px;
        border: 1.5px solid var(--border-strong);
        background: var(--surface);
        color: var(--text);
        font-size: 0.84rem;
        font-weight: 700;
        cursor: pointer;
      }
      #mode-auto:checked ~ .demo-controls label[for="mode-auto"],
      #mode-s1:checked ~ .demo-controls label[for="mode-s1"],
      #mode-s2:checked ~ .demo-controls label[for="mode-s2"],
      #mode-s3:checked ~ .demo-controls label[for="mode-s3"] {
        background: var(--accent);
        border-color: var(--accent);
        color: #ffffff;
      }
      .demo-viewport {
        position: relative;
        background: #0f172a;
        color: #f8fafc;
        border-radius: 16px;
        border: 1px solid #334155;
        overflow: hidden;
        min-block-size: 470px;
        box-shadow: 0 18px 38px -12px rgb(15 23 42 / 0.35);
      }
      .demo-topbar {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 0.75rem;
        padding: 0.85rem 1.25rem;
        background: #020617;
        border-block-end: 1px solid #1e293b;
        font-size: 0.82rem;
      }
      .demo-progress-track {
        block-size: 4px;
        background: #1e293b;
        inline-size: 100%;
        overflow: hidden;
      }
      .demo-progress-bar {
        block-size: 100%;
        background: linear-gradient(90deg, #0073ea, #00c875);
        inline-size: 100%;
        transform-origin: left center;
        animation: caProgress 18s linear infinite;
      }
      .demo-slide {
        padding: 1.5rem;
        display: none;
      }
      #mode-s1:checked ~ .demo-viewport .demo-slide--1,
      #mode-s2:checked ~ .demo-viewport .demo-slide--2,
      #mode-s3:checked ~ .demo-viewport .demo-slide--3 {
        display: block;
      }
      #mode-s1:checked ~ .demo-viewport .demo-progress-bar,
      #mode-s2:checked ~ .demo-viewport .demo-progress-bar,
      #mode-s3:checked ~ .demo-viewport .demo-progress-bar {
        animation: none;
      }
      #mode-auto:checked ~ .demo-viewport .demo-slide {
        display: block;
        position: absolute;
        inset: 56px 0 0 0;
        opacity: 0;
        pointer-events: none;
      }
      #mode-auto:checked ~ .demo-viewport .demo-slide--1 {
        animation: caSlide1 18s ease-in-out infinite;
      }
      #mode-auto:checked ~ .demo-viewport .demo-slide--2 {
        animation: caSlide2 18s ease-in-out infinite;
      }
      #mode-auto:checked ~ .demo-viewport .demo-slide--3 {
        animation: caSlide3 18s ease-in-out infinite;
      }
      @keyframes caProgress {
        0% { transform: scaleX(0); }
        100% { transform: scaleX(1); }
      }
      @keyframes caSlide1 {
        0%, 30% { opacity: 1; pointer-events: auto; }
        33%, 100% { opacity: 0; pointer-events: none; }
      }
      @keyframes caSlide2 {
        0%, 31% { opacity: 0; pointer-events: none; }
        34%, 63% { opacity: 1; pointer-events: auto; }
        66%, 100% { opacity: 0; pointer-events: none; }
      }
      @keyframes caSlide3 {
        0%, 64% { opacity: 0; pointer-events: none; }
        67%, 97% { opacity: 1; pointer-events: auto; }
        100% { opacity: 0; pointer-events: none; }
      }
      @media (prefers-reduced-motion: reduce) {
        #mode-auto:checked ~ .demo-viewport .demo-slide {
          position: static;
          opacity: 1;
          pointer-events: auto;
          animation: none !important;
          border-block-end: 1px solid #1e293b;
        }
        .demo-progress-bar { animation: none !important; }
      }
      .demo-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
        gap: 1.15rem;
        margin-block-start: 0.9rem;
      }
      .demo-panel {
        background: #1e293b;
        border: 1px solid #334155;
        border-radius: 12px;
        padding: 1.1rem;
      }
      .demo-panel h3 {
        margin: 0 0 0.45rem;
        font-size: 0.98rem;
        color: #38bdf8;
      }
      .demo-code {
        font-family: var(--font-mono);
        font-size: 0.8rem;
        background: #020617;
        color: #a7f3d0;
        padding: 0.8rem;
        border-radius: 8px;
        overflow-x: auto;
        line-height: 1.45;
      }
    </style>

    <section class="demo-stage">
      <div class="card" style="margin-block-end:1.1rem;">
        <span class="badge badge--approved">Zero-Login Shareable Reviewer Walkthrough • Self-Playing HTML5 / CSS Keyframe Playback</span>
        <h1 style="margin:0.45rem 0 0.3rem;font-size:1.5rem;">ClearApprove for monday.com — 3-Step Interactive Product Demo</h1>
        <p class="card__desc">
          Watch the complete 18-second self-playing loop below—or click any step pill to pause and inspect how ClearApprove compiles plain-English policies, catches SOW budget variances deterministically, and seals SHA-256 decisions on monday.com with zero monday AI credits consumed.
        </p>

        <input class="demo-radio" type="radio" name="ca-demo-mode" id="mode-auto" checked />
        <input class="demo-radio" type="radio" name="ca-demo-mode" id="mode-s1" />
        <input class="demo-radio" type="radio" name="ca-demo-mode" id="mode-s2" />
        <input class="demo-radio" type="radio" name="ca-demo-mode" id="mode-s3" />

        <div class="demo-controls" role="group" aria-label="Walkthrough playback step selector">
          <label class="demo-pill-label" for="mode-auto">Auto-Play All 3 Steps (18s Loop)</label>
          <label class="demo-pill-label" for="mode-s1">Step 1: Plain-English Rule &amp; SOW Upload</label>
          <label class="demo-pill-label" for="mode-s2">Step 2: Workers AI AST &amp; 5-Item Proof Table</label>
          <label class="demo-pill-label" for="mode-s3">Step 3: Zero-Token monday.com Sync &amp; SHA-256 Audit</label>
        </div>

        <div class="demo-viewport" role="region" aria-label="Animated 3-step ClearApprove product walkthrough">
          <div class="demo-topbar">
            <span><strong>ClearApprove Studio</strong> &bull; monday.com App ID ${CLEARAPPROVE_APP_ID} &bull; <code>clearapprove.pistacks.com</code></span>
            <span style="color:#34d399;font-weight:700;">0 monday.com AI Credits Required &bull; Zero eval()</span>
          </div>
          <div class="demo-progress-track"><div class="demo-progress-bar"></div></div>

          <!-- STEP 1 -->
          <div class="demo-slide demo-slide--1">
            <span class="badge badge--in_review">STEP 1 OF 3 • PLAIN-ENGLISH POLICY &amp; INLINE ATTACHMENT INPUT</span>
            <h2 style="margin:0.55rem 0 0.25rem;font-size:1.22rem;color:#ffffff;">Describe Routing Rules in Plain English &amp; Open Attached SOWs Inline</h2>
            <div class="demo-grid">
              <div class="demo-panel">
                <h3>1A. Plain-English Routing Rule Input (Board View)</h3>
                <p style="font-size:0.86rem;color:#cbd5e1;margin-block-start:0;">
                  Board owners type natural-language thresholds referencing real monday.com columns:
                </p>
                <div class="demo-code">"If Amount &gt; 10000 or Vendor Tier is New, require Finance Lead then VP Legal; if under 1000 and Department is Engineering, auto-approve"</div>
              </div>
              <div class="demo-panel">
                <h3>1B. Side-by-Side Inline File Stream (Item View)</h3>
                <p style="font-size:0.86rem;color:#cbd5e1;margin-block-start:0;">
                  Approvers inspect <code>Cobalt-Ridge-PenTest-SOW.pdf</code> directly inside monday.com without downloading untrusted files locally:
                </p>
                <div class="demo-code">Item #1001 Board Budget: $15,000.00 USD
Attached SOW Extracted Fee: $18,400.00 USD (+22.7% variance)</div>
              </div>
            </div>
          </div>

          <!-- STEP 2 -->
          <div class="demo-slide demo-slide--2">
            <span class="badge badge--warning">STEP 2 OF 3 • WORKERS AI COMPILER &amp; DETERMINISTIC BEFORE &rarr; AFTER PROOF TABLE</span>
            <h2 style="margin:0.55rem 0 0.25rem;font-size:1.22rem;color:#ffffff;">Schema-Validated JSON Rule AST + 5-Item Deterministic Routing Proof</h2>
            <div class="demo-grid">
              <div class="demo-panel">
                <h3>Compiled Zero-Eval Rule AST (Cloudflare Workers AI)</h3>
                <div class="demo-code">{
  "evalFree": true,
  "when": { "op": "OR", "rules": [
    { "col": "amount_cents", "cmp": "&gt;", "val": 1000000 },
    { "col": "vendor_tier", "cmp": "==", "val": "New" }
  ]},
  "stages": ["Finance Lead", "VP Legal"]
}</div>
              </div>
              <div class="demo-panel">
                <h3>Before &rarr; After 5-Item Dry-Run Proof Table</h3>
                <div class="demo-code">#1001 PenTest SOW ($18.4k, New) : Single   -&gt; Finance Lead -&gt; VP Legal
#1002 Figma Annual ($12.5k)     : Manager  -&gt; Finance Lead -&gt; VP Legal
#1003 CI Credits ($640, Eng)    : Finance  -&gt; Instant Auto-Approve
#1004 Agency MSA ($9.2k, New)   : Mktg     -&gt; Finance Lead -&gt; VP Legal
#1005 Brand Proof ($4.8k)       : Director -&gt; Parallel 2-of-2 Sign-Off</div>
              </div>
            </div>
          </div>

          <!-- STEP 3 -->
          <div class="demo-slide demo-slide--3">
            <span class="badge badge--approved">STEP 3 OF 3 • ZERO-TOKEN LIVE EXECUTION, TWO-WAY GRAPHQL SYNC &amp; SHA-256 AUDIT</span>
            <h2 style="margin:0.55rem 0 0.25rem;font-size:1.22rem;color:#ffffff;">Instant Two-Way monday.com Column Sync &amp; Always-Unlocked SHA-256 CSV</h2>
            <div class="demo-grid">
              <div class="demo-panel">
                <h3>Live monday.com GraphQL v2 Two-Way Mutations (0 LLM Tokens)</h3>
                <div class="demo-code">POST https://api.monday.com/v2
1. create_update (Item #1001):
   "Approved Stage 1 (Finance Lead) • SHA-256: 9f4c2e81...a81b"
2. change_simple_column_value (status):
   "In Review" -&gt; "Stage 2: VP Legal" (38ms)</div>
              </div>
              <div class="demo-panel">
                <h3>Per-Board SQLite Durable Object SHA-256 Hash Chain</h3>
                <div class="demo-code">DO Instance : acct:99123:board:7788 (Strict Tenant Isolation)
Chain Status: VALID (Genesis -&gt; Head Verified)
Audit CSV   : /api/v1/audit/export.csv (ALWAYS UNLOCKED on Free &amp; Paid)</div>
              </div>
            </div>
          </div>
        </div>

        <div class="btn-row" style="margin-block-start:1.25rem;">
          <a class="btn btn--primary" href="/board-view">Try Live Rule Compiler &amp; 5-Item Proof Table Now</a>
          <a class="btn" href="/item-view">Open Interactive Item View &amp; Inline File Verifier</a>
          <div class="price-offer">
            <a class="btn" href="/pricing">View Native monday.com Seat Pricing</a>
            ${feedback}
          </div>
        </div>
      </div>
    </section>
  `;
}

export function buildRobotsTxt(): string {
  return [
    "User-agent: *",
    "Allow: /",
    `Sitemap: ${CLEARAPPROVE_BASE_URL}/sitemap.xml`,
    "",
  ].join("\n");
}

export function buildSitemapXml(): string {
  const paths = [
    "/",
    "/item-view",
    "/board-view",
    "/pricing",
    "/how-to-use",
    "/demo-video",
    "/privacy",
    "/terms",
    "/support",
    "/llms.txt",
  ];
  const urls = paths
    .map(
      (p) =>
        `  <url>\n    <loc>${CLEARAPPROVE_BASE_URL}${p}</loc>\n    <changefreq>weekly</changefreq>\n  </url>`
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function buildLlmsTxt(checkout?: {
  pro?: string | null;
  enterprise?: string | null;
  wiseB2b?: string | null;
}, activation = `Contact ${SUPPORT_EMAIL} before paying.`): string {
  const proUrl = checkout?.pro ?? `${CLEARAPPROVE_BASE_URL}/checkout/pro`;
  const enterpriseUrl = checkout?.enterprise ?? `${CLEARAPPROVE_BASE_URL}/checkout/enterprise`;
  const wiseUrl = checkout?.wiseB2b ?? `${CLEARAPPROVE_BASE_URL}/?upgrade=wise`;

  return `# ClearApprove for monday.com (PiStack)

> Multi-stage sequential and parallel approvals for monday.com with side-by-side inline SOW/invoice/proof preview, Cloudflare Workers AI plain-English rule compilation + 5-item deterministic Before -> After proof table, two-way GraphQL status/update sync, and permanent zero-lockout SHA-256 CSV audit trails.

- **monday.com App ID:** ${CLEARAPPROVE_APP_ID}
- **Live Workspace & Sandbox:** ${CLEARAPPROVE_BASE_URL}/
- **Native monday.com Pricing:** ${CLEARAPPROVE_BASE_URL}/pricing (Free $0/mo <=3 users, Team $19/mo <=15 users, Pro $39/mo <=50 users, Enterprise $79/mo unlimited users)
- **Instant Card Checkout (Polar):**
  - **Pro ($19/mo):** ${proUrl}
  - **Enterprise ($79/mo):** ${enterpriseUrl}
- Polar workspace allowances per board (users / monthly AI tokens) are Free 3 / 25,000, Pro 50 / 500,000 and Enterprise unlimited / 2,000,000. ${activation}
- Deterministic MCP calls are free and unlimited on all plans (50 items, 2,000 prompt characters and 128 KiB per request).
- **Wise B2B Invoice:** ${wiseUrl}
- **Animated 3-Step Demo Walkthrough:** ${CLEARAPPROVE_BASE_URL}/demo-video
- **How to Use & Reviewer Guide:** ${CLEARAPPROVE_BASE_URL}/how-to-use
- **Privacy Policy:** ${CLEARAPPROVE_BASE_URL}/privacy
- **Terms of Service:** ${CLEARAPPROVE_BASE_URL}/terms
- **Support Contact:** ${SUPPORT_EMAIL}

## Hosted Streamable HTTP MCP Server (Zero Auth, Stateless JSON-RPC 2.0)
- **MCP Endpoint:** \`POST ${CLEARAPPROVE_BASE_URL}/mcp\`
- **MCP Server Card:** \`GET ${CLEARAPPROVE_BASE_URL}/.well-known/mcp/server-card.json\`
- **MCP Registry Manifest:** \`GET ${CLEARAPPROVE_BASE_URL}/.well-known/mcp.json\`
- **Checkout Config API:** \`GET ${CLEARAPPROVE_BASE_URL}/api/v1/config\`
- **Deterministic MCP Tools:**
  1. \`compile_approval_rule\`: Compiles a plain-English approval policy into a schema-validated, zero-eval JSON \`RuleSetAST\` and dry-runs a Before -> After proof table.
  2. \`evaluate_approval_routing\`: Validates a \`RuleSetAST\` (or compiles a policy prompt) and evaluates matched branch, stage sequence, and execution mode (\`sequential\`, \`parallel_all\`, \`parallel_any\`, \`auto_approve\`, \`block\`) for one or more board items.

## Architecture & Security Highlights
- **AI Compiler + Deterministic Verifier:** Uses Cloudflare Workers AI (\`@cf/meta/llama-3.3-70b-instruct-fp8-fast\`) to compile plain-English approval policies into strict, schema-validated JSON Rule ASTs (\`evalFree: true\`, zero \`eval()\`), consuming 0 monday.com AI credits.
- **Zero-Token Live Routing & Integer-Cent Cross-Checks:** Live stage routing, penny-exact SOW-vs-board column checks, and SHA-256 audit chaining execute 100% deterministically inside per-board Cloudflare SQLite Durable Objects (\`ApprovalBoardDO\`).
`;
}
