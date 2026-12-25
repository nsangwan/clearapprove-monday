import type { ApprovalItemWorkflow, SampleBoardItem } from "./types";

export function buildSeedWorkflows(accountId: string, boardId: string): ApprovalItemWorkflow[] {
  const now = "2026-12-12T14:00:00.000Z";
  return [
    {
      itemId: "1001",
      boardId,
      accountId,
      itemName: "Q1 Cloud Security Penetration Test SOW — Cobalt Ridge Security",
      overallStatus: "in_review",
      currentStageIndex: 0,
      targetStatusColumnId: "status",
      mondayStatusLabel: "In Review",
      amountCents: 1_500_000, // Board Amount column: $15,000.00
      budgetCents: 1_500_000, // Board Budget column: $15,000.00 (Attached SOW actually totals $18,400 USD -> +$3,400 / +22.7%!)
      currency: "USD",
      dueDate: "2027-01-15",
      department: "Security",
      vendorTier: "New",
      counterparty: "Cobalt Ridge Security LLC",
      priority: "Critical",
      category: "Security & Compliance",
      submittedBy: "Maya Lin (Head of InfoSec)",
      reminderHours: 24,
      nextReminderAt: "2026-12-13T14:00:00.000Z",
      createdAt: now,
      updatedAt: now,
      attachments: [
        {
          id: "att-1001-sow",
          name: "CobaltRidge-Q1-PenTest-SOW-v3.pdf",
          mimeType: "application/pdf",
          previewKind: "pdf",
          sizeBytes: 284_920,
          uploadedBy: "Maya Lin",
          uploadedAt: now,
          documentText: [
            "STATEMENT OF WORK (SOW #CR-2027-014)",
            "Vendor / Counterparty: Cobalt Ridge Security LLC",
            "Client: Acme Cloud Systems Inc.",
            "Effective Date: 2027-01-05",
            "Target Delivery / Due Date: 2027-01-22",
            "Payment Terms: Net 30",
            "Scope of Services:",
            "1. External API & Worker Edge Penetration Testing: $9,600.00 USD",
            "2. Multi-Tenant Durable Object Isolation Audit: $5,400.00 USD",
            "3. Executive SOC 2 Type II Remediation Retest Add-On: $3,400.00 USD",
            "Total Fee: $18,400.00 USD",
            "Note: Client authorizes an automatic 12-month annual renewal unless cancelled 45 days prior to anniversary."
          ].join("\n"),
          previewMarkup: `
            <article class="doc-sheet" aria-label="Rendered preview of CobaltRidge-Q1-PenTest-SOW-v3.pdf">
              <header class="doc-sheet__header">
                <div>
                  <span class="doc-badge">PDF SOW • 2 Pages • Inline Sandboxed Render</span>
                  <h3>STATEMENT OF WORK — SOW #CR-2027-014</h3>
                  <p>Counterparty: <strong>Cobalt Ridge Security LLC</strong> • Effective: <strong>2027-01-05</strong></p>
                </div>
                <div class="doc-sheet__total">
                  <span>Stated Total</span>
                  <strong>$18,400.00 USD</strong>
                </div>
              </header>
              <table class="doc-sheet__table">
                <thead>
                  <tr><th>Deliverable Line Item</th><th>Schedule</th><th>Fee (USD)</th></tr>
                </thead>
                <tbody>
                  <tr><td>1. External API &amp; Worker Edge Penetration Testing</td><td>Jan 5 – Jan 12, 2027</td><td>$9,600.00</td></tr>
                  <tr><td>2. Multi-Tenant Durable Object Isolation Audit</td><td>Jan 12 – Jan 18, 2027</td><td>$5,400.00</td></tr>
                  <tr class="doc-row-flag"><td>3. Executive SOC 2 Type II Remediation Retest Add-On</td><td>Jan 19 – Jan 22, 2027</td><td>$3,400.00</td></tr>
                </tbody>
                <tfoot>
                  <tr><th colspan="2">Total Contract Value (Net 30)</th><th>$18,400.00 USD</th></tr>
                </tfoot>
              </table>
              <footer class="doc-sheet__clauses">
                <p><strong>Delivery Date in SOW:</strong> 2027-01-22 (7 days after board Due Date 2027-01-15).</p>
                <p><strong>Renewal Clause (§7.3):</strong> Includes automatic 12-month annual renewal unless written notice is delivered 45 days prior to term end.</p>
              </footer>
            </article>
          `,
        },
      ],
      stages: [
        {
          id: "stg-1001-1",
          itemId: "1001",
          stageOrder: 1,
          name: "Stage 1 — Finance Lead Budget Gate",
          executionMode: "sequential",
          status: "active",
          requiredApprovers: ["Finance Lead"],
          votes: [],
          slaHours: 24,
          activatedAt: now,
          completedAt: null,
        },
        {
          id: "stg-1001-2",
          itemId: "1001",
          stageOrder: 2,
          name: "Stage 2 — VP Legal Vendor & Renewal Review",
          executionMode: "sequential",
          status: "pending",
          requiredApprovers: ["VP Legal"],
          votes: [],
          slaHours: 48,
          activatedAt: null,
          completedAt: null,
        },
      ],
    },
    {
      itemId: "1002",
      boardId,
      accountId,
      itemName: " EMEA Customer Summit Creative Booth & Print Proof",
      overallStatus: "in_review",
      currentStageIndex: 0,
      targetStatusColumnId: "status",
      mondayStatusLabel: "In Review",
      amountCents: 640_000, // $6,400.00
      budgetCents: 650_000, // $6,500.00
      currency: "USD",
      dueDate: "2027-02-01",
      department: "Marketing",
      vendorTier: "Preferred",
      counterparty: "Nordic Atelier Print Studio",
      priority: "High",
      category: "Creative & Events",
      submittedBy: "Liam O'Connor (Demand Gen)",
      reminderHours: 24,
      nextReminderAt: "2026-12-13T14:00:00.000Z",
      createdAt: now,
      updatedAt: now,
      attachments: [
        {
          id: "att-1002-proof",
          name: "EMEA-Summit-Backdrop-Proof-v4.svg",
          mimeType: "image/svg+xml",
          previewKind: "image",
          sizeBytes: 94_120,
          uploadedBy: "Liam O'Connor",
          uploadedAt: now,
          documentText: [
            "CREATIVE PRODUCTION ORDER & ARTWORK PROOF #NAP-882",
            "Vendor: Nordic Atelier Print Studio",
            "Effective Date: 2027-01-10",
            "Due Date: 2027-01-28",
            "Payment Terms: Net 15",
            "1. 6m Backlit Fabric Booth Wall Graphic (CMYK 300 DPI): $4,800.00 USD",
            "2. Podium Wrap & QR Lead Capture Signage: $1,600.00 USD",
            "Total: $6,400.00 USD",
            "Brand Legal Footer: Includes GDPR Consent Notice & Registered Trademark Attribution."
          ].join("\n"),
          previewMarkup: `
            <figure class="proof-canvas" aria-label="Inline creative artwork proof for EMEA Customer Summit">
              <svg viewBox="0 0 640 320" role="img" aria-label="EMEA Summit 6m Booth Backdrop Artwork v4">
                <defs>
                  <linearGradient id="boothGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stop-color="#0f172a"/>
                    <stop offset="55%" stop-color="#1e3a8a"/>
                    <stop offset="100%" stop-color="#0ea5e9"/>
                  </linearGradient>
                </defs>
                <rect width="640" height="320" rx="16" fill="url(#boothGrad)"/>
                <circle cx="540" cy="70" r="95" fill="#38bdf8" fill-opacity="0.18"/>
                <rect x="36" y="34" width="168" height="28" rx="14" fill="#22c55e" fill-opacity="0.22" stroke="#4ade80"/>
                <text x="52" y="53" fill="#bbf7d0" font-family="system-ui, sans-serif" font-size="12" font-weight="700">PRINT PROOF v4 • 300 DPI</text>
                <text x="36" y="122" fill="#ffffff" font-family="system-ui, sans-serif" font-size="30" font-weight="800">Route Approvals Consistently.</text>
                <text x="36" y="158" fill="#bae6fd" font-family="system-ui, sans-serif" font-size="17">Zero blind downloads. Cryptographic audit trails inside monday.com.</text>
                <rect x="36" y="210" width="568" height="74" rx="10" fill="#020617" fill-opacity="0.58" stroke="#334155"/>
                <text x="54" y="240" fill="#e2e8f0" font-family="system-ui, sans-serif" font-size="13" font-weight="600">Nordic Atelier Print Studio • Quote #NAP-882 • Total: $6,400.00 USD (Within $6,500 Budget)</text>
                <text x="54" y="264" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="12">Bleed: 15mm verified • GDPR QR Privacy Notice included • Delivery: 2027-01-28</text>
              </svg>
            </figure>
          `,
        },
      ],
      stages: [
        {
          id: "stg-1002-1",
          itemId: "1002",
          stageOrder: 1,
          name: "Stage 1 — Parallel Brand Design & Marketing Ops Sign-Off",
          executionMode: "parallel_all",
          status: "active",
          requiredApprovers: ["Brand Director", "Marketing Ops"],
          votes: [],
          slaHours: 24,
          activatedAt: now,
          completedAt: null,
        },
      ],
    },
    {
      itemId: "1003",
      boardId,
      accountId,
      itemName: "Vitest Profiling & Load-Generator CLI License Renewal",
      overallStatus: "approved",
      currentStageIndex: 0,
      targetStatusColumnId: "status",
      mondayStatusLabel: "Approved",
      amountCents: 78_000, // $780.00 (< $1,000 Engineering fast-track candidate!)
      budgetCents: 100_000, // $1,000.00
      currency: "USD",
      dueDate: "2027-01-08",
      department: "Engineering",
      vendorTier: "Existing",
      counterparty: "WarpBench DevTools Inc.",
      priority: "Low",
      category: "Developer Tooling",
      submittedBy: "Priya Nair (Staff Platform Eng)",
      reminderHours: 48,
      nextReminderAt: null,
      createdAt: now,
      updatedAt: now,
      attachments: [
        {
          id: "att-1003-inv",
          name: "WarpBench-Annual-Invoice-2027.txt",
          mimeType: "text/plain",
          previewKind: "document",
          sizeBytes: 12_400,
          uploadedBy: "Priya Nair",
          uploadedAt: now,
          documentText: [
            "INVOICE #WB-9910",
            "Vendor: WarpBench DevTools Inc.",
            "Effective Date: 2027-01-01",
            "Due Date: 2027-01-08",
            "1. Team Annual CLI Seat Pack (12 engineers): $780.00 USD",
            "Total Due: $780.00 USD"
          ].join("\n"),
          previewMarkup: `
            <article class="doc-sheet">
              <header class="doc-sheet__header">
                <div>
                  <span class="doc-badge">INVOICE • Verified Match</span>
                  <h3>WarpBench DevTools Inc. — Invoice #WB-9910</h3>
                </div>
                <div class="doc-sheet__total"><span>Total Due</span><strong>$780.00 USD</strong></div>
              </header>
              <p>12 Annual Engineering CLI Seats • Effective 2027-01-01 • Due 2027-01-08 • Matches board Budget ($1,000.00 USD).</p>
            </article>
          `,
        },
      ],
      stages: [
        {
          id: "stg-1003-1",
          itemId: "1003",
          stageOrder: 1,
          name: "Stage 1 — Engineering Manager Review",
          executionMode: "sequential",
          status: "approved",
          requiredApprovers: ["Engineering Manager"],
          votes: [
            {
              approverRoleOrId: "Engineering Manager",
              actorId: "usr-eng-mgr",
              actorName: "Devon Brooks",
              decision: "approve",
              comment: "Verified renewal under $1,000 budget cap.",
              decidedAt: now,
            },
          ],
          slaHours: 24,
          activatedAt: now,
          completedAt: now,
        },
      ],
    },
    {
      itemId: "1004",
      boardId,
      accountId,
      itemName: "Enterprise Snowflake Data Clean-Room Annual Order Form",
      overallStatus: "in_review",
      currentStageIndex: 0,
      targetStatusColumnId: "status",
      mondayStatusLabel: "In Review",
      amountCents: 4_200_000, // $42,000.00 (> $10,000!)
      budgetCents: 4_500_000, // $45,000.00
      currency: "USD",
      dueDate: "2027-01-31",
      department: "Data Platform",
      vendorTier: "Strategic",
      counterparty: "Snowflake Computing Inc.",
      priority: "High",
      category: "Cloud Infrastructure",
      submittedBy: "Elena Rostova (VP Data)",
      reminderHours: 12,
      nextReminderAt: "2026-12-13T02:00:00.000Z",
      createdAt: now,
      updatedAt: now,
      attachments: [
        {
          id: "att-1004-order",
          name: "Snowflake-OrderForm-FY27.pdf",
          mimeType: "application/pdf",
          previewKind: "pdf",
          sizeBytes: 312_000,
          uploadedBy: "Elena Rostova",
          uploadedAt: now,
          documentText: [
            "ORDER FORM #SF-2027-441",
            "Vendor: Snowflake Computing Inc.",
            "Effective Date: 2027-02-01",
            "Due Date: 2027-01-31",
            "1. Enterprise Clean-Room Capacity Commit: $42,000.00 USD",
            "Total: $42,000.00 USD"
          ].join("\n"),
          previewMarkup: `
            <article class="doc-sheet">
              <header class="doc-sheet__header">
                <div>
                  <span class="doc-badge">PDF ORDER FORM</span>
                  <h3>Snowflake Computing Inc. — Order Form #SF-2027-441</h3>
                </div>
                <div class="doc-sheet__total"><span>Total Commit</span><strong>$42,000.00 USD</strong></div>
              </header>
              <p>Annual Enterprise Clean-Room Commit • Within $45,000.00 USD approved board budget.</p>
            </article>
          `,
        },
      ],
      stages: [
        {
          id: "stg-1004-1",
          itemId: "1004",
          stageOrder: 1,
          name: "Stage 1 — Department Head Review",
          executionMode: "sequential",
          status: "active",
          requiredApprovers: ["Department Head"],
          votes: [],
          slaHours: 24,
          activatedAt: now,
          completedAt: null,
        },
      ],
    },
    {
      itemId: "1005",
      boardId,
      accountId,
      itemName: "AI Transcription Subprocessor DPA & Pilot Retainer",
      overallStatus: "changes_requested",
      currentStageIndex: 0,
      targetStatusColumnId: "status",
      mondayStatusLabel: "Changes Requested",
      amountCents: 320_000, // $3,200.00 (Under $10k, BUT Vendor Tier is New!)
      budgetCents: 350_000, // $3,500.00
      currency: "USD",
      dueDate: "2027-01-20",
      department: "Customer Success",
      vendorTier: "New",
      counterparty: "VoxScribe AI Ltd.",
      priority: "Medium",
      category: "AI Subprocessors",
      submittedBy: "Marcus Vance (CS Ops)",
      reminderHours: 24,
      nextReminderAt: null,
      createdAt: now,
      updatedAt: now,
      attachments: [
        {
          id: "att-1005-dpa",
          name: "VoxScribe-DPA-and-Pilot-Quote.pdf",
          mimeType: "application/pdf",
          previewKind: "pdf",
          sizeBytes: 198_400,
          uploadedBy: "Marcus Vance",
          uploadedAt: now,
          documentText: [
            "PILOT ORDER & DATA PROCESSING ADDENDUM #VS-207",
            "Vendor: VoxScribe AI Ltd.",
            "Effective Date: 2027-01-12",
            "Due Date: 2027-01-20",
            "1. 90-Day Pilot Transcription Credits: $3,200.00 EUR",
            "Total: 3,200.00 EUR"
          ].join("\n"),
          previewMarkup: `
            <article class="doc-sheet">
              <header class="doc-sheet__header">
                <div>
                  <span class="doc-badge">PDF DPA + QUOTE • Currency Alert</span>
                  <h3>VoxScribe AI Ltd. — Quote #VS-207</h3>
                </div>
                <div class="doc-sheet__total"><span>Stated Total</span><strong>€3,200.00 EUR</strong></div>
              </header>
              <p>90-Day Pilot Retainer billed in <strong>EUR</strong> while monday.com board Budget column is denominated in <strong>USD</strong>.</p>
            </article>
          `,
        },
      ],
      stages: [
        {
          id: "stg-1005-1",
          itemId: "1005",
          stageOrder: 1,
          name: "Stage 1 — Privacy & Procurement Intake",
          executionMode: "sequential",
          status: "changes_requested",
          requiredApprovers: ["Procurement Lead"],
          votes: [
            {
              approverRoleOrId: "Procurement Lead",
              actorId: "usr-proc-1",
              actorName: "Hannah Abbott",
              decision: "request_changes",
              comment: "Quote is denominated in EUR while board budget is USD; request USD quote and Annex II subprocessor list.",
              decidedAt: now,
            },
          ],
          slaHours: 24,
          activatedAt: now,
          completedAt: null,
        },
      ],
    },
  ];
}

export function workflowsToSampleBoardItems(workflows: ApprovalItemWorkflow[]): SampleBoardItem[] {
  return workflows.map((wf) => ({
    itemId: wf.itemId,
    itemName: wf.itemName.trim(),
    amount: Math.round(wf.amountCents) / 100,
    budget: Math.round(wf.budgetCents) / 100,
    currency: wf.currency,
    department: wf.department,
    vendorTier: wf.vendorTier,
    category: wf.category,
    priority: wf.priority,
    dueDate: wf.dueDate,
    counterparty: wf.counterparty,
    currentStagesSummary: wf.stages
      .map((s) => `${s.requiredApprovers.join(" + ")} (${s.executionMode === "sequential" ? "Seq" : "Parallel"})`)
      .join(" → "),
  }));
}
