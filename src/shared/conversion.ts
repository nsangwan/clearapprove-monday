export function trackConversion(
  stage: "sample_run" | "own_data",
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
