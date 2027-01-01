import { CopyButton } from '@codeware/shared/ui/copy-button';
import { mailtoHref, telHref } from '@codeware/shared/util/pure';
import type { ReactNode } from 'react';

import type { TourSignupStatus } from './tour-signup-row';

export type TourSignupDetailProps = {
  name: string;
  email: string;
  phone?: string | null;
  people: number;
  status: TourSignupStatus;
  queuePosition?: number | null;
  /** Pre-formatted timestamps; the panel owns date formatting */
  signedUpLabel: string;
  statusChangedLabel?: string | null;
  termsAcceptedLabel?: string | null;
  anonymized?: boolean;
  labels: {
    name: string;
    email: string;
    phone: string;
    /** Accessible names for the copy buttons */
    copyEmail: string;
    copyPhone: string;
    people: string;
    status: string;
    queuePosition: string;
    signedUp: string;
    statusChanged: string;
    termsAccepted: string;
    statusValue: Record<TourSignupStatus, string>;
    anonymized: string;
    notes: string;
  };
  /** Notes editor supplied by the panel — the only editable part */
  notesField?: ReactNode;
};

/**
 * One signup in full, as label/value pairs, with the guide's notes below.
 *
 * Everything but the notes is read-only here. A signup is editable — unlike a
 * form submission — but the moves that matter (promote, cancel) change
 * capacity, so they belong to the panel's buttons where they can be refused
 * with a reason, not to a free-text field.
 *
 * Hook-free so it renders on either side of the client boundary.
 */
export function TourSignupDetail({
  name,
  email,
  phone,
  people,
  status,
  queuePosition,
  signedUpLabel,
  statusChangedLabel,
  termsAcceptedLabel,
  anonymized = false,
  labels,
  notesField
}: TourSignupDetailProps) {
  const phoneHref = phone ? telHref(phone) : null;
  const rows: Array<[string, ReactNode]> = [
    [labels.name, anonymized ? labels.anonymized : name],
    [
      labels.email,
      anonymized || !email.trim() ? (
        '—'
      ) : (
        <ContactValue
          href={mailtoHref(email)}
          text={email}
          copyLabel={labels.copyEmail}
        />
      )
    ],
    [
      labels.phone,
      anonymized || !phone || !phoneHref ? (
        '—'
      ) : (
        <ContactValue
          href={phoneHref}
          text={phone}
          copyLabel={labels.copyPhone}
        />
      )
    ],
    [labels.people, String(people)],
    [labels.status, labels.statusValue[status]],
    ...(status === 'waiting' && typeof queuePosition === 'number'
      ? [[labels.queuePosition, `#${queuePosition}`] satisfies [string, string]]
      : []),
    [labels.signedUp, signedUpLabel],
    ...(statusChangedLabel
      ? [[labels.statusChanged, statusChangedLabel] satisfies [string, string]]
      : []),
    // Absent rather than "—": a signup taken before terms were configured
    // never had anything to accept, and an empty date would read as a refusal
    ...(termsAcceptedLabel
      ? [[labels.termsAccepted, termsAcceptedLabel] satisfies [string, string]]
      : [])
  ];

  return (
    <div className="flex flex-col gap-6">
      <dl className="divide-y divide-border">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="grid gap-1 py-3 sm:grid-cols-[minmax(0,12rem)_1fr] sm:gap-4"
          >
            <dt className="text-sm font-medium text-muted-foreground">
              {label}
            </dt>
            <dd className="text-sm break-words text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {notesField && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-muted-foreground">
            {labels.notes}
          </span>
          {notesField}
        </div>
      )}
    </div>
  );
}

/** A `mailto:` or `tel:` link with a copy button beside it */
function ContactValue({
  href,
  text,
  copyLabel
}: {
  href: string;
  text: string;
  copyLabel: string;
}) {
  return (
    <span className="flex items-center gap-1">
      <a
        href={href}
        className="text-link break-all underline-offset-2 hover:underline"
      >
        {text}
      </a>
      <CopyButton code={text} label={copyLabel} className="static size-7" />
    </span>
  );
}
