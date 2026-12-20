'use client';

import { usePayload } from '@codeware/shared/ui/cms-renderer';
import { NotFound } from '@codeware/shared/ui/primitives';
import { usePathname } from 'next/navigation';

/**
 * A doc that isn't there, inside the docs chrome.
 *
 * Its button goes to the docs landing, or to the site home when the landing is
 * itself what 404s, so it never leads back to the same page.
 */
export default function DocsNotFound() {
  const { localizePath, navigate } = usePayload();
  const pathname = usePathname();
  const landing = localizePath('/docs');
  const atLanding = pathname === landing || pathname === '/docs';

  return (
    <NotFound
      onGoHome={() => navigate(atLanding ? localizePath('/') : landing)}
    />
  );
}
