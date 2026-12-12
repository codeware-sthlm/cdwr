'use client';

import type {
  TranslationsKeys,
  TranslationsObject
} from '@codeware/app-cms/util/i18n';
import {
  Alert,
  AlertDescription
} from '@codeware/shared/ui/shadcn/components/alert';
import { useTranslation } from '@payloadcms/ui';
import React from 'react';

/**
 * Tells whoever opens a showcase demo login's own profile that it is read-only.
 *
 * The field's condition only shows it on a demo login.
 */
export const DemoLoginNotice: React.FC = () => {
  const { t } = useTranslation<TranslationsObject, TranslationsKeys>();

  return (
    <Alert className="codeware-admin twp mb-4">
      <AlertDescription>
        {t('authentication:demoLoginProfile')}
      </AlertDescription>
    </Alert>
  );
};

export default DemoLoginNotice;
