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
  type MailSender,
  type MailSenderReport,
  SENDER_KINDS,
  brevoSteps,
  describeSender,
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

interface PlanData {
  environment: Environment;
  databaseUrl: string;
  tenant: string;
  sender: MailSender;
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
    domain: input.optional(
      input.string({
        prompt: 'Sender domain? Empty takes the address domain',
        short: 'D',
        description:
          "The domain Brevo authenticates; defaults to the address's",
        default: (resolved) =>
          typeof resolved['address'] === 'string'
            ? resolved['address'].slice(
                resolved['address'].lastIndexOf('@') + 1
              )
            : undefined
      }),
      isOwn,
      'only an own sender has a domain'
    )
  },

  async plan(
    ctx,
    { environment, previewApp, tenant, sender, address, name, domain }
  ) {
    const wanted = senderFromInput({ sender, address, name, domain });
    if (typeof wanted === 'string') {
      throw new CliError(wanted);
    }

    const databaseUrl = await resolveDatabaseUrl(environment, previewApp);

    const report = await ctx.ui.task(
      `Reading the mail sender of '${tenant}'`,
      () =>
        withDatabase(databaseUrl, (url) =>
          mailSenderInPayload(ctx.root, environment, url, tenant, wanted, true)
        ),
      (r) => `Now: ${describeSender(r.current)}`
    );

    return {
      steps: [
        `Set the mail sender of '${report.tenant.slug}' to ${describeSender(wanted)}`
      ],
      // The write takes effect on the next mail, and the relay refuses an
      // unauthenticated domain, so Brevo comes first
      notes: [
        `Now: ${describeSender(report.current)}`,
        ...(wanted.kind === 'own'
          ? [
              'Do this in Brevo before applying, or the relay refuses the workspace mail:',
              ...brevoSteps(wanted).map((step) => `  ${step}`)
            ]
          : [])
      ],
      target: { environment, name: tenant },
      nothing:
        report.outcome === 'unchanged'
          ? `'${tenant}' already sends from ${describeSender(wanted)}`
          : undefined,
      data: { environment, databaseUrl, tenant, sender: wanted }
    };
  },

  async apply(ctx, { environment, databaseUrl, tenant, sender }) {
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
      next: brevoSteps(report.wanted),
      json: report
    };
  }
});
