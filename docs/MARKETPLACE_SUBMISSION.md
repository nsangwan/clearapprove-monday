# monday.com Marketplace WorkForm Submission Pack

Ready-to-paste Developer Center & Marketplace WorkForm submission answers for **ClearApprove — Approvals, Inline File Preview & Audit Trail** (PiStack).

---

## 1. Core App Identity

- **App Name:** `ClearApprove — Approvals, Inline File Preview & Audit Trail`
- **monday.com App ID:** `13051650`
- **Vendor / Publisher:** PiStack (`hello@pistacks.com`)
- **Production Base URL:** `https://clearapprove.pistacks.com`
- **Active review for app 13051650** — Keep the existing monday.com deployment URLs on `https://clearapprove.preps.in` during review. Both hosts serve the item and board views directly with HTTP 200. The URLs below use the canonical host.
- **Monetization Model:** Native `monday.com` Marketplace Monetization (`Free: $0/mo ≤3 users`, `Team: $19/mo ≤15 users`, `Pro: $39/mo ≤50 users`, `Enterprise: $79/mo unlimited users`)

---

## 2. Short Description (`58 / 60` characters — strictly `<= 60`)

```text
Multi-stage approvals, inline PDF checks & SHA-256 audits.
```

- **Exact Character Count:** `58` characters (verified `<= 60` WorkForm limit).

---

## 3. Long Description (`1187` characters — within `600–1,600` range)

```text
Approving SOWs, vendor invoices, and creative proofs in monday.com shouldn't require blind file downloads, fragile status workarounds, or paid-tier audit lockouts. ClearApprove embeds sequential and parallel approval gates directly inside monday.com Item Views and Board Views.

• Plain-English AI Rule Compiler + 5-Item Proof Table: Describe routing policies in plain English (e.g., "If Amount > 10000 or Vendor Tier is New, require Finance Lead then VP Legal"). ClearApprove uses included Cloudflare Workers AI to compile a strict, schema-validated JSON Rule AST (zero eval()) and renders a deterministic 5-item Before -> After routing proof table before activation—consuming zero monday.com AI credits.
• Side-by-Side Inline Document Verifier: Preview attached PDFs, SOWs, and artwork inline while deterministically cross-checking extracted penny totals, currencies, counterparties, and due dates against monday.com columns.
• Two-Way Sync & Never-Locked SHA-256 Audit Trail: Every vote syncs automatically to monday.com Item Updates and Status columns and seals into a per-board SQLite Durable Object SHA-256 hash chain that remains downloadable as CSV forever—even on the Free plan.
```

- **Exact Character Count:** `1187` characters (verified within `600–1,600` range).

---

## 4. Mandatory 2026 AI Capability Disclosure

- **Includes AI capabilities?** `Yes`
- **Consumes monday.com AI credits?** `No (0 monday AI credits required — Cloudflare Workers AI compilation is included)`
- **Reviewer Architecture & Safety Explanation (paste into AI Disclosure notes):**

```text
Includes AI capabilities: YES (0 monday.com AI credits consumed).
ClearApprove uses Cloudflare Workers AI (@cf/meta/llama-3.3-70b-instruct-fp8-fast) exclusively during authoring/inspection to (1) compile plain-English approval routing policies into a strict, schema-validated JSON Rule AST (zero eval() or dynamic code execution), and (2) power optional In-Drawer Document Co-Pilot Q&A. Before any rule goes live, a deterministic verifier evaluates the AST against 5 board items and displays an item-by-item Before -> After routing proof table. All live approval routing, integer-cent budget comparisons, two-way monday.com GraphQL status mutations, and SHA-256 audit hash-chain verifications run 100% deterministically with zero LLM calls and zero training on customer workspace data.
```

---

## 5. OAuth Scopes Requested & Per-Scope Justification

| OAuth Scope | Exact Least-Privilege Justification for monday.com Reviewers |
| :--- | :--- |
| `boards:read` | Read active board columns, budget/amount metadata, and sample items to run the 5-item deterministic routing proof table and attachment-vs-column cross-checks. |
| `boards:write` | Flip target monday.com Status columns via GraphQL v2 (change_simple_column_value) when sequential or parallel approval stages complete. |
| `updates:write` | Post structured approval decision rationales and cryptographic SHA-256 audit event hashes to monday.com Item Updates (create_update). |
| `assets:read` | Stream item file attachments (SOWs, vendor invoices, creative proofs) into the inline side-by-side preview and column cross-check drawer without blind downloads. |
| `users:read` | Resolve approver display names and workspace roles to enforce stage-level authorization gates and attribute audit ledger signatures. |
| `notifications:write` | Deliver monday.com bell notifications when Durable Object SLA overdue stage reminder alarms fire. |

---

## 6. Required Marketplace & Compliance URLs

- **Pricing URL (Native monday.com Monetization):** `https://clearapprove.pistacks.com/pricing`
- **How to Use / Setup & Reviewer Verification Guide:** `https://clearapprove.pistacks.com/how-to-use`
- **Shareable Zero-Login Reviewer Demo Video / Animated Walkthrough URL:** `https://clearapprove.pistacks.com/demo-video`
- **Privacy Policy URL:** `https://clearapprove.pistacks.com/privacy`
- **Terms of Service URL:** `https://clearapprove.pistacks.com/terms`
- **Support URL:** `https://clearapprove.pistacks.com/support`
- **Support Email:** `hello@pistacks.com`
- **LLM & Crawler Discovery Endpoints:** `https://clearapprove.pistacks.com/llms.txt`, `https://clearapprove.pistacks.com/sitemap.xml`, `https://clearapprove.pistacks.com/robots.txt`

### Feature Deployment URLs (`Feature Details > 2. Deployment > External hosting` -> Promote to `Live`)

- **Item View:** `https://clearapprove.pistacks.com/item-view` — Configure under Feature Details > 2. Deployment > External hosting and promote to Live.
- **Board View:** `https://clearapprove.pistacks.com/board-view` — Configure under Feature Details > 2. Deployment > External hosting and promote to Live.
- **Integration Webhook:** `https://clearapprove.pistacks.com/api/v1/webhooks/monday` — Handles monday challenge handshake + HS256 JWT verified item triggers.

---

## 7. Exact-Dimension Marketplace Graphic Assets (`docs/marketplace-assets/`)

All assets incorporate the official PiStack mark and have been verified with `PIL` and macOS `sips`:

| WorkForm Slot | Required Dimensions | Verified File Path in Repository |
| :--- | :--- | :--- |
| **App Icon** | `192 x 192` PNG | `docs/marketplace-assets/app-icon-192x192.png` |
| **App Card** | `592 x 348` PNG | `docs/marketplace-assets/app-card-592x348.png` |
| **Gallery Image 1 (Step 1: AI Compiler)** | `1920 x 960` PNG | `docs/marketplace-assets/gallery-1-compiler-1920x960.png` |
| **Gallery Image 2 (Step 2: Deterministic Verifier)** | `1920 x 960` PNG | `docs/marketplace-assets/gallery-2-verifier-1920x960.png` |
| **Gallery Image 3 (Step 3: Zero-Token Live Run)** | `1920 x 960` PNG | `docs/marketplace-assets/gallery-3-live-1920x960.png` |
