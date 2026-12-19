import { Code, DOCS_HEADER_REM } from '@codeware/shared/ui/code';
import type { CodeBlock as CodeBlockProps } from '@codeware/shared/util/payload-types';

import { InlineText } from '../../utils/InlineText';

import { CollapsibleCode } from './CollapsibleCode';

type Props = CodeBlockProps & {
  /** `docs` gives the code a header with the language and a copy button */
  variant?: 'default' | 'docs';
};

/**
 * Drawn in both highlight themes, with CSS showing the one that fits.
 *
 * The scheme is not known on the server when a visitor follows their system
 * setting, so choosing a theme in render drew the light one there and the dark
 * one in the browser, and React does not repair attributes on hydration. The
 * `dark:` variant also follows a strong band, which the page's scheme did not.
 *
 * As wide as the column, scrolling when a line is longer. An optional header
 * sits above it, and long code can be cut off to a number of lines.
 */
export const CodeBlock: React.FC<Props> = ({
  eyebrow,
  heading,
  intro,
  code,
  language,
  visibleLines,
  variant = 'default'
}) => (
  // The docs margin sits outside the clipped box, so it never eats a line
  <div className={variant === 'docs' ? 'my-5' : undefined}>
    {(eyebrow || heading || intro) && (
      <div className="mb-6 max-w-xl">
        {eyebrow && (
          <p className="text-sm font-semibold tracking-[0.14em] text-core-link uppercase">
            {eyebrow}
          </p>
        )}
        {heading && (
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-core-headline first:mt-0">
            {heading}
          </h2>
        )}
        {intro && (
          <p className="mt-3.5 text-base leading-relaxed whitespace-pre-line text-muted-foreground first:mt-0">
            <InlineText text={intro} />
          </p>
        )}
      </div>
    )}
    <CollapsibleCode
      lineCount={code?.split('\n').length ?? 0}
      visibleLines={visibleLines}
      headerRem={variant === 'docs' ? DOCS_HEADER_REM : 0}
    >
      <div className="dark:hidden">
        <Code
          code={code}
          language={language}
          theme="vsLight"
          className="w-full"
          variant={variant}
        />
      </div>
      <div className="hidden dark:block">
        <Code
          code={code}
          language={language}
          theme="vsDark"
          className="w-full"
          variant={variant}
        />
      </div>
    </CollapsibleCode>
  </div>
);
