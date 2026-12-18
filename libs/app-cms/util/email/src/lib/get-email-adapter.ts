import type { Env } from '@codeware/app-cms/util/env-schema';
import {
  PLATFORM_SENDER_ADDRESS_DEFAULT,
  PLATFORM_SENDER_NONE,
  type PlatformSender,
  SHOWCASE_MAIL_SINK_DEFAULT,
  isCatcherHost
} from '@codeware/shared/util/pure';
import { nodemailerAdapter } from '@payloadcms/email-nodemailer';
import nodemailer from 'nodemailer';
import type { EmailAdapter, Payload } from 'payload';

import { etherealFallbackAdapter } from './ethereal-fallback-adapter';
import {
  type SendResultHandler,
  withDeliveryReporting
} from './with-delivery-reporting';
import { withPlatformSender } from './with-platform-sender';
import { withShowcaseSink } from './with-showcase-sink';

/**
 * Get the email adapter, or undefined when email is disabled.
 *
 * Any SMTP relay — Mailpit with no credentials, the development default, or
 * an authenticated one such as Mailtrap in preview or Brevo in production.
 * In development, nothing configured
 * falls back to an Ethereal inbox created on the first send, so mail is
 * never silently dropped while working.
 *
 * Every branch is wrapped with {@link withDeliveryReporting} in one place, so
 * a transport failure is always logged and reported rather than only ever
 * reaching whichever caller happens to be swallowing it.
 *
 * With `options.isShowcase`, every message is redirected to the showcase sink
 * while that resolves true, see {@link withShowcaseSink}.
 *
 * A message without a `from` gets the platform sender, read from Platform
 * Settings on every send, see {@link withPlatformSender}. The nodemailer
 * adapter's static `defaultFromAddress` and `defaultFromName` are only the
 * built-in fallbacks it requires.
 *
 * @param env - The environment variables.
 * @param options - `platformSender` reads the platform's sender, the built-in
 *   defaults when left out; `isShowcase` decides, per send, whether to use the sink;
 *   `showcaseSink` names it, the default mailbox when left out; `onResult` is
 *   told how each send went (see {@link withDeliveryReporting}).
 * @returns The email adapter or undefined.
 */
export const getEmailAdapter = (
  env: Env,
  options?: {
    platformSender?: (payload: Payload) => Promise<PlatformSender>;
    isShowcase?: (payload: Payload) => Promise<boolean>;
    showcaseSink?: (payload: Payload) => Promise<string>;
    onResult?: SendResultHandler;
  }
) => {
  const adapter: EmailAdapter | Promise<EmailAdapter> | undefined = (() => {
    // A local catcher with no credentials to go stale (Mailpit), or a hosted
    // sandbox / real relay with a username and password (Mailtrap, Brevo)
    if (env.EMAIL?.smtp) {
      const { host, port, user, pass } = env.EMAIL.smtp;
      const hasAuth = Boolean(user && pass);
      const isCatcher = isCatcherHost(host);

      return nodemailerAdapter({
        defaultFromAddress: PLATFORM_SENDER_ADDRESS_DEFAULT,
        defaultFromName: env.APP_NAME,
        // A credential-less catcher is only running when someone started it;
        // a send still fails loudly (and is already caught where it's sent)
        // if it's not, so nothing is gained by also failing the connection
        // check on boot. An authenticated relay is a real remote service —
        // wrong credentials are worth catching immediately instead.
        skipVerify: !hasAuth,
        transport: nodemailer.createTransport({
          host,
          port,
          // Nodemailer's own convention: 465 is implicit TLS (SMTPS), and
          // every other port starts plain and upgrades through STARTTLS.
          // Derived rather than fixed, so `SMTP_*` really does take any relay
          // instead of only the ports we happen to use.
          secure: port === 465,
          // TLS is only skipped for a catcher, which typically offers none.
          // A real relay negotiates STARTTLS through nodemailer's defaults —
          // whether or not credentials were supplied, since an unauthenticated
          // relay still deserves an encrypted hop.
          ...(isCatcher ? { ignoreTLS: true } : {}),
          // Credentials to a real relay never travel in the clear: when the
          // STARTTLS upgrade is missing or stripped, the send fails instead
          ...(hasAuth && !isCatcher ? { requireTLS: true } : {}),
          ...(hasAuth ? { auth: { user, pass } } : {})
        })
      });
    }

    // Nothing configured. In development that is usually an oversight rather
    // than a decision, and a dropped confirmation is hard to notice — so make
    // an inbox on demand instead of going quiet.
    if (env.DEPLOY_ENV === 'development' && env.NX_RUN_TARGET !== 'build') {
      return etherealFallbackAdapter();
    }

    // Email is disabled
    return undefined;
  })();

  if (!adapter) {
    return undefined;
  }

  // The sender wrapper sits innermost, so it is applied last; neither the sink
  // nor the delivery reporting depends on `from`. Inside the reporting
  // wrapper, a failed delivery to the sink is reported, and a send to the sink
  // is counted: it is a real send through the relay
  const withSender = withPlatformSender(adapter, {
    sender: options?.platformSender ?? (async () => PLATFORM_SENDER_NONE),
    fallbackName: env.APP_NAME
  });

  return withDeliveryReporting(
    options?.isShowcase
      ? withShowcaseSink(withSender, {
          sink:
            options.showcaseSink ?? (async () => SHOWCASE_MAIL_SINK_DEFAULT),
          isShowcase: options.isShowcase
        })
      : withSender,
    { onResult: options?.onResult }
  );
};
