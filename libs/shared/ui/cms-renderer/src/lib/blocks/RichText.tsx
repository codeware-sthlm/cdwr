import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import {
  type HeadingContent,
  type HeadingNode,
  docsUrl,
  headingIds
} from '@codeware/shared/util/docs/navigation';
import type {
  AlertBlock as AlertBlockProps,
  CardBlock as CardBlockProps,
  CodeBlock as CodeBlockProps,
  CollectionSlug,
  FormBlock as FormBlockProps,
  ImageBlock as ImageBlockProps,
  MermaidBlock as MermaidBlockProps,
  SocialMediaBlock as SocialMediaBlockProps,
  SpacingBlock as SpacingBlockProps
} from '@codeware/shared/util/payload-types';
import { cn } from '@codeware/shared/util/ui';
import type {
  DefaultNodeTypes,
  SerializedBlockNode,
  SerializedLinkNode
} from '@payloadcms/richtext-lexical';
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical';
import {
  JSXConvertersFunction,
  LinkJSXConverter,
  RichText as RichTextWithoutBlocks
} from '@payloadcms/richtext-lexical/react';
import { useMemo } from 'react';

import { usePayload } from '../providers/PayloadProvider';

import { AlertBlock } from './alert/AlertBlock';
import { CardBlock } from './card/CardBlock';
import { CodeBlock } from './code/CodeBlock';
import { FormBlock } from './form/FormBlock';
import { ImageBlock } from './image/ImageBlock';
import { MermaidBlock } from './mermaid/MermaidBlock';
import { SocialMediaBlock } from './social-media/SocialMediaBlock';
import { SpacingBlock } from './spacing/SpacingBlock';

type NodeTypes =
  | DefaultNodeTypes
  | SerializedBlockNode<
      | AlertBlockProps
      | CardBlockProps
      | CodeBlockProps
      | FormBlockProps
      | ImageBlockProps
      | MermaidBlockProps
      | SocialMediaBlockProps
      | SpacingBlockProps
    >;

/**
 * Map internal document links to collection url paths.
 * @see https://payloadcms.com/docs/rich-text/converting-jsx#converting-internal-links
 */
const createInternalDocToHref =
  (localizePath: (path: string) => string) =>
  ({ linkNode }: { linkNode: SerializedLinkNode }) => {
    const { relationTo, value } = linkNode.fields.doc ?? {};
    if (!value || typeof value !== 'object') {
      throw new Error('Expected link value to be an object');
    }

    // A doc has no slug: it lives at its path under `/docs`
    if (relationTo === 'docs' && 'path' in value) {
      return localizePath(docsUrl(String(value.path)));
    }

    if (!('slug' in value)) {
      throw new Error('Expected link value to have a slug property');
    }

    const slug = value.slug;

    switch (relationTo as CollectionSlug) {
      case 'pages':
        return localizePath(`/${slug}`);
      default:
        return localizePath(`/${relationTo}/${slug}`);
    }
  };

/**
 * Converts custom Payload blocks from Lexical to React JSX components.
 *
 * Blocks defined in `app-cms-ui-blocks` must be added here to be rendered in a client.
 */
const createJsxConverters =
  (
    localizePath: (path: string) => string,
    headingAnchors?: Map<HeadingNode, string>,
    variant: 'default' | 'docs' = 'default'
  ): JSXConvertersFunction<NodeTypes> =>
  ({ defaultConverters }) => {
    const links = LinkJSXConverter({
      internalDocToHref: createInternalDocToHref(localizePath)
    });

    return {
      ...defaultConverters,
      ...links,
      // Each heading carries its anchor id and a link to itself
      ...(headingAnchors && {
        heading: ({ node, nodesToJSX }) => {
          const Tag = node.tag;
          const id = headingAnchors.get(node as HeadingNode);
          const children = nodesToJSX({ nodes: node.children });
          return id ? (
            <Tag id={id} className="group scroll-mt-20">
              {children}
              <a
                href={`#${id}`}
                aria-label="Link to this section"
                className="ml-2 font-normal text-muted-foreground no-underline opacity-0 group-hover:opacity-100 focus:opacity-100"
              >
                #
              </a>
            </Tag>
          ) : (
            <Tag>{children}</Tag>
          );
        }
      }),
      // A table scrolls sideways inside a bordered box, with compact rows
      ...(variant === 'docs' && {
        table: ({ node, nodesToJSX }) => (
          <div className="my-6 overflow-hidden rounded-lg border border-border">
            <Table className="my-0">
              <TableBody>{nodesToJSX({ nodes: node.children })}</TableBody>
            </Table>
          </div>
        ),
        tablerow: ({ node, nodesToJSX }) => (
          <TableRow className="hover:bg-transparent">
            {nodesToJSX({ nodes: node.children })}
          </TableRow>
        ),
        tablecell: ({ node, nodesToJSX }) => {
          const Cell = node.headerState > 0 ? TableHead : TableCell;
          return (
            <Cell
              colSpan={
                node.colSpan && node.colSpan > 1 ? node.colSpan : undefined
              }
              rowSpan={
                node.rowSpan && node.rowSpan > 1 ? node.rowSpan : undefined
              }
              style={{ backgroundColor: node.backgroundColor || undefined }}
              className={cn(
                'h-auto px-4 py-2 align-top whitespace-normal [&_p]:my-0',
                node.headerState > 0 && 'text-muted-foreground'
              )}
            >
              {nodesToJSX({ nodes: node.children })}
            </Cell>
          );
        }
      }),
      // A custom link an editor typed as a site path, such as `/contact`,
      // keeps the reader's language like a link to a document does
      link: (args) =>
        typeof links.link === 'function'
          ? links.link({
              ...args,
              node: {
                ...args.node,
                fields: {
                  ...args.node.fields,
                  url: args.node.fields.url
                    ? localizePath(args.node.fields.url)
                    : args.node.fields.url
                }
              }
            })
          : links.link,
      blocks: {
        alert: ({ node }) => (
          <AlertBlock
            {...node.fields}
            variant={variant}
            renderContent={(data) => (
              <RichText data={data} disableProse variant={variant} />
            )}
          />
        ),
        card: ({ node }) => <CardBlock {...node.fields} />,
        code: ({ node }) => <CodeBlock {...node.fields} variant={variant} />,
        form: ({ node }) => <FormBlock {...node.fields} />,
        image: ({ node }) => <ImageBlock {...node.fields} />,
        mermaid: ({ node }) => (
          <MermaidBlock {...node.fields} variant={variant} />
        ),
        'social-media': ({ node }) => <SocialMediaBlock {...node.fields} />,
        spacing: ({ node }) => <SpacingBlock {...node.fields} />
      }
    };
  };

type Props = {
  data: SerializedEditorState;
} & React.HTMLAttributes<HTMLDivElement> & {
    disableProse?: boolean;
    /** Give each heading an anchor id and a link to itself, as docs have */
    headingAnchors?: boolean;
    /** `docs` fits the prose to the docs column; `default` is the site's */
    variant?: 'default' | 'docs';
  };

/**
 * Rich text component to render Payload Lexical editor data.
 *
 * Since most data to this component is CMS generated,
 * prose is enabled by default to create a formatted and unified look.
 *
 * Use the `disableProse` property for situations where the content is
 * user generated and should be formatted manually.
 */
export const RichText = (props: Props) => {
  const {
    className = '',
    disableProse = false,
    headingAnchors = false,
    variant = 'default',
    ...rest
  } = props;
  const { localizePath } = usePayload();
  const converters = useMemo(
    () =>
      createJsxConverters(
        localizePath,
        headingAnchors ? headingIds(rest.data as HeadingContent) : undefined,
        variant
      ),
    [localizePath, headingAnchors, rest.data, variant]
  );

  return (
    <RichTextWithoutBlocks
      converters={converters}
      className={cn(
        {
          'prose dark:prose-invert': !disableProse,
          'not-prose': disableProse
        },
        // Inline code on the theme's code background instead of the plugin's
        // backticks; code blocks keep their own panel
        !disableProse &&
          'inline-code-surface prose-code:font-normal prose-code:before:content-none prose-code:after:content-none',
        // The docs column sets the measure, and a docs page is read in sections
        !disableProse &&
          variant === 'docs' &&
          'max-w-none prose-headings:scroll-mt-24 prose-h2:mt-12 prose-h3:mt-8 prose-p:leading-7',
        className
      )}
      {...rest}
    />
  );
};
