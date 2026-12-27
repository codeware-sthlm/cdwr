// Deno entry on Supabase; deployed with JWT verification off: the desk proves itself with a device token, the host's send with one of the project's secret keys
import { hostKeys, serviceKey } from '../_shared/keys.ts';

import { createHandler } from './handler.ts';

Deno.serve(
  createHandler({
    tokens: Deno.env.get('DESK_CONTROL_TOKENS'),
    supabaseUrl: Deno.env.get('SUPABASE_URL'),
    serviceKey: serviceKey((name) => Deno.env.get(name)),
    acceptedKeys: hostKeys((name) => Deno.env.get(name)),
    vapidPublicKey: Deno.env.get('VAPID_PUBLIC_KEY'),
    vapidPrivateKey: Deno.env.get('VAPID_PRIVATE_KEY'),
    vapidSubject: Deno.env.get('VAPID_SUBJECT'),
    fetch
  })
);
