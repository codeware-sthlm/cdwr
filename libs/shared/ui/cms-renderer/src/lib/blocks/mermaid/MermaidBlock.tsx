'use client';
import { Code } from '@codeware/shared/ui/code';
import type { MermaidBlock as MermaidBlockProps } from '@codeware/shared/util/payload-types';
import { cn } from '@codeware/shared/util/ui';
import { useEffect, useId, useRef, useState } from 'react';

import { usePayload } from '../../providers/PayloadProvider';

import { mermaidThemeVariables } from './mermaid-theme';

type Props = MermaidBlockProps & {
  variant?: 'default' | 'docs';
};

/**
 * Mermaid's configuration is global and its render is queued, so a block
 * initialises and renders in one turn of this chain, or another block's
 * variables would be drawn with.
 */
let drawing: Promise<unknown> = Promise.resolve();

const inTurn = <T,>(task: () => Promise<T>): Promise<T> => {
  const turn = drawing.then(task, task);
  drawing = turn.catch(() => undefined);
  return turn;
};

let draws = 0;

/**
 * A Mermaid diagram.
 *
 * The source is drawn as code first, so the server render and a reader without
 * scripts have something to read. In the browser the diagram is drawn from it
 * and takes its place; if drawing fails, the source stays.
 *
 * The `docs` variant draws the diagram in the colours of the site's tokens, in
 * a frame, and draws it again when the color scheme or the theme changes, the
 * previous drawing staying until then.
 *
 * Mermaid is loaded only here, when a page has the block, and runs in strict
 * mode, which sanitises the svg it returns.
 */
export const MermaidBlock: React.FC<Props> = ({
  code,
  caption,
  variant = 'default'
}) => {
  const id = `mermaid-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;
  const { resolvedColorScheme, theme } = usePayload();
  const docs = variant === 'docs';
  // What a docs diagram is drawn in, so a change of it draws again
  const look = docs ? `${theme}/${resolvedColorScheme ?? 'light'}` : '';
  const figureRef = useRef<HTMLElement>(null);
  // The svg belongs to the source it was drawn from, so changed source shows
  // as code until its own diagram is drawn, or for good when drawing fails
  const [drawn, setDrawn] = useState<{ code: string; svg: string } | null>(
    null
  );
  const svg = drawn?.code === code ? drawn.svg : null;

  useEffect(() => {
    let cancelled = false;
    // Each draw has an id of its own, so a cancelled one cleans up after itself
    // only
    const renderId = `${id}-${(draws += 1)}`;

    (async () => {
      const { default: mermaid } = await import('mermaid');
      if (cancelled) return;

      const result = await inTurn(async () => {
        if (cancelled) return null;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          ...(docs &&
            figureRef.current && {
              theme: 'base',
              themeVariables: mermaidThemeVariables(figureRef.current)
            })
        });
        return mermaid.render(renderId, code);
      });
      if (result && !cancelled) setDrawn({ code, svg: result.svg });
    })().catch(() => {
      if (cancelled) return;
      // Keep showing the source, and drop what mermaid left in the body while
      // drawing, its error graphic included
      document.getElementById(`d${renderId}`)?.remove();
      document.getElementById(renderId)?.remove();
    });

    return () => {
      cancelled = true;
    };
  }, [id, code, docs, look]);

  return (
    <figure ref={figureRef}>
      {svg ? (
        <div
          data-testid="mermaid-diagram"
          className={cn(
            'flex justify-center overflow-x-auto [&_svg]:h-auto [&_svg]:max-w-full',
            docs && 'rounded-lg border bg-muted p-4'
          )}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <>
          <div className="dark:hidden">
            <Code
              code={code}
              language="text"
              theme="vsLight"
              className="w-full"
            />
          </div>
          <div className="hidden dark:block">
            <Code
              code={code}
              language="text"
              theme="vsDark"
              className="w-full"
            />
          </div>
        </>
      )}
      {caption && (
        <figcaption className="mt-3 text-center text-sm text-muted-foreground">
          {caption}
        </figcaption>
      )}
    </figure>
  );
};
