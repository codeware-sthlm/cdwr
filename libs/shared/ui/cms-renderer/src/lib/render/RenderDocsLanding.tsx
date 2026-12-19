'use client';

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle
} from '@codeware/shared/ui/shadcn/components/card';
// The browser-safe entry; the package root reads the file system
import {
  type DocsTreeNode,
  docsUrl
} from '@codeware/shared/util/docs/navigation';
import { t } from '@codeware/shared/util/i18n';

import { usePayload } from '../providers/PayloadProvider';
import { handleAsRoute } from '../utils/internal-link';
import { formatPostDate } from '../utils/post-date';

import type { DocsNavItem } from './RenderDocsPage';

type RenderDocsLandingProps = {
  /**
   * Every doc the visitor may read, nested by parent
   * (`buildDocsTree` from `@codeware/shared/util/docs/navigation`).
   */
  tree: Array<DocsTreeNode<DocsNavItem & { updatedAt?: string }>>;
  /** The docs changed last, newest first */
  recent: Array<DocsNavItem & { updatedAt: string }>;
};

/** The most pages listed on a section's card */
const SECTION_PAGES = 4;

/** The most docs listed as recently updated */
const RECENT_DOCS = 5;

/**
 * Framework-agnostic docs landing page renderer, for `/docs`.
 *
 * Renders the docs title and lead, a card for each top-level section with its
 * first pages, and the docs updated last.
 *
 * **Usage:**
 * The app is responsible for:
 * - Fetching the docs, nesting them into `tree` and picking `recent`
 * - Handling the case of no docs
 * - Providing PayloadProvider context
 */
export function RenderDocsLanding({ tree, recent }: RenderDocsLandingProps) {
  const { locale, localizePath, navigate } = usePayload();

  const link = (node: DocsNavItem, className: string) => {
    const href = localizePath(docsUrl(node.path));
    return (
      <a
        href={href}
        onClick={(e) => {
          if (!handleAsRoute(e)) return;
          navigate(href);
        }}
        className={className}
      >
        {node.title}
      </a>
    );
  };

  const latest = [...recent]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, RECENT_DOCS);

  return (
    <div className="px-4 py-8 sm:px-8 lg:px-12">
      <div className="max-w-5xl">
        <h1 className="text-3xl font-bold tracking-tight text-core-headline lg:text-4xl">
          {t(locale, 'docs.title')}
        </h1>
        <p className="mt-4 text-lg text-muted-foreground">
          {t(locale, 'docs.lead')}
        </p>

        <div className="mt-10 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {tree.map((section) => (
            <Card key={section.id}>
              <CardHeader>
                <CardTitle>
                  {link(section, 'text-core-headline hover:text-core-link')}
                </CardTitle>
              </CardHeader>
              {section.children.length > 0 && (
                <CardContent>
                  <ul className="space-y-1 text-sm">
                    {section.children.slice(0, SECTION_PAGES).map((child) => (
                      <li key={child.id}>
                        {link(
                          child,
                          'text-muted-foreground hover:text-core-headline'
                        )}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              )}
            </Card>
          ))}
        </div>

        {latest.length > 0 && (
          <section className="mt-12">
            <h2 className="mb-4 text-xl font-semibold text-core-headline">
              {t(locale, 'docs.recentlyUpdated')}
            </h2>
            <ul className="divide-y divide-border/40">
              {latest.map((doc) => (
                <li
                  key={doc.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 py-2"
                >
                  {link(doc, 'text-core-link hover:underline')}
                  <span className="text-sm text-muted-foreground">
                    {formatPostDate(doc.updatedAt, locale)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
