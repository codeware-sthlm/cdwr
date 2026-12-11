import { resolveTenantSender } from '@codeware/app-cms/util/email';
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
 */
export const applyDefaultSender: BeforeEmail = async (emails, params) => {
  const { data, req } = params;
  const { payload } = req;
  const { defaultFromAddress, defaultFromName } = payload.email ?? {};

  let tenantSender: string | undefined;

  if (emails.some((email) => !email.from)) {
    const formId = getId(data?.['form']);

    if (formId) {
      const form = await payload.findByID({
        collection: 'forms',
        id: formId,
        depth: 0,
        overrideAccess: true,
        disableErrors: true,
        req
      });

      tenantSender = form
        ? await resolveTenantSender(payload, getId(form.tenant), req)
        : undefined;
    }
  }

  return emails.map((email) => {
    if (email.from) {
      return email;
    }

    if (tenantSender) {
      return {
        ...email,
        from: tenantSender,
        replyTo: email.replyTo || tenantSender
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

    // `replyTo` mirrors the plugin, which defaults it to the sender
    return { ...email, from, replyTo: email.replyTo || from };
  });
};
