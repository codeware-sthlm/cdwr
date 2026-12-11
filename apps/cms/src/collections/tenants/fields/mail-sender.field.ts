import { systemUserAccess } from '@codeware/app-cms/util/access';
import { enumName } from '@codeware/app-cms/util/db';
import { customT } from '@codeware/app-cms/util/i18n';
import type { FieldHook, GroupField, TextFieldSingleValidation } from 'payload';

// No brackets, quotes or separators: the address goes into a `From` header as is
const emailPattern = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+$/;
const domainPattern =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

const isOwn = (siblingData: unknown) =>
  (siblingData as { kind?: unknown } | undefined)?.kind === 'own';

/** The part of an address after its last `@`, lowercase. */
const domainOf = (address: string) =>
  address.slice(address.lastIndexOf('@') + 1).toLowerCase();

/** Name is required when the sender is on the workspace's own domain. */
export const validateMailSenderName: TextFieldSingleValidation = (
  value,
  { req, siblingData }
) => {
  if (!isOwn(siblingData) || value?.trim()) {
    return true;
  }

  return customT(req.t)('validation:mailSenderRequired');
};

/**
 * With an own domain the address is required, must be an email address and
 * must sit on the domain exactly: Brevo authenticates each domain separately,
 * so a subdomain is refused.
 */
export const validateMailSenderAddress: TextFieldSingleValidation = (
  value,
  { req, siblingData }
) => {
  if (!isOwn(siblingData)) {
    return true;
  }

  const t = customT(req.t);
  const address = value?.trim();

  if (!address) {
    return t('validation:mailSenderRequired');
  }

  if (!emailPattern.test(address)) {
    return t('validation:mailSenderAddressInvalid');
  }

  const domain = (siblingData as { domain?: unknown }).domain;

  if (typeof domain === 'string' && domain.trim()) {
    if (domainOf(address) !== domain.trim().toLowerCase()) {
      return t('validation:mailSenderAddressNotOnDomain');
    }
  }

  return true;
};

/** With an own domain the domain is required and must be a plain domain name. */
export const validateMailSenderDomain: TextFieldSingleValidation = (
  value,
  { req, siblingData }
) => {
  if (!isOwn(siblingData)) {
    return true;
  }

  const t = customT(req.t);
  const domain = value?.trim();

  if (!domain) {
    return t('validation:mailSenderRequired');
  }

  if (!domainPattern.test(domain)) {
    return t('validation:mailSenderDomainInvalid');
  }

  return true;
};

/** Control characters in a name become spaces: a line break would end the `From` header. */
export const normalizeMailSenderName: FieldHook = ({ value }) =>
  typeof value === 'string'
    ? // eslint-disable-next-line no-control-regex
      value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
    : value;

/** Lowercases and trims the value, so the stored domain and address compare exactly. */
export const normalizeMailSenderValue: FieldHook = ({ value }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/**
 * The workspace's email sender, editable by system users only.
 *
 * `default` sends from the platform's sender. `own` sends from the
 * workspace's own domain, which must be authenticated in Brevo first. The
 * name, address and domain are kept but ignored while the kind is `default`.
 */
export const mailSenderField: GroupField = {
  name: 'mailSender',
  type: 'group',
  label: { en: 'Email sender', sv: 'E-postavsändare' },
  access: {
    read: systemUserAccess,
    create: systemUserAccess,
    update: systemUserAccess
  },
  fields: [
    {
      name: 'kind',
      type: 'select',
      label: { en: 'Sender', sv: 'Avsändare' },
      enumName: enumName('tenant_mail_sender_kind'),
      options: [
        {
          label: {
            en: "The app's default sender",
            sv: 'Appens standardavsändare'
          },
          value: 'default'
        },
        { label: { en: 'Own domain', sv: 'Egen domän' }, value: 'own' }
      ],
      // Not required: existing creates need no sender, and an empty kind reads as default
      defaultValue: 'default',
      admin: {
        description: {
          en: "Default sends from the sender the app is configured with. Own domain sends from the workspace's own domain, which must be authenticated in Brevo first (run `cdwr tenant mail`).",
          sv: 'Standard skickar från avsändaren som appen är konfigurerad med. Egen domän skickar från arbetsytans egen domän, som först måste autentiseras i Brevo (kör `cdwr tenant mail`).'
        }
      }
    },
    {
      name: 'name',
      type: 'text',
      label: { en: 'Sender name', sv: 'Avsändarnamn' },
      hooks: { beforeValidate: [normalizeMailSenderName] },
      validate: validateMailSenderName,
      admin: {
        condition: (_, siblingData) => isOwn(siblingData),
        description: {
          en: 'The name recipients see, for example the company name.',
          sv: 'Namnet mottagarna ser, till exempel företagsnamnet.'
        }
      }
    },
    {
      name: 'address',
      type: 'text',
      label: { en: 'Sender address', sv: 'Avsändaradress' },
      hooks: { beforeValidate: [normalizeMailSenderValue] },
      validate: validateMailSenderAddress,
      admin: {
        condition: (_, siblingData) => isOwn(siblingData),
        description: {
          en: 'The email address mail is sent from. It must be on the domain below, not a subdomain.',
          sv: 'E-postadressen som mejl skickas från. Den måste ligga på domänen nedan, inte på en subdomän.'
        }
      }
    },
    {
      name: 'domain',
      type: 'text',
      label: { en: 'Sender domain', sv: 'Avsändardomän' },
      hooks: { beforeValidate: [normalizeMailSenderValue] },
      validate: validateMailSenderDomain,
      admin: {
        condition: (_, siblingData) => isOwn(siblingData),
        description: {
          en: 'The domain authenticated in Brevo, for example example.com.',
          sv: 'Domänen som är autentiserad i Brevo, till exempel exempel.se.'
        }
      }
    }
  ]
};
