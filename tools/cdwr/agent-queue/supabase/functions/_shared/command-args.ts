// The args rules of the commands a desk chat may propose. Plain TypeScript with no imports, so
// the desk-command function (Deno), the desk (Vite) and their specs all read this one file.

export const TICKET = /^COD-[0-9]{1,9}$/;
export const TENANT = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const NOTE_MAX = 200;
const CMS_APP = /^cdwr-cms-[a-z0-9][a-z0-9-]{0,59}$/;
const SHA = /^[0-9a-f]{7,40}$/;
/** A Sentry short id, as run.sh's triage_gate reads one */
const SHORT_ID = /^[A-Z][A-Z0-9-]{0,63}$/;
const ITEM_MAX = 500;

/** The kinds a chat proposal may carry; chat.jq takes the same ones */
export const PROPOSAL_KINDS = [
  'merge',
  'copilot',
  'restart',
  'rollback',
  'gate',
  'drop',
  'triage'
] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

export type ProposalArgs =
  | { ticket: string; pr: number }
  | { tenant: string; app: string; sha: string | null }
  | { tenant: string; action: 'open' | 'close' }
  | { ticket: string; item: string; note: string | null }
  | { shortId: string };

export type ProposalCheck =
  | { ok: true; kind: ProposalKind; args: ProposalArgs }
  | { ok: false; reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isProposalKind = (value: unknown): value is ProposalKind =>
  typeof value === 'string' &&
  (PROPOSAL_KINDS as readonly string[]).includes(value);

/** The args as the command stores them, or why they are refused */
export const parseProposalArgs = (
  kind: ProposalKind,
  args: unknown
): { args: ProposalArgs } | string => {
  if (kind === 'copilot' || kind === 'merge') {
    const message = `${kind} takes a ticket and a PR number`;
    if (!isRecord(args) || Object.keys(args).length !== 2) return message;
    const { ticket, pr } = args;
    if (
      typeof ticket !== 'string' ||
      !TICKET.test(ticket) ||
      typeof pr !== 'number' ||
      !Number.isInteger(pr) ||
      pr < 1 ||
      pr > 999999
    )
      return message;
    return { args: { ticket, pr } };
  }
  if (kind === 'restart') {
    const message = 'restart takes a tenant, a cms app and a sha or null';
    if (!isRecord(args)) return message;
    const { tenant, app, sha = null } = args;
    if (
      Object.keys(args).some((k) => !['tenant', 'app', 'sha'].includes(k)) ||
      typeof tenant !== 'string' ||
      !TENANT.test(tenant) ||
      typeof app !== 'string' ||
      !CMS_APP.test(app) ||
      (sha !== null && (typeof sha !== 'string' || !SHA.test(sha)))
    )
      return message;
    return { args: { tenant, app, sha } };
  }
  if (kind === 'rollback') {
    const message =
      "rollback takes a tenant, the tenant's cms or headless app and a sha or null";
    if (!isRecord(args)) return message;
    const { tenant, app, sha = null } = args;
    if (
      Object.keys(args).some((k) => !['tenant', 'app', 'sha'].includes(k)) ||
      typeof tenant !== 'string' ||
      !TENANT.test(tenant) ||
      (app !== `cdwr-cms-${tenant}` && app !== `cdwr-headless-${tenant}`) ||
      (sha !== null && (typeof sha !== 'string' || !SHA.test(sha)))
    )
      return message;
    return { args: { tenant, app: app as string, sha } };
  }
  if (kind === 'gate') {
    const message = 'gate takes a tenant and open or close';
    if (!isRecord(args) || Object.keys(args).length !== 2) return message;
    const { tenant, action } = args;
    if (
      typeof tenant !== 'string' ||
      !TENANT.test(tenant) ||
      (action !== 'open' && action !== 'close')
    )
      return message;
    return { args: { tenant, action } };
  }
  if (kind === 'drop') {
    const message = `drop takes a ticket, an item's text and a note of at most ${NOTE_MAX} characters`;
    if (!isRecord(args)) return message;
    const { ticket, item, note } = args;
    if (
      Object.keys(args).some((k) => !['ticket', 'item', 'note'].includes(k)) ||
      typeof ticket !== 'string' ||
      !TICKET.test(ticket) ||
      typeof item !== 'string' ||
      (note !== undefined && note !== null && typeof note !== 'string')
    )
      return message;
    const itemText = item.trim();
    if (
      itemText === '' ||
      itemText.length > ITEM_MAX ||
      /[\r\n]/.test(itemText)
    )
      return message;
    const text = typeof note === 'string' ? note.trim() : '';
    if (text.length > NOTE_MAX) return message;
    return {
      args: { ticket, item: itemText, note: text === '' ? null : text }
    };
  }
  const message = 'triage takes only a Sentry short id';
  if (!isRecord(args) || Object.keys(args).length !== 1) return message;
  const { shortId } = args;
  if (typeof shortId !== 'string' || !SHORT_ID.test(shortId)) return message;
  return { args: { shortId } };
};

/**
 * The args of a desk `done`: a ticket, an item's text and the block the line is in (`handoff` or
 * `before`), so the same text in both ticks the line the button was in. Not a kind a chat may
 * propose, so it has no place in PROPOSAL_KINDS.
 */
export const parseDoneArgs = (
  args: unknown
):
  | { args: { ticket: string; item: string; section: 'handoff' | 'before' } }
  | string => {
  const message = "done takes a ticket, an item's text and its section";
  if (!isRecord(args) || Object.keys(args).length !== 3) return message;
  const { ticket, item, section } = args;
  if (
    typeof ticket !== 'string' ||
    !TICKET.test(ticket) ||
    typeof item !== 'string' ||
    (section !== 'handoff' && section !== 'before')
  )
    return message;
  const itemText = item.trim();
  if (itemText === '' || itemText.length > ITEM_MAX || /[\r\n]/.test(itemText))
    return message;
  return { args: { ticket, item: itemText, section } };
};

/** What a proposal card checks before it can be pressed: the same rules the function applies */
export const checkProposal = (kind: string, args: unknown): ProposalCheck => {
  if (!isProposalKind(kind)) return { ok: false, reason: 'Bad kind' };
  const parsed = parseProposalArgs(kind, args);
  return typeof parsed === 'string'
    ? { ok: false, reason: parsed }
    : { ok: true, kind, args: parsed.args };
};
