import { Button } from '@codeware/shared/ui/shadcn/components/button';

/** The reasons of a decision as one pill each, after a lead-in; one click picks one. The reel's No and a Sentry card's Dismiss share it */
export const ReasonPills = <W extends string>({
  lead,
  words,
  disabled,
  onPick
}: {
  lead: string;
  words: readonly W[];
  disabled: boolean;
  onPick: (word: W) => void;
}) => (
  <>
    <span className="pr-0.5 text-xs text-muted-foreground">{lead}</span>
    {words.map((w) => (
      <Button
        key={w}
        type="button"
        variant="outline"
        size="sm"
        className="rounded-full"
        disabled={disabled}
        onClick={() => onPick(w)}
      >
        {w}
      </Button>
    ))}
  </>
);
