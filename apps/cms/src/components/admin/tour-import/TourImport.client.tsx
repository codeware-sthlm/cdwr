'use client';

import type {
  TranslationsKeys,
  TranslationsObject
} from '@codeware/app-cms/util/i18n';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@codeware/shared/ui/shadcn/components/dialog';
import { Input } from '@codeware/shared/ui/shadcn/components/input';
import { Textarea } from '@codeware/shared/ui/shadcn/components/textarea';
import { toast, useConfig, useTranslation } from '@payloadcms/ui';
import { useRouter } from 'next/navigation';
import React, { useState } from 'react';

type Props = {
  /** What to paste into Claude, with the workspace's places and kinds in it */
  instruction: string;
};

type Created = {
  id: number | string;
  heroImageNote: string | null;
  placesCreated: number;
  placesReused: number;
};

const isStringList = (value: unknown): value is Array<string> =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

/**
 * Imports a tour that Claude wrote from a programme.
 *
 * The editor copies an instruction, pastes it into claude.ai with the
 * programme, and pastes the answer back here. The endpoint checks everything
 * before it writes, so a refusal comes back as a list of problems to hand to
 * Claude for a corrected answer.
 */
export const TourImport: React.FC<Props> = ({ instruction }) => {
  const { t } = useTranslation<TranslationsObject, TranslationsKeys>();
  const { config } = useConfig();
  const router = useRouter();

  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<Array<string>>([]);
  const [created, setCreated] = useState<Created | null>(null);

  const copy = async (value: string, message: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(message);
    } catch {
      toast.error(t('tourImport:copyFailed'));
    }
  };

  const readFile = async (file: File | undefined) => {
    if (file) {
      setText(await file.text());
      setProblems([]);
    }
  };

  const submit = async () => {
    setBusy(true);
    setProblems([]);
    try {
      const res = await fetch(`${config.routes.api}/tour-import`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text })
      });
      const body: unknown = await res.json().catch(() => null);

      if (res.ok) {
        setCreated(body as Created);
        router.refresh();
        return;
      }

      const listed =
        res.status === 400 && body && typeof body === 'object'
          ? (body as { problems?: unknown }).problems
          : undefined;
      if (isStringList(listed)) {
        setProblems(listed);
        return;
      }
      toast.error(
        res.status === 403 ? t('tourImport:forbidden') : t('tourImport:failed')
      );
    } catch {
      toast.error(t('tourImport:failed'));
    } finally {
      setBusy(false);
    }
  };

  const reset = (next: boolean) => {
    if (busy) {
      return;
    }
    setOpen(next);
    if (!next) {
      setText('');
      setProblems([]);
      setCreated(null);
    }
  };

  return (
    <div className="codeware-admin twp mb-6">
      <Dialog open={open} onOpenChange={reset}>
        <DialogTrigger asChild>
          <Button type="button" variant="outline">
            {t('tourImport:button')}
          </Button>
        </DialogTrigger>
        <DialogContent
          className="codeware-admin twp sm:max-w-2xl"
          closeLabel={t('general:close')}
        >
          <DialogHeader>
            <DialogTitle>
              {created ? t('tourImport:doneTitle') : t('tourImport:title')}
            </DialogTitle>
            <DialogDescription>
              {created
                ? t('tourImport:doneCounts', {
                    created: created.placesCreated,
                    reused: created.placesReused
                  })
                : t('tourImport:description')}
            </DialogDescription>
          </DialogHeader>

          {created ? (
            <div className="flex flex-col gap-4">
              <p>
                {created.heroImageNote
                  ? t('tourImport:heroNote', { note: created.heroImageNote })
                  : t('tourImport:heroReminder')}
              </p>
              <div>
                <Button asChild>
                  <a
                    href={`${config.routes.admin}/collections/tours/${created.id}`}
                  >
                    {t('tourImport:openDraft')}
                  </a>
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <ol className="list-decimal pl-5">
                <li>{t('tourImport:step1')}</li>
                <li>{t('tourImport:step2')}</li>
                <li>{t('tourImport:step3')}</li>
              </ol>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    void copy(instruction, t('tourImport:instructionCopied'))
                  }
                >
                  {t('tourImport:copyInstruction')}
                </Button>
              </div>

              <Textarea
                aria-label={t('tourImport:dataLabel')}
                placeholder={t('tourImport:dataPlaceholder')}
                className="field-sizing-fixed font-mono"
                rows={10}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
              <Input
                type="file"
                aria-label={t('tourImport:pickFile')}
                accept=".json,.txt,application/json,text/plain"
                onChange={(event) => {
                  void readFile(event.target.files?.[0]);
                  // Lets the same file be picked again after an edit
                  event.target.value = '';
                }}
              />

              {problems.length > 0 && (
                <div className="flex flex-col gap-2" role="alert">
                  <p className="font-medium">{t('tourImport:problemsTitle')}</p>
                  <pre className="max-h-60 overflow-auto font-mono text-sm whitespace-pre-wrap">
                    {problems.join('\n')}
                  </pre>
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        void copy(
                          `${t('tourImport:problemsLead')}\n\n${problems.join('\n')}`,
                          t('tourImport:problemsCopied')
                        )
                      }
                    >
                      {t('tourImport:copyProblems')}
                    </Button>
                  </div>
                </div>
              )}

              <div>
                <Button
                  type="button"
                  disabled={busy || !text.trim()}
                  onClick={() => void submit()}
                >
                  {t('tourImport:submit')}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default TourImport;
