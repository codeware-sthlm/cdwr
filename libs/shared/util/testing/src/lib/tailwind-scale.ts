import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// A UI project draws on the Tailwind scale and the theme tokens, never on a value made up in a class:
// no `text-[12px]`, `gap-[var(--gap)]`, `max-[600px]:hidden` or `[&>a]:underline`. A value the scale
// lacks is added to the theme and used by its name.
//
// Every UI project with a test target calls `scaleSpec` from a `tailwind-scale.spec.ts` of its own.
// Left out: `libs/shared/ui/shadcn`, upstream code that `nx shadcn:add` rewrites with arbitrary
// values, and `libs/shared/ui/image-crop` and `libs/shared/ui/seed-icon-studio`, which have no test
// target.

/** The `.ts` and `.tsx` files under `dir`, spec files skipped */
export const sources = (dir: string): string[] =>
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
export const isArbitrary = (token: string): boolean => {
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

/** The text of a string or template literal, its substitutions left out; null for anything else */
const literalText = (node: ts.Node): string | null =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
    ? node.text
    : ts.isTemplateExpression(node)
      ? [node.head.text, ...node.templateSpans.map((t) => t.literal.text)].join(
          ' '
        )
      : null;

/** An expression without its `as`, `satisfies` and parentheses */
const unwrap = (node: ts.Expression): ts.Expression =>
  ts.isAsExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isParenthesizedExpression(node)
    ? unwrap(node.expression)
    : node;

/**
 * Whether a constant's value is classes: a string of them, or an object literal with a string of them
 * among its values, as a map of breakpoint classes is. A map of tone words is none.
 */
const holdsClasses = (init: ts.Expression): boolean => {
  const value = unwrap(init);
  if (ts.isObjectLiteralExpression(value))
    return value.properties.some((p) => {
      if (!ts.isPropertyAssignment(p)) return false;
      const text = literalText(unwrap(p.initializer));
      return text !== null && isClassList(text);
    });
  const text = literalText(value);
  return text !== null && isClassList(text);
};

/**
 * The top-level UPPER_CASE constants of a `.tsx` file whose value is a string of classes, or an object
 * holding one, as `line: NAME`. Classes belong in a small component named for what it draws, or in the
 * one element that uses them, never in a constant. A constant of copy, a selector or a key is no
 * finding. The desk's breakpoint map lives in a `.ts` file, out of reach by its extension.
 */
export const classConstantsIn = (text: string, file = 'x.tsx'): string[] => {
  if (!file.endsWith('.tsx')) return [];
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  return sf.statements.flatMap((s) =>
    ts.isVariableStatement(s) && s.declarationList.flags & ts.NodeFlags.Const
      ? s.declarationList.declarations.flatMap((d) => {
          const name = nameOf(d.name);
          const init = d.initializer;
          return UPPER_CASE.test(name) && init && holdsClasses(init)
            ? [
                `${sf.getLineAndCharacterOfPosition(d.getStart(sf)).line + 1}: ${name}`
              ]
            : [];
        })
      : []
  );
};

/** A source file's name relative to the root, with `/` separators, and its arbitrary tokens */
export type ScannedFile = { name: string; found: string[] };

/** The arbitrary tokens of each source under `root`, spec files skipped */
export const scanScale = (root: string): ScannedFile[] =>
  sources(root).map((file) => ({
    name: relative(root, file).split(sep).join('/'),
    found: arbitraryIn(readFileSync(file, 'utf8'), file)
  }));

/**
 * What a scan breaks against its exceptions: `outside` lists the tokens of files not on the list,
 * `grown` those of listed files over their count, and `shrunk` each listed file under its count, or
 * listed at a count below one, as `name: count`.
 */
export const scaleVerdict = (
  scan: readonly ScannedFile[],
  exceptions: Readonly<Record<string, number>>
): {
  outside: ScannedFile[];
  grown: string[];
  shrunk: string[];
} => {
  const countOf = (name: string): number =>
    scan.find((f) => f.name === name)?.found.length ?? 0;
  return {
    outside: scan.filter(
      (f) => f.found.length && !Object.hasOwn(exceptions, f.name)
    ),
    grown: Object.entries(exceptions)
      .filter(([name, count]) => countOf(name) > count)
      .flatMap(([name]) =>
        scan
          .filter((f) => f.name === name)
          .flatMap((f) => f.found.map((x) => `${f.name}:${x}`))
      ),
    shrunk: Object.entries(exceptions)
      .filter(([name, count]) => count < 1 || countOf(name) < count)
      .map(([name]) => `${name}: ${countOf(name)}`)
  };
};

/**
 * Registers the Tailwind-scale checks for the sources under `root`, spec files skipped.
 *
 * `exceptions` maps a file, relative to `root` with `/` separators, to the number of arbitrary
 * tokens it may still hold. The list only shrinks: a file outside it with any token fails, a listed
 * file with more than its count fails (a new value), and one with fewer fails until its count is
 * lowered, or the file removed at none.
 */
export const scaleSpec = (
  root: string,
  exceptions: Readonly<Record<string, number>> = {}
): void => {
  const scan = scanScale(root);
  const { outside, grown, shrunk } = scaleVerdict(scan, exceptions);

  describe('the Tailwind scale', () => {
    it('reads the sources under the root', () => {
      expect(scan.length, `No source file under ${root}`).toBeGreaterThan(0);
    });

    it('has no arbitrary value outside the known exceptions', () => {
      expect(
        outside.flatMap((f) => f.found.map((x) => `${f.name}:${x}`)),
        'Use a scale step or a theme token; a missing value goes into the theme, named. Counts: ' +
          outside.map((f) => `'${f.name}': ${f.found.length}`).join(', ')
      ).toEqual([]);
    });

    it('adds no arbitrary value to a known exception', () => {
      expect(
        grown,
        'These files hold more arbitrary values than their count allows: use a scale step or a theme token'
      ).toEqual([]);
    });

    it('counts no more than each known exception still has', () => {
      expect(
        shrunk,
        'These files have fewer arbitrary values now: lower their count, or remove them at none'
      ).toEqual([]);
    });
  });
};
