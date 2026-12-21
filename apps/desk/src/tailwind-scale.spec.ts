import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// The desk draws on the Tailwind scale and the theme tokens, never on a value made up in a class:
// no `text-[12px]`, `gap-[var(--gap)]`, `max-[600px]:hidden` or `[&>a]:underline`. A value the scale
// lacks is added to the theme in styles.css and used by its name.

/**
 * The files of old views not yet rebuilt that still carry arbitrary values. The list only shrinks:
 * a file that no longer has any is removed from it, and none is added.
 */
const KNOWN_EXCEPTIONS: readonly string[] = [
  'desk/components/settings.tsx',
  'desk/components/sheet.tsx'
];

const ROOT = import.meta.dirname;

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !/\.spec\./.test(e.name) ? [path] : [];
  });

/**
 * Whether a class token is an arbitrary value, variant or property: `text-[12px]`, `gap-(--gap)`,
 * `max-[600px]:hidden`, `[&>a]:x`, `[&_[data-slot=x]]:p-0`, `[mask-type:luminance]`. The token is
 * split at its top-level colons, so brackets and parentheses nest.
 */
const isArbitrary = (token: string): boolean => {
  if (/-\[|-\(--/.test(token)) return true;
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < token.length; i++) {
    const c = token[i];
    if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === ':' && depth === 0) {
      parts.push(token.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(token.slice(from));
  return parts.some((part, n) =>
    part.startsWith('[')
      ? n < parts.length - 1 || /^\[[\w-]+:/.test(part)
      : false
  );
};

/** Calls whose arguments are class text */
const CLASS_CALLS = new Set(['cn', 'cx', 'cva', 'clsx', 'twMerge']);
const CLASS_NAMES = new Set(['className', 'class']);

const nameOf = (n: ts.Node | undefined): string =>
  n && (ts.isIdentifier(n) || ts.isStringLiteral(n)) ? n.text : '';

/** One class: a utility name with its variants, values and brackets; a pattern such as `^COD-[0-9]+$` is none */
const UTILITY = /^[!-]?[a-z@*[(][\w\-:/.[\]()&=%#,'"*>]*$/;

/** Text outside a class context that reads as classes all through, as a bare constant of them does */
const looksLikeClasses = (text: string): boolean => {
  const tokens = text.split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((t) => UTILITY.test(t));
};

/** The delimiters a literal's raw text starts and ends with */
const delimiters = (node: ts.Node): [number, number] =>
  ts.isTemplateHead(node) || ts.isTemplateMiddle(node)
    ? [1, 2]
    : ts.isTemplateTail(node)
      ? [1, 1]
      : [1, 1];

/**
 * The arbitrary class tokens of source text as `line: token`. A literal is read when it sits in a
 * class context (a `className` attribute or property, or an argument of `cn(`, `cx(`, `cva(` and the
 * like, the cva config included), or when every word of it looks like a utility, as a constant of
 * classes does. A pattern such as `^COD-[0-9]+$` is never taken for a class.
 */
export const arbitraryIn = (text: string, file = 'x.tsx'): string[] => {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node, inClass: boolean): void => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      const raw = node.getText(sf);
      const [open, close] = delimiters(node);
      const inner = raw.slice(open, raw.length - close);
      const startLine =
        sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      for (const m of inClass || looksLikeClasses(inner)
        ? inner.matchAll(/\S+/g)
        : []) {
        if (!isArbitrary(m[0])) continue;
        const before = raw.slice(0, open + (m.index ?? 0));
        found.push(
          `${startLine + (before.match(/\n/g) ?? []).length}: ${m[0]}`
        );
      }
    }
    const here =
      inClass ||
      (ts.isJsxAttribute(node) && CLASS_NAMES.has(nameOf(node.name))) ||
      (ts.isPropertyAssignment(node) && CLASS_NAMES.has(nameOf(node.name))) ||
      (ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        CLASS_CALLS.has(node.expression.text));
    ts.forEachChild(node, (child) =>
      // A call's own callee is not class text; its arguments are
      visit(child, here)
    );
  };
  visit(sf, false);
  return found;
};

/** The utilities that are a single plain word, so a constant of one alone is still classes */
const BARE = new Set([
  'flex',
  'grid',
  'block',
  'inline',
  'hidden',
  'contents',
  'truncate',
  'underline',
  'uppercase',
  'italic',
  'border',
  'rounded',
  'shadow',
  'relative',
  'absolute',
  'fixed',
  'sticky',
  'grow',
  'shrink'
]);

/** A constant's name in capitals, as `ROW` or `PANE_LIST` */
const UPPER_CASE = /^[A-Z][A-Z0-9_]*$/;

/**
 * Whether text is a list of classes for a constant: every word a utility, and among several one with
 * a dash, a variant, a bracket or a slash, so lowercase copy (`no data yet`, `pending: soon`) is none;
 * a single word needs a variant or a number (`mr-1.5`, `xl:hidden`) or to be a bare utility (`flex`),
 * so a key such as `any` is none.
 * A selector list (`button, a[href]`) is none either: a class never ends in a comma. Tone maps and
 * `buttonVariants` calls are out of its reach on purpose.
 */
const isClassList = (text: string): boolean => {
  const tokens = text.split(/\s+/).filter(Boolean);
  return (
    looksLikeClasses(text) &&
    !tokens.some((t) => t.endsWith(',')) &&
    (tokens.length > 1
      ? tokens.some((t) => /[-[@/]|:\S/.test(t))
      : /:\S|-\d/.test(tokens[0]) || BARE.has(tokens[0]))
  );
};

/**
 * The top-level UPPER_CASE constants of a `.tsx` file whose value is a string of classes, as
 * `line: NAME`. Classes belong in a small component named for what it draws, or in the one element
 * that uses them, never in a constant. A constant of copy, a selector or a key is no finding.
 */
export const classConstantsIn = (text: string, file = 'x.tsx'): string[] => {
  if (!file.endsWith('.tsx')) return [];
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  return sf.statements.flatMap((s) =>
    ts.isVariableStatement(s) && s.declarationList.flags & ts.NodeFlags.Const
      ? s.declarationList.declarations.flatMap((d) => {
          const name = nameOf(d.name);
          const init = d.initializer;
          const value = !init
            ? null
            : ts.isStringLiteral(init) ||
                ts.isNoSubstitutionTemplateLiteral(init)
              ? init.text
              : ts.isTemplateExpression(init)
                ? [
                    init.head.text,
                    ...init.templateSpans.map((t) => t.literal.text)
                  ].join(' ')
                : null;
          return UPPER_CASE.test(name) && value !== null && isClassList(value)
            ? [
                `${sf.getLineAndCharacterOfPosition(d.getStart(sf)).line + 1}: ${name}`
              ]
            : [];
        })
      : []
  );
};

const findings = (file: string): string[] =>
  arbitraryIn(readFileSync(file, 'utf8'), file);

const scan = sources(ROOT).map((file) => ({
  name: relative(ROOT, file).split(sep).join('/'),
  found: findings(file),
  constants: classConstantsIn(readFileSync(file, 'utf8'), file)
}));

describe('the Tailwind scale', () => {
  it('has no arbitrary value outside the known exceptions', () => {
    const offenders = scan
      .filter((f) => f.found.length && !KNOWN_EXCEPTIONS.includes(f.name))
      .flatMap((f) => f.found.map((x) => `${f.name}:${x}`));
    expect(
      offenders,
      'Use a scale step or a theme token; a missing value goes into the theme in styles.css, named'
    ).toEqual([]);
  });

  it('lists only files that still have one', () => {
    const clean = KNOWN_EXCEPTIONS.filter(
      (name) => !scan.some((f) => f.name === name && f.found.length)
    );
    expect(
      clean,
      'These files have no arbitrary value any more: remove them from KNOWN_EXCEPTIONS'
    ).toEqual([]);
  });

  it('has no UPPER_CASE constant of classes', () => {
    expect(
      scan.flatMap((f) => f.constants.map((x) => `${f.name}:${x}`)),
      'Draw the classes in a small component named for what it is, or put them on the one element that uses them'
    ).toEqual([]);
  });

  it('takes a constant of classes for one, and copy, selectors and keys for none', () => {
    const src = [
      "const ROW = 'flex items-start gap-4 border-t py-3';",
      "export const GAP = 'mr-1.5';",
      'const LIST = `@container flex ${OWN}`;',
      "const FLEX = 'flex';",
      "const NOTE_TEXT = 'No activity yet. The scheduler publishes it after its next run.';",
      'const CONTROLS = \'button, a[href], [role="tab"]\';',
      'const BADGE = \'[data-slot="badge"]\';',
      "const ANY = 'any';",
      "const EMPTY = 'no data yet';",
      "const PENDING = 'pending: the next tick';",
      "const PHONE = '(max-width: 600px)';",
      "const row = 'flex items-start gap-4';",
      "const X = cn('flex gap-2');"
    ].join('\n');
    expect(classConstantsIn(src)).toEqual([
      '1: ROW',
      '2: GAP',
      '3: LIST',
      '4: FLEX'
    ]);
    expect(classConstantsIn(src, 'x.ts')).toEqual([]);
  });

  it('spots the shapes it exists for', () => {
    for (const token of [
      'text-[12px]',
      'gap-[var(--gap)]',
      'gap-(--gap)',
      'text-(--x)',
      'max-(--bp):hidden',
      'max-[600px]:hidden',
      '[&>a]:underline',
      '[&_[data-slot=x]]:p-0',
      'hover:[&>a]:underline',
      '[mask-type:luminance]',
      '*:data-[slot=x]:bg-warn'
    ])
      expect(isArbitrary(token), token).toBe(true);
    for (const token of [
      'text-xs',
      'md:grid-cols-5',
      'size-4.5',
      '[contenteditable=""],',
      '[contenteditable="true"]',
      'bg-warn/12',
      'sidebar-icon:hidden'
    ])
      expect(isArbitrary(token), token).toBe(false);
  });

  it('reads class text only, with the line of each token', () => {
    const src = [
      'const a = <p className="p-1',
      '  text-[12px]" />;',
      "const b = cn('flex', cond && 'gap-(--gap)');",
      'const c = cva(`x`, { variants: { v: { a: "[&_[data-slot=x]]:p-0" } } });',
      'const d = clsx(`a max-[600px]:hidden`);',
      "const e = /^COD-[0-9]+$/.test('^COD-[0-9]+$');",
      'const f = \'[contenteditable=""]\';',
      "const g = { className: 'w-[3px]' };"
    ].join('\n');
    expect(arbitraryIn(src)).toEqual([
      '2: text-[12px]',
      '3: gap-(--gap)',
      '4: [&_[data-slot=x]]:p-0',
      '5: max-[600px]:hidden',
      '8: w-[3px]'
    ]);
  });
});
