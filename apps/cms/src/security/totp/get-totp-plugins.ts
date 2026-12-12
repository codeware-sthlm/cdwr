import { isSecondFactorPending } from '@codeware/app-cms/util/access';
import { isShowcaseDemoEmail } from '@codeware/shared/util/pure';
import type { Access, Condition, Field, Plugin } from 'payload';
import { payloadTotp, totpAccess } from 'payload-totp';

import { totpEnrolmentPlugin } from './totp-enrolment.plugin';
import { totpOptions } from './totp-options';
import { totpTrustAfterVerify, totpTrustPlugin } from './totp-trust.plugin';

/**
 * Upload collections whose files visitors load without a user: images on
 * the site, in headless and through the Next image optimizer.
 */
export const publicFileCollections: ReadonlyArray<string> = [
  'media',
  'stock-media'
];

/**
 * `payload-totp` refuses every request without a user, which would stop the
 * file reads above. Only those skip its wrapper: a static file read by a
 * visitor keeps the collection's own access, every other read is wrapped by
 * hand as the plugin would.
 *
 * A session that still owes its code reads files as a visitor too, so a
 * member on the code step still sees the site's images, and nothing more:
 * the collection's access runs without the user, rather than as them.
 */
export const publicFileAccess =
  (inner: Access | undefined): Access =>
  (args) => {
    const { user } = args.req;
    if (!args.isReadingStaticFile || (user && !isSecondFactorPending(user))) {
      return totpAccess(inner)(args);
    }
    if (!inner) {
      return false;
    }
    // A view of the request without its user; everything else, the Payload
    // instance included, comes from the request itself
    const asVisitor = user
      ? Object.create(args.req, { user: { value: null } })
      : args.req;
    return inner({ ...args, req: asVisitor });
  };

const publicFiles: Plugin = (config) => ({
  ...config,
  collections: (config.collections ?? []).map((collection) =>
    publicFileCollections.includes(collection.slug)
      ? {
          ...collection,
          access: {
            ...collection.access,
            read: publicFileAccess(collection.access?.read)
          },
          custom: {
            ...collection.custom,
            totp: { disableAccessWrapper: { read: true } }
          }
        }
      : collection
  )
});

/**
 * A showcase's demo login is shared, so it is never offered the second
 * factor's setup: `payload-totp`'s field is hidden on its profile. The setup
 * view stays reachable by URL, and the users collection refuses its save.
 */
export const hideDemoTotpSetup: Plugin = (config) => ({
  ...config,
  collections: (config.collections ?? []).map((collection) =>
    collection.slug === totpOptions.collection
      ? {
          ...collection,
          fields: collection.fields.map((field) => {
            if (!('name' in field) || field.name !== 'totpSecretUI') {
              return field;
            }
            const own = (field.admin as { condition?: Condition } | undefined)
              ?.condition;
            const condition: Condition = (data, siblingData, options) =>
              !isShowcaseDemoEmail(data?.['email']) &&
              (own?.(data, siblingData, options) ?? true);
            return { ...field, admin: { ...field.admin, condition } } as Field;
          })
        }
      : collection
  )
});

/**
 * TOTP as a second factor on the `users` login. Enrolment is enforced for
 * system users and workspace admins, optional for everyone else.
 */
export const getTotpPlugins = (): Array<Plugin> => [
  // Before publicFiles, so a visitor's file read skips the enrolment check
  // as well as payload-totp's, while every other read keeps both
  totpEnrolmentPlugin({ collection: 'users' }),
  publicFiles,
  payloadTotp({ ...totpOptions, afterVerify: totpTrustAfterVerify }),
  // After payloadTotp, whose strategy it is placed behind
  totpTrustPlugin,
  // After payloadTotp, which adds the field
  hideDemoTotpSetup
];
