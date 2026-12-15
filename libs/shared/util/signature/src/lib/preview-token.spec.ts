import { createHmac } from 'crypto';

import { createPreviewToken, verifyPreviewToken } from './preview-token';

const payload = {
  tenant: 'moon',
  collection: 'pages',
  id: '42',
  locale: 'en',
  origin: 'https://cms.example.com'
};

const now = 1_700_000_000_000;

describe('preview token', () => {
  it('should verify a token and return what it grants', () => {
    const token = createPreviewToken({ payload, secret: 'active', now });

    expect(verifyPreviewToken({ token, secret: 'active', now })).toEqual({
      success: true,
      payload: { ...payload, exp: now + 3_600_000 }
    });
  });

  it('should accept a token signed with the previous secret', () => {
    const token = createPreviewToken({ payload, secret: 'previous', now });

    expect(
      verifyPreviewToken({ token, secret: ['active', 'previous'], now }).success
    ).toBe(true);
  });

  it('should reject a token after one hour', () => {
    const token = createPreviewToken({ payload, secret: 'active', now });

    expect(
      verifyPreviewToken({ token, secret: 'active', now: now + 3_599_999 })
        .success
    ).toBe(true);
    expect(
      verifyPreviewToken({ token, secret: 'active', now: now + 3_600_000 })
    ).toEqual({
      success: false,
      error: `Preview token expired ${new Date(now + 3_600_000).toISOString()}`
    });
  });

  it('should reject a token signed with another secret', () => {
    const token = createPreviewToken({ payload, secret: 'other', now });

    expect(verifyPreviewToken({ token, secret: 'active', now })).toEqual({
      success: false,
      error: 'Invalid preview token signature'
    });
  });

  it('should reject a tampered payload', () => {
    const token = createPreviewToken({ payload, secret: 'active', now });
    const [, signature] = token.split('.');
    const body = Buffer.from(
      JSON.stringify({ ...payload, id: '43', exp: now + 3_600_000 })
    ).toString('base64url');

    expect(
      verifyPreviewToken({
        token: `${body}.${signature}`,
        secret: 'active',
        now
      })
    ).toEqual({ success: false, error: 'Invalid preview token signature' });
  });

  it('should reject a token signed with the secret itself, not the derived key', () => {
    const body = Buffer.from(
      JSON.stringify({ ...payload, exp: now + 3_600_000 })
    ).toString('base64url');
    const signature = createHmac('sha256', 'active')
      .update(body)
      .digest('base64url');

    expect(
      verifyPreviewToken({
        token: `${body}.${signature}`,
        secret: 'active',
        now
      })
    ).toEqual({ success: false, error: 'Invalid preview token signature' });
  });

  it.each([undefined, null, ''])(
    'should reject a missing token (%s)',
    (token) => {
      expect(verifyPreviewToken({ token, secret: 'active', now })).toEqual({
        success: false,
        error: 'No preview token'
      });
    }
  );

  it.each(['abc', 'a.b.c', '.sig', 'body.'])(
    'should reject a malformed token (%s)',
    (token) => {
      expect(verifyPreviewToken({ token, secret: 'active', now })).toEqual({
        success: false,
        error: 'Malformed preview token'
      });
    }
  );

  it('should reject a signed payload that misses a field', () => {
    const body = Buffer.from(
      JSON.stringify({ tenant: 'moon', exp: now + 3_600_000 })
    ).toString('base64url');
    const key = createHmac('sha256', 'active').update('cdwr-preview').digest();
    const signature = createHmac('sha256', key)
      .update(body)
      .digest('base64url');

    expect(
      verifyPreviewToken({
        token: `${body}.${signature}`,
        secret: 'active',
        now
      })
    ).toEqual({ success: false, error: 'Malformed preview token payload' });
  });

  it('should reject when no secret is given', () => {
    const token = createPreviewToken({ payload, secret: 'active', now });

    expect(verifyPreviewToken({ token, secret: ['', ''], now })).toEqual({
      success: false,
      error: 'No preview token secret provided'
    });
    expect(() => createPreviewToken({ payload, secret: '', now })).toThrow();
  });
});
