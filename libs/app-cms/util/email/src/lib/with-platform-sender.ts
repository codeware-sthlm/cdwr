import {
  PLATFORM_SENDER_ADDRESS_DEFAULT,
  PLATFORM_SENDER_NONE,
  type PlatformSender
} from '@codeware/shared/util/pure';
import type { EmailAdapter, Payload } from 'payload';

import { formatPlatformSender } from './resolve-tenant-sender';

type PlatformSenderOptions = {
  /** The platform's sender, asked on every send that has no `from` */
  sender: (payload: Payload) => Promise<PlatformSender>;
  /** The sender name when the platform has none */
  fallbackName: string;
};

/**
 * Whether `from` is missing or is a static default address: the wrapped
 * adapter's own default, whichever adapter it is, or the platform's built-in
 * one. Payload's own auth mails set `from` to `"Name" <default address>`.
 *
 * @param from - The message's `from`
 * @param defaultAddress - The wrapped adapter's default address
 */
export const isStaticDefaultSender = (
  from: unknown,
  defaultAddress: string
): boolean => {
  if (from === undefined || from === null || from === '') {
    return true;
  }
  if (typeof from !== 'string') {
    return false;
  }
  const value = from.trim().toLowerCase();
  return [defaultAddress, PLATFORM_SENDER_ADDRESS_DEFAULT].some((address) => {
    const known = address.toLowerCase();
    return value === known || value.includes(`<${known}>`);
  });
};

/**
 * Give every message without a `from` the platform's sender.
 *
 * The sender is applied per send, not when the adapter is built: it lives in
 * Platform Settings and can change after the app booted. The nodemailer
 * adapter's own static default only covers a message that never reaches this
 * wrapper.
 *
 * Payload's auth mails (password reset, verification) set `from` from the
 * adapter's static defaults, so a `from` with the wrapped adapter's own
 * default address, or the platform's built-in one, is recognised and replaced
 * as well.
 *
 * A message with any other `from` passes through untouched. If reading the sender
 * throws, the error is logged and the built-in defaults are used, so the mail
 * is still sent.
 *
 * Wrap this innermost, so the sink wrapper and delivery reporting see the
 * final message.
 */
export const withPlatformSender = (
  adapter: EmailAdapter | Promise<EmailAdapter>,
  { sender, fallbackName }: PlatformSenderOptions
): EmailAdapter | Promise<EmailAdapter> => {
  const wrap: (factory: EmailAdapter) => EmailAdapter = (factory) => (args) => {
    const inner = factory(args);

    const resolveSender = async (): Promise<PlatformSender> => {
      try {
        return await sender(args.payload);
      } catch (err) {
        args.payload.logger.error({
          err,
          msg: '[email] could not read the platform sender; using the defaults'
        });
        return PLATFORM_SENDER_NONE;
      }
    };

    return {
      ...inner,
      sendEmail: async (message) => {
        if (!isStaticDefaultSender(message.from, inner.defaultFromAddress)) {
          return inner.sendEmail(message);
        }

        const { address, name } = await resolveSender();

        return inner.sendEmail({
          ...message,
          from: formatPlatformSender({ address, name }, fallbackName)
        });
      }
    };
  };

  return adapter instanceof Promise ? adapter.then(wrap) : wrap(adapter);
};
