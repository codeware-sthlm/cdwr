import { CopyButton } from '@codeware/shared/ui/copy-button';
import { cn } from '@codeware/shared/util/ui';
import { Highlight, themes } from 'prism-react-renderer';
import React from 'react';

import { vsDarkAA, vsLightAA } from './accessible-themes';
import './shell-grammar';

export type Props = {
  code: string;
  language?: string;
  className?: string;
  theme?: keyof typeof themes;
  /** `docs` adds a header with the language and a copy button, and drops the line numbers */
  variant?: 'default' | 'docs';
};

/** Height in rem of the `docs` header; a clipped block counts it in its cut */
export const DOCS_HEADER_REM = 2.5;

const resolveTheme = (theme: keyof typeof themes) => {
  if (theme === 'vsLight') return vsLightAA;
  if (theme === 'vsDark') return vsDarkAA;
  return themes[theme];
};

/**
 * React code component for highlighting code blocks.
 *
 * Theme defaults to `vsLight`. `vsLight` and `vsDark` use contrast-safe copies
 * (see `accessible-themes`) so every token reaches WCAG AA; other themes are
 * used as shipped.
 *
 * @param props - The component props.
 * @returns A React component that renders a code block with syntax highlighting.
 */
export const Code: React.FC<Props> = ({
  code,
  language = '',
  className = '',
  theme = 'vsLight',
  variant = 'default'
}) => {
  if (!code) return null;

  if (variant === 'docs') {
    return (
      <Highlight code={code} language={language} theme={resolveTheme(theme)}>
        {({
          className: preClassName,
          getLineProps,
          getTokenProps,
          style,
          tokens
        }) => (
          <figure
            className={cn(
              'not-prose overflow-hidden rounded-xl border border-border',
              className
            )}
          >
            <div
              className="flex items-center justify-between border-b border-border bg-background pr-1.5 pl-4"
              style={{ height: `${DOCS_HEADER_REM}rem` }}
            >
              <span className="font-mono text-xs text-muted-foreground">
                {language || 'text'}
              </span>
              {/* Back in the header's flow instead of the corner of the panel */}
              <CopyButton code={code} className="static" />
            </div>
            <div className="overflow-x-auto">
              <pre
                className={`${preClassName} m-0 w-max min-w-full px-5 py-4 text-xs`}
                style={style}
              >
                {tokens.map((line, i) => (
                  <div
                    key={i}
                    {...getLineProps({ className: 'min-h-4', line })}
                  >
                    {line.map((token, key) => (
                      <span key={key} {...getTokenProps({ token })} />
                    ))}
                  </div>
                ))}
              </pre>
            </div>
          </figure>
        )}
      </Highlight>
    );
  }

  return (
    <div className={`relative ${className}`}>
      <Highlight code={code} language={language} theme={resolveTheme(theme)}>
        {({ className, getLineProps, getTokenProps, style, tokens }) => (
          // The code scrolls inside the gutter kept for the copy button, so a
          // long line never runs underneath it
          <pre
            className={`${className} rounded-lg border border-border py-4 pr-12 pl-4 text-xs`}
            style={style}
          >
            <div className="overflow-x-auto">
              {tokens.map((line, i) => (
                <div
                  key={i}
                  {...getLineProps({ className: 'table-row', line })}
                >
                  <span className="table-cell text-right text-muted-foreground select-none">
                    {i + 1}
                  </span>
                  <span className="table-cell pl-4">
                    {line.map((token, key) => (
                      <span key={key} {...getTokenProps({ token })} />
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </pre>
        )}
      </Highlight>
      <CopyButton code={code} />
    </div>
  );
};

export default Code;
