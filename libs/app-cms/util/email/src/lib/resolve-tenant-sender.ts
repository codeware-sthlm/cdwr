import {
  PLATFORM_SENDER_ADDRESS_DEFAULT,
  type PlatformSender
} from '@codeware/shared/util/pure';
import type { Payload, PayloadRequest } from 'payload';

type MailSender = {
  kind?: 'default' | 'own' | null;
  name?: string | null;
  address?: string | null;
};

/**
 * `"Name" <address>`, quoted so a comma or a dot in the name stays the name.
 * Control characters become spaces: a line break would end the header.
 */
export const formatSender = (name: string, address: string) =>
  // eslint-disable-next-line no-control-regex
  `"${name.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/["\\]/g, '\\$&')}" <${address}>`;

/** The platform's sender as a header, each missing part replaced by its default */
export const formatPlatformSender = (
  sender: PlatformSender,
  fallbackName: string
) =>
  formatSender(
    sender.name ?? fallbackName,
    sender.address ?? PLATFORM_SENDER_ADDRESS_DEFAULT
  );

/**
 * The sender a workspace's own mail goes out from, or `undefined` for the
 * app's default sender.
 *
 * Only a workspace on its own domain has one. The value is read on every send,
 * so a change on the workspace applies without a redeploy. The field is admin
 * only, hence `overrideAccess`. Never throws: a failed read falls back to the
 * default sender rather than losing the mail.
 */
export async function resolveTenantSender(
  payload: Payload,
  tenantId: number | string | null | undefined,
  req?: PayloadRequest
): Promise<string | undefined> {
  // `getId` reads a missing relation as 0, which no workspace has
  if (!tenantId) {
    return undefined;
  }

  try {
    const tenant = await payload.findByID({
      collection: 'tenants',
      id: tenantId,
      depth: 0,
      select: { mailSender: true },
      overrideAccess: true,
      disableErrors: true,
      req
    });

    const sender = (tenant as { mailSender?: MailSender } | null)?.mailSender;
    const name = sender?.name?.trim();
    const address = sender?.address?.trim();

    if (sender?.kind !== 'own' || !name || !address) {
      return undefined;
    }

    return formatSender(name, address);
  } catch (error) {
    payload.logger.error(
      `[email] Could not read the sender of workspace ${tenantId}, using the default: ${String(error)}`
    );
    return undefined;
  }
}
