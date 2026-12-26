import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useAgent } from "agents/react";
import { useAgentChat } from "@cloudflare/ai-chat/react";
import { parseApprovalRegisterFile } from "../intake/register-parser";
import { extractPdfTextBounded } from "../intake/pdf-text";
import { formatMinorUnits } from "../intake/money";
import type {
  AdvisorProposalRecord,
  WorkspaceApprovalItem,
  WorkspaceSummaryState,
} from "../shared/workspace-types";

declare global {
  interface Window {
    __mountClearApproveAdvisor?: (
      container: HTMLElement,
      options?: { initialAction?: "sample" | "upload"; initialFiles?: File[] }
    ) => void;
  }
}

interface SessionInfo {
  workspaceId: string;
  actorName: string;
  expiresAt: number;
}

const QUICK_PROMPTS = [
  "Summarize the blocked variances and propose an escalation for the highest-risk item.",
  "Assign Alex Rivera as OOO delegate for Finance Lead from 2027-01-05 to 2027-01-19.",
  "Propose a routing tier for purchases above $25,000 requiring Finance Lead and VP Legal in parallel.",
  "Propose returning the over-budget item for revision with a cited rationale.",
];

function WorkspaceAdvisorApp(props: {
  session: SessionInfo;
  pendingAction: { nonce: number; kind: "sample" | "upload"; files?: File[] } | null;
  onActionConsumed: () => void;
  onSessionCleared: () => void;
}) {
  const { session, pendingAction, onActionConsumed, onSessionCleared } = props;
  const [wsState, setWsState] = useState<WorkspaceSummaryState | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string>("");
  const [uploadStatus, setUploadStatus] = useState<string>("");
  const [errorBanner, setErrorBanner] = useState<string>("");
  const [busyAction, setBusyAction] = useState<string>("");
  const [inputText, setInputText] = useState<string>("");
  const [connected, setConnected] = useState<boolean>(false);
  const lastConsumedNonceRef = useRef<number>(0);
  const revisionFileInputRef = useRef<HTMLInputElement | null>(null);
  const registerFileInputRef = useRef<HTMLInputElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  const agent = useAgent<WorkspaceSummaryState>({
    agent: "approval-advisor",
    name: session.workspaceId,
    onStateUpdate: (nextState) => {
      if (nextState && typeof nextState.revision === "number") {
        setWsState(nextState);
        setConnected(true);
      }
    },
    onOpen: () => {
      setConnected(true);
      void agent
        .call<WorkspaceSummaryState>("getWorkspaceState")
        .then((st) => {
          if (st) setWsState(st);
        })
        .catch(() => {
          // Handled via state sync
        });
    },
    onClose: () => {
      setConnected(false);
    },
  });

  const { messages, sendMessage, status, stop, clearHistory } = useAgentChat({
    agent,
  });

  const isStreaming = status === "streaming" || status === "submitted";

  useEffect(() => {
    if (wsState && wsState.items.length > 0 && !wsState.items.some((i) => i.itemId === selectedItemId)) {
      setSelectedItemId(wsState.items[0].itemId);
    }
  }, [wsState, selectedItemId]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages, isStreaming]);

  const handleLoadSample = useCallback(async () => {
    setErrorBanner("");
    setBusyAction("Loading sample approval packet…");
    try {
      const current = await agent.call<WorkspaceSummaryState>("getWorkspaceState");
      const updated = await agent.call<WorkspaceSummaryState>("loadSamplePacket", [
        { workspaceId: session.workspaceId, expectedRevision: current.revision },
      ]);
      setWsState(updated);
      setUploadStatus("Loaded 3 sample approval requests with attached vendor quotes.");
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction("");
    }
  }, [agent, session.workspaceId]);

  const processFiles = useCallback(
    async (files: File[], targetItemId?: string) => {
      if (files.length === 0) return;
      setErrorBanner("");
      setBusyAction(`Processing ${files.length} file(s)…`);
      try {
        for (const file of files) {
          const lower = file.name.toLowerCase();
          const current = await agent.call<WorkspaceSummaryState>("getWorkspaceState");

          if (lower.endsWith(".xlsx") || lower.endsWith(".csv") || lower.endsWith(".tsv")) {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const parsed = parseApprovalRegisterFile({ fileName: file.name, bytes });
            const updated = await agent.call<WorkspaceSummaryState>("ingestRegisterItems", [
              {
                workspaceId: session.workspaceId,
                expectedRevision: current.revision,
                items: parsed.items,
                report: parsed.report,
              },
            ]);
            setWsState(updated);
            setUploadStatus(
              `Imported ${parsed.items.length} item(s) from ${file.name}${
                parsed.report.skippedSummaryRows > 0
                  ? ` (skipped ${parsed.report.skippedSummaryRows} summary row(s))`
                  : ""
              }.`
            );
          } else if (lower.endsWith(".pdf")) {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const pdf = extractPdfTextBounded(bytes);
            const res = await agent.call<{
              state: WorkspaceSummaryState;
              itemId: string;
              revisionNumber: number;
              deduplicated: boolean;
            }>("uploadAttachmentRevision", [
              {
                workspaceId: session.workspaceId,
                expectedRevision: current.revision,
                itemId: targetItemId || undefined,
                fileName: file.name,
                mimeType: file.type || "application/pdf",
                extractedText: pdf.fullText,
                pages: pdf.pages,
                extractionConfidence: pdf.confidence,
                extractionWarnings: pdf.warnings,
              },
            ]);
            setWsState(res.state);
            setSelectedItemId(res.itemId);
            setUploadStatus(
              res.deduplicated
                ? `${file.name} matches the existing revision on ${res.itemId} (no change).`
                : `Checked ${file.name} (${pdf.extractedPages}/${pdf.totalPages} pages, Rev ${res.revisionNumber}) on ${res.itemId}.`
            );
          } else {
            const text = await file.text();
            const res = await agent.call<{
              state: WorkspaceSummaryState;
              itemId: string;
              revisionNumber: number;
              deduplicated: boolean;
            }>("uploadAttachmentRevision", [
              {
                workspaceId: session.workspaceId,
                expectedRevision: current.revision,
                itemId: targetItemId || undefined,
                fileName: file.name,
                mimeType: file.type || "text/plain",
                extractedText: text,
                extractionConfidence: text.trim() ? "high" : "none",
              },
            ]);
            setWsState(res.state);
            setSelectedItemId(res.itemId);
            setUploadStatus(
              res.deduplicated
                ? `${file.name} matches the existing revision on ${res.itemId}.`
                : `Checked ${file.name} (Rev ${res.revisionNumber}) on ${res.itemId}.`
            );
          }
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyAction("");
      }
    },
    [agent, session.workspaceId]
  );

  useEffect(() => {
    if (!connected || !pendingAction) return;
    if (pendingAction.nonce === lastConsumedNonceRef.current) return;
    lastConsumedNonceRef.current = pendingAction.nonce;
    onActionConsumed();
    if (pendingAction.kind === "upload" && pendingAction.files && pendingAction.files.length > 0) {
      void processFiles(pendingAction.files);
    } else if (pendingAction.kind === "sample") {
      void handleLoadSample();
    }
  }, [connected, pendingAction, onActionConsumed, handleLoadSample, processFiles]);

  const handleProposalAction = async (
    proposal: AdvisorProposalRecord,
    action: "apply" | "dismiss"
  ) => {
    if (!wsState) return;
    setErrorBanner("");
    setBusyAction(action === "apply" ? "Applying confirmed action…" : "Dismissing proposal…");
    try {
      const updated = await agent.call<WorkspaceSummaryState>("applyProposal", [
        {
          workspaceId: session.workspaceId,
          expectedRevision: wsState.revision,
          proposalId: proposal.proposalId,
          action,
          idempotencyKey: `${proposal.proposalId}:${action}`,
        },
      ]);
      setWsState(updated);
      setUploadStatus(
        action === "apply"
          ? `Confirmed and applied: ${proposal.title}. Audit log updated.`
          : `Dismissed proposal: ${proposal.title}.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction("");
    }
  };

  const handleSendChat = async (textOverride?: string) => {
    const prompt = (textOverride ?? inputText).trim();
    if (!prompt || isStreaming) return;
    setErrorBanner("");
    setInputText("");
    try {
      await sendMessage({ text: prompt });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearChat = async () => {
    setErrorBanner("");
    try {
      await agent.call("clearChat");
      clearHistory();
      setUploadStatus("Conversation cleared. Approval items and audit log remain intact.");
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteWorkspace = async () => {
    setErrorBanner("");
    setBusyAction("Deleting workspace data…");
    try {
      const res = await fetch(`/api/workspace/${encodeURIComponent(session.workspaceId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Failed to delete workspace (${res.status}).`);
      }
      onSessionCleared();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction("");
    }
  };

  const selectedItem: WorkspaceApprovalItem | null =
    wsState?.items.find((i) => i.itemId === selectedItemId) ?? wsState?.items[0] ?? null;

  const pendingProposals = (wsState?.proposals ?? []).filter((p) => p.status === "pending");

  return (
    <div className="advisor-workspace" data-workspace-id={session.workspaceId}>
      <div className="advisor-toolbar">
        <div>
          <h2 className="card__title" style={{ margin: 0 }}>
            Approval Packet Studio &amp; Cross-Check Advisor
          </h2>
          <p className="field-hint" style={{ margin: "0.2rem 0 0" }}>
            {connected ? "Connected" : "Connecting…"} · Rev {wsState?.revision ?? 0} ·{" "}
            {wsState?.items.length ?? 0} item(s) · {wsState?.auditEventCount ?? 0}{" "}
            {wsState?.auditVerification.valid && (wsState?.auditEventCount ?? 0) > 0
              ? "verified audit event(s)"
              : !wsState?.auditVerification.valid
                ? "audit event(s) — INTEGRITY ALERT"
                : "audit event(s)"}
          </p>
        </div>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn--primary"
            disabled={Boolean(busyAction)}
            onClick={() => void handleLoadSample()}
          >
            Load Sample Packet
          </button>
          <button
            type="button"
            className="btn"
            disabled={Boolean(busyAction)}
            onClick={() => registerFileInputRef.current?.click()}
          >
            Upload Register (.xlsx / .csv) or Quote (.pdf)
          </button>
          <input
            ref={registerFileInputRef}
            type="file"
            multiple
            accept=".xlsx,.csv,.tsv,.pdf,.txt,.md"
            style={{ display: "none" }}
            onChange={(e) => {
              const snapshot = Array.from(e.target.files ?? []);
              e.target.value = "";
              void processFiles(snapshot);
            }}
          />
          <button
            type="button"
            className="btn"
            disabled={Boolean(busyAction)}
            onClick={() => void handleDeleteWorkspace()}
          >
            Delete Workspace
          </button>
        </div>
      </div>

      {busyAction ? (
        <div className="callout callout--info" role="status">
          {busyAction}
        </div>
      ) : null}
      {uploadStatus ? (
        <div className="callout callout--matched" role="status">
          {uploadStatus}
        </div>
      ) : null}
      {errorBanner ? (
        <div className="callout callout--danger" role="alert">
          {errorBanner}
        </div>
      ) : null}
      {wsState?.lastIngest?.warnings && wsState.lastIngest.warnings.length > 0 ? (
        <div className="callout callout--warning" role="status">
          <strong>Import warnings ({wsState.lastIngest.warnings.length}):</strong>{" "}
          {wsState.lastIngest.warnings.slice(0, 3).join(" • ")}
        </div>
      ) : null}

      {/* Currency-Separated KPI Rollups */}
      {wsState && wsState.currencyRollups.length > 0 ? (
        <div className="meta-grid" style={{ marginBlock: "0.85rem" }}>
          {wsState.currencyRollups.map((r) => (
            <div className="meta-tile" key={r.currency}>
              <span className="meta-tile__label">
                {r.currency} Rollup ({r.itemCount} items)
              </span>
              <span className="meta-tile__val">
                {formatMinorUnits(r.totalRevisedExposureCents, r.currency)}
              </span>
              <span className="field-hint">
                Orig: {formatMinorUnits(r.totalRequestedCents, r.currency)} · Budget: {formatMinorUnits(r.totalBudgetCents, r.currency)} · Rev Var: {formatMinorUnits(r.revisedNetVarianceCents, r.currency, { signed: true })} · Blocked: {r.blockedCount}
              </span>
            </div>
          ))}
          <div className="meta-tile">
            <span className="meta-tile__label">Audit Integrity</span>
            <span className="meta-tile__val">
              {!wsState.auditVerification.valid
                ? "Integrity Alert"
                : wsState.auditVerification.checkedEvents > 0
                  ? "Verified Intact"
                  : "No Events Yet"}
            </span>
            <span className="field-hint">
              {wsState.auditVerification.checkedEvents} sealed record(s)
            </span>
          </div>
        </div>
      ) : null}

      {/* Deliverables Bar */}
      {wsState && wsState.items.length > 0 ? (
        <div className="card" style={{ marginBlockEnd: "1rem", padding: "0.85rem 1rem" }}>
          <div className="card__header" style={{ marginBlockEnd: "0.5rem" }}>
            <div>
              <strong style={{ fontSize: "0.9rem" }}>Audit-Ready Deliverables (Zero Manual Re-Entry)</strong>
              <p className="field-hint" style={{ margin: "0.15rem 0 0" }}>
                Generated directly from revision {wsState.revision} with live spreadsheet formulas and tamper-evident digests.
              </p>
            </div>
          </div>
          <div className="btn-row">
            <a
              className="btn btn--primary"
              href={`/api/workspace/${encodeURIComponent(session.workspaceId)}/export/workbook.xlsx`}
              download
            >
              Download Formula-Live Matrix (.xlsx)
            </a>
            <a
              className="btn"
              href={`/api/workspace/${encodeURIComponent(session.workspaceId)}/export/evidence-report.html`}
              download
            >
              Printable Audit Evidence Report (.html)
            </a>
            <a
              className="btn"
              href={`/api/workspace/${encodeURIComponent(session.workspaceId)}/export/escalations.md`}
              download
            >
              Escalation Email Drafts (.md)
            </a>
            <a
              className="btn"
              href={`/api/workspace/${encodeURIComponent(session.workspaceId)}/export/audit.csv`}
              download
            >
              Safe Audit Log (.csv)
            </a>
            <a
              className="btn"
              href={`/api/workspace/${encodeURIComponent(session.workspaceId)}/export/canonical-audit.json`}
              download
            >
              Canonical Audit JSON (.json)
            </a>
          </div>
        </div>
      ) : null}

      <div className="advisor-grid">
        {/* LEFT COLUMN: Items, Cross-Checks & Revision Diffs */}
        <section className="card" aria-label="Approval packet items and cross-check findings">
          <h3 style={{ marginTop: 0, fontSize: "0.96rem" }}>
            Approval Items &amp; Cross-Check Findings
          </h3>

          {!wsState || wsState.items.length === 0 ? (
            <p className="card__desc">
              Upload an approval register (.xlsx / .csv) or vendor quote (.pdf), or click{" "}
              <strong>Load Sample Packet</strong> above to inspect cross-checks and chat with the Advisor.
            </p>
          ) : (
            <>
              <div className="advisor-item-list">
                {wsState.items.map((item) => (
                  <button
                    key={item.itemId}
                    type="button"
                    className={`advisor-item-btn ${
                      selectedItem?.itemId === item.itemId ? "advisor-item-btn--active" : ""
                    }`}
                    onClick={() => setSelectedItemId(item.itemId)}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                      <strong>
                        {item.itemId} · {item.itemName}
                      </strong>
                      <span className={`badge badge--${item.overallSeverity}`}>
                        {item.overallStatus.replace(/_/g, " ")}
                      </span>
                    </div>
                    <div className="field-hint">
                      {item.vendor} · {formatMinorUnits(item.requestedCents, item.currency)} (Budget:{" "}
                      {formatMinorUnits(item.budgetCents, item.currency)}) · Rev {item.activeRevisionNumber}
                    </div>
                  </button>
                ))}
              </div>

              {selectedItem ? (
                <div style={{ marginBlockStart: "0.9rem", borderTop: "1px solid var(--border)", paddingTop: "0.85rem" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                    <strong>
                      {selectedItem.itemId}: {selectedItem.vendor}
                    </strong>
                    <div>
                      <button
                        type="button"
                        className="btn"
                        disabled={Boolean(busyAction)}
                        onClick={() => revisionFileInputRef.current?.click()}
                      >
                        Upload Revised Quote/SOW (.pdf / .txt)
                      </button>
                      <input
                        ref={revisionFileInputRef}
                        type="file"
                        accept=".pdf,.txt,.md"
                        style={{ display: "none" }}
                        onChange={(e) => {
                          const snapshot = Array.from(e.target.files ?? []);
                          e.target.value = "";
                          void processFiles(snapshot, selectedItem.itemId);
                        }}
                      />
                    </div>
                  </div>

                  {selectedItem.latestDiff && selectedItem.latestDiff.materialChange ? (
                    <div className="callout callout--blocked_warning" style={{ marginBlockStart: "0.6rem" }}>
                      <strong>Revision Drift Detected:</strong> {selectedItem.latestDiff.summary}
                    </div>
                  ) : null}

                  <div style={{ marginBlockStart: "0.65rem" }}>
                    {selectedItem.findings.map((f, idx) => (
                      <div className="stage-card" key={`${f.code}-${idx}`} style={{ marginBlockEnd: "0.45rem" }}>
                        <div className="stage-card__top">
                          <strong>{f.field}</strong>
                          <span className={`badge badge--${f.severity}`}>{f.deltaFormatted}</span>
                        </div>
                        <p style={{ margin: "0.3rem 0 0.15rem", fontSize: "0.82rem" }}>{f.headline}</p>
                        <p className="field-hint" style={{ margin: 0 }}>{f.detail}</p>
                      </div>
                    ))}
                  </div>

                  <div style={{ marginBlockStart: "0.65rem" }}>
                    <strong style={{ fontSize: "0.84rem" }}>Approval Stages</strong>
                    {selectedItem.stages.map((st) => (
                      <div className="stage-card" key={st.id} style={{ marginBlockStart: "0.35rem" }}>
                        <div className="stage-card__top">
                          <span>{st.name}</span>
                          <span className={`badge badge--${st.status === "reapproval_required" ? "blocked_warning" : st.status}`}>
                            {st.status.replace(/_/g, " ")}
                          </span>
                        </div>
                        <span className="field-hint">
                          Approvers: {st.requiredApprovers.join(", ")} ({st.executionMode})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {wsState.delegates.filter((d) => !d.revokedAt).length > 0 ? (
                <div style={{ marginBlockStart: "0.85rem", borderTop: "1px solid var(--border)", paddingTop: "0.75rem" }}>
                  <strong style={{ fontSize: "0.84rem" }}>Active OOO Delegates</strong>
                  {wsState.delegates
                    .filter((d) => !d.revokedAt)
                    .map((d) => (
                      <div className="field-hint" key={d.delegateId} style={{ marginTop: "0.25rem" }}>
                        {d.role}: {d.originalApprover} → <strong>{d.delegateName}</strong> ({d.effectiveFrom} to {d.effectiveUntil})
                      </div>
                    ))}
                </div>
              ) : null}
            </>
          )}
        </section>

        {/* RIGHT COLUMN: Streaming Approval Policy & Cross-Check Advisor */}
        <section className="card advisor-chat-pane" aria-label="Approval Policy and Cross-Check Advisor chat">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", marginBlockEnd: "0.65rem" }}>
            <div>
              <h3 style={{ margin: 0, fontSize: "0.96rem" }}>Approval Policy &amp; Cross-Check Advisor</h3>
              <span className="field-hint">Multi-turn streaming review with Confirm &amp; Apply proposals</span>
            </div>
            <div className="btn-row">
              {isStreaming ? (
                <button type="button" className="btn btn--warning" onClick={() => void stop()}>
                  Stop
                </button>
              ) : null}
              <button type="button" className="btn" onClick={() => void handleClearChat()}>
                Clear Chat
              </button>
            </div>
          </div>

          {/* Pending Human-in-the-Loop Action Proposal Cards */}
          {pendingProposals.length > 0 ? (
            <div style={{ marginBlockEnd: "0.75rem" }}>
              {pendingProposals.map((prop) => (
                <div className="proposal-card" key={prop.proposalId} data-proposal-id={prop.proposalId}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                    <strong>Proposed Action: {prop.title}</strong>
                    <span className="badge badge--in_review">Awaiting Confirmation</span>
                  </div>
                  <p style={{ margin: "0.35rem 0 0.6rem", fontSize: "0.83rem" }}>{prop.summary}</p>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn btn--success"
                      disabled={Boolean(busyAction)}
                      onClick={() => void handleProposalAction(prop, "apply")}
                    >
                      Confirm &amp; Apply
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={Boolean(busyAction)}
                      onClick={() => void handleProposalAction(prop, "dismiss")}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <div className="advisor-messages" ref={chatScrollRef} aria-live="polite">
            {messages.length === 0 ? (
              <div className="advisor-empty">
                <p className="field-hint" style={{ marginTop: 0 }}>
                  Ask about any flagged variance, contract clause, dollar-threshold tier, or OOO delegation:
                </p>
                <div className="advisor-chips">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="btn advisor-chip"
                      disabled={isStreaming}
                      onClick={() => void handleSendChat(q)}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`chat-bubble chat-bubble--${msg.role === "user" ? "user" : "assistant"}`}
                >
                  <div className="chat-bubble__role">
                    {msg.role === "user" ? "You" : "ClearApprove Advisor"}
                  </div>
                  {msg.parts.map((part, pIdx) => {
                    if (part.type === "text") {
                      return (
                        <div key={pIdx} className="chat-bubble__text">
                          {part.text}
                        </div>
                      );
                    }
                    if (part.type.startsWith("tool-")) {
                      const toolPart = part as {
                        type: string;
                        state?: string;
                        toolCallId?: string;
                        output?: unknown;
                      };
                      const toolName = part.type.replace(/^tool-/, "").replace(/_/g, " ");
                      const done =
                        toolPart.state === "output-available" || toolPart.state === "result";
                      return (
                        <div key={toolPart.toolCallId ?? pIdx} className="tool-progress-card">
                          <span className="tool-progress-card__dot" aria-hidden="true" />
                          <span>
                            {done ? "Completed: " : "Running: "}
                            <strong>{toolName}</strong>
                          </span>
                        </div>
                      );
                    }
                    return null;
                  })}
                </div>
              ))
            )}
            {isStreaming ? (
              <div className="typing-indicator" role="status" aria-label="Advisor is thinking">
                <span>Advisor is reviewing your approval packet…</span>
              </div>
            ) : null}
          </div>

          <form
            className="advisor-composer"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendChat();
            }}
          >
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Ask about variances, escalate to CFO, assign an OOO delegate, or record a decision…"
              aria-label="Message ClearApprove Advisor"
              disabled={isStreaming}
            />
            <button
              type="submit"
              className="btn btn--primary"
              disabled={isStreaming || !inputText.trim()}
            >
              Send
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}

type PendingBootstrapAction = {
  nonce: number;
  kind: "sample" | "upload";
  files?: File[];
};

function AdvisorBootstrap(props: {
  initialAction?: PendingBootstrapAction | null;
}) {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingBootstrapAction | null>(
    props.initialAction ?? null
  );
  const [err, setErr] = useState<string>("");

  useEffect(() => {
    if (props.initialAction) {
      setPendingAction(props.initialAction);
    }
  }, [props.initialAction]);

  const createOrResumeSession = useCallback(async () => {
    setErr("");
    try {
      const res = await fetch("/api/workspace/session", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
      });
      if (!res.ok) throw new Error(`Unable to start workspace session (${res.status}).`);
      const data = (await res.json()) as SessionInfo;
      setSession(data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void createOrResumeSession();
  }, [createOrResumeSession]);

  if (err) {
    return (
      <div className="callout callout--danger" role="alert">
        {err}{" "}
        <button type="button" className="btn" onClick={() => void createOrResumeSession()}>
          Retry
        </button>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="callout callout--info" role="status">
        Initializing isolated approval workspace…
      </div>
    );
  }

  return (
    <WorkspaceAdvisorApp
      key={session.workspaceId}
      session={session}
      pendingAction={pendingAction}
      onActionConsumed={() => setPendingAction(null)}
      onSessionCleared={() => {
        // Clear any pending bootstrap action so Delete Workspace starts a clean empty workspace
        setPendingAction(null);
        setSession(null);
        void createOrResumeSession();
      }}
    />
  );
}

let mountedRoot: ReturnType<typeof createRoot> | null = null;
let actionCounter = 0;

window.__mountClearApproveAdvisor = (container, options) => {
  if (!mountedRoot) {
    mountedRoot = createRoot(container);
  }
  const nextAction: PendingBootstrapAction | null = options?.initialAction
    ? {
        nonce: ++actionCounter,
        kind: options.initialAction,
        files: options.initialFiles,
      }
    : null;
  mountedRoot.render(<AdvisorBootstrap initialAction={nextAction} />);
};
