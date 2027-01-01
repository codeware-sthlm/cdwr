import { keepRefusalMessage } from './keep-refusal-message';

const message = 'Arbetsytan är driftsatt.';
const fallback = { errors: [{ message: 'An unknown error occurred.' }] };

/**
 * An error shaped like Payload's `APIError` (ESM-only, so the specs can't load it)
 * as the production build sees it: the class name minified to `""`.
 * `isPublic` defaults to `status !== 500`, as in `APIError`.
 */
const refusal = (
  status?: number,
  { data, isPublic }: { data?: unknown; isPublic?: boolean } = {}
) =>
  Object.assign(new Error(message), {
    name: '',
    status,
    data: data ?? null,
    isPublic: isPublic ?? status !== 500
  });

describe('keepRefusalMessage', () => {
  it.each([400, 403, 409])('keeps the message of a %i', (status) => {
    expect(
      keepRefusalMessage({
        error: refusal(status),
        result: fallback,
        debug: false
      })
    ).toEqual({ errors: [{ message }] });
  });

  it('keeps the rest of the response, such as the stack in debug', () => {
    expect(
      keepRefusalMessage({
        error: refusal(403),
        result: { ...fallback, stack: 'at x' },
        debug: true
      })
    ).toEqual({ errors: [{ message }], stack: 'at x' });
  });

  it('gives a 4xx marked not public its message in debug', () => {
    expect(
      keepRefusalMessage({
        error: refusal(400, { isPublic: false }),
        result: fallback,
        debug: true
      })
    ).toEqual({ errors: [{ message }] });
  });

  it.each([
    ['a 500', refusal(500), false],
    ['a 500 marked public', refusal(500, { isPublic: true }), false],
    ['a 502 in debug', refusal(502), true],
    ['an error without a status', refusal(undefined, { isPublic: true }), true],
    ['a 4xx marked not public', refusal(400, { isPublic: false }), false],
    // Payload formats these itself: their message is in the response already
    ['an error with data', refusal(400, { data: { field: 'domain' } }), false],
    ['a named error', Object.assign(refusal(409), { name: 'APIError' }), false],
    [
      'an error without a message',
      Object.assign(refusal(403), { message: '' }),
      false
    ]
  ])('leaves %s alone', (_, error, debug) => {
    expect(keepRefusalMessage({ error, result: fallback, debug })).toBe(
      undefined
    );
  });

  it.each([
    ['more than one error', { errors: [...fallback.errors, { message: 'x' }] }],
    ['no response', undefined]
  ])('leaves %s alone', (_, result) => {
    expect(
      keepRefusalMessage({ error: refusal(409), result, debug: false })
    ).toBe(undefined);
  });
});
