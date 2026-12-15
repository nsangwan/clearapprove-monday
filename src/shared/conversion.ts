export function trackConversion(
  stage: "sample_run" | "upgrade_click",
  context: string,
  route: string,
  send: (url: string, body: Blob) => boolean
) {
  const endpoint = "https://ops.pistacks.com/v1/beacon";
  const body = JSON.stringify({ app: "clearapprove-monday", kind: "funnel", route, stage, context });
  try {
    if (send(endpoint, new Blob([body], { type: "application/json" }))) return;
  } catch {
    // Beacon unavailable. Keep navigation independent of telemetry.
  }
  const options = { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true };
  void fetch(endpoint, options).catch(() => {});
}

export function trackUpgrade(event: Pick<Event, "stopPropagation">, route: string, send: Parameters<typeof trackConversion>[3]) {
  event.stopPropagation();
  trackConversion("upgrade_click", "post-approval-result", route, send);
}
