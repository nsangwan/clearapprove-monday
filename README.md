# ClearApprove for monday.com

**ClearApprove for monday.com** is an edge-native multi-stage sequential and parallel approval platform built on **Cloudflare Workers**, **SQLite Durable Objects** (`ApprovalBoardDO`), and **Cloudflare Workers AI** (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) paired with deterministic financial and Rule AST verifiers.

Live Production URL: `https://clearapprove-monday.nitin-sngwn.workers.dev`

## Why ClearApprove Fixes Every Top Failure Mode in Legacy Approval Apps

1. **Inline Side-by-Side Document, PDF & Creative Proof Preview Drawer (`<dialog>`):** Approvers inspect SOWs, vendor invoices, contracts, and creative artwork inline right next to board columns without downloading files blindly.
2. **Automatic Two-Way monday.com Sync (`https://api.monday.com/v2`):** Posts structured decision audit notes (`create_update` including the SHA-256 event hash) and flips target board Status columns (`change_simple_column_value`) on approval, revision request, or rejection. Verifies monday.com HS256 session JWTs via Web Crypto when `MONDAY_SIGNING_SECRET` is configured and connects to parent boards via `monday-sdk-js` `postMessage` (with full interactive standalone sandbox mode in any browser).
3. **Zero Historical Data Lockout Guarantee:** Every board runs in an isolated SQLite Durable Object (`new_sqlite_classes: ["ApprovalBoardDO"]`) with a Genesis-linked SHA-256 tamper-evident hash chain. Read access and full CSV exports (`/api/v1/audit/export.csv`) remain **100% unlocked forever**, even on the Free Starter plan (`<= 3` seats).
4. **Plain-English Approval Routing Rule Compiler (`/api/v1/compile-rule`):** Compiles natural-language policies (*"If Amount > 10000 or Vendor Tier is New, require Finance Lead then VP Legal; if under 1000 and Department is Engineering, auto-approve"*) into a strict, schema-validated JSON Rule AST (**zero `eval()`**) and renders a deterministic **5-Item Before → After Routing Proof Table** before activation.
5. **Deterministic Attachment-vs-Board Cross-Check Verifier (`/api/v1/verify-attachment`):** Extracts totals, itemized line-item sums, currency codes, counterparties, and delivery dates from attached SOWs/invoices, cross-checks penny amounts against monday.com `Budget`, `Amount`, and `Due Date` columns, and powers a token-metered in-drawer Document Co-Pilot.

## monday.com Marketplace Routes & Assets

- `/` — Interactive Workspace Overview & Live Sandbox
- `/item-view` — monday.com `AppFeatureItemView`
- `/board-view` — monday.com `AppFeatureBoardView` & Plain-English Rule Compiler
- `/how-to-use` — Marketplace Setup & Workflow Documentation (`How to Use URL`)
- `/privacy` — Marketplace Privacy Policy (`Privacy Policy URL`)
- `/terms` — Terms of Service & Zero Historical Lockout Covenant
- `/support` — Customer Support & Tiered SLA Guide
- `/monday-app-manifest.json` — Complete monday.com feature, OAuth scope, webhook, and native monetization manifest

## Development, Testing & Deployment

```bash
npm install
npm run types        # Generate worker-configuration.d.ts via wrangler types
npm test             # Run 35+ Vitest tests in the Cloudflare Workers runtime
npm run build        # Bundle browser client, typecheck server + client + tests, and dry-run bundle
npx wrangler deploy  # Deploy live to Cloudflare Workers + SQLite Durable Objects
```

### Production Secrets (Never Committed)

```bash
npx wrangler secret put MONDAY_SIGNING_SECRET
npx wrangler secret put MONDAY_API_TOKEN
```
