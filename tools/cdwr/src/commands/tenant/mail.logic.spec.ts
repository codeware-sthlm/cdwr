import { describe, expect, it } from 'vitest';

import {
  type MailSenderReport,
  brevoSteps,
  describeSender,
  parseMailReport,
  senderFromInput
} from './mail.logic';

const own = {
  sender: 'own',
  name: 'Example',
  address: 'noreply@example.com'
} as const;

describe('senderFromInput', () => {
  it('takes the default sender without anything else', () => {
    expect(senderFromInput({ sender: 'default' })).toEqual({
      kind: 'default'
    });
  });

  it('ignores an address given with the default sender', () => {
    expect(
      senderFromInput({ sender: 'default', address: 'a@example.com' })
    ).toEqual({ kind: 'default' });
  });

  it('needs a name for an own sender', () => {
    expect(senderFromInput({ ...own, name: '  ' })).toContain('needs a name');
  });

  it('needs an address for an own sender', () => {
    expect(senderFromInput({ ...own, address: undefined })).toContain(
      'needs an address'
    );
  });

  it('refuses an address that is not one', () => {
    expect(senderFromInput({ ...own, address: 'example.com' })).toContain(
      'is not an email address'
    );
  });

  it('takes the domain from the address', () => {
    expect(senderFromInput(own)).toEqual({
      kind: 'own',
      name: 'Example',
      address: 'noreply@example.com',
      domain: 'example.com'
    });
  });

  it('lowercases the address and the domain', () => {
    expect(
      senderFromInput({
        ...own,
        address: ' NoReply@Example.COM ',
        domain: 'EXAMPLE.com'
      })
    ).toEqual({
      kind: 'own',
      name: 'Example',
      address: 'noreply@example.com',
      domain: 'example.com'
    });
  });

  it('refuses a subdomain of the domain', () => {
    const result = senderFromInput({
      ...own,
      address: 'noreply@mail.example.com',
      domain: 'example.com'
    });

    expect(result).toContain('is not on example.com');
  });

  it('refuses an address on another domain', () => {
    const result = senderFromInput({ ...own, domain: 'other.org' });

    expect(result).toContain('noreply@example.com is not on other.org');
  });

  it('refuses a domain that is not one', () => {
    expect(senderFromInput({ ...own, domain: 'not a domain' })).toContain(
      'is not a domain name'
    );
    expect(
      senderFromInput({ ...own, address: 'noreply@localhost', domain: '' })
    ).toContain('is not a domain name');
  });
});

describe('describeSender', () => {
  it('names the default sender as the app', () => {
    expect(describeSender({ kind: 'default' })).toBe(
      "the app's default sender"
    );
  });

  it('shows an own sender as a recipient reads it, with its domain', () => {
    expect(
      describeSender({
        kind: 'own',
        name: 'Example',
        address: 'noreply@example.com',
        domain: 'example.com'
      })
    ).toBe('Example <noreply@example.com> (own domain example.com)');
  });
});

describe('parseMailReport', () => {
  const report: MailSenderReport = {
    tenant: { slug: 'moon', name: 'Moon' },
    current: { kind: 'default' },
    wanted: { kind: 'default' },
    outcome: 'unchanged'
  };

  it('reads the report off the script output', () => {
    const stdout = `[MAIL] started\nTENANT_MAIL_SENDER=${JSON.stringify(report)}\n`;

    expect(parseMailReport(stdout)).toEqual(report);
  });

  it('says so when the script reported nothing', () => {
    expect(() => parseMailReport('[MAIL] started\n')).toThrow(
      /reported no result/
    );
  });

  it('says so when the report is not the shape expected', () => {
    expect(() => parseMailReport('TENANT_MAIL_SENDER={"tenant":{}}')).toThrow(
      /unreadable/
    );
  });
});

describe('brevoSteps', () => {
  it('has nothing to do by hand for the default sender', () => {
    expect(brevoSteps({ kind: 'default' })).toEqual([]);
  });

  it('leaves the DNS lines to a mailbox record set', () => {
    const steps = brevoSteps(
      {
        kind: 'own',
        name: 'Example',
        address: 'noreply@example.com',
        domain: 'example.com'
      },
      false
    ).join('\n');

    expect(steps).not.toContain('_domainkey');
    expect(steps).not.toContain('DMARC');
    expect(steps).toContain('add noreply@example.com and verify it');
  });

  it('lists the Brevo and DNS steps for an own sender', () => {
    const steps = brevoSteps({
      kind: 'own',
      name: 'Example',
      address: 'noreply@example.com',
      domain: 'example.com'
    }).join('\n');

    expect(steps).toContain('add example.com and authenticate it');
    expect(steps).toContain('brevo._domainkey.example.com');
    expect(steps).toContain('_dmarc.example.com');
    expect(steps).toContain('add noreply@example.com and verify it');
    expect(steps).toContain('No redeploy is needed');
  });
});
