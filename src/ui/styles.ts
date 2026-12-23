export const APP_STYLES_CSS = `
:root {
  color-scheme: light;
  --bg: #f6f8fb;
  --surface: #ffffff;
  --surface-subtle: #f1f5f9;
  --surface-elevated: #ffffff;
  --border: #dbe3ee;
  --border-strong: #cbd5e1;
  --text: #0f172a;
  --text-muted: #475569;
  --accent: #0073ea;
  --accent-hover: #0060b9;
  --accent-soft: #e6f2ff;
  --success: #00854d;
  --success-soft: #e6f6ef;
  --warning: #b45309;
  --warning-soft: #fef3c7;
  --danger: #d83a52;
  --danger-soft: #ffeef1;
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --shadow-sm: 0 1px 2px rgb(15 23 42 / 0.05);
  --shadow-md: 0 10px 28px -8px rgb(15 23 42 / 0.14);
  --font-sans: "Figtree", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-mono: ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

html {
  font-family: var(--font-sans);
  font-size: 100%;
  background: var(--bg);
  color: var(--text);
  -webkit-font-smoothing: antialiased;
}

body {
  margin: 0;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

a {
  color: var(--accent);
  text-decoration-thickness: 1.5px;
  text-underline-offset: 3px;
}

code, pre {
  font-family: var(--font-mono);
}

/* Top site / workspace bar */
.topbar {
  background: var(--surface);
  border-block-end: 1px solid var(--border);
  padding: 0.85rem 1.25rem;
  position: sticky;
  inset-block-start: 0;
  z-index: 20;
}

.topbar__inner {
  max-inline-size: 1320px;
  margin-inline: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.9rem;
}

.brand {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  text-decoration: none;
  color: var(--text);
}

.brand__mark {
  inline-size: 36px;
  block-size: 36px;
  border-radius: 10px;
  background: linear-gradient(135deg, #0073ea, #00c875);
  color: #fff;
  display: grid;
  place-items: center;
  font-weight: 800;
  font-size: 1rem;
  box-shadow: var(--shadow-sm);
}

.brand__title {
  font-weight: 800;
  font-size: 1.02rem;
  letter-spacing: -0.01em;
  display: block;
}

.brand__subtitle {
  font-size: 0.78rem;
  color: var(--text-muted);
  display: block;
}

.nav-links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  align-items: center;
}

.nav-pill {
  text-decoration: none;
  font-size: 0.83rem;
  font-weight: 600;
  color: var(--text-muted);
  padding: 0.42rem 0.75rem;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.nav-pill:hover {
  background: var(--surface-subtle);
  color: var(--text);
}

.nav-pill[aria-current="page"] {
  background: var(--accent-soft);
  color: var(--accent);
  border-color: #b6d8ff;
}

@media (width < 960px) {
  .brand__subtitle { display: none; }
  .nav-links { flex-wrap: nowrap; overflow-x: auto; white-space: nowrap; max-inline-size: 100%; }
  .topbar { padding: .6rem 1rem; }
  .topbar__inner { gap: .4rem; }
  .purchase-demo .card__header { gap: .3rem; }
}

/* Main container */
.shell {
  max-inline-size: 1320px;
  margin-inline: auto;
  padding: 1.25rem;
}

/* Context & Persona Sandbox Strip */
.context-bar {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 0.9rem 1.1rem;
  margin-block-end: 1.15rem;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 0.9rem;
  align-items: end;
  box-shadow: var(--shadow-sm);
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.field-label {
  font-size: 0.8rem;
  font-weight: 700;
  color: var(--text);
}

.field-hint {
  font-size: 0.74rem;
  color: var(--text-muted);
  line-height: 1.35;
}

select,
input[type="text"],
input[type="number"],
textarea {
  font: inherit;
  font-size: 0.88rem;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  padding: 0.52rem 0.7rem;
  inline-size: 100%;
}

select:focus-visible,
input:focus-visible,
textarea:focus-visible,
button:focus-visible,
a:focus-visible,
.table-wrapper:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

/* Cards & Grid */
.grid-two {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: 1.15rem;
  align-items: start;
}

@media (width < 960px) {
  .grid-two {
    grid-template-columns: 1fr;
  }
}

.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 1.15rem;
  box-shadow: var(--shadow-sm);
}

.card + .card {
  margin-block-start: 1.1rem;
}


.purchase-demo, .approval-result { margin-block-end: 1rem; }
.purchase-demo .card__header, #result-source { color: var(--accent-hover); font-size: .85rem; }
.purchase-demo h1 { margin: 0; font-size: clamp(1.3rem, 2.3vw, 1.85rem); line-height: 1.2; }
.purchase-demo p, .approval-result p { margin: .6rem 0; color: var(--text-muted); font-size: .95rem; }
.purchase-options, .approval-result:not([hidden]) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
  gap: .75rem;
}
.purchase-options button {
  font: inherit;
  text-align: start;
  color: var(--text);
  background: var(--accent-soft);
  padding: .85rem 1rem;
  border-radius: var(--radius-sm);
  border: 1px solid #bad8f8;
  cursor: pointer;
}
.purchase-options span { display: block; color: var(--accent-hover); font-size: .9rem; }
.purchase-options button:hover { border-color: var(--accent); }
.purchase-options button[aria-pressed="true"] { background: var(--accent-hover); color: white; }
.purchase-options button[aria-pressed="true"] span { color: inherit; }
.approval-result { scroll-margin-block-start: 1rem; overflow-wrap: anywhere; }
.approval-result h2 { margin: .25rem 0; font-size: 1.2rem; }
.approval-result aside { background: var(--surface-subtle); border-radius: var(--radius-sm); padding: .85rem 1rem; }
.approval-result ul { padding-inline-start: 1.1rem; font-size: .88rem; margin: .5rem 0 .85rem; }

.card__header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.75rem;
  margin-block-end: 0.9rem;
}

.card__title {
  margin: 0;
  font-size: 1.06rem;
  font-weight: 800;
  letter-spacing: -0.01em;
}

.card__desc {
  margin: 0.22rem 0 0;
  font-size: 0.84rem;
  color: var(--text-muted);
}

/* Status pills */
.prose-doc .badge, .demo-stage .badge { white-space: normal; max-width: 100%; border-radius: var(--radius-sm); }

.badge {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.24rem 0.62rem;
  border-radius: 999px;
  font-size: 0.76rem;
  font-weight: 700;
  white-space: nowrap;
}

.badge--approved,
.badge--matched {
  background: var(--success-soft);
  color: var(--success);
  border: 1px solid #a7f3d0;
}

.badge--in_review,
.badge--active {
  background: var(--accent-soft);
  color: var(--accent);
  border: 1px solid #bfdbfe;
}

.badge--warning,
.badge--changes_requested {
  background: var(--warning-soft);
  color: var(--warning);
  border: 1px solid #fde68a;
}

.badge--rejected,
.badge--blocked_warning {
  background: var(--danger-soft);
  color: var(--danger);
  border: 1px solid #fecdd3;
}

/* Buttons — Descriptive, accessible touch targets */
.price-offer, .approval-result aside, main:has(> .email) {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
}
.price-feedback {
  margin: 14px 0 0;
  width: 100%;
  max-width: 24rem;
  font-size: .9rem;
  color: var(--text);
}
.price-feedback summary { cursor: pointer; color: #0059ad; font-weight: 600; }
.price-feedback summary:hover { text-decoration: underline; }
.price-feedback form { display: grid; gap: .8rem; padding-top: 1rem; grid-template-columns: minmax(0,1fr); }
.price-feedback label { display: grid; gap: .25rem; font-weight: 600; }
.price-feedback :is(input,textarea) {
  min-width: 0; width: 100%; padding: .6rem; font: 400 1rem system-ui;
  border: 1px solid var(--border-strong); border-radius: var(--radius-sm);
}
.price-feedback button { justify-self: start; }
.price-feedback [role=status]:empty { display: none; }

.btn-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
  align-items: center;
}

.btn {
  appearance: none;
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 0.84rem;
  font-weight: 700;
  padding: 0.58rem 0.92rem;
  border-radius: var(--radius-sm);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  text-decoration: none;
  min-block-size: 40px;
  transition: background-color 0.14s ease, border-color 0.14s ease, transform 0.06s ease;
}

.btn:hover:not(:disabled) {
  background: var(--surface-subtle);
}

.btn:active:not(:disabled) {
  transform: translateY(1px);
}

.btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.btn--primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #ffffff;
}

.btn--primary:hover:not(:disabled) {
  background: var(--accent-hover);
}

.btn--success {
  background: var(--success);
  border-color: var(--success);
  color: #ffffff;
}

.btn--success:hover:not(:disabled) {
  background: #006e40;
}

.btn--warning {
  background: #d97706;
  border-color: #d97706;
  color: #ffffff;
}

.btn--danger {
  background: var(--danger);
  border-color: var(--danger);
  color: #ffffff;
}

/* Alert callouts */
.callout {
  border-radius: var(--radius-sm);
  padding: 0.85rem 1rem;
  border: 1px solid var(--border);
  margin-block-end: 0.9rem;
  font-size: 0.86rem;
}

.callout--blocked_warning,
.callout--danger {
  background: var(--danger-soft);
  border-color: #fda4af;
  color: #881337;
}

.callout--warning {
  background: var(--warning-soft);
  border-color: #fcd34d;
  color: #78350f;
}

.callout--matched,
.callout--success {
  background: var(--success-soft);
  border-color: #86efac;
  color: #064e3b;
}

.callout--info {
  background: var(--accent-soft);
  border-color: #93c5fd;
  color: #1e3a8a;
}

/* Modern Web Guidance: Single-row Accessible Tablist with 3px border underline */
.tabs-bar {
  display: flex;
  overflow-x: auto;
  border-block-end: 1px solid var(--border);
  margin-block-end: 1.1rem;
  gap: 0.25rem;
  scroll-snap-type: inline proximity;
}

.tabs-bar [role="tab"] {
  flex: none;
  scroll-snap-align: start;
  position: relative;
  appearance: none;
  background: transparent;
  border: 0;
  font: inherit;
  font-size: 0.88rem;
  font-weight: 700;
  color: var(--text-muted);
  padding: 0.72rem 1rem;
  cursor: pointer;
}

.tabs-bar [role="tab"]:hover {
  color: var(--text);
}

.tabs-bar [role="tab"][aria-selected="true"] {
  color: var(--accent);
}

.tabs-bar [role="tab"][aria-selected="true"]::after {
  content: "";
  position: absolute;
  inset: auto 0 0;
  border-block-end: 3px solid var(--accent);
}

@media (max-width: 640px) {
  .tabs-bar {
    flex-wrap: wrap;
    overflow-x: visible;
    gap: 0.15rem;
  }
  .tabs-bar [role="tab"] {
    padding: 0.55rem 0.65rem;
    font-size: 0.8rem;
  }
}

/* Styles placed on inner wrapper inside role="tabpanel" so hidden="until-found" renders zero empty strip */
.tabpanel-inner {
  padding-block-start: 0.25rem;
}

/* Stage cards */
.stage-list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.stage-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 0.9rem 1rem;
  background: var(--surface-subtle);
}

.stage-card--active {
  background: #f8fbff;
  border-color: #60a5fa;
  box-shadow: 0 0 0 1px #bfdbfe;
}

.stage-card__top {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 0.5rem;
}

.meta-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 0.65rem;
  margin-block: 0.85rem;
}

.meta-tile {
  background: var(--surface-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 0.6rem 0.75rem;
}

.meta-tile__label {
  font-size: 0.73rem;
  color: var(--text-muted);
  display: block;
}

.meta-tile__val {
  font-size: 0.95rem;
  font-weight: 800;
  color: var(--text);
}

/* Modern Web Guidance: Responsive Table with @container stacked card fallback & sticky headers */
.table-wrapper {
  overflow: auto;
  max-inline-size: 100%;
  max-block-size: min(560px, 78vh);
  container-type: inline-size;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
}

.data-table {
  inline-size: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 0.84rem;
}

.data-table caption {
  text-align: start;
  padding: 0.7rem 0.9rem;
  font-weight: 700;
  font-size: 0.83rem;
  color: var(--text-muted);
  background: var(--surface-subtle);
  border-block-end: 1px solid var(--border);
}

.data-table thead {
  position: sticky;
  inset-block-start: 0;
  z-index: 2;
  background: var(--surface-subtle);
}

.data-table th,
.data-table td {
  padding: 0.68rem 0.85rem;
  text-align: start;
  border-block-end: 1px solid var(--border);
  vertical-align: top;
}

.data-table thead th {
  font-size: 0.76rem;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--text-muted);
  font-weight: 800;
}

.data-table tbody th {
  position: sticky;
  inset-inline-start: 0;
  background: var(--surface);
  font-weight: 700;
  z-index: 1;
}

@container (width < 640px) {
  .data-table,
  .data-table thead,
  .data-table tbody,
  .data-table tr,
  .data-table th,
  .data-table td {
    display: block;
  }

  .data-table thead {
    display: none;
  }

  .data-table tr {
    margin: 0.65rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
  }

  .data-table tbody th {
    position: sticky;
    inset-block-start: 0;
    background: var(--surface-subtle);
  }

  .data-table td:nth-child(2)::before { content: var(--label-2, "Column 2") ": "; font-weight: 700; }
  .data-table td:nth-child(3)::before { content: var(--label-3, "Column 3") ": "; font-weight: 700; }
  .data-table td:nth-child(4)::before { content: var(--label-4, "Column 4") ": "; font-weight: 700; }
  .data-table td:nth-child(5)::before { content: var(--label-5, "Column 5") ": "; font-weight: 700; }
  .data-table td:nth-child(6)::before { content: var(--label-6, "Column 6") ": "; font-weight: 700; }
}

/* Modern Web Guidance: Native <dialog> Side-by-Side Document Preview Drawer */
dialog.preview-drawer {
  inset: 0;
  margin: 0;
  margin-inline-start: auto;
  padding: 0;
  border: 0;
  border-inline-start: 1px solid var(--border-strong);
  inline-size: min(1140px, 96vw);
  max-inline-size: none;
  block-size: 100svh;
  max-block-size: none;
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-md);
}

dialog.preview-drawer[open] {
  display: grid;
  grid-template-rows: auto 1fr;
}

dialog:modal {
  overscroll-behavior: contain;
}

dialog::backdrop {
  background: rgb(15 23 42 / 0.52);
  overflow: hidden;
  overscroll-behavior: contain;
}

.drawer-header {
  padding: 0.95rem 1.25rem;
  border-block-end: 1px solid var(--border);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  background: var(--surface-subtle);
}

.drawer-header h1 {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 800;
}

.drawer-body {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  overflow: hidden;
}

@media (width < 880px) {
  .drawer-body {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }
}

.drawer-pane {
  padding: 1.15rem;
  overflow-y: auto;
}

.drawer-pane--doc {
  background: #eef2f7;
  border-inline-end: 1px solid var(--border);
}

/* Inline Rendered Document Sheet & Creative Proof Canvas */
.doc-sheet {
  background: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: var(--radius-sm);
  padding: 1.25rem;
  box-shadow: 0 4px 16px rgb(15 23 42 / 0.08);
}

.doc-sheet__header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.75rem;
  border-block-end: 2px solid #0f172a;
  padding-block-end: 0.85rem;
  margin-block-end: 0.9rem;
}

.doc-sheet__header h3 {
  margin: 0.35rem 0 0.2rem;
  font-size: 1rem;
}

.doc-sheet__header p {
  margin: 0;
  font-size: 0.82rem;
  color: var(--text-muted);
}

.doc-badge {
  display: inline-block;
  font-size: 0.72rem;
  font-weight: 800;
  text-transform: uppercase;
  padding: 0.18rem 0.5rem;
  background: #e0f2fe;
  color: #0369a1;
  border-radius: 4px;
}

.doc-sheet__total {
  text-align: end;
  background: #f8fafc;
  border: 1px solid var(--border);
  padding: 0.5rem 0.75rem;
  border-radius: var(--radius-sm);
}

.doc-sheet__total span {
  display: block;
  font-size: 0.72rem;
  color: var(--text-muted);
}

.doc-sheet__total strong {
  font-size: 1.12rem;
  color: #0f172a;
}

.doc-sheet__table {
  inline-size: 100%;
  border-collapse: collapse;
  font-size: 0.82rem;
  margin-block: 0.75rem;
}

.doc-sheet__table th,
.doc-sheet__table td {
  padding: 0.5rem 0.6rem;
  border-block-end: 1px solid var(--border);
  text-align: start;
}

.doc-row-flag {
  background: #fff1f2;
  font-weight: 600;
}

.doc-sheet__clauses {
  margin-block-start: 0.8rem;
  padding-block-start: 0.7rem;
  border-block-start: 1px dashed var(--border-strong);
  font-size: 0.8rem;
  color: #334155;
}

.proof-canvas {
  margin: 0;
  background: #0f172a;
  padding: 0.75rem;
  border-radius: var(--radius-sm);
}

.proof-canvas svg {
  inline-size: 100%;
  block-size: auto;
  display: block;
}

.code-box {
  background: #0f172a;
  color: #e2e8f0;
  padding: 0.85rem 1rem;
  border-radius: var(--radius-sm);
  font-size: 0.78rem;
  overflow-x: auto;
  max-block-size: 260px;
}

/* Legal & Docs pages */
.prose-doc {
  max-inline-size: 880px;
  margin-inline: auto;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 2rem;
  box-shadow: var(--shadow-sm);
}

.prose-doc h1 {
  margin-block-start: 0;
  font-size: 1.65rem;
  letter-spacing: -0.02em;
}

.prose-doc h2 {
  margin-block-start: 1.6rem;
  font-size: 1.15rem;
  border-block-end: 1px solid var(--border);
  padding-block-end: 0.35rem;
}

.prose-doc ul, .prose-doc ol {
  padding-inline-start: 1.3rem;
}

.prose-doc li + li {
  margin-block-start: 0.4rem;
}

.footer-bar {
  max-inline-size: 1320px;
  margin: 2rem auto 1.5rem;
  padding: 1rem 1.25rem;
  border-block-start: 1px solid var(--border);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.75rem;
  font-size: 0.8rem;
  color: var(--text-muted);
}
`;
