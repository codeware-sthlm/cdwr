import { getId } from '@codeware/app-cms/util/misc';
import type { Form } from '@codeware/shared/util/payload-types';
import type { FormDefinition } from '@codeware/shared/util/seed';
import type { Payload, TypedLocale } from 'payload';

export type FormData = Pick<Form, 'tenant'> & FormDefinition;

/** Minimal Lexical value wrapping a single paragraph of text */
const paragraph = (text: string) => ({
  root: {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        version: 1,
        children: [{ type: 'text', text, version: 1 }]
      }
    ],
    direction: 'ltr' as const,
    format: '' as const,
    indent: 0,
    version: 1
  }
});

/**
 * What a form definition stores, apart from its tenant and owner.
 *
 * Shared with the apply's translations, which write a twin's copy into the
 * form the main locale created and so need it in the same shape.
 */
export const formData = ({
  confirmation,
  emailLabel,
  emailTo,
  emailPlaceholder,
  fields,
  subject,
  submitLabel,
  title
}: FormDefinition) => ({
  title,
  fields: fields ?? [
    {
      blockType: 'email' as const,
      name: 'email',
      label: emailLabel,
      placeholder: emailPlaceholder,
      width: 6,
      required: true
    }
  ],
  submitButtonLabel: submitLabel,
  confirmationType: 'message' as const,
  confirmationMessage: paragraph(confirmation),
  emails: [
    {
      ...(emailTo ? { emailTo } : {}),
      subject,
      // The plugin expands `{{*:table}}` into every submitted field, so
      // the notification keeps working if the form ever gains one
      message: paragraph('{{*:table}}')
    }
  ]
});

/**
 * Ensure a contact form exists for the given tenant.
 *
 * One email field and nothing else, unless the definition states `fields`:
 * this sits at the foot of the home page as
 * a closing invitation, where anything longer than a single input stops being
 * an invitation and starts being paperwork. It also means every environment
 * has a form that really sends mail, so a broken mail setup shows up by using
 * the site instead of by reading logs.
 *
 * `emailFrom` and `emailTo` are deliberately left empty. `emailFrom` falls
 * back to the configured default sender, so the form needs no per-tenant
 * address and follows whatever transport the environment resolved — Mailpit
 * locally, Mailtrap on preview, Brevo in production. `emailTo` falls back
 * to the tenant's generic recipient in site settings instead — seeded
 * alongside this form (see `ensureSiteSetting`'s `forms.notificationRecipients`)
 * so the two exercise that exact fallback rather than fighting it.
 *
 * @param payload - Payload instance
 * @param data - Form data
 * @param options - Seed options
 * @returns The created form or the id if one already exists
 */
export async function ensureForm(
  payload: Payload,
  data: FormData,
  options: {
    locale: TypedLocale;
    transactionID: string | number | undefined;
    /** Written on create only; an existing document is never claimed */
    managedBy?: string;
  }
): Promise<Form | number> {
  const { locale, transactionID, managedBy } = options;
  const { title, tenant } = data;

  const forms = await payload.find({
    collection: 'forms',
    where: {
      and: [
        { title: { equals: title } },
        tenant ? { tenant: { in: [getId(tenant)] } } : {}
      ]
    },
    depth: 0,
    limit: 1,
    req: { transactionID }
  });

  if (forms.totalDocs) {
    return forms.docs[0].id;
  }

  const form = await payload.create({
    collection: 'forms',
    data: {
      ...(managedBy ? { managedBy } : {}),
      ...formData(data),
      tenant
    },
    locale,
    req: { transactionID }
  });

  return form;
}
