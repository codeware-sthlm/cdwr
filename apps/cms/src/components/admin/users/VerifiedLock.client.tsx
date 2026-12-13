'use client';

import { useDocumentInfo, useFormFields, useTranslation } from '@payloadcms/ui';
import React from 'react';

/**
 * Hides the Auth block's Verified checkbox and shows the state read-only.
 *
 * Payload renders it outside field access, so the field's condition only
 * mounts this for users who may not change it.
 */
export const VerifiedLock: React.FC = () => {
  const { id } = useDocumentInfo();
  const { t } = useTranslation();
  const verified = useFormFields(([fields]) => fields._verified?.value);

  return (
    <>
      <style>{'.auth-fields > .field-type.checkbox { display: none; }'}</style>
      {id ? (
        <div className="field-type">
          <span className="field-label">{t('authentication:verified')}</span>
          <div>{verified ? t('general:yes') : t('general:no')}</div>
        </div>
      ) : null}
    </>
  );
};

export default VerifiedLock;
