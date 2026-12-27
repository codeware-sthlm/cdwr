import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Field,
  FieldError,
  FieldLabel
} from '@codeware/shared/ui/shadcn/components/field';
import { Input } from '@codeware/shared/ui/shadcn/components/input';
import { cn } from '@codeware/shared/util/ui';
import {
  type ComponentProps,
  type FormEvent,
  useEffect,
  useRef,
  useState
} from 'react';

import {
  type Settings,
  type SettingsField,
  type SettingsIssue,
  validateSettings
} from '../../settings';

import { PushRow } from './push-row';

export type SettingsOptions = {
  /** What the form starts with; null on the first run */
  current: Settings | null;
  /** Checks the live connection; returns the fields that failed */
  verify: (settings: Settings) => Promise<SettingsIssue[]>;
  /** Stores the settings and starts the data layer on them */
  onSaved: (settings: Settings) => Promise<void>;
};

export const SETTINGS_TITLE = 'Settings';
export const SETTINGS_SUB =
  'Kept on this computer. The desk reads Linear and Supabase with them.';

const Note = ({ className, ...props }: ComponentProps<'p'>) => (
  <p {...props} className={cn(className, 'text-sm text-muted-foreground')} />
);

type FieldSpec = {
  field: SettingsField;
  label: string;
  secret: boolean;
  placeholder: string;
};

const FIELD_SPECS: readonly FieldSpec[] = [
  {
    field: 'linearKey',
    label: 'Linear API key',
    secret: true,
    placeholder: 'lin_api_…'
  },
  {
    field: 'supabaseUrl',
    label: 'Supabase project URL',
    secret: false,
    placeholder: 'https://<project-ref>.supabase.co'
  },
  {
    field: 'supabaseAnonKey',
    label: 'Supabase anon key',
    secret: true,
    placeholder: 'eyJ… or sb_publishable_…'
  },
  {
    field: 'controlToken',
    label: 'Desk control token (optional)',
    secret: true,
    placeholder: 'Empty keeps the desk read-only'
  }
];

const blank = (current: Settings | null): Record<SettingsField, string> => ({
  linearKey: current?.linearKey ?? '',
  supabaseUrl: current?.supabaseUrl ?? '',
  supabaseAnonKey: current?.supabaseAnonKey ?? '',
  controlToken: current?.controlToken ?? ''
});

/** The settings form: validated here, checked against the live services, then saved and closed */
export const SettingsForm = ({
  current,
  verify,
  onSaved,
  onDone,
  onNotices,
  autoFocus
}: SettingsOptions & {
  /** Focus the first field on mount; false where a soft keyboard would cover the sheet */
  autoFocus: boolean;
  onDone: () => void;
  /** Opens Activity › Notices, where the Slack level and mute are */
  onNotices: () => void;
}) => {
  const [values, setValues] = useState(() => blank(current));
  const [issues, setIssues] = useState<SettingsIssue[]>([]);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const inputs = useRef(new Map<SettingsField, HTMLInputElement>());
  // Starts on the first field when `autoFocus`; a soft keyboard would cover the sheet.
  // After that, focus moves to the first field with an issue once it shows, and scrolls into view
  const [focusOn, setFocusOn] = useState<{
    field: SettingsField;
    scroll: boolean;
  } | null>(() => (autoFocus ? { field: 'linearKey', scroll: false } : null));

  useEffect(() => {
    if (!focusOn) return;
    const el = inputs.current.get(focusOn.field);
    el?.focus();
    if (focusOn.scroll) el?.scrollIntoView({ block: 'nearest' });
    setFocusOn(null);
  }, [focusOn]);

  const showIssues = (next: SettingsIssue[]) => {
    setIssues(next);
    if (next.length > 0) setFocusOn({ field: next[0].field, scroll: true });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    showIssues([]);
    const check = validateSettings(values);
    if (!check.ok) {
      showIssues(check.issues);
      return;
    }
    setBusy(true);
    setStatus('Checking the connection…');
    void (async () => {
      try {
        const found = await verify(check.settings);
        if (found.length > 0) {
          setStatus('');
          showIssues(found);
          return;
        }
        await onSaved(check.settings);
        setStatus('');
        onDone();
      } catch (error) {
        setStatus(
          error instanceof Error
            ? `Could not save: ${error.message}`
            : 'Could not save.'
        );
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <form className="settings grid gap-[14px]" noValidate onSubmit={submit}>
      <Note className="settings-note">
        Create a personal API key in Linear (Settings → Account → Security &
        access). Give it write scope (or issues:create) to use Label
        agent:ready; a read-only key works for everything else.
      </Note>
      <Note className="settings-note">
        The anon key is in the Supabase project agent-queue, under Project
        Settings → API.
      </Note>
      <Note className="settings-note">
        The control token lets this desk pause, run and limit the queue. It is
        the device token whose hash is in DESK_CONTROL_TOKENS; leave it empty to
        only watch.
      </Note>
      {FIELD_SPECS.map(({ field, label, secret, placeholder }) => {
        const issue = issues.find((i) => i.field === field);
        const id = `settings-${field}`;
        return (
          <Field key={field} className="gap-1" data-invalid={Boolean(issue)}>
            <FieldLabel htmlFor={id} className="text-[0.8rem] font-semibold">
              {label}
            </FieldLabel>
            <Input
              id={id}
              ref={(el) => {
                if (el) inputs.current.set(field, el);
              }}
              type={secret && !shown ? 'password' : 'text'}
              value={values[field]}
              onChange={(e) =>
                setValues((v) => ({ ...v, [field]: e.target.value }))
              }
              placeholder={placeholder}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-invalid={issue ? true : undefined}
              className="h-auto bg-background px-2.5 py-2 font-mono text-base md:text-sm"
            />
            {issue && (
              <FieldError className="text-sm text-bad-text">
                {issue.message}
              </FieldError>
            )}
          </Field>
        );
      })}
      <PushRow current={current} />
      <div className="settings-actions flex gap-[10px]">
        <Button type="submit" disabled={busy}>
          Save
        </Button>
        <Button
          type="button"
          variant="outline"
          aria-pressed={shown}
          onClick={() => setShown((s) => !s)}
        >
          {shown ? 'Hide keys' : 'Show keys'}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            onDone();
            onNotices();
          }}
        >
          Slack notices
        </Button>
      </div>
      <Note className="settings-status" role="status">
        {status}
      </Note>
    </form>
  );
};
