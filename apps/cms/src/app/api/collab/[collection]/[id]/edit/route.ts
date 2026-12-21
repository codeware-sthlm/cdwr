import {
  EDIT_RATE_LIMIT_PER_SECOND,
  type EditMessage,
  MAX_EDIT_BYTES,
  MAX_SYNC_BYTES,
  parseEditMessage
} from '@codeware/app-cms/util/collab';
import { rateLimit } from '@codeware/shared/util/human-check';
import { NextRequest, NextResponse } from 'next/server';
import { getPayload } from 'payload';

import { collabRelay } from '../../../../../../collab/collab-relay';
import { resolveEditAccess } from '../../../../../../collab/edit-access';
import { readCapped } from '../../../../../../collab/read-capped';
import { resolveRoom } from '../../../../../../collab/room-access';
import config from '../../../../../../payload.config';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

type Context = { params: Promise<{ collection: string; id: string }> };

const answer = (status: number) =>
  new NextResponse(null, { status, headers: NO_STORE });

/** Every field path a message would change, as the wire paths it names */
const wirePaths = (message: EditMessage): string[] => {
  switch (message.type) {
    case 'edit':
      return message.changes.map((change) => change.path);
    case 'row-add':
      return [
        message.path,
        ...Object.keys(message.values).map(
          (key) => `${message.path}.#${message.rowId}.${key}`
        ),
        ...message.rows.map(
          (row) => `${message.path}.#${message.rowId}.${row.path}`
        )
      ];
    case 'row-move':
    case 'row-remove':
      return [message.path];
    case 'sync-reply':
      return [
        ...message.fields.map((field) => field.path),
        ...message.rows.map((row) => row.path)
      ];
    case 'sync-request':
    case 'saved-state':
      return [];
  }
};

/**
 * Sends an edit message to everyone who has the document open.
 *
 * Same checks as the presence route, and the user must be allowed to update
 * the document and every field the message names, so a user who may only read
 * never shows a change to the others. The sender's identity comes from the
 * session, never from the body. A body past 512 KB (1 MB for a sync reply), a
 * message the protocol doesn't know and more than 40 messages a second from
 * one user on the document are refused. The rate limit is checked before the
 * body is parsed or the field access resolved.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const { collection, id } = await params;

  const text = await readCapped(request, MAX_SYNC_BYTES);
  if (text === null) {
    return answer(413);
  }

  const payload = await getPayload({ config });
  const access = await resolveRoom(payload, request.headers, collection, id);
  if (!access) {
    return answer(404);
  }

  // Per user and room, never per tab: the tab id is the client's to choose.
  // Two tabs' worth, so a second tab on the document isn't throttled
  const limited = rateLimit(`collab-edit:${access.viewer.id}:${access.room}`, {
    limit: EDIT_RATE_LIMIT_PER_SECOND * 2,
    windowMs: 1000
  });
  if (!limited.ok) {
    return answer(429);
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return answer(400);
  }
  const message = parseEditMessage(body);
  if (!message) {
    return answer(400);
  }
  if (
    message.type !== 'sync-reply' &&
    Buffer.byteLength(text) > MAX_EDIT_BYTES
  ) {
    return answer(413);
  }

  const editAccess = await resolveEditAccess(
    payload,
    request.headers,
    collection,
    id,
    access.user
  );
  if (!editAccess) {
    return answer(403);
  }
  if (!wirePaths(message).every((path) => editAccess.allows(path))) {
    return answer(403);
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
