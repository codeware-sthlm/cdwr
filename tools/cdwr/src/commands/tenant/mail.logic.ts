export const SENDER_KINDS = ['default', 'own'] as const;

export type SenderKind = (typeof SENDER_KINDS)[number];

export interface MailSender {
  kind: SenderKind;
  name?: string | null;
  address?: string | null;
  domain?: string | null;
}

/** What `set-tenant-mail-sender.ts` reports. Nothing in it is secret */
export interface MailSenderReport {
  tenant: { slug: string; name: string };
  current: MailSender;
  wanted: MailSender;
  outcome: 'set' | 'unchanged' | 'dry-run';
}

// No brackets, quotes or separators: the address goes into a `From` header as is
const emailPattern = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+$/;
const domainPattern =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Whether a lowercased string is a domain name the Tenants field accepts */
export const isDomain = (domain: string): boolean => domainPattern.test(domain);

/**
 * The sender to write, from the command's flags, or the reason it is refused.
 *
 * The same rules the Tenants field validates, checked here so the plan never
 * offers a write the cms would refuse. The domain defaults to the address's,
 * and both are lowercased as the field stores them. A subdomain is refused:
 * Brevo authenticates each domain on its own.
 */
export function senderFromInput(input: {
  sender: SenderKind;
  name?: string;
  address?: string;
  domain?: string;
}): MailSender | string {
  if (input.sender === 'default') {
    return { kind: 'default' };
  }

  // Control characters become spaces, as the field stores them: a line break
  // would end the `From` header
  // eslint-disable-next-line no-control-regex
  const name = input.name?.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  const address = input.address?.trim().toLowerCase();

  if (!name) {
    return 'An own sender needs a name (--name)';
  }
  if (!address) {
    return 'An own sender needs an address (--address)';
  }
  if (!emailPattern.test(address)) {
    return `'${address}' is not an email address`;
  }

  const addressDomain = address.slice(address.lastIndexOf('@') + 1);
  const domain = input.domain?.trim().toLowerCase() || addressDomain;

  if (!isDomain(domain)) {
    return `'${domain}' is not a domain name`;
  }
  if (addressDomain !== domain) {
    return `${address} is not on ${domain}. Brevo authenticates each domain on its own, so the address must be on the domain itself, not a subdomain`;
  }

  return { kind: 'own', name, address, domain };
}

/** One line for a sender, as a recipient would read it */
export const describeSender = (sender: MailSender): string =>
  sender.kind === 'own' && sender.address
    ? `${sender.name ?? ''} <${sender.address}> (own domain ${sender.domain ?? '?'})`
    : "the app's default sender";

export function parseMailReport(stdout: string): MailSenderReport {
  const line = stdout.match(/^TENANT_MAIL_SENDER=(.+)$/m)?.[1];

  if (!line) {
    throw new Error('The mail sender script reported no result');
  }

  const report = JSON.parse(line) as MailSenderReport;

  if (!report?.tenant?.slug || !report.current || !report.wanted) {
    throw new Error('The mail sender script reported something unreadable');
  }

  return report;
}

/**
 * What is left to do by hand once a workspace sends from its own domain.
 *
 * Brevo has no say in the write: the cms only names the sender. Until the
 * domain is authenticated and the sender added in Brevo, the relay refuses
 * the workspace's mail, so these come before anyone submits a form.
 *
 * With `dns` false the DNS lines are left out: a mailbox's record set holds
 * Brevo's too, so DMARC is printed once.
 */
export function brevoSteps(sender: MailSender, dns = true): string[] {
  if (sender.kind !== 'own' || !sender.domain) {
    return [];
  }

  const { address, domain } = sender;

  return [
    `In Brevo, Senders, Domains & Dedicated IPs → Domains: add ${domain} and authenticate it`,
    ...(dns
      ? [
          `Add the DNS records Brevo shows for ${domain} at its DNS host:`,
          `  TXT  ${domain}  brevo-code:<the code Brevo shows>`,
          `  TXT  brevo._domainkey.${domain}  <the DKIM key Brevo shows>`,
          `  TXT  _dmarc.${domain}  v=DMARC1; p=none; rua=mailto:<a mailbox you read>`
        ]
      : [`Add the DNS records for ${domain} below, Brevo's included`]),
    `In Brevo, Senders: add ${address} and verify it`,
    'No redeploy is needed: the cms reads the sender on every mail'
  ];
}
