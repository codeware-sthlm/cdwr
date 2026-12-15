import { defineCommand } from '../../cli/command';
import { CliError } from '../../cli/errors';
import { input } from '../../cli/inputs';
import {
  resolveDatabaseUrl,
  runCmsScript,
  withDatabase
} from '../../services/database';
import {
  ENVIRONMENTS,
  environmentInput,
  previewAppInput
} from '../../services/environment';
import type { Environment } from '../../services/infisical';

import {
  MAILBOX_PROVIDERS,
  type MailboxDns,
  dnsLines,
  mailboxDns
} from './mail-dns.logic';
import {
  type MailSender,
  type MailSenderReport,
  SENDER_KINDS,
  brevoSteps,
  describeSender,
  isDomain,
  parseMailReport,
  senderFromInput
} from './mail.logic';

/** Runs the read or the write in the cms app, where Payload lives */
async function mailSenderInPayload(
  root: string,
  environment: Environment,
  databaseUrl: string,
  tenantSlug: string,
  sender: MailSender,
  dryRun: boolean
): Promise<MailSenderReport> {
  const { stdout } = await runCmsScript(
    root,
    'set-tenant-mail-sender.ts',
    environment,
    {
      MAIL_DATABASE_URL: databaseUrl,
      MAIL_TENANT_SLUG: tenantSlug,
      MAIL_SENDER_KIND: sender.kind,
      MAIL_SENDER_NAME: sender.name ?? '',
      MAIL_SENDER_ADDRESS: sender.address ?? '',
      MAIL_SENDER_DOMAIN: sender.domain ?? '',
      MAIL_DRY_RUN: String(dryRun)
    },
    { reports: 'TENANT_MAIL_SENDER' }
  );

  return parseMailReport(stdout);
}

const isOwn = (resolved: Record<string, unknown>) =>
  resolved['sender'] === 'own';

/** A domain is needed for an own sender, or for a mailbox's records */
const needsDomain = (resolved: Record<string, unknown>) =>
  isOwn(resolved) ||
  (resolved['mailbox'] !== undefined && resolved['mailbox'] !== 'none');

/**
 * The record set to print, or the reason it can't be. One zone gets one set,
 * so an own sender's domain is the mailbox's too.
 */
function mailboxDnsFor(
  wanted: MailSender,
  mailbox: (typeof MAILBOX_PROVIDERS)[number] | undefined,
  domain: string | undefined
): MailboxDns | undefined {
  if (!mailbox) {
    return undefined;
  }
  if (wanted.kind === 'own' && wanted.domain) {
    return mailboxDns(wanted.domain, mailbox, true);
  }
  if (mailbox === 'none') {
    return undefined;
  }

  const zone = domain?.trim().toLowerCase();
  if (!zone) {
    throw new CliError(`A mailbox needs the domain it receives on (--domain)`);
  }
  if (!isDomain(zone)) {
    throw new CliError(`'${zone}' is not a domain name`);
  }

  return mailboxDns(zone, mailbox, false);
}

interface PlanData {
  environment: Environment;
  databaseUrl: string;
  tenant: string;
  sender: MailSender;
  /** Printed only: nothing writes a DNS record */
  dns?: MailboxDns;
  /** The sender is already the one wanted; only the records are printed */
  unchanged?: boolean;
}

/**
 * Sets the sender a workspace's own mail goes out from: its form mail and its
 * tour signup mail, whichever app serves its site. The sender lives on the
 * workspace in Payload, so it applies to the next mail without a redeploy.
 *
 * The write only names the sender. Brevo has to accept it, so an own domain
 * ends with the manual steps: authenticate the domain, add its DNS records and
 * add the sender.
 */
export default defineCommand<
  {
    environment: ReturnType<typeof environmentInput<typeof ENVIRONMENTS>>;
    previewApp: ReturnType<typeof previewAppInput>;
    tenant: ReturnType<typeof input.string>;
    sender: ReturnType<typeof input.enum<typeof SENDER_KINDS>>;
    address: ReturnType<typeof input.optional<string>>;
    name: ReturnType<typeof input.optional<string>>;
    mailbox: ReturnType<
      typeof input.optional<(typeof MAILBOX_PROVIDERS)[number]>
    >;
    domain: ReturnType<typeof input.optional<string>>;
  },
  PlanData
>({
  summary: "Set the sender a tenant's mail goes out from",
  description:
    "default sends from the app's own sender; own sends from the workspace's domain, which Brevo must authenticate first. The steps for Brevo and DNS are printed after the write. No redeploy is needed.",
  danger: 'mutate',
  needs: ['fly', 'infisical'],
  inputs: {
    environment: environmentInput(ENVIRONMENTS),
    previewApp: previewAppInput(),
    tenant: input.string({
      prompt: 'Which tenant slug?',
      short: 't',
      description: 'The workspace whose mail sender to set'
    }),
    sender: input.enum(SENDER_KINDS, {
      prompt: 'Which sender?',
      short: 's',
      description:
        "default (the app's own sender) or own (the workspace's domain)",
      hints: {
        default: 'the sender the app is configured with (SMTP_FROM_*)',
        own: "the workspace's own domain"
      }
    }),
    address: input.optional(
      input.string({
        prompt: 'Sender address?',
        short: 'a',
        description: 'The address mail goes out from, on the domain',
        placeholder: 'noreply@example.com'
      }),
      isOwn,
      'only an own sender has an address'
    ),
    name: input.optional(
      input.string({
        prompt: 'Sender name?',
        short: 'n',
        description: 'The name recipients see, usually the business'
      }),
      isOwn,
      'only an own sender has a name'
    ),
    mailbox: input.optional(
      input.enum(MAILBOX_PROVIDERS, {
        prompt: 'Which mailbox provider?',
        short: 'm',
        description:
          "The provider the domain's mailboxes are at; prints the domain's DNS records, writes nothing",
        flagOnly: true
      }),
      () => true
    ),
    domain: input.optional(
      input.string({
        prompt: 'Which domain? An own sender defaults to its address domain',
        short: 'D',
        description:
          "The domain Brevo authenticates, or the mailbox receives on; defaults to the address's",
        default: (resolved) =>
          typeof resolved['address'] === 'string'
            ? resolved['address'].slice(
                resolved['address'].lastIndexOf('@') + 1
              )
            : undefined
      }),
      needsDomain,
      'only an own sender or a mailbox has a domain'
    )
  },

  async plan(
    ctx,
    { environment, previewApp, tenant, sender, address, name, mailbox, domain }
  ) {
    const wanted = senderFromInput({ sender, address, name, domain });
    if (typeof wanted === 'string') {
      throw new CliError(wanted);
    }
    const dns = mailboxDnsFor(wanted, mailbox, domain);
    const records = dns ? dnsLines(dns) : [];

    const databaseUrl = await resolveDatabaseUrl(environment, previewApp);

    const report = await ctx.ui.task(
      `Reading the mail sender of '${tenant}'`,
      () =>
        withDatabase(databaseUrl, (url) =>
          mailSenderInPayload(ctx.root, environment, url, tenant, wanted, true)
        ),
      (r) => `Now: ${describeSender(r.current)}`
    );

    const unchanged = report.outcome === 'unchanged';

    return {
      steps: [
        unchanged
          ? `Keep the mail sender of '${report.tenant.slug}', ${describeSender(wanted)} (unchanged)`
          : `Set the mail sender of '${report.tenant.slug}' to ${describeSender(wanted)}`
      ],
      // The write takes effect on the next mail, and the relay refuses an
      // unauthenticated domain, so Brevo comes first
      notes: [
        `Now: ${describeSender(report.current)}`,
        ...(wanted.kind === 'own'
          ? [
              'Do this in Brevo before applying, or the relay refuses the workspace mail:',
              ...brevoSteps(wanted, !dns).map((step) => `  ${step}`)
            ]
          : []),
        ...records
      ],
      target: { environment, name: tenant },
      // A mailbox's records are printed even when the sender stays: `nothing`
      // would drop the notes
      nothing:
        unchanged && !records.length
          ? `'${tenant}' already sends from ${describeSender(wanted)}`
          : undefined,
      json: {
        sender: wanted,
        mailbox: mailbox ?? null,
        domain: dns?.domain ?? wanted.domain ?? null,
        records: dns?.records ?? [],
        notes: dns?.notes ?? []
      },
      data: { environment, databaseUrl, tenant, sender: wanted, dns, unchanged }
    };
  },

  async apply(
    ctx,
    { environment, databaseUrl, tenant, sender, dns, unchanged }
  ) {
    const records = dns ? dnsLines(dns) : [];

    if (unchanged) {
      return {
        summary: `'${tenant}' already sends from ${describeSender(sender)}`,
        next: [...brevoSteps(sender, !dns), ...records],
        json: { tenant, wanted: sender, outcome: 'unchanged', dns }
      };
    }

    const report = await ctx.ui.task(
      `Setting the mail sender of '${tenant}'`,
      () =>
        withDatabase(databaseUrl, (url) =>
          mailSenderInPayload(ctx.root, environment, url, tenant, sender, false)
        ),
      (r) => r.outcome
    );

    return {
      summary: `'${report.tenant.slug}' sends from ${describeSender(report.wanted)}`,
      next: [...brevoSteps(report.wanted, !dns), ...records],
      json: dns ? { ...report, dns } : report
    };
  }
});
