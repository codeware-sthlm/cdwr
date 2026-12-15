import { readFileSync } from 'fs';
import { join } from 'path';

import { createPreviewToken } from '@codeware/shared/util/signature';
import { parse as parseEnv } from 'dotenv';

import { CMS_URL } from './urls';

/** The secret both servers sign and verify with, from the file the config reads */
const SIGNATURE_SECRET =
  parseEnv(readFileSync(join(import.meta.dirname, '..', '..', '.env.e2e')))[
    'SIGNATURE_SECRET'
  ] ?? '';

/** The tenant headless runs as, see `playwright.config.ts` */
export const TENANT = 'moon';

/** A token as the host admin mints it; `payload` and `secret` override for a bad one */
export const previewToken = ({
  id,
  payload,
  secret = SIGNATURE_SECRET
}: {
  id: number | string;
  payload?: Partial<Parameters<typeof createPreviewToken>[0]['payload']>;
  secret?: string;
}) =>
  createPreviewToken({
    payload: {
      tenant: TENANT,
      collection: 'pages',
      id: String(id),
      locale: 'en',
      origin: new URL(CMS_URL).origin,
      ...payload
    },
    secret
  });
