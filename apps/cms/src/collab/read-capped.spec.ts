/** @jest-environment node */
import { readCapped } from './read-capped';

const post = (body: BodyInit | null, headers?: HeadersInit) =>
  new Request('https://cms.example/x', { method: 'POST', body, headers });

/** A body that arrives in separate chunks, with no content-length */
const streamed = (...chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    }
  });

describe('readCapped', () => {
  it('returns the text of a body under the cap', async () => {
    expect(await readCapped(post('{"a":1}'), 100)).toBe('{"a":1}');
  });

  it('returns a body exactly at the cap', async () => {
    expect(await readCapped(post('x'.repeat(10)), 10)).toBe('x'.repeat(10));
  });

  it('returns null for a declared length over the cap, without reading', async () => {
    const request = post('x', { 'content-length': '5000' });

    expect(await readCapped(request, 100)).toBeNull();
    expect(request.bodyUsed).toBe(false);
  });

  it('returns null for a streamed body over the cap', async () => {
    const request = new Request('https://cms.example/x', {
      method: 'POST',
      body: streamed('x'.repeat(60), 'x'.repeat(60)),
      duplex: 'half'
    } as RequestInit);

    expect(await readCapped(request, 100)).toBeNull();
  });

  it('joins a streamed body in several chunks', async () => {
    const request = new Request('https://cms.example/x', {
      method: 'POST',
      body: streamed('ab', 'cd'),
      duplex: 'half'
    } as RequestInit);

    expect(await readCapped(request, 100)).toBe('abcd');
  });

  it('returns an empty string for no body', async () => {
    expect(await readCapped(post(null), 100)).toBe('');
  });
});
