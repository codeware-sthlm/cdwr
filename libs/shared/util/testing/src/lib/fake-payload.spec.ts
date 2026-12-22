import { describe, expect, expectTypeOf, it } from 'vitest';

import { STUBBED_METHODS, fakePayload, fakeReq } from './fake-payload';

describe('fakePayload', () => {
  it('calls the stub it was given', async () => {
    const payload = fakePayload({
      find: async () => ({ totalDocs: 1, docs: [{ id: 7 }] })
    });
    await expect(payload.find({ collection: 'users' })).resolves.toMatchObject({
      totalDocs: 1,
      docs: [{ id: 7 }]
    });
  });

  it.each(STUBBED_METHODS)('throws for %s when it was not stubbed', (name) => {
    const payload = fakePayload();
    expect(() => (payload[name] as () => unknown)()).toThrow(
      `not stubbed: payload.${name}`
    );
  });

  it('keeps the throw for a stub given as undefined', () => {
    expect(() =>
      fakePayload({ find: undefined }).find({ collection: 'users' })
    ).toThrow('not stubbed: payload.find');
  });

  it('keeps any other member as given', () => {
    const error = () => undefined;
    const payload = fakePayload({ logger: { error } });
    expect(payload.logger.error).toBe(error);
    expect(payload.config).toBeUndefined();
  });

  it('gives a stub Payload’s own argument types', () => {
    fakePayload({
      update: (options) => {
        expectTypeOf(options).toHaveProperty('collection');
        return 'id' in options ? { id: options.id } : { docs: [] };
      },
      // @ts-expect-error `find` takes an object of options, not a string
      find: (options: string) => ({ docs: [options] })
    });
  });
});

describe('fakeReq', () => {
  it('carries an empty fakePayload by default, or when given undefined', () => {
    for (const req of [fakeReq(), fakeReq({ payload: undefined })]) {
      expect(() => req.payload.find({ collection: 'users' })).toThrow(
        'not stubbed: payload.find'
      );
    }
  });

  it('keeps the payload and fields it was given', () => {
    const payload = fakePayload();
    const headers = new Headers({ a: 'b' });
    const req = fakeReq({ payload, headers, user: { id: 1 } });
    expect(req.payload).toBe(payload);
    expect(req.headers.get('a')).toBe('b');
    expect(req.user?.id).toBe(1);
  });
});
