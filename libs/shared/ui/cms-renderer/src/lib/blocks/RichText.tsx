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
  (localizePath: (path: string) => string): JSXConvertersFunction<NodeTypes> =>
  ({ defaultConverters }) => {
    const links = LinkJSXConverter({
      internalDocToHref: createInternalDocToHref(localizePath)
    });

    return {
      ...defaultConverters,
      ...links,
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
            renderContent={(data) => <RichText data={data} disableProse />}
          />
        ),
        card: ({ node }) => <CardBlock {...node.fields} />,
        code: ({ node }) => <CodeBlock {...node.fields} />,
        form: ({ node }) => <FormBlock {...node.fields} />,
        image: ({ node }) => <ImageBlock {...node.fields} />,
        mermaid: ({ node }) => <MermaidBlock {...node.fields} />,
        'social-media': ({ node }) => <SocialMediaBlock {...node.fields} />,
        spacing: ({ node }) => <SpacingBlock {...node.fields} />
      }
    };
  };

type Props = {
  data: SerializedEditorState;
} & React.HTMLAttributes<HTMLDivElement> & { disableProse?: boolean };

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
  const { className = '', disableProse = false, ...rest } = props;
  const { localizePath } = usePayload();
  const converters = useMemo(
    () => createJsxConverters(localizePath),
    [localizePath]
  );

  return (
    <RichTextWithoutBlocks
      converters={converters}
      className={cn(
        {
          'md:prose-md prose dark:prose-invert': !disableProse,
          'not-prose': disableProse
        },
        // Inline code on the theme's code background instead of the plugin's
        // backticks; code blocks keep their own panel
        !disableProse &&
          'prose-code:font-normal prose-code:before:content-none prose-code:after:content-none [&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-[var(--code-bg,var(--muted))] [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5',
        className
      )}
      {...rest}
    />
  );
};
