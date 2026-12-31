'use client';

import { EmptyState } from '@codeware/app-cms/ui/dashboard';
import {
  SubmissionDetail,
  SubmissionRow
} from '@codeware/app-cms/ui/submissions';
import type {
  TranslationsKeys,
  TranslationsObject
} from '@codeware/app-cms/util/i18n';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  ButtonGroup,
  ButtonGroupText
} from '@codeware/shared/ui/shadcn/components/button-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@codeware/shared/ui/shadcn/components/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@codeware/shared/ui/shadcn/components/sheet';
import {
  ToggleGroup,
  ToggleGroupItem
} from '@codeware/shared/ui/shadcn/components/toggle-group';
import {
  ArrowDownTrayIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  InboxIcon
} from '@heroicons/react/24/outline';
import { Gutter, SetStepNav, useTranslation } from '@payloadcms/ui';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition
} from 'react';

import { formatRelativeTime } from '../utils/relative-time';
import { usePayloadSdk } from '../utils/use-payload-sdk';

import { markSubmissionsRead } from './mark-submissions-read';
import {
  notificationIssueLabel,
  notificationIssueMessage
} from './notification-issue';
import { SHOW_FILTERS, type ShowFilter } from './show-filter';
import {
  type StepDirection,
  stepKeyDirection,
  stepSubmission
} from './submission-step';
import type {
  SubmissionCounts,
  SubmissionFormOption,
  SubmissionListItem,
  SubmissionsFilter
} from './types';

type Props = {
  rows: Array<SubmissionListItem>;
  formOptions: Array<SubmissionFormOption>;
  filter: SubmissionsFilter;
  counts: SubmissionCounts;
  totalDocs: number;
  totalPages: number;
  /** Resolved collection label, used for the heading and the breadcrumb */
  collectionLabel: string;
};

/** Select needs a non-empty value for the "no filter" option */
const ALL_FORMS = 'all';

const SHOW_LABEL_KEYS = {
  all: 'formSubmissions:showAll',
  unread: 'formSubmissions:showUnread',
  failed: 'formSubmissions:showNotDelivered'
} as const satisfies Record<ShowFilter, TranslationsKeys>;

const EMPTY_TITLE_KEYS = {
  all: 'formSubmissions:emptyTitle',
  unread: 'formSubmissions:emptyUnread',
  failed: 'formSubmissions:emptyNotDelivered'
} as const satisfies Record<ShowFilter, TranslationsKeys>;

/** Values shown in a row's preview before it is truncated */
const PREVIEW_FIELDS = 3;

/** One line summarising the submission, in the form's own field order. */
function toPreview(row: SubmissionListItem): string {
  return row.fields
    .map((field) => field.value.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, PREVIEW_FIELDS)
    .join(' · ');
}

/**
 * Submissions list: one row per message, with the full values in a sheet.
 *
 * Sits inside Payload's own list chrome — `SetStepNav` for the breadcrumb and
 * `Gutter` for the page frame — so it lines up with every other collection;
 * only the rows and the detail are ours.
 *
 * Filters are URL state so the view is linkable and survives a refresh; the
 * server component re-queries on every change. Opening a submission marks it
 * read, which is what keeps the nav badge and dashboard count meaningful.
 */
export const SubmissionsList: React.FC<Props> = ({
  rows,
  formOptions,
  filter,
  counts,
  totalDocs,
  totalPages,
  collectionLabel
}) => {
  const { i18n, t } = useTranslation<TranslationsObject, TranslationsKeys>();
  const { sdk, apiRoute } = usePayloadSdk();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const [openId, setOpenId] = useState<number | null>(null);
  // The page's rows as they were when the sheet opened. Marking a row read
  // refreshes `rows`, and with the Unread segment on the open row drops out of
  // them — the sheet reads and steps from this copy so it stays open.
  const [sheetRows, setSheetRows] = useState<Array<SubmissionListItem>>([]);
  // Rows already marked read in this session, so the marker clears without
  // waiting for the server round trip and refresh
  const [readIds, setReadIds] = useState<ReadonlySet<number>>(new Set());

  // The filter the snapshot was taken under. A new page or filter (Back
  // included) is another list, so the sheet closes rather than keep stepping
  // through the old one
  const filterKey = `${filter.formId}|${filter.show}|${filter.page}`;
  const [sheetFilterKey, setSheetFilterKey] = useState(filterKey);
  if (openId !== null && sheetFilterKey !== filterKey) {
    // Adjusting state while rendering, so it never shows the old list
    setOpenId(null);
    setSheetRows([]);
  }
  const openIndex = sheetRows.findIndex((row) => row.id === openId);
  // The live row when the refresh still has it, so the sheet shows the
  // newest data; the snapshot otherwise
  const openRow = useMemo(
    () =>
      openIndex === -1
        ? null
        : (rows.find((row) => row.id === openId) ?? sheetRows[openIndex]),
    [rows, sheetRows, openId, openIndex]
  );
  const sheetRef = useRef<HTMLDivElement>(null);

  const isRead = useCallback(
    (row: SubmissionListItem) => row.read || readIds.has(row.id),
    [readIds]
  );

  const unreadOnPage = useMemo(
    () => rows.filter((row) => !isRead(row)).map((row) => row.id),
    [rows, isRead]
  );

  /** Replace the query string; callers reset `page` when a filter changes */
  const setParams = useCallback(
    (changes: Record<string, string | null>) => {
      const params = new URLSearchParams(searchParams?.toString() ?? '');
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) {
          params.delete(key);
        } else {
          params.set(key, value);
        }
      }
      // Clearing every filter must land back on the bare path, not `…?`,
      // so the unfiltered view has one canonical URL
      const query = params.toString();
      startTransition(() => {
        router.push(query ? `${pathname}?${query}` : pathname, {
          scroll: false
        });
      });
    },
    [pathname, router, searchParams]
  );

  const markRead = useCallback(
    async (ids: Array<number>) => {
      if (!ids.length) {
        return;
      }
      setReadIds((current) => new Set([...current, ...ids]));

      const updated = await markSubmissionsRead(sdk, ids);
      if (!updated.length) {
        // The write was rejected — drop the optimistic state again
        setReadIds((current) => {
          const next = new Set(current);
          for (const id of ids) next.delete(id);
          return next;
        });
        return;
      }
      // Refresh so the nav badge and dashboard count follow the new state
      router.refresh();
    },
    [router, sdk]
  );

  const openSubmission = useCallback(
    (row: SubmissionListItem) => {
      setOpenId(row.id);
      if (!isRead(row)) {
        void markRead([row.id]);
      }
    },
    [isRead, markRead]
  );

  /** Show the row before or after the open one; a no-op at the page's ends */
  const step = useCallback(
    (direction: StepDirection) => {
      const row = stepSubmission(sheetRows, openId, direction);
      if (row) {
        openSubmission(row);
      }
    },
    [openId, openSubmission, sheetRows]
  );

  // J/K and ←/→ while the sheet is open. On the document rather than the
  // sheet: a button disabled at the page's end drops focus to `body`, and the
  // keys must keep working from there
  const sheetOpen = openRow !== null;
  useEffect(() => {
    if (!sheetOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      // A held key would race through the page, marking every row read
      if (
        event.defaultPrevented ||
        event.repeat ||
        (target instanceof HTMLElement &&
          (target.isContentEditable ||
            ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)))
      ) {
        return;
      }
      const direction = stepKeyDirection(event);
      if (direction) {
        event.preventDefault();
        step(direction);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [sheetOpen, step]);

  return (
    /* Payload's own list wrapper classes, so the view inherits the frame the
       admin gives every other collection */
    <div className="collection-list collection-list--form-submissions">
      <SetStepNav nav={[{ label: collectionLabel }]} />
      <Gutter className="collection-list__wrap">
        {/* Payload's own header markup and classes, so the title matches every
            other collection list rather than approximating it in Tailwind */}
        <header className="list-header">
          <div className="list-header__content">
            <div className="list-header__title-and-actions">
              <h1 className="list-header__title">{collectionLabel}</h1>
            </div>
            {/* Payload's own actions slot already lays the row out; only the
                Tailwind scope is ours — `codeware-admin` for the retheme
                selectors, `twp` for the px scale its 13px root would shrink */}
            <div className="list-header__actions codeware-admin twp">
              <Select
                value={filter.formId ? String(filter.formId) : ALL_FORMS}
                onValueChange={(value) =>
                  setParams({
                    form: value === ALL_FORMS ? null : value,
                    page: null
                  })
                }
              >
                <SelectTrigger
                  className="w-56"
                  aria-label={t('formSubmissions:filterByForm')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_FORMS}>
                    {t('formSubmissions:allForms')}
                  </SelectItem>
                  {formOptions.map((form) => (
                    <SelectItem key={form.id} value={String(form.id)}>
                      {form.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <ToggleGroup
                type="single"
                variant="segmented"
                size="sm"
                value={filter.show}
                aria-label={t('formSubmissions:show')}
                onValueChange={(next) => {
                  const chosen = SHOW_FILTERS.find((option) => option === next);
                  if (chosen) {
                    setParams({
                      show: chosen === 'all' ? null : chosen,
                      unread: null,
                      page: null
                    });
                  }
                }}
              >
                {SHOW_FILTERS.map((option) => {
                  const label = t(SHOW_LABEL_KEYS[option]);
                  const count = counts[option];
                  return (
                    <ToggleGroupItem
                      key={option}
                      value={option}
                      aria-label={
                        count === null ? label : `${label} (${count})`
                      }
                    >
                      {label}
                      {count !== null && (
                        <span className="text-muted-foreground tabular-nums">
                          {count}
                        </span>
                      )}
                    </ToggleGroupItem>
                  );
                })}
              </ToggleGroup>

              <Button
                variant="outline"
                disabled={!unreadOnPage.length}
                onClick={() => void markRead(unreadOnPage)}
              >
                {t('formSubmissions:markAllRead')}
              </Button>

              {/* Icon only — spelled out it crowds the toolbar off the header.
                  Export columns are a single form's fields, so it needs a form */}
              <Button
                variant="outline"
                size="icon"
                disabled={!filter.formId}
                aria-label={t('formSubmissions:exportCsv')}
                title={
                  filter.formId
                    ? t('formSubmissions:exportCsv')
                    : t('formSubmissions:exportNeedsForm')
                }
                asChild={Boolean(filter.formId)}
              >
                {filter.formId ? (
                  <a
                    href={`${apiRoute}/form-submissions-export?form=${filter.formId}`}
                    download
                  >
                    <ArrowDownTrayIcon className="size-4" />
                  </a>
                ) : (
                  <ArrowDownTrayIcon className="size-4" />
                )}
              </Button>
            </div>
          </div>
          <div className="list-header__after-header-content">
            {t('formSubmissions:total', { count: totalDocs })}
          </div>
        </header>

        <div
          data-testid="submissions-list"
          className="codeware-admin twp flex flex-col gap-6 text-foreground"
        >
          {rows.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border">
              <EmptyState
                icon={InboxIcon}
                // Past the last page the segment isn't empty, only this page
                title={t(EMPTY_TITLE_KEYS[totalDocs > 0 ? 'all' : filter.show])}
                description={
                  filter.show === 'all' && totalDocs === 0
                    ? t('formSubmissions:empty')
                    : undefined
                }
              />
            </div>
          ) : (
            <ul
              className="divide-y divide-border overflow-hidden rounded-lg border border-border"
              data-busy={isPending || undefined}
            >
              {rows.map((row) => (
                <li key={row.id}>
                  <SubmissionRow
                    formTitle={
                      row.formTitle ?? t('formSubmissions:deletedForm')
                    }
                    preview={toPreview(row) || t('formSubmissions:noValues')}
                    receivedAt={row.receivedAt}
                    receivedLabel={formatRelativeTime(
                      row.receivedAt,
                      i18n.language
                    )}
                    read={isRead(row)}
                    unreadLabel={t('formSubmissions:unread')}
                    notificationIssue={row.notificationIssue}
                    notificationIssueLabel={
                      row.notificationIssue
                        ? notificationIssueLabel(t, row.notificationIssue)
                        : undefined
                    }
                    onClick={() => {
                      setSheetRows(rows);
                      setSheetFilterKey(filterKey);
                      openSubmission(row);
                    }}
                  />
                </li>
              ))}
            </ul>
          )}

          {totalPages > 1 && (
            <nav className="flex items-center justify-end gap-2">
              <Button
                variant="outline"
                size="icon-sm"
                disabled={filter.page <= 1}
                aria-label={t('general:previous')}
                onClick={() => setParams({ page: String(filter.page - 1) })}
              >
                <ChevronLeftIcon className="size-4" />
              </Button>
              <span className="text-sm text-muted-foreground">
                {t('formSubmissions:pageOf', {
                  page: String(filter.page),
                  total: String(totalPages)
                })}
              </span>
              <Button
                variant="outline"
                size="icon-sm"
                disabled={filter.page >= totalPages}
                aria-label={t('general:next')}
                onClick={() => setParams({ page: String(filter.page + 1) })}
              >
                <ChevronRightIcon className="size-4" />
              </Button>
            </nav>
          )}

          <Sheet
            open={openRow !== null}
            onOpenChange={(open) => {
              if (!open) {
                setOpenId(null);
                setSheetRows([]);
              }
            }}
          >
            {/* The sheet portals to `body`, escaping the `twp` scope above —
                without these it inherits Payload's 13px root and every size
                lands 0.75x too small. Same reason the dropdowns carry them. */}
            <SheetContent
              size="lg"
              className="codeware-admin twp overflow-y-auto"
              closeLabel={t('general:close')}
              ref={sheetRef}
              // Focus the sheet itself, not its first button: on Next, a
              // Space or Enter meant for the message would step and mark the
              // next row read
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                sheetRef.current?.focus();
              }}
            >
              {openRow && (
                <>
                  <SheetHeader>
                    {/* Steps through the page's rows only; the sheet never
                        turns the page, so the ends disable the buttons */}
                    <ButtonGroup className="mb-2">
                      <Button
                        variant="outline"
                        size="icon-sm"
                        disabled={openIndex <= 0}
                        aria-label={t('formSubmissions:previousSubmission')}
                        title={`${t('formSubmissions:previousSubmission')} (K)`}
                        onClick={() => step('previous')}
                      >
                        <ChevronLeftIcon className="size-4" />
                      </Button>
                      <ButtonGroupText
                        aria-live="polite"
                        className="bg-transparent font-normal text-muted-foreground"
                      >
                        {t('formSubmissions:positionOf', {
                          index: String(openIndex + 1),
                          total: String(sheetRows.length)
                        })}
                      </ButtonGroupText>
                      <Button
                        variant="outline"
                        size="icon-sm"
                        disabled={openIndex >= sheetRows.length - 1}
                        aria-label={t('formSubmissions:nextSubmission')}
                        title={`${t('formSubmissions:nextSubmission')} (J)`}
                        onClick={() => step('next')}
                      >
                        <ChevronRightIcon className="size-4" />
                      </Button>
                    </ButtonGroup>
                    <SheetTitle>
                      {openRow.formTitle ?? t('formSubmissions:deletedForm')}
                    </SheetTitle>
                    <SheetDescription>
                      {t('formSubmissions:received', {
                        when: new Date(openRow.receivedAt).toLocaleString(
                          i18n.language
                        )
                      })}
                    </SheetDescription>
                  </SheetHeader>
                  <div className="px-4 pb-6">
                    <SubmissionDetail
                      fields={openRow.fields}
                      emptyLabel={t('formSubmissions:noValues')}
                      orphanedLabel={t('formSubmissions:orphanedField')}
                      notificationIssue={openRow.notificationIssue}
                      notificationIssueMessage={
                        openRow.notificationIssue
                          ? notificationIssueMessage(
                              t,
                              openRow.notificationIssue
                            )
                          : undefined
                      }
                    />
                  </div>
                </>
              )}
            </SheetContent>
          </Sheet>
        </div>
      </Gutter>
    </div>
  );
};
