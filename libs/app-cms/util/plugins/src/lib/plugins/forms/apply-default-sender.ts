import {
  listRecipients,
  resolveTenantSender
} from '@codeware/app-cms/util/email';
import { getId } from '@codeware/app-cms/util/misc';
import type { BeforeEmail } from '@payloadcms/plugin-form-builder/types';

/**
 * Fill in the sender the form itself leaves empty.
 *
 * A form's own "Email From" always wins. Otherwise the sender is the form's
 * workspace's own sender, when it is on its own domain, and else the
 * configured default of the deployment.
 *
 * `emailFrom` is optional, and the plugin still puts the key on the message as
 * `undefined`. The nodemailer adapter merges as `{ from: default, ...message }`,
 * so that `undefined` wins over `defaultFromAddress` and the mail goes out with
 * no sender at all — which a real relay rejects.
 *
 * The sender also has to be an address the deployment has authenticated with
 * its mail provider, so the configured default is the right fallback.
 *
 * A reply goes to the visitor, so the workspace answers straight from its
 * inbox: when the form sets no Reply-To and the submission's `email` field
 * holds an address, that address is the Reply-To. A mail to the visitor
 * themself (a confirmation) keeps the sender, and so does a form with its own
 * "Email From", since the plugin already gave it a Reply-To.
 */
export const applyDefaultSender: BeforeEmail = async (emails, params) => {
  const { data, req } = params;
  const { payload } = req;
  const { defaultFromAddress, defaultFromName } = payload.email ?? {};

  // The submission's tenant is the form's: `verifyFormTenant` refused any other.
  // The resolver never throws, so a failed read still sends from the default
  const tenantSender = emails.some((email) => !email.from)
    ? await resolveTenantSender(payload, getId(data?.['tenant']), req)
    : undefined;

  const visitor = visitorAddress(data);
  const toVisitor = (email: (typeof emails)[number]) =>
    listRecipients(email.to).some(
      (to) => bareAddress(to.toLowerCase()) === visitor
    );
  const replyTo = (email: (typeof emails)[number], sender: string) =>
    email.replyTo || (visitor && !toVisitor(email) ? visitor : sender);

  return emails.map((email) => {
    if (email.from) {
      return email;
    }

    if (tenantSender) {
      return {
        ...email,
        from: tenantSender,
        replyTo: replyTo(email, tenantSender)
      };
    }

    if (!defaultFromAddress) {
      payload.logger.error(
        'No sender configured for form email — set the form\'s "Email From" or a default from address'
      );
      return email;
    }

    const from = defaultFromName
      ? `${defaultFromName} <${defaultFromAddress}>`
      : defaultFromAddress;

    // Without a visitor, `replyTo` mirrors the plugin, which defaults it to the sender
    return { ...email, from, replyTo: replyTo(email, from) };
  });
};

// No brackets, quotes or separators: the address goes into a header as is
const emailPattern = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+$/;

/** `Name <a@b>` → `a@b`; a bare address unchanged */
const bareAddress = (to: string): string =>
  (to.match(/<([^<>]*)>\s*$/)?.[1] ?? to).trim();

/** The visitor's address from the submission's `email` field, when it is one */
function visitorAddress(data: unknown): string | undefined {
  const fields = (data as { submissionData?: unknown } | undefined)
    ?.submissionData;
  if (!Array.isArray(fields)) {
    return undefined;
  }

  const value = (
    fields as Array<{ field?: unknown; value?: unknown } | null>
  ).find((field) => field?.field === 'email')?.value;
  const address =
    typeof value === 'string' ? value.trim().toLowerCase() : undefined;

  return address && emailPattern.test(address) ? address : undefined;
}
