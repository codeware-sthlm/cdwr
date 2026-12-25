// Web APIs only, so the same file runs in Deno on Supabase and under vitest

const encoder = new TextEncoder();

/** Copies into a fresh ArrayBuffer-backed array, which is what WebCrypto's types take */
const buf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> =>
  new Uint8Array(bytes) as Uint8Array<ArrayBuffer>;

/** The unpadded base64url text of the bytes */
export const base64urlEncode = (bytes: Uint8Array): string => {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
};

/** The bytes of base64url text, padded or not */
export const base64urlDecode = (text: string): Uint8Array => {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const hmac = async (key: Uint8Array, data: Uint8Array): Promise<Uint8Array> => {
  const imported = await crypto.subtle.importKey(
    'raw',
    buf(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, buf(data)));
};

/** A private key from the base64url raw point (65 bytes) and the base64url d (32 bytes) */
const privateJwk = (publicKey: string, privateKey: string): JsonWebKey => {
  const point = base64urlDecode(publicKey);
  if (point.length !== 65 || point[0] !== 4)
    throw new Error('Public key is not an uncompressed P-256 point');
  return {
    kty: 'EC',
    crv: 'P-256',
    x: base64urlEncode(point.slice(1, 33)),
    y: base64urlEncode(point.slice(33)),
    d: privateKey
  };
};

/** The `Authorization` value of a VAPID request: `vapid t=<jwt>, k=<public key>` */
export const vapidAuthorization = async ({
  endpoint,
  subject,
  publicKey,
  privateKey,
  now = () => Date.now()
}: {
  endpoint: string;
  subject: string;
  publicKey: string;
  privateKey: string;
  now?: () => number;
}): Promise<string> => {
  const header = base64urlEncode(
    encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  );
  const claims = base64urlEncode(
    encoder.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(now() / 1000) + 12 * 60 * 60,
        sub: subject
      })
    )
  );
  const key = await crypto.subtle.importKey(
    'jwk',
    privateJwk(publicKey, privateKey),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      encoder.encode(`${header}.${claims}`)
    )
  );
  return `vapid t=${header}.${claims}.${base64urlEncode(signature)}, k=${publicKey}`;
};

/**
 * The aes128gcm message of RFC 8291 (with RFC 8188's header) for one record. `salt` and
 * `serverKeys` are for tests; by default the salt is random and the server key pair is new.
 */
export const encryptPayload = async ({
  plaintext,
  p256dh,
  auth,
  salt = crypto.getRandomValues(new Uint8Array(16)),
  serverKeys
}: {
  plaintext: Uint8Array | string;
  p256dh: string;
  auth: string;
  salt?: Uint8Array;
  serverKeys?: { publicKey: string; privateKey: string };
}): Promise<Uint8Array> => {
  const uaPublic = base64urlDecode(p256dh);
  const authSecret = base64urlDecode(auth);
  const curve = { name: 'ECDH', namedCurve: 'P-256' } as const;

  let serverPrivate: CryptoKey;
  let asPublic: Uint8Array;
  if (serverKeys) {
    asPublic = base64urlDecode(serverKeys.publicKey);
    serverPrivate = await crypto.subtle.importKey(
      'jwk',
      privateJwk(serverKeys.publicKey, serverKeys.privateKey),
      curve,
      false,
      ['deriveBits']
    );
  } else {
    const pair = await crypto.subtle.generateKey(curve, true, ['deriveBits']);
    serverPrivate = pair.privateKey;
    asPublic = new Uint8Array(
      await crypto.subtle.exportKey('raw', pair.publicKey)
    );
  }

  const uaKey = await crypto.subtle.importKey(
    'raw',
    buf(uaPublic),
    curve,
    false,
    []
  );
  const ecdh = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaKey },
      serverPrivate,
      256
    )
  );

  const prkKey = await hmac(authSecret, ecdh);
  const keyInfo = concat(encoder.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hmac(prkKey, concat(keyInfo, Uint8Array.of(1)));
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

  const data =
    typeof plaintext === 'string' ? encoder.encode(plaintext) : plaintext;
  // One record, so the last: a single 0x02 delimiter and no padding
  const padded = concat(data, Uint8Array.of(2));
  const aes = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, [
    'encrypt'
  ]);
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: buf(nonce) },
      aes,
      buf(padded)
    )
  );

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096);
  return concat(
    salt,
    recordSize,
    Uint8Array.of(asPublic.length),
    asPublic,
    encrypted
  );
};

export type PushSubscription = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

/** Encrypts the payload for the subscription and POSTs it to the push service */
export const sendPush = async ({
  subscription,
  payload,
  vapid,
  fetch,
  ttl = 3600,
  urgency = 'high',
  topic
}: {
  subscription: PushSubscription;
  payload: string;
  vapid: { subject: string; publicKey: string; privateKey: string };
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  ttl?: number;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
  topic?: string;
}): Promise<Response> => {
  const body = await encryptPayload({
    plaintext: payload,
    p256dh: subscription.p256dh,
    auth: subscription.auth
  });
  const headers: Record<string, string> = {
    Authorization: await vapidAuthorization({
      endpoint: subscription.endpoint,
      ...vapid
    }),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(ttl),
    Urgency: urgency
  };
  if (topic) headers['Topic'] = topic;
  return fetch(subscription.endpoint, {
    method: 'POST',
    headers,
    body: buf(body)
  });
};
