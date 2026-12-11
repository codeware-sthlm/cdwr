import { getPlatformEmailName } from '@codeware/app-cms/data-access';
import {
  type EmailBrand,
  platformEmailBrand,
  renderVerifyEmailMail
} from '@codeware/app-cms/util/email';
import type { SupportedLocale } from '@codeware/shared/util/i18n';
import type { BasePayload } from 'payload';

import { SIGNUP_VERIFY_PATH } from '../../utils/platform-signup';

/**
 * The mail that confirms a self-serve user's address, in the platform's brand.
 *
 * The link is built from the configured server URL, never the request's
 * origin: a forged Host would send the token elsewhere.
 */
export async function verifyEmailMail(
  payload: BasePayload,
  {
    token,
    name,
    locale,
    brand
  }: {
    token: string;
    name?: string | null;
    locale: SupportedLocale;
    /** The platform's brand, when the caller has read it already */
    brand?: EmailBrand;
  }
) {
  const { config } = payload;
  const serverURL = (config.serverURL ?? '').replace(/\/+$/, '');
  if (!serverURL) {
    payload.logger.error('serverURL is not set; the verify link is relative');
  }

  return renderVerifyEmailMail({
    locale,
    brand: brand ?? platformEmailBrand(await getPlatformEmailName(payload)),
    name,
    // The host has a page of its own; a tenant app has only the admin's view
    verifyUrl: `${serverURL}${
      process.env['TENANT_ID']
        ? `${config.routes.admin}/users/verify`
        : SIGNUP_VERIFY_PATH
    }/${token}`
  });
}
