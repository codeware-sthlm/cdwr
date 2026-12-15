import { SHOWCASE_MAIL_SINK_DEFAULT } from '@codeware/shared/util/pure';
import type { EmailAdapter, Payload, SendEmailOptions } from 'payload';

import { listRecipients } from './list-recipients';

const SUBJECT_PREFIX = '[showcase]';
const ORIGINAL_TO_HEADER = 'X-Showcase-Original-To';

type ShowcaseSinkOptions = {
  /**
   * The one mailbox a showcase's mail goes to, asked only for a showcase send:
   * it can change after the app booted, so the caller caches it briefly if at
   * all
   */
  sink: (payload: Payload) => Promise<string>;
  /**
   * Whether the app is a showcase, asked on every send: the flag can be set
   * after the app booted, so the caller caches it briefly if at all
   */
  isShowcase: (payload: Payload) => Promise<boolean>;
};

/** A reply from the sink would reach whatever address a visitor typed */
const isReplyTo = (key: unknown) => String(key).toLowerCase() === 'reply-to';

/**
 * The message's existing headers plus one, whatever shape they came in,
 * without a Reply-To header
 */
const sinkHeaders = (
  headers: SendEmailOptions['headers'],
  key: string,
  value: string
): SendEmailOptions['headers'] => {
  if (Array.isArray(headers)) {
    return [...headers.filter((h) => !isReplyTo(h.key)), { key, value }];
  }
  if (headers instanceof Map) {
    return [
      ...Array.from(headers, ([k, v]) => ({ key: String(k), value: v })).filter(
        (h) => !isReplyTo(h.key)
      ),
      { key, value }
    ];
  }
  return {
    ...Object.fromEntries(
      Object.entries(headers ?? {}).filter(([k]) => !isReplyTo(k))
    ),
    [key]: value
  };
};

/**
 * Send everything a showcase tenant app mails to one sink mailbox, so nothing
 * a visitor types into a showcase reaches a person.
 *
 * The original recipients stay readable to whoever reads the sink: the subject
 * is prefixed and `X-Showcase-Original-To` lists every to, cc and bcc address.
 * Anything else about the message is kept, so what lands in the sink is what
 * would have been sent.
 *
 * If deciding whether this is a showcase throws, the last answer stands and
 * the error is logged. Every tenant app asks, so sending to the sink on a
 * failed check would put a real customer's mail in a shared inbox.
 *
 * Wrap this inside {@link withDeliveryReporting}, so a failed delivery to the
 * sink is still reported.
 */
export const withShowcaseSink = (
  adapter: EmailAdapter | Promise<EmailAdapter>,
  { sink, isShowcase }: ShowcaseSinkOptions
): EmailAdapter | Promise<EmailAdapter> => {
  const wrap: (factory: EmailAdapter) => EmailAdapter = (factory) => (args) => {
    const inner = factory(args);
    // Every tenant app asks, so a failed check falls back to the last answer
    // rather than to the sink: a real customer's mail must not land there
    let lastKnown = false;

    const resolveShowcase = async (): Promise<boolean> => {
      try {
        lastKnown = await isShowcase(args.payload);
        return lastKnown;
      } catch (err) {
        args.payload.logger.error({
          err,
          msg: `[email] could not tell whether this is a showcase; using the last answer (${lastKnown})`
        });
        return lastKnown;
      }
    };

    // The getter is not meant to throw; if it does, the default sink still
    // keeps the mail away from its real recipients
    const resolveSink = async (): Promise<string> => {
      try {
        return await sink(args.payload);
      } catch (err) {
        args.payload.logger.error({
          err,
          msg: `[email] could not read the showcase sink; using ${SHOWCASE_MAIL_SINK_DEFAULT}`
        });
        return SHOWCASE_MAIL_SINK_DEFAULT;
      }
    };

    return {
      ...inner,
      sendEmail: async (message) => {
        if (!(await resolveShowcase())) {
          return inner.sendEmail(message);
        }

        const original = [message.to, message.cc, message.bcc]
          .flatMap((field) => listRecipients(field))
          .filter(Boolean)
          .join(', ');

        return inner.sendEmail({
          ...message,
          to: await resolveSink(),
          cc: undefined,
          bcc: undefined,
          // An explicit SMTP envelope would still reach the real addresses
          envelope: undefined,
          // A reply from the sink would reach whatever address a visitor
          // typed, as an option or as a header
          replyTo: undefined,
          subject: `${SUBJECT_PREFIX} ${message.subject ?? ''}`.trimEnd(),
          headers: sinkHeaders(message.headers, ORIGINAL_TO_HEADER, original)
        });
      }
    };
  };

  return adapter instanceof Promise ? adapter.then(wrap) : wrap(adapter);
};
