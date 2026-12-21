import { PING_MS } from '@codeware/app-cms/util/collab';
import { NextRequest, NextResponse } from 'next/server';
import { getPayload } from 'payload';

import { collabRelay } from '../../../../../../collab/collab-relay';
import { resolveRoom } from '../../../../../../collab/room-access';
import config from '../../../../../../payload.config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * A stream lasts this long, then closes and the browser opens a new one, which
 * checks the session and access again
 */
export const STREAM_MAX_MS = 10 * 60_000;

/** How long the browser waits before it opens a closed stream again */
const RETRY_MS = 3000;

/** How often an open stream checks the viewer's session and access again */
const RECHECK_MS = 60_000;

/** Events queued for a client that doesn't read before its stream is closed */
const MAX_QUEUED = 200;

type Context = { params: Promise<{ collection: string; id: string }> };

/**
 * The presence of everyone who has the document open, as server-sent events.
 *
 * Opens with a `ready` event holding the viewer's own identity, then sends
 * each message of the document's room as it comes, and a `: ping` comment
 * every 15 s so proxies keep the connection. Nothing is stored: a new viewer
 * learns who is there from their answers to its `hello`.
 */
export async function GET(request: NextRequest, { params }: Context) {
  const { collection, id } = await params;

  const payload = await getPayload({ config });
  const access = await resolveRoom(payload, request.headers, collection, id);
  if (!access) {
    return new NextResponse(null, {
      status: 404,
      headers: { 'Cache-Control': 'no-store' }
    });
  }

  const relay = collabRelay();
  const encoder = new TextEncoder();
  let close = () => undefined as void;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (text: string) => {
        if (!open) return;
        // A client that stopped reading is let go rather than buffered for:
        // its browser opens a new stream once it reads again
        if ((controller.desiredSize ?? 0) < -MAX_QUEUED) {
          close();
          return;
        }
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          close();
        }
      };

      const unsubscribe = relay.subscribe(access.room, (message) =>
        send(`data: ${JSON.stringify(message)}\n\n`)
      );
      const ping = setInterval(() => send(': ping\n\n'), PING_MS);
      const lifetime = setTimeout(() => close(), STREAM_MAX_MS);
      // A viewer who signs out or loses access stops hearing the room
      const recheck = setInterval(() => {
        resolveRoom(payload, request.headers, collection, id)
          .then((still) => {
            if (still?.room !== access.room) close();
          })
          .catch(() => close());
      }, RECHECK_MS);

      close = () => {
        if (!open) return;
        open = false;
        clearInterval(ping);
        clearInterval(recheck);
        clearTimeout(lifetime);
        unsubscribe();
        request.signal.removeEventListener('abort', close);
        try {
          controller.close();
        } catch {
          // Already closed by the client
        }
      };
      request.signal.addEventListener('abort', close);
      // The client may have left while access was checked
      if (request.signal.aborted) {
        close();
        return;
      }

      send(
        `retry: ${RETRY_MS}\nevent: ready\ndata: ${JSON.stringify({ self: access.viewer })}\n\n`
      );
    },
    cancel() {
      close();
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    }
  });
}
