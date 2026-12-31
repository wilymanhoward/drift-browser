// A missing or compressed Content-Length cannot bound decoded response size.
// Stop consuming the stream as soon as it exceeds the image's budget.
export async function readImageBody(response: Response, limit: number) {
  const body = response.body;
  if (!body) return null;
  if (!response.ok || Number(response.headers.get('content-length')) > limit) {
    await body.cancel();
    return null;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return total ? Buffer.concat(chunks, total) : null;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return null;
      }
      if (value.byteLength) chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}
