'use client';
import { Code } from '@codeware/shared/ui/code';
import type { MermaidBlock as MermaidBlockProps } from '@codeware/shared/util/payload-types';
import { useEffect, useId, useState } from 'react';

type Props = MermaidBlockProps;

/**
 * A Mermaid diagram.
 *
 * The source is drawn as code first, so the server render and a reader without
 * scripts have something to read. In the browser the diagram is drawn from it
 * and takes its place; if drawing fails, the source stays.
 *
 * Mermaid is loaded only here, when a page has the block, and runs in strict
 * mode, which sanitises the svg it returns.
 */
export const MermaidBlock: React.FC<Props> = ({ code, caption }) => {
  const id = `mermaid-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;
  // The svg belongs to the source it was drawn from, so changed source shows
  // as code until its own diagram is drawn, or for good when drawing fails
  const [drawn, setDrawn] = useState<{ code: string; svg: string } | null>(
    null
  );
  const svg = drawn?.code === code ? drawn.svg : null;

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const { default: mermaid } = await import('mermaid');
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
      const result = await mermaid.render(id, code);
      if (!cancelled) setDrawn({ code, svg: result.svg });
    })().catch(() => {
      // Keep showing the source, and drop what mermaid left in the body while
      // drawing, its error graphic included
      document.getElementById(`d${id}`)?.remove();
      document.getElementById(id)?.remove();
    });

    return () => {
      cancelled = true;
    };
  }, [id, code]);

  return (
    <figure>
      {svg ? (
        <div
          data-testid="mermaid-diagram"
          className="flex justify-center overflow-x-auto [&_svg]:h-auto [&_svg]:max-w-full"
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
