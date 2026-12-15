export const MAILBOX_PROVIDERS = [
  'google',
  'microsoft',
  'zoho',
  'fastmail',
  'improvmx',
  'none'
] as const;

export type MailboxProvider = (typeof MAILBOX_PROVIDERS)[number];

/** A record to add as printed: every value in it is the same for every customer */
export interface DnsRecord {
  type: 'MX' | 'TXT' | 'CNAME';
  host: string;
  value: string;
  priority?: number;
}

/** The records for one domain, and what has to be read from an admin first */
export interface MailboxDns {
  domain: string;
  mailbox: MailboxProvider;
  /** Whether Brevo sends from the domain too, through an own sender */
  brevo: boolean;
  records: DnsRecord[];
  notes: string[];
}

interface Provider {
  label: string;
  spf: string;
  records: (domain: string) => DnsRecord[];
  /** Per-customer values: where in the provider's admin to find them */
  notes: (domain: string) => string[];
}

const mx = (domain: string, value: string, priority: number): DnsRecord => ({
  type: 'MX',
  host: domain,
  value,
  priority
});

/**
 * Fixed values from each provider's setup docs. A value that differs per
 * customer (a verification code, a DKIM key, Microsoft's MX host) is never a
 * record: a placeholder would read like something to paste.
 */
const PROVIDERS: Record<Exclude<MailboxProvider, 'none'>, Provider> = {
  google: {
    label: 'Google Workspace',
    spf: 'include:_spf.google.com',
    records: (domain) => [mx(domain, 'smtp.google.com', 1)],
    notes: (domain) => [
      `Verification: the TXT record with google-site-verification=… that Google Admin shows when you add ${domain}`,
      `DKIM: in Google Admin, Apps → Google Workspace → Gmail → Authenticate email, generate a key for ${domain} and add the TXT record on google._domainkey.${domain} it shows, then start authentication`
    ]
  },
  microsoft: {
    label: 'Microsoft 365',
    spf: 'include:spf.protection.outlook.com',
    records: (domain) => [
      {
        type: 'CNAME',
        host: `autodiscover.${domain}`,
        value: 'autodiscover.outlook.com'
      }
    ],
    notes: (domain) => [
      `Verification and MX: in the Microsoft 365 admin center, Settings → Domains → ${domain}, add the TXT record MS=… and the MX record (<…>.mail.protection.outlook.com, priority 0) it shows`,
      `DKIM: in the Microsoft Defender portal, Email & collaboration → Policies → Email authentication settings → DKIM, add the CNAME records on selector1._domainkey.${domain} and selector2._domainkey.${domain} it shows, then enable signing`
    ]
  },
  zoho: {
    label: 'Zoho Mail (EU)',
    spf: 'include:zohomail.eu',
    records: (domain) => [
      mx(domain, 'mx.zoho.eu', 10),
      mx(domain, 'mx2.zoho.eu', 20),
      mx(domain, 'mx3.zoho.eu', 50)
    ],
    notes: (domain) => [
      `Verification: the TXT record with zoho-verification=… that the Zoho Mail Admin Console shows under Domains → ${domain}`,
      `DKIM: in the Zoho Mail Admin Console, Domains → ${domain} → Email configuration → DKIM, add a selector and the TXT record on <selector>._domainkey.${domain} it shows, then verify`
    ]
  },
  fastmail: {
    label: 'Fastmail',
    spf: 'include:spf.messagingengine.com',
    records: (domain) => [
      mx(domain, 'in1-smtp.messagingengine.com', 10),
      mx(domain, 'in2-smtp.messagingengine.com', 20),
      ...[1, 2, 3].map((n): DnsRecord => ({
        type: 'CNAME',
        host: `fm${n}._domainkey.${domain}`,
        value: `fm${n}.${domain}.dkim.fmhosted.com`
      }))
    ],
    notes: () => [
      'Fastmail verifies the domain from these records: Settings → Domains shows when it has'
    ]
  },
  improvmx: {
    label: 'ImprovMX',
    spf: 'include:spf.improvmx.com',
    records: (domain) => [
      mx(domain, 'mx1.improvmx.com', 10),
      mx(domain, 'mx2.improvmx.com', 20)
    ],
    notes: () => [
      'ImprovMX forwards to an inbox the customer already has. To reply from the address, set up SMTP sending in the ImprovMX dashboard'
    ]
  }
};

const BREVO_SPF = 'include:spf.brevo.com';

/**
 * The full set of mail records for one domain: the mailbox provider's, and
 * Brevo's when an own sender sends from it.
 *
 * A domain has one SPF record and one DMARC record, so both senders share
 * them. DKIM selectors don't clash: Brevo signs as `brevo`, each provider with
 * its own.
 */
export function mailboxDns(
  domain: string,
  mailbox: MailboxProvider,
  brevo: boolean
): MailboxDns {
  const provider = mailbox === 'none' ? undefined : PROVIDERS[mailbox];
  const includes = [
    ...(provider ? [provider.spf] : []),
    ...(brevo ? [BREVO_SPF] : [])
  ];

  if (includes.length === 0) {
    return { domain, mailbox, brevo, records: [], notes: [] };
  }

  const senders = [
    ...(brevo ? ['Brevo'] : []),
    ...(provider ? [provider.label] : [])
  ].join(' and ');

  return {
    domain,
    mailbox,
    brevo,
    records: [
      ...(provider?.records(domain) ?? []),
      { type: 'TXT', host: domain, value: `v=spf1 ${includes.join(' ')} ~all` },
      { type: 'TXT', host: `_dmarc.${domain}`, value: 'v=DMARC1; p=none' }
    ],
    notes: [
      `SPF: a domain has one SPF record. When ${domain} already has one, merge these includes into it and keep the mechanisms already there, for senders this command can't see`,
      `DMARC: one record on _dmarc.${domain}. When it already has one with p=quarantine or p=reject, keep that one. Add rua=mailto: and a mailbox you read to get reports, and move to p=quarantine once a few weeks of them show only ${senders} sending`,
      ...(provider?.notes(domain) ?? []),
      ...(brevo
        ? [
            `Brevo: the TXT record with brevo-code:… on ${domain} and the DKIM records on Brevo's _domainkey selectors, as Brevo shows them under Domains`
          ]
        : [])
    ]
  };
}

/** One record as a DNS host's form takes it: type, host, then the value */
export const formatRecord = (record: DnsRecord): string =>
  [
    record.type.padEnd(5),
    record.host,
    record.priority === undefined
      ? record.value
      : `${record.priority} ${record.value}`
  ].join('  ');

/** The record set as plan lines; empty when there is nothing to add */
export function dnsLines(dns: MailboxDns): string[] {
  if (dns.records.length === 0) {
    return [];
  }

  return [
    `Add these DNS records for ${dns.domain}:`,
    ...dns.records.map((record) => `  ${formatRecord(record)}`),
    'Notes, and the records only an admin shows:',
    ...dns.notes.map((note) => `  ${note}`)
  ];
}
