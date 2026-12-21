/**
 * The request body as text, or `null` once it grows past `max` bytes. Stops
 * reading there, so a large or endless body costs no more than the cap.
 */
export const readCapped = async (
  request: Request,
  max: number
): Promise<string | null> => {
  const declared = Number(request.headers.get('content-length'));
  if (declared > max) {
    return null;
  }
  if (!request.body) {
    return '';
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
};
