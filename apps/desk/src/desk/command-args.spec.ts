import { checkProposal } from './command-args';

describe('checkProposal', () => {
  it.each([
    ['merge', { ticket: 'COD-12', pr: 345 }],
    ['copilot', { ticket: 'COD-12', pr: 999999 }],
    ['restart', { tenant: 'acme', app: 'cdwr-cms-acme', sha: null }],
    ['rollback', { tenant: 'acme', app: 'cdwr-headless-acme', sha: 'abc1234' }],
    ['gate', { tenant: 'acme', action: 'close' }],
    ['triage', { shortId: 'CMS-2Z' }]
  ])('takes a valid %s unchanged', (kind, args) => {
    expect(checkProposal(kind, args)).toEqual({ ok: true, kind, args });
  });

  it('reads a missing sha as null', () => {
    expect(
      checkProposal('restart', { tenant: 'acme', app: 'cdwr-cms-acme' })
    ).toEqual({
      ok: true,
      kind: 'restart',
      args: { tenant: 'acme', app: 'cdwr-cms-acme', sha: null }
    });
  });

  it('trims a drop and reads a blank note as null', () => {
    expect(
      checkProposal('drop', {
        ticket: 'COD-1',
        item: '  Rotate the key ',
        note: ' '
      })
    ).toEqual({
      ok: true,
      kind: 'drop',
      args: { ticket: 'COD-1', item: 'Rotate the key', note: null }
    });
  });

  it.each([
    ['an unknown kind', 'nuke', {}],
    ['a kind the chat may not propose', 'abandon', { session: 'abc' }],
    ['args that are not an object', 'triage', 'CMS-2Z'],
    ['merge with pr 0', 'merge', { ticket: 'COD-1', pr: 0 }],
    ['merge with a pr over 999999', 'merge', { ticket: 'COD-1', pr: 1000000 }],
    ['merge with a fractional pr', 'merge', { ticket: 'COD-1', pr: 1.5 }],
    [
      'merge with a ticket over 9 digits',
      'merge',
      { ticket: 'COD-1234567890', pr: 1 }
    ],
    [
      'merge with an extra arg',
      'merge',
      { ticket: 'COD-1', pr: 2, force: true }
    ],
    [
      'restart of a non-cms app',
      'restart',
      { tenant: 'acme', app: 'cdwr-headless-acme' }
    ],
    ['restart of a bare slug', 'restart', { tenant: 'acme', app: 'cms' }],
    [
      'rollback of another tenant app',
      'rollback',
      { tenant: 'acme', app: 'cdwr-cms-other' }
    ],
    [
      'rollback with a bad sha',
      'rollback',
      { tenant: 'acme', app: 'cdwr-cms-acme', sha: 'xyz' }
    ],
    [
      'gate with an unknown action',
      'gate',
      { tenant: 'acme', action: 'toggle' }
    ],
    [
      'drop with a newline in the item',
      'drop',
      { ticket: 'COD-1', item: 'a\nb' }
    ],
    [
      'drop with an item over 500',
      'drop',
      { ticket: 'COD-1', item: 'x'.repeat(501) }
    ],
    [
      'drop with a note over 200',
      'drop',
      { ticket: 'COD-1', item: 'a', note: 'x'.repeat(201) }
    ],
    ['triage with a lowercase id', 'triage', { shortId: 'cms-2z' }]
  ])('refuses %s', (_name, kind, args) => {
    const result = checkProposal(kind, args);
    expect(result.ok).toBe(false);
    expect(result).toHaveProperty('reason');
  });
});
