export async function readBody(request: Request, limit: number) {
  if (Number(request.headers.get("content-length")) > limit) return null;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const bytes = new Uint8Array(limit);
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return bytes.subarray(0, size);
    if (size + value.length > limit) {
      void reader.cancel().catch(() => {});
      return null;
    }
    bytes.set(value, size);
    size += value.length;
  }
}
