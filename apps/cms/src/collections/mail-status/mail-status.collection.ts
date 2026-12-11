import type { CollectionConfig } from 'payload';

/**
 * Mail status collection
 *
 * What each cms app's mail is really doing, one row per Fly app: written at
 * boot (enabled, relay, default sender) and on each send (the last success and
 * failure, and the day's counts). The platform step reads it with a read-only
 * role, so the desk shows what the app runs rather than what Infisical intends.
 *
 * Only the server writes it, through `overrideAccess`. No recipient and no
 * error message is stored, only the failure's code.
 *
 * A collection rather than a raw table, so schema push in development keeps it.
 */
const mailStatus: CollectionConfig = {
  slug: 'mail-status',
  access: {
    admin: () => false,
    create: () => false,
    delete: () => false,
    read: () => false,
    update: () => false
  },
  admin: {
    hidden: true,
    useAsTitle: 'app'
  },
  fields: [
    {
      // `FLY_APP_NAME`, else `local`
      name: 'app',
      type: 'text',
      required: true,
      unique: true
    },
    {
      name: 'enabled',
      type: 'checkbox',
      required: true,
      defaultValue: false
    },
    {
      name: 'relayHost',
      type: 'text'
    },
    {
      name: 'relayPort',
      type: 'number'
    },
    {
      // The default sender, `Name <address>`
      name: 'sender',
      type: 'text'
    },
    {
      name: 'bootedAt',
      type: 'date'
    },
    {
      name: 'lastSuccessAt',
      type: 'date'
    },
    {
      name: 'lastFailureAt',
      type: 'date'
    },
    {
      // The error code or SMTP response code, never the message
      name: 'lastFailureCode',
      type: 'text'
    },
    {
      // The UTC date the day counts belong to, `YYYY-MM-DD`
      name: 'day',
      type: 'text'
    },
    {
      name: 'sentDay',
      type: 'number',
      required: true,
      defaultValue: 0
    },
    {
      name: 'failedDay',
      type: 'number',
      required: true,
      defaultValue: 0
    }
  ]
};

export default mailStatus;
