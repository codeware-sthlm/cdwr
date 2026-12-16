import type { Block } from 'payload';

import { blockImages } from '../block-images';

/**
 * Mermaid block — a diagram drawn from Mermaid source text.
 *
 * The source is a plain textarea: the code field's Monaco editor takes its
 * language from a sibling `language` field, which a diagram has no use for.
 */
export const mermaidBlock: Block = {
  slug: 'mermaid',
  admin: {
    images: blockImages(
      'mermaid',
      'A small flow diagram of boxes joined by arrows'
    )
  },
  interfaceName: 'MermaidBlock',
  labels: {
    singular: { en: 'Mermaid diagram', sv: 'Mermaid-diagram' },
    plural: { en: 'Mermaid diagrams', sv: 'Mermaid-diagram' }
  },
  fields: [
    {
      name: 'code',
      type: 'textarea',
      label: { en: 'Diagram', sv: 'Diagram' },
      required: true,
      admin: {
        description: {
          en: 'Mermaid syntax, for example `flowchart LR` followed by its nodes. Shown as plain code until the diagram is drawn.',
          sv: 'Mermaid-syntax, till exempel `flowchart LR` följt av noderna. Visas som vanlig kod tills diagrammet är ritat.'
        }
      }
    },
    {
      name: 'caption',
      type: 'text',
      label: { en: 'Caption', sv: 'Bildtext' }
    }
  ]
};
