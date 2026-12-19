import {
  Alert,
  AlertDescription,
  AlertTitle
} from '@codeware/shared/ui/shadcn/components/alert';
import { type TranslationKey, t } from '@codeware/shared/util/i18n';
import type { AlertBlock as AlertBlockProps } from '@codeware/shared/util/payload-types';
import { cn } from '@codeware/shared/util/ui';
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical';
import { RichText as RichTextWithoutBlocks } from '@payloadcms/richtext-lexical/react';
import { cva } from 'class-variance-authority';
import {
  Flame,
  Info,
  Lightbulb,
  MessageSquareWarning,
  TriangleAlert
} from 'lucide-react';

import { usePayload } from '../../providers/PayloadProvider';

type Props = AlertBlockProps & {
  /** `docs` gives each kind its own colour and an accent bar */
  variant?: 'default' | 'docs';
  /**
   * Draws the body. `RichText` passes itself, so links keep the reader's
   * language; without it the body is drawn with the default converters, since
   * importing `RichText` here would close a cycle through its block converters.
   */
  renderContent?: (data: SerializedEditorState) => React.ReactNode;
};

const kinds = {
  note: { title: 'alert.note', Icon: Info, variant: 'default' },
  tip: { title: 'alert.tip', Icon: Lightbulb, variant: 'default' },
  important: {
    title: 'alert.important',
    Icon: MessageSquareWarning,
    variant: 'default'
  },
  warning: {
    title: 'alert.warning',
    Icon: TriangleAlert,
    variant: 'destructive'
  },
  caution: { title: 'alert.caution', Icon: Flame, variant: 'destructive' }
} as const satisfies Record<
  string,
  {
    title: TranslationKey;
    Icon: React.ElementType;
    variant: 'default' | 'destructive';
  }
>;

/** An accent bar and a tint per kind, from theme tokens */
const docsAlert = cva('rounded-md border-l-3', {
  variants: {
    kind: {
      note: 'border-primary/30 border-l-primary bg-primary/5 *:[svg]:text-primary',
      tip: 'border-(color:--success-subtle)/30 border-l-(color:--success-subtle) bg-(--success-subtle)/5 *:[svg]:text-(--success-subtle)',
      important:
        'border-(color:--important-subtle)/30 border-l-(color:--important-subtle) bg-(--important-subtle)/5 *:[svg]:text-(--important-subtle)',
      warning:
        'border-(color:--warning-subtle)/30 border-l-(color:--warning-subtle) bg-(--warning-subtle)/5 *:[svg]:text-(--warning-subtle)',
      caution:
        'border-(color:--destructive-subtle)/30 border-l-(color:--destructive-subtle) bg-(--destructive-subtle)/5 *:[svg]:text-(--destructive-subtle)'
    } satisfies Record<keyof typeof kinds, string>
  }
});

/**
 * A GitHub-style alert: an icon and a title for the kind, then the body.
 *
 * Note, tip and important are drawn in the default style and told apart by
 * icon and title; warning and caution use the destructive colour. In the
 * `docs` variant every kind has a colour and an accent bar of its own.
 */
export const AlertBlock: React.FC<Props> = ({
  kind,
  content,
  renderContent,
  variant: look = 'default'
}) => {
  const { locale } = usePayload();
  const resolved = kind && Object.hasOwn(kinds, kind) ? kind : 'note';
  const { title, Icon, variant } = kinds[resolved];
  const data = content as unknown as SerializedEditorState;
  const docs = look === 'docs';

  return (
    <Alert
      variant={docs ? 'default' : variant}
      className={cn('not-prose p-4', docs && docsAlert({ kind: resolved }))}
      data-kind={kind}
    >
      <Icon aria-hidden />
      <AlertTitle className={cn(docs && 'font-semibold text-foreground')}>
        {t(locale, title)}
      </AlertTitle>
      <AlertDescription className="text-inherit">
        {renderContent ? (
          renderContent(data)
        ) : (
          <RichTextWithoutBlocks data={data} />
        )}
      </AlertDescription>
    </Alert>
  );
};
