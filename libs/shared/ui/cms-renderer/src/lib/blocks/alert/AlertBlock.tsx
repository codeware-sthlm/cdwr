import {
  Alert,
  AlertDescription,
  AlertTitle
} from '@codeware/shared/ui/shadcn/components/alert';
import type { AlertBlock as AlertBlockProps } from '@codeware/shared/util/payload-types';
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical';
import { RichText as RichTextWithoutBlocks } from '@payloadcms/richtext-lexical/react';
import {
  Flame,
  Info,
  Lightbulb,
  MessageSquareWarning,
  TriangleAlert
} from 'lucide-react';

type Props = AlertBlockProps & {
  /**
   * Draws the body. `RichText` passes itself, so links keep the reader's
   * language; without it the body is drawn with the default converters, since
   * importing `RichText` here would close a cycle through its block converters.
   */
  renderContent?: (data: SerializedEditorState) => React.ReactNode;
};

const kinds = {
  note: { title: 'Note', Icon: Info, variant: 'default' },
  tip: { title: 'Tip', Icon: Lightbulb, variant: 'default' },
  important: {
    title: 'Important',
    Icon: MessageSquareWarning,
    variant: 'default'
  },
  warning: { title: 'Warning', Icon: TriangleAlert, variant: 'destructive' },
  caution: { title: 'Caution', Icon: Flame, variant: 'destructive' }
} as const;

/**
 * A GitHub-style alert: an icon and a title for the kind, then the body.
 *
 * Note, tip and important are drawn in the default style and told apart by
 * icon and title; warning and caution use the destructive colour.
 */
export const AlertBlock: React.FC<Props> = ({
  kind,
  content,
  renderContent
}) => {
  const { title, Icon, variant } = kinds[kind ?? 'note'] ?? kinds.note;
  const data = content as unknown as SerializedEditorState;

  return (
    <Alert variant={variant} className="not-prose p-4" data-kind={kind}>
      <Icon aria-hidden />
      <AlertTitle>{title}</AlertTitle>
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
