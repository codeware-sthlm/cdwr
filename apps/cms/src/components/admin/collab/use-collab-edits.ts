'use client';

import { isUnder } from '@codeware/app-cms/util/collab';
import { customT } from '@codeware/app-cms/util/i18n';
import {
  toast,
  useAllFormFields,
  useDocumentInfo,
  useForm,
  useFormBackgroundProcessing,
  useFormInitializing,
  useFormModified,
  useFormProcessing,
  useLocale,
  useTranslation
} from '@payloadcms/ui';
import { useEffect, useLayoutEffect, useRef } from 'react';

import { nudgeAutosave, pauseAutosave } from './autosave-pause';
import { type EditSync, createEditSync } from './create-edit-sync';
import type { EditBadges } from './edit-badges';
import { pathFromElement } from './field-dom';
import type { Collab } from './use-collab';

/**
 * Shares this tab's field edits with the other tabs on the document and
 * applies theirs. Runs inside the document form; failures are silent.
 */
export const useCollabEdits = ({
  tab,
  postEdit,
  subscribe,
  otherTabs,
  connected,
  selfId,
  roomTabs,
  badges
}: Pick<
  Collab,
  | 'tab'
  | 'postEdit'
  | 'subscribe'
  | 'otherTabs'
  | 'connected'
  | 'selfId'
  | 'roomTabs'
> & { badges: EditBadges }): void => {
  const [fields, dispatchFields] = useAllFormFields();
  const { addFieldRow, moveFieldRow, removeFieldRow, setModified } = useForm();
  const modified = useFormModified();
  const processing = useFormProcessing();
  const backgroundProcessing = useFormBackgroundProcessing();
  const { t } = useTranslation();
  const locale = useLocale();
  const { docConfig, docPermissions } = useDocumentInfo();
  const initializing = useFormInitializing();
  const code = locale?.code ?? null;

  // The form functions change identity between renders; the sync reads them
  // from here and the latest fields when it is created
  const live = useRef({
    fields,
    dispatchFields,
    addFieldRow,
    moveFieldRow,
    removeFieldRow,
    setModified,
    modified,
    selfId,
    roomTabs,
    t,
    initializing,
    permissions: docPermissions?.fields
  });
  useLayoutEffect(() => {
    live.current = {
      fields,
      dispatchFields,
      addFieldRow,
      moveFieldRow,
      removeFieldRow,
      setModified,
      modified,
      selfId,
      roomTabs,
      t,
      initializing,
      permissions: docPermissions?.fields
    };
  });
  const syncRef = useRef<EditSync | null>(null);

  useEffect(() => {
    const sync = createEditSync({
      tab,
      locale: code,
      post: postEdit,
      form: {
        update: ({ path, value, initialValue }) =>
          live.current.dispatchFields({
            type: 'UPDATE',
            path,
            value,
            ...(initialValue === undefined ? {} : { initialValue })
          }),
        addRow: ({ path, rowIndex, rowId, blockType }) =>
          live.current.addFieldRow({
            path,
            // Typed as required, but the form's addFieldRow never reads it
            schemaPath: path,
            rowIndex,
            ...(blockType ? { blockType } : {}),
            subFieldState: {
              id: { value: rowId, initialValue: rowId, valid: true }
            }
          }),
        moveRow: (args) => live.current.moveFieldRow(args),
        removeRow: (args) => live.current.removeFieldRow(args),
        setModified: (value) => live.current.setModified(value)
      },
      hasFocus: (localPath) => {
        const focused =
          document.activeElement instanceof Element
            ? pathFromElement(document.activeElement)
            : null;
        return focused !== null && isUnder(focused, localPath);
      },
      selfId: () => live.current.selfId,
      roomTabs: () => live.current.roomTabs(),
      isModified: () => live.current.modified,
      isInitializing: () => live.current.initializing,
      permissions: () => live.current.permissions,
      badges,
      notify: (kind, name) =>
        toast.info(
          customT(live.current.t)(
            kind === 'savedBy' ? 'collab:savedBy' : 'collab:savedBefore',
            { name }
          )
        )
    });
    syncRef.current = sync;
    const unsubscribe = subscribe(sync.receive);

    const onFocusOut = (event: FocusEvent) => {
      const from =
        event.target instanceof Element ? pathFromElement(event.target) : null;
      if (!from) return;
      const to =
        event.relatedTarget instanceof Element
          ? pathFromElement(event.relatedTarget)
          : null;
      if (to === from) return;
      sync.blur(from);
    };
    document.addEventListener('focusout', onFocusOut);
    sync.update(live.current.fields);

    return () => {
      document.removeEventListener('focusout', onFocusOut);
      unsubscribe();
      sync.dispose();
      syncRef.current = null;
    };
  }, [tab, code, postEdit, subscribe, badges]);

  useEffect(() => {
    syncRef.current?.update(fields);
  }, [fields]);

  // A late joiner asks for the unsaved state once the stream is open; the
  // effect above has already seeded the sync with the form
  useEffect(() => {
    if (connected) syncRef.current?.streamReady();
  }, [connected, tab, code, postEdit, subscribe, badges]);

  // Autosave sets the background flag and leaves `processing` alone, so a
  // processing form without it is a manual save
  const saving = processing && !backgroundProcessing;
  useEffect(() => {
    if (saving) syncRef.current?.submitStarted();
  }, [saving]);

  // Payload autosaves a draft on a timer it reads from the client config on
  // each render; with another tab open the saves would race, so it is paused
  const shared = otherTabs > 0;
  useEffect(
    () =>
      (shared
        ? pauseAutosave(docConfig, () =>
            nudgeAutosave(live.current.fields, live.current.dispatchFields)
          )
        : null) ?? undefined,
    [shared, docConfig]
  );
};
