'use client';

import { usePayload } from '@codeware/shared/ui/cms-renderer';
import { NotFound } from '@codeware/shared/ui/primitives';

/** A doc that isn't there, inside the docs chrome */
export default function DocsNotFound() {
  const { localizePath, navigate } = usePayload();
  return <NotFound onGoHome={() => navigate(localizePath('/docs'))} />;
}
