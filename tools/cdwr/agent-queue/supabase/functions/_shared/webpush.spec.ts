import {
  base64urlDecode,
  base64urlEncode,
  encryptPayload,
  sendPush,
  vapidAuthorization
} from './webpush';

// RFC 8291 section 5
const PLAINTEXT = 'When I grow up, I want to be a watermelon';
const AS_PRIVATE = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
const AS_PUBLIC =
  'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const UA_PRIVATE = 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';
const UA_PUBLIC =
  'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const SALT = 'DGv6ra1nlYgDCS1FRnbzlw';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
const EXPECTED =
  'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';

const encoder = new TextEncoder();
const curve = { name: 'ECDH', namedCurve: 'P-256' } as const;

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const hmac = async (key: Uint8Array, data: Uint8Array) =>
  new Uint8Array(
    await crypto.subtle.sign(
      'HMAC',
      await crypto.subtle.importKey(
        'raw',
        key as Uint8Array<ArrayBuffer>,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      ),
      data as Uint8Array<ArrayBuffer>
    )
  );

/** The receiving side of RFC 8291, with the user agent's private key */
const decrypt = async (
  message: Uint8Array,
  uaPublic: string,
  uaPrivateJwk: JsonWebKey,
  auth: string
): Promise<string> => {
  const salt = message.slice(0, 16);
  const idlen = message[20];
  const asPublic = message.slice(21, 21 + idlen);
  const body = message.slice(21 + idlen);
  const secret = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'ECDH',
        public: await crypto.subtle.importKey(
          'raw',
          asPublic as Uint8Array<ArrayBuffer>,
          curve,
          false,
          []
        )
      },
      await crypto.subtle.importKey('jwk', uaPrivateJwk, curve, false, [
        'deriveBits'
      ]),
      256
    )
  );
  const prkKey = await hmac(base64urlDecode(auth), secret);
  const ikm = await hmac(
    prkKey,
    concat(
      encoder.encode('WebPush: info\0'),
      base64urlDecode(uaPublic),
      asPublic,
      Uint8Array.of(1)
    )
  );
  const prk = await hmac(salt, ikm);
  const cek = (
    await hmac(
      prk,
      concat(encoder.encode('Content-Encoding: aes128gcm\0'), Uint8Array.of(1))
    )
  ).slice(0, 16);
  const nonce = (
    await hmac(
      prk,
      concat(encoder.encode('Content-Encoding: nonce\0'), Uint8Array.of(1))
    )
  ).slice(0, 12);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: nonce as Uint8Array<ArrayBuffer> },
      await crypto.subtle.importKey(
        'raw',
        cek as Uint8Array<ArrayBuffer>,
        'AES-GCM',
        false,
        ['decrypt']
      ),
      body as Uint8Array<ArrayBuffer>
    )
  );
  // The last record ends in the 0x02 delimiter
  expect(plain[plain.length - 1]).toBe(2);
  return new TextDecoder().decode(plain.slice(0, -1));
};

/** A fresh P-256 pair as the base64url raw point and d */
const newPair = async () => {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const raw = new Uint8Array(
    await crypto.subtle.exportKey('raw', pair.publicKey)
  );
  return { publicKey: base64urlEncode(raw), privateKey: jwk.d as string, jwk };
};

describe('base64url', () => {
  it('round-trips without padding', () => {
    const bytes = Uint8Array.of(251, 255, 254, 1, 2);
    const text = base64urlEncode(bytes);
    expect(text).toBe('-__-AQI');
    expect(Array.from(base64urlDecode(text))).toEqual(Array.from(bytes));
  });
});

describe('encryptPayload', () => {
  it('matches the RFC 8291 example', async () => {
    const message = await encryptPayload({
      plaintext: PLAINTEXT,
      p256dh: UA_PUBLIC,
      auth: AUTH,
      salt: base64urlDecode(SALT),
      serverKeys: { publicKey: AS_PUBLIC, privateKey: AS_PRIVATE }
    });
    expect(base64urlEncode(message)).toBe(EXPECTED);
  });

  it('decrypts the RFC example with the user agent key', async () => {
    const point = base64urlDecode(UA_PUBLIC);
    const jwk: JsonWebKey = {
      kty: 'EC',
      crv: 'P-256',
      x: base64urlEncode(point.slice(1, 33)),
      y: base64urlEncode(point.slice(33)),
      d: UA_PRIVATE
    };
    expect(await decrypt(base64urlDecode(EXPECTED), UA_PUBLIC, jwk, AUTH)).toBe(
      PLAINTEXT
    );
  });

  it('round-trips with random keys and a random salt', async () => {
    const ua = await crypto.subtle.generateKey(curve, true, ['deriveBits']);
    const p256dh = base64urlEncode(
      new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey))
    );
    const auth = base64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
    const jwk = await crypto.subtle.exportKey('jwk', ua.privateKey);
    const text = '{"title":"Approve now","body":"COD-9 ✓"}';
    const a = await encryptPayload({ plaintext: text, p256dh, auth });
    const b = await encryptPayload({ plaintext: text, p256dh, auth });
    expect(a).not.toEqual(b);
    expect(await decrypt(a, p256dh, jwk, auth)).toBe(text);
    // header: salt, record size 4096, a 65 byte key id
    expect(new DataView(a.buffer).getUint32(16)).toBe(4096);
    expect(a[20]).toBe(65);
  });
});

describe('vapidAuthorization', () => {
  it('signs a JWT for the endpoint origin that the public key verifies', async () => {
    const keys = await newPair();
    const header = await vapidAuthorization({
      endpoint: 'https://push.example.net/wpush/v2/abc',
      subject: 'mailto:ops@example.com',
      ...keys,
      now: () => 1_000_000_000_000
    });
    const match = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=(.+)$/.exec(header);
    expect(match).not.toBeNull();
    const [, head, claims, signature, k] = match as RegExpExecArray;
    expect(k).toBe(keys.publicKey);
    expect(JSON.parse(new TextDecoder().decode(base64urlDecode(head)))).toEqual(
      { typ: 'JWT', alg: 'ES256' }
    );
    expect(
      JSON.parse(new TextDecoder().decode(base64urlDecode(claims)))
    ).toEqual({
      aud: 'https://push.example.net',
      exp: 1_000_000_000 + 43200,
      sub: 'mailto:ops@example.com'
    });
    const verifyKey = await crypto.subtle.importKey(
      'raw',
      base64urlDecode(keys.publicKey) as Uint8Array<ArrayBuffer>,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    expect(base64urlDecode(signature)).toHaveLength(64);
    expect(
      await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        verifyKey,
        base64urlDecode(signature) as Uint8Array<ArrayBuffer>,
        encoder.encode(`${head}.${claims}`)
      )
    ).toBe(true);
  });
});

describe('sendPush', () => {
  it('posts the encrypted body with the push headers', async () => {
    const vapid = { subject: 'mailto:ops@example.com', ...(await newPair()) };
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () => new Response(null, { status: 201 })
    );
    const res = await sendPush({
      subscription: {
        endpoint: 'https://push.example.net/wpush/v2/abc',
        p256dh: UA_PUBLIC,
        auth: AUTH
      },
      payload: '{"title":"x"}',
      vapid: {
        subject: vapid.subject,
        publicKey: vapid.publicKey,
        privateKey: vapid.privateKey
      },
      fetch,
      topic: 'approval-COD-9'
    });
    expect(res.status).toBe(201);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://push.example.net/wpush/v2/abc');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['Authorization']).toMatch(
      new RegExp(`^vapid t=.+, k=${vapid.publicKey}$`)
    );
    expect(headers['Content-Encoding']).toBe('aes128gcm');
    expect(headers['Content-Type']).toBe('application/octet-stream');
    expect(headers['TTL']).toBe('3600');
    expect(headers['Urgency']).toBe('high');
    expect(headers['Topic']).toBe('approval-COD-9');
    const body = init.body as Uint8Array;
    expect(body[20]).toBe(65);
    // 21 + 65 header bytes, the text, the delimiter and the 16 byte tag
    expect(body.length).toBe(86 + '{"title":"x"}'.length + 1 + 16);
  });

  it('leaves out the topic when there is none', async () => {
    const vapid = await newPair();
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () => new Response(null, { status: 201 })
    );
    await sendPush({
      subscription: {
        endpoint: 'https://push.example.net/x',
        p256dh: UA_PUBLIC,
        auth: AUTH
      },
      payload: 'x',
      vapid: { subject: 'mailto:a@b.c', ...vapid },
      fetch,
      ttl: 60
    });
    const headers = fetch.mock.calls[0][1].headers as Record<string, string>;
    expect(headers['Topic']).toBeUndefined();
    expect(headers['TTL']).toBe('60');
  });
});
