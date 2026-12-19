import {
  getFooter,
  getNavigationTree,
  hasMembersContent
} from '@codeware/app-cms/data-access';
import { isUser } from '@codeware/app-cms/util/misc';
import { RenderLayout } from '@codeware/shared/ui/cms-renderer';

import { DemoBanner } from '../../../components/demo-banner';
import { demoBannerProps } from '../../../components/demo-banner-copy';
import { payloadRuntime } from '../../../security/payload-runtime';
import {
  MEMBER_LOGIN_PATH,
  MEMBER_LOGOUT_SUBMIT_PATH
} from '../../../utils/member-login';

/**
 * The site's header, navigation and footer around every route but the docs,
 * which bring their own chrome
 */
export default async function SiteChromeLayout({
  children
}: {
  children: React.ReactNode;
}) {
  const runtime = await payloadRuntime({ asVisitor: true });

  const demo = demoBannerProps(runtime.tenantConfig);

  // Fetch navigation and footer with proper access control and tenant scoping
  const navigationTree = await getNavigationTree(runtime);
  const footer = await getFooter(runtime, navigationTree);

  // The sign-in slot appears only on a site that gates something — a signed-in
  // member always needs it, so they can sign out again
  const member = isUser(runtime.payload.authenticatedUser)
    ? runtime.payload.authenticatedUser
    : null;
  const session =
    member || (await hasMembersContent(runtime))
      ? {
          name: member?.name ?? null,
          loginPath: MEMBER_LOGIN_PATH,
          logoutPath: MEMBER_LOGOUT_SUBMIT_PATH
        }
      : undefined;

  return (
    <RenderLayout
      banner={demo && <DemoBanner {...demo} />}
      footer={footer}
      navigationTree={navigationTree}
      session={session}
    >
      {children}
    </RenderLayout>
  );
}
