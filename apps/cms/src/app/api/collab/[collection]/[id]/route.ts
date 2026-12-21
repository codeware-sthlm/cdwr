import {
  MAX_BODY_BYTES,
  RATE_LIMIT_PER_SECOND,
  parsePresenceMessage
} from '@codeware/app-cms/util/collab';
import { rateLimit } from '@codeware/shared/util/human-check';
import { NextRequest, NextResponse } from 'next/server';
import { getPayload } from 'payload';

import { collabRelay } from '../../../../../collab/collab-relay';
import { readCapped } from '../../../../../collab/read-capped';
import { resolveRoom } from '../../../../../collab/room-access';
import config from '../../../../../payload.config';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

type Context = { params: Promise<{ collection: string; id: string }> };

const answer = (status: number) =>
  new NextResponse(null, { status, headers: NO_STORE });

/**
 * Sends a presence message to everyone who has the document open.
 *
 * Any machine may take it, whichever holds the sender's stream, so the access
 * check runs here too. The sender's identity comes from the session, never
 * from the body. A body past 1 KB, a message the protocol doesn't know and
 * more than 50 messages a second from one user on the document are refused.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const { collection, id } = await params;

  const text = await readCapped(request, MAX_BODY_BYTES);
  if (text === null) {
    return answer(413);
  }

  const payload = await getPayload({ config });
  const access = await resolveRoom(payload, request.headers, collection, id);
  if (!access) {
    return answer(404);
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return answer(400);
  }
  // Presence only: an edit message here would skip the update-access check
  const message = parsePresenceMessage(body);
  if (!message) {
    return answer(400);
  }

  // Per user and room, never per tab: the tab id is the client's to choose.
  // Two tabs' worth, so a second tab on the document isn't throttled
  const limited = rateLimit(`collab:${access.viewer.id}:${access.room}`, {
    limit: RATE_LIMIT_PER_SECOND * 2,
    windowMs: 1000
  });
  if (!limited.ok) {
    return answer(429);
  }

  try {
    await collabRelay().publish(access.room, {
      ...message,
      from: access.viewer,
      at: Date.now()
    });
  } catch {
    return answer(503);
  }

  return answer(204);
}
