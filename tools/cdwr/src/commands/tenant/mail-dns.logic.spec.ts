import {
  type DnsRecord,
  MAILBOX_PROVIDERS,
  type MailboxProvider,
  dnsLines,
  formatRecord,
  mailboxDns
} from './mail-dns.logic';

const domain = 'moon.example';

const fixed: Record<Exclude<MailboxProvider, 'none'>, DnsRecord[]> = {
  google: [{ type: 'MX', host: domain, value: 'smtp.google.com', priority: 1 }],
  microsoft: [
    {
      type: 'CNAME',
      host: `autodiscover.${domain}`,
      value: 'autodiscover.outlook.com'
    }
  ],
  zoho: [
    { type: 'MX', host: domain, value: 'mx.zoho.eu', priority: 10 },
    { type: 'MX', host: domain, value: 'mx2.zoho.eu', priority: 20 },
    { type: 'MX', host: domain, value: 'mx3.zoho.eu', priority: 50 }
  ],
  fastmail: [
    {
      type: 'MX',
      host: domain,
      value: 'in1-smtp.messagingengine.com',
      priority: 10
    },
    {
      type: 'MX',
      host: domain,
      value: 'in2-smtp.messagingengine.com',
      priority: 20
    },
    {
      type: 'CNAME',
      host: `fm1._domainkey.${domain}`,
      value: `fm1.${domain}.dkim.fmhosted.com`
    },
    {
      type: 'CNAME',
      host: `fm2._domainkey.${domain}`,
      value: `fm2.${domain}.dkim.fmhosted.com`
    },
    {
      type: 'CNAME',
      host: `fm3._domainkey.${domain}`,
      value: `fm3.${domain}.dkim.fmhosted.com`
    }
  ],
  improvmx: [
    { type: 'MX', host: domain, value: 'mx1.improvmx.com', priority: 10 },
    { type: 'MX', host: domain, value: 'mx2.improvmx.com', priority: 20 }
  ]
};

const spf: Record<Exclude<MailboxProvider, 'none'>, string> = {
  google: 'include:_spf.google.com',
  microsoft: 'include:spf.protection.outlook.com',
  zoho: 'include:zohomail.eu',
  fastmail: 'include:spf.messagingengine.com',
  improvmx: 'include:spf.improvmx.com'
};

const dmarc: DnsRecord = {
  type: 'TXT',
  host: `_dmarc.${domain}`,
  value: 'v=DMARC1; p=none'
};

const txt = (value: string): DnsRecord => ({
  type: 'TXT',
  host: domain,
  value
});

describe('mailboxDns', () => {
  const rows = MAILBOX_PROVIDERS.flatMap((mailbox) =>
    [false, true].map((brevo) => ({ mailbox, brevo }))
  );

  it.each(rows)('$mailbox, Brevo $brevo', ({ mailbox, brevo }) => {
    const dns = mailboxDns(domain, mailbox, brevo);

    if (mailbox === 'none') {
      expect(dns.records).toEqual(
        brevo ? [txt('v=spf1 include:spf.brevo.com ~all'), dmarc] : []
      );
      return;
    }

    const includes = [
      spf[mailbox],
      ...(brevo ? ['include:spf.brevo.com'] : [])
    ];
    expect(dns.records).toEqual([
      ...fixed[mailbox],
      txt(`v=spf1 ${includes.join(' ')} ~all`),
      dmarc
    ]);
  });

  it.each(rows)(
    'prints one SPF and one DMARC record: $mailbox, Brevo $brevo',
    ({ mailbox, brevo }) => {
      const { records } = mailboxDns(domain, mailbox, brevo);
      const empty = mailbox === 'none' && !brevo;

      expect(records.filter((r) => r.value.startsWith('v=spf1'))).toHaveLength(
        empty ? 0 : 1
      );
      expect(
        records.filter((r) => r.value.startsWith('v=DMARC1'))
      ).toHaveLength(empty ? 0 : 1);
    }
  );

  it.each(rows)(
    'never prints a placeholder as a record: $mailbox, Brevo $brevo',
    ({ mailbox, brevo }) => {
      for (const record of mailboxDns(domain, mailbox, brevo).records) {
        expect(`${record.host} ${record.value}`).not.toMatch(/[<>…]/);
      }
    }
  );

  it('points at the admin for the per-customer values', () => {
    expect(mailboxDns(domain, 'microsoft', false).notes.join('\n')).toMatch(
      /mail\.protection\.outlook\.com.*\n.*selector1\._domainkey\.moon\.example/
    );
    expect(mailboxDns(domain, 'google', true).notes.join('\n')).toContain(
      `brevo-code:… on ${domain}`
    );
    expect(mailboxDns(domain, 'google', false).notes.join('\n')).not.toContain(
      'Brevo'
    );
  });

  it('names who sends in the DMARC note', () => {
    expect(mailboxDns(domain, 'zoho', true).notes[1]).toContain(
      'only Brevo and Zoho Mail (EU) sending'
    );
  });
});

describe('dnsLines', () => {
  it('prints the records, then the notes', () => {
    const lines = dnsLines(mailboxDns(domain, 'improvmx', true));

    expect(lines[0]).toBe(`Add these DNS records for ${domain}:`);
    expect(lines).toContain(`  MX     ${domain}  10 mx1.improvmx.com`);
    expect(lines).toContain(
      `  TXT    ${domain}  v=spf1 include:spf.improvmx.com include:spf.brevo.com ~all`
    );
    expect(lines.at(-1)).toContain('brevo-code');
  });

  it('prints nothing without a record', () => {
    expect(dnsLines(mailboxDns(domain, 'none', false))).toEqual([]);
  });
});

describe('formatRecord', () => {
  it('puts the priority before an MX value', () => {
    expect(
      formatRecord({
        type: 'MX',
        host: domain,
        value: 'a.example',
        priority: 5
      })
    ).toBe(`MX     ${domain}  5 a.example`);
  });
});
