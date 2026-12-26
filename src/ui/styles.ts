export const APP_STYLES_CSS = `
:root {
  color-scheme: light;
  --studio-navy: #181c32;
  --studio-navy-2: #232946;
  --studio-line: #323a5e;
  --bg: #f3f5fa;
  --surface: #ffffff;
  --surface-subtle: #eceff8;
  --surface-elevated: #ffffff;
  --border: #d5dceb;
  --border-strong: #b8c2d9;
  --text: #141829;
  --text-muted: #4a536b;
  --accent: #4338ca;
  --accent-hover: #3730a3;
  --accent-soft: #eef2ff;
  --success: #0d7a4e;
  --success-soft: #e6f6ef;
  --warning: #9a5b00;
  --warning-soft: #fef3c7;
  --danger: #b42318;
  --danger-soft: #fee4e2;
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --shadow-sm: 0 1px 3px rgb(20 24 41 / 0.06);
  --shadow-md: 0 14px 32px -10px rgb(20 24 41 / 0.16);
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
  line-height: 1.52;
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

/* Studio Indigo Topbar */
.topbar {
  background: var(--studio-navy);
  border-block-end: 1px solid var(--studio-line);
  padding: 0.75rem 1.25rem;
  position: sticky;
  inset-block-start: 0;
  z-index: 20;
  color: #f8fafc;
}

.topbar__inner {
  max-inline-size: 1280px;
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
  color: #ffffff;
}

.brand__mark {
  inline-size: 34px;
  block-size: 34px;
  border-radius: 9px;
  background: linear-gradient(135deg, #4f46e5, #6366f1);
  border: 1px solid rgb(255 255 255 / 0.22);
  color: #fff;
  display: grid;
  place-items: center;
  font-weight: 800;
  font-size: 0.92rem;
  font-family: var(--font-mono);
}

.brand__title {
  font-weight: 800;
  font-size: 1rem;
  letter-spacing: -0.015em;
  display: block;
}

.brand__subtitle {
  font-size: 0.74rem;
  color: #a5b0ce;
  display: block;
}

.nav-links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  align-items: center;
}

.nav-pill {
  text-decoration: none;
  font-size: 0.83rem;
  font-weight: 600;
  color: #cbd5e1;
  padding: 0.4rem 0.72rem;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.nav-pill:hover {
  background: var(--studio-navy-2);
  color: #ffffff;
}

.nav-pill[aria-current="page"] {
  background: #4f46e5;
  color: #ffffff;
  border-color: #818cf8;
}

@media (width < 960px) {
  .brand__subtitle { display: none; }
  .nav-links { flex-wrap: nowrap; overflow-x: auto; white-space: nowrap; max-inline-size: 100%; }
  .topbar { padding: .6rem 1rem; }
  .topbar__inner { gap: .4rem; }
}

.shell {
  max-inline-size: 1280px;
  margin-inline: auto;
  padding: 1.25rem;
}

/* System V Studio Hero + Board-Item Diff Specimen */
.studio-hero {
  background: linear-gradient(150deg, var(--studio-navy) 0%, var(--studio-navy-2) 100%);
  color: #f8fafc;
  border: 1px solid var(--studio-line);
  border-radius: var(--radius-lg);
  padding: 1.45rem;
  margin-block-end: 1.15rem;
  box-shadow: var(--shadow-md);
}

.studio-hero__grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.95fr);
  gap: 1.35rem;
  align-items: start;
}

@media (width < 960px) {
  .studio-hero__grid {
    grid-template-columns: 1fr;
  }
}

.studio-kicker {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  font-family: var(--font-mono);
  font-size: 0.73rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #a5b4fc;
  margin-block-end: 0.55rem;
}

.studio-hero h1 {
  margin: 0 0 0.55rem;
  font-size: clamp(1.45rem, 2.5vw, 2.05rem);
  line-height: 1.16;
  letter-spacing: -0.022em;
  color: #ffffff;
}

.studio-hero p {
  margin: 0 0 0.9rem;
  color: #cbd5e1;
  font-size: 0.95rem;
  max-inline-size: 60ch;
}

.purchase-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14.5rem), 1fr));
  gap: 0.65rem;
}

.purchase-options button {
  font: inherit;
  text-align: start;
  color: #f8fafc;
  background: rgb(255 255 255 / 0.07);
  padding: 0.75rem 0.9rem;
  border-radius: var(--radius-sm);
  border: 1px solid rgb(165 180 252 / 0.28);
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}

.purchase-options button strong {
  display: block;
  font-size: 0.88rem;
  margin-block-end: 0.18rem;
}

.purchase-options span {
  display: block;
  color: #a5b4fc;
  font-size: 0.8rem;
}

.purchase-options button:hover {
  background: rgb(79 70 229 / 0.28);
  border-color: #818cf8;
}

.purchase-options button[aria-pressed="true"] {
  background: #4f46e5;
  border-color: #a5b4fc;
  color: #ffffff;
}

.purchase-options button[aria-pressed="true"] span {
  color: #e0e7ff;
}

/* monday.com Board-Item Caught Quote Mismatch Specimen */
.board-specimen {
  background: #ffffff;
  color: var(--text);
  border-radius: var(--radius-md);
  border: 1px solid #cbd5e1;
  overflow: hidden;
  box-shadow: 0 12px 28px rgb(0 0 0 / 0.24);
}

.board-specimen__bar {
  background: #f1f4fb;
  border-block-end: 1px solid var(--border);
  padding: 0.6rem 0.9rem;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.75rem;
  font-weight: 700;
}

.board-specimen__title {
  font-family: var(--font-mono);
  color: var(--text);
}

.board-specimen__body {
  padding: 0.85rem 0.95rem;
  display: grid;
  gap: 0.6rem;
  font-size: 0.81rem;
}

.diff-pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.55rem;
}

.diff-col {
  padding: 0.55rem 0.65rem;
  border-radius: 7px;
  background: #f8fafc;
  border: 1px solid var(--border);
}

.diff-col--flag {
  background: var(--danger-soft);
  border-color: #fca5a5;
}

.diff-col small {
  display: block;
  font-size: 0.69rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  font-weight: 700;
}

.diff-col strong {
  display: block;
  font-family: var(--font-mono);
  font-size: 0.94rem;
  margin-block-start: 0.15rem;
}

.diff-col--flag strong {
  color: var(--danger);
}

.diff-verdict {
  padding: 0.55rem 0.7rem;
  border-radius: 7px;
  background: #fff5f5;
  border-inline-start: 3px solid var(--danger);
  color: #7a1c14;
  font-size: 0.78rem;
  line-height: 1.4;
}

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

.approval-result {
  margin-block-end: 1rem;
  scroll-margin-block-start: 1rem;
  overflow-wrap: anywhere;
  border-inline-start: 4px solid var(--accent);
}

#result-source {
  color: var(--accent);
  font-size: 0.83rem;
  font-family: var(--font-mono);
}

.approval-result p {
  margin: 0.55rem 0;
  color: var(--text-muted);
  font-size: 0.94rem;
}

.approval-result:not([hidden]) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
  gap: 0.85rem;
}

.approval-result h2 {
  margin: 0.25rem 0;
  font-size: 1.18rem;
}

.approval-result aside {
  background: var(--surface-subtle);
  border-radius: var(--radius-sm);
  padding: 0.85rem 1rem;
}

.approval-result ul {
  padding-inline-start: 1.1rem;
  font-size: 0.86rem;
  margin: 0.5rem 0 0.85rem;
}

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
  font-size: 1.05rem;
  font-weight: 800;
  letter-spacing: -0.01em;
}

.card__desc {
  margin: 0.22rem 0 0;
  font-size: 0.84rem;
  color: var(--text-muted);
}

.prose-doc .badge, .demo-stage .badge {
  white-space: normal;
  max-width: 100%;
  border-radius: var(--radius-sm);
}

.badge {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.22rem 0.6rem;
  border-radius: 999px;
  font-size: 0.74rem;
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
  border: 1px solid #c7d2fe;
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
  border: 1px solid #fecaca;
}

.price-offer, .approval-result aside, main:has(> .email) {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
}

.price-feedback {
  margin: 12px 0 0;
  width: 100%;
  max-width: 24rem;
  font-size: .88rem;
  color: var(--text);
}

.price-feedback summary { cursor: pointer; color: var(--accent); font-weight: 600; }
.price-feedback summary:hover { text-decoration: underline; }
.price-feedback form { display: grid; gap: .75rem; padding-top: .85rem; grid-template-columns: minmax(0,1fr); }
.price-feedback label { display: grid; gap: .25rem; font-weight: 600; }
.price-feedback :is(input,textarea) {
  min-width: 0; width: 100%; padding: .55rem; font: 400 .95rem system-ui;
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
  padding: 0.56rem 0.92rem;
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
  background: #0a633f;
}

.btn--warning {
  background: #c26a00;
  border-color: #c26a00;
  color: #ffffff;
}

.btn--danger {
  background: var(--danger);
  border-color: var(--danger);
  color: #ffffff;
}

.callout {
  border-radius: var(--radius-sm);
  padding: 0.82rem 1rem;
  border: 1px solid var(--border);
  margin-block-end: 0.9rem;
  font-size: 0.85rem;
}

.callout--blocked_warning,
.callout--danger {
  background: var(--danger-soft);
  border-color: #fca5a5;
  color: #7f1d1d;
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
  border-color: #a5b4fc;
  color: #312e81;
}

.tabs-bar {
  display: flex;
  overflow-x: auto;
  border-block-end: 1px solid var(--border);
  margin-block-end: 1.05rem;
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
  padding: 0.7rem 1rem;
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

.tabpanel-inner {
  padding-block-start: 0.25rem;
}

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
  background: #f5f7ff;
  border-color: #818cf8;
  box-shadow: 0 0 0 1px #c7d2fe;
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
  font-size: 0.75rem;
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
  background: rgb(20 24 41 / 0.56);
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
  background: #eceff8;
  border-inline-end: 1px solid var(--border);
}

.doc-sheet {
  background: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: var(--radius-sm);
  padding: 1.25rem;
  box-shadow: 0 4px 16px rgb(20 24 41 / 0.08);
}

.doc-sheet__header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.75rem;
  border-block-end: 2px solid var(--studio-navy);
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
  background: var(--accent-soft);
  color: var(--accent);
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
  color: var(--text);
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
  background: var(--danger-soft);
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
  background: var(--studio-navy);
  padding: 0.75rem;
  border-radius: var(--radius-sm);
}

.proof-canvas svg {
  inline-size: 100%;
  block-size: auto;
  display: block;
}

.code-box {
  background: var(--studio-navy);
  color: #e2e8f0;
  padding: 0.85rem 1rem;
  border-radius: var(--radius-sm);
  font-size: 0.78rem;
  overflow-x: auto;
  max-block-size: 260px;
}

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
  max-inline-size: 1280px;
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

/* --- Approval Packet Studio & Streaming Advisor Island --- */
.advisor-toolbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  margin-block-end: 0.85rem;
}

.advisor-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
  gap: 1rem;
  align-items: start;
}

@media (max-width: 920px) {
  .advisor-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.advisor-item-list {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  max-block-size: 260px;
  overflow-y: auto;
}

.advisor-item-btn {
  text-align: left;
  width: 100%;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  cursor: pointer;
  font: inherit;
  font-size: 0.84rem;
}

.advisor-item-btn:hover {
  background: var(--surface-subtle);
}

.advisor-item-btn--active {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.advisor-chat-pane {
  display: flex;
  flex-direction: column;
  min-block-size: 460px;
}

.advisor-messages {
  flex: 1 1 auto;
  min-block-size: 280px;
  max-block-size: 460px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  padding: 0.75rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  margin-block-end: 0.75rem;
}

.advisor-chips {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.advisor-chip {
  text-align: left;
  justify-content: flex-start;
  font-weight: 500;
  font-size: 0.8rem;
  line-height: 1.35;
}

.chat-bubble {
  padding: 0.65rem 0.85rem;
  border-radius: 10px;
  font-size: 0.85rem;
  line-height: 1.5;
  max-inline-size: 92%;
  white-space: pre-wrap;
  word-break: break-word;
}

.chat-bubble--user {
  align-self: flex-end;
  background: var(--accent);
  color: #ffffff;
}

.chat-bubble--assistant {
  align-self: flex-start;
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--text);
}

.chat-bubble__role {
  font-size: 0.72rem;
  font-weight: 700;
  opacity: 0.78;
  margin-block-end: 0.25rem;
}

.tool-progress-card {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.35rem 0.6rem;
  margin-block: 0.3rem;
  border-radius: 6px;
  border: 1px solid var(--border-strong);
  background: var(--surface-subtle);
  font-size: 0.78rem;
}

.tool-progress-card__dot {
  inline-size: 8px;
  block-size: 8px;
  border-radius: 999px;
  background: var(--accent);
}

.proposal-card {
  padding: 0.75rem 0.9rem;
  border: 1.5px solid var(--accent);
  border-radius: var(--radius-sm);
  background: var(--accent-soft);
  margin-block-end: 0.55rem;
}

.typing-indicator {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-style: italic;
  padding: 0.25rem 0.4rem;
}

.advisor-composer {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}

.advisor-composer input {
  flex: 1 1 auto;
  min-inline-size: 0;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  font: inherit;
  font-size: 0.86rem;
}
`;
