import type { EmailAdapter, Payload, SendEmailOptions } from 'payload';

import { listRecipients } from './list-recipients';

const SUBJECT_PREFIX = '[showcase]';
const ORIGINAL_TO_HEADER = 'X-Showcase-Original-To';

type ShowcaseSinkOptions = {
  /** The one mailbox a showcase's mail goes to */
  sink: string;
  /**
   * Whether the app is a showcase, asked on every send: the flag can be set
   * after the app booted, so the caller caches it briefly if at all
   */
  isShowcase: (payload: Payload) => Promise<boolean>;
};

/** The message's existing headers plus one, whatever shape they came in */
const addHeader = (
  headers: SendEmailOptions['headers'],
  key: string,
  value: string
): SendEmailOptions['headers'] => {
  if (Array.isArray(headers)) {
    return [...headers, { key, value }];
  }
  if (headers instanceof Map) {
    return [
      ...Array.from(headers, ([k, v]) => ({ key: String(k), value: v })),
      { key, value }
    ];
  }
  return { ...headers, [key]: value };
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
 * Fails safe. If deciding whether this is a showcase throws, the mail goes to
 * the sink anyway and the error is logged: a showcase must never leak mail,
 * and a lost real message is the cheaper mistake.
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

    const resolveShowcase = async (): Promise<boolean> => {
      try {
        return await isShowcase(args.payload);
      } catch (err) {
        args.payload.logger.error({
          err,
          msg: `[email] could not tell whether this is a showcase; sending to the sink`
        });
        return true;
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
          to: sink,
          cc: undefined,
          bcc: undefined,
          subject: `${SUBJECT_PREFIX} ${message.subject ?? ''}`.trimEnd(),
          headers: addHeader(message.headers, ORIGINAL_TO_HEADER, original)
        });
      }
    };
  };

  return adapter instanceof Promise ? adapter.then(wrap) : wrap(adapter);
};
