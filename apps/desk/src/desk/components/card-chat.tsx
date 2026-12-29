import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { cn } from '@codeware/shared/util/ui';
import { MessageCircle } from 'lucide-react';

import type { ChatThreadRow } from '../../supabase';
import { plural } from '../format';
import { cardThreads } from '../view/card-threads';
import type { Press } from '../view/needs-buttons';

/**
 * A card's chat icon: shown when a chat thread names the card's `id` first, with the count beside it
 * when there are more. It opens the newest open thread, else the newest closed one read-only.
 * Nothing without a thread. The click stays on the icon, so the card under it is not also selected;
 * keys still reach the page, so Escape closes a pane.
 */
export const CardChat = ({
  id,
  threads,
  onPress,
  className
}: {
  /** The ticket the card names */
  id: string;
  /** The chat's threads; empty while unread */
  threads: readonly ChatThreadRow[];
  onPress: (press: Press) => void;
  className?: string;
}) => {
  const { count, press } = cardThreads(threads, id);
  if (press === null) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size={count > 1 ? 'xs' : 'icon-xs'}
      className={cn('card-chat flex-none text-muted-foreground', className)}
      aria-label={`Open chat about ${id}`}
      title={plural(count, 'chat thread', 'chat threads')}
      data-card-chat={id}
      onClick={(e) => {
        e.stopPropagation();
        onPress(press);
      }}
    >
      <MessageCircle />
      {count > 1 ? <span className="font-mono">{count}</span> : null}
    </Button>
  );
};
