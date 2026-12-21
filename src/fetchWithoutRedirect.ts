// Never replay authorization headers or telemetry at a redirect destination.
export async function fetchWithoutRedirect(url: string, init: RequestInit, send = fetch) {
  const response = await send(url, { ...init, redirect: "manual" });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Unexpected HTTP redirect (${response.status})`);
  }
  return response;
}
