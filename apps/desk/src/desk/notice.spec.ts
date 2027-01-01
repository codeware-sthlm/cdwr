import { describe, expect, it } from 'vitest';

import type { DataFailure } from '../data';

import { hhmm } from './format';
import { errorCopy, notice } from './notice';

const fail = (code: string, message = ''): DataFailure => ({ code, message });

describe('notice', () => {
  it('asks for settings before the adapter starts, whatever failed', () => {
    expect(notice(new Map([['runs', fail('network')]]), false)).toEqual({
      hidden: false,
      severe: false,
      text: 'Waiting for settings.',
      retry: false
    });
  });

  it('is hidden without errors', () => {
    expect(notice(new Map(), true)).toEqual({ hidden: true });
  });

  it('leaves a failed note read to the pane', () => {
    expect(notice(new Map([['note:COD-1', fail('network')]]), true)).toEqual({
      hidden: true
    });
    expect(
      notice(
        new Map([
          ['note:COD-1', fail('unauthorized')],
          ['list:started', fail('network')]
        ]),
        true
      )
    ).toMatchObject({ severe: false });
  });

  it('is not severe for a failure that keeps the last data', () => {
    expect(notice(new Map([['list:started', fail('network')]]), true)).toEqual({
      hidden: false,
      severe: false,
      text: "Can't reach Linear. Showing the last data; it refreshes when the connection is back.",
      retry: true
    });
  });

  it('offers Try again only for a failure a read again can clear', () => {
    expect(
      notice(new Map([['list:started', fail('rate_limited')]]), true)
    ).toMatchObject({ retry: true });
    expect(
      notice(new Map([['list:started', fail('needs_reauth')]]), true)
    ).toMatchObject({ retry: true });
    // A dropped connection is the plainest case: the last data stays and a read may answer now
    expect(
      notice(new Map([['list:started', fail('network')]]), true)
    ).toMatchObject({ retry: true });
    expect(notice(new Map(), true, 'example.com')).toMatchObject({
      retry: false
    });
  });

  it('is severe when any failure retracts its data', () => {
    const n = notice(
      new Map([
        ['list:started', fail('network')],
        ['usage', fail('unauthorized')]
      ]),
      true
    );
    expect(n).toMatchObject({ hidden: false, severe: true });
  });

  it('shows a refused link alone, not severe', () => {
    expect(notice(new Map(), true, 'example.com')).toEqual({
      hidden: false,
      severe: false,
      text: "The desk app can't open links to example.com.",
      retry: false
    });
  });

  it('follows the error sentences with the refused link', () => {
    expect(
      notice(new Map([['list:started', fail('network')]]), true, 'example.com')
    ).toEqual({
      hidden: false,
      severe: false,
      text: "Can't reach Linear. Showing the last data; it refreshes when the connection is back. The desk app can't open links to example.com.",
      retry: true
    });
  });

  it('still waits for settings when a link was refused', () => {
    expect(notice(new Map(), false, 'example.com')).toEqual({
      hidden: false,
      severe: false,
      text: 'Waiting for settings.',
      retry: false
    });
  });

  it('joins the copy once per sentence, in the order the errors arrived', () => {
    const n = notice(
      new Map([
        ['list:triage', fail('network')],
        ['list:backlog', fail('network')],
        ['runs', fail('network')]
      ]),
      true
    );
    expect(n).toMatchObject({
      text: "Can't reach Linear. Showing the last data; it refreshes when the connection is back. Can't reach Supabase. Showing the last data; it refreshes when the connection is back."
    });
  });

  it('keeps the data and the banner calm on a permission denial', () => {
    expect(
      notice(new Map([['refinement', fail('denied')]]), true)
    ).toMatchObject({
      hidden: false,
      severe: false
    });
  });

  it('folds every permission denial into one sentence naming the panels', () => {
    const text = (keys: string[]) => {
      const n = notice(new Map(keys.map((k) => [k, fail('denied')])), true);
      return n.hidden ? '' : n.text;
    };
    const advice =
      'The desk and the database may be out of step: reload the desk, or check that the latest migration is applied.';
    expect(text(['refinement'])).toBe(
      `Supabase refused the Refinement read (permission). ${advice}`
    );
    expect(text(['refinement', 'chatThreads'])).toBe(
      `Supabase refused the Refinement and chat reads (permission). ${advice}`
    );
    expect(text(['refinement', 'chatThreads', 'runs'])).toBe(
      `Supabase refused the Refinement, chat and runs reads (permission). ${advice}`
    );
  });
});

describe('errorCopy', () => {
  it('names the source behind the key', () => {
    expect(errorCopy(fail('unauthorized'), 'usage')).toBe(
      'Supabase rejected the anon key. Check it in Settings.'
    );
    expect(errorCopy(fail('unauthorized'), 'ideas')).toBe(
      'Linear rejected the API key. Check it in Settings.'
    );
  });

  it('words a permission denial by panel, and by key for a non-Supabase source', () => {
    expect(errorCopy(fail('denied'), 'refinement')).toBe(
      'Supabase refused the Refinement read (permission). The desk and the database may be out of step: reload the desk, or check that the latest migration is applied.'
    );
    expect(errorCopy(fail('denied'), 'list:started')).toBe(
      'Linear refused the list:started read (permission). The desk and the database may be out of step: reload the desk, or check that the latest migration is applied.'
    );
  });

  it("words a Flow failure as Supabase's", () => {
    expect(errorCopy(fail('unauthorized'), 'flow')).toBe(
      'Supabase rejected the anon key. Check it in Settings.'
    );
  });

  it('quotes the message of a refused request, or says none was given', () => {
    expect(errorCopy(fail('tool_error', 'bad field'), 'ideas')).toBe(
      'Linear refused the request: bad field'
    );
    expect(errorCopy(fail('tool_error'), 'ideas')).toBe(
      'Linear refused the request: no reason given'
    );
  });

  it('does not tell to reload the page', () => {
    expect(errorCopy(fail('needs_reauth'), 'ideas')).toBe(
      'Linear needs reconnecting. Check the key in Settings.'
    );
    expect(errorCopy(fail('server_not_connected'), 'ideas')).toBe(
      "Linear isn't connected for you. Add the key in Settings."
    );
    expect(errorCopy(fail('rate_limited'), 'ideas')).toBe(
      'Linear is rate-limiting the desk. Showing the last data; it retries shortly.'
    );
    const resetAt = new Date(2027, 0, 1, 14, 35).getTime();
    expect(errorCopy({ ...fail('rate_limited'), resetAt }, 'ideas')).toBe(
      `Linear is rate-limiting the desk. Showing the last data; it retries at ${hhmm(resetAt)}.`
    );
    expect(errorCopy(fail('server_unavailable'), 'ideas')).toBe(
      "Linear didn't answer. Showing the last data."
    );
  });

  it('falls back to the message of a code it does not know', () => {
    expect(errorCopy(fail('boom', 'it broke'), 'runs')).toBe(
      "Couldn't load from Supabase: it broke"
    );
    expect(errorCopy(fail('boom'), 'runs')).toBe(
      "Couldn't load from Supabase: unknown error"
    );
  });
});
