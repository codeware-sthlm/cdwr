import { a11yStory } from '@codeware/shared/util/storybook';
import type { Meta, StoryObj } from '@storybook/react-vite';

import type { SectionBand } from '../../layout/Band';
import { ContainerOuter } from '../../layout/Container';
import { RenderBlocks } from '../../RenderBlocks';

import { LetterBlock } from './LetterBlock';
import { letterGallery } from './LetterBlock.gallery';

const meta = {
  title: 'cms-renderer/LetterBlock',
  component: LetterBlock,
  parameters: { layout: 'padded' }
} satisfies Meta<typeof LetterBlock>;

export default meta;
type Story = StoryObj<typeof meta>;

// The same instance the gallery renders, so the two cannot drift
const args: Story['args'] = letterGallery.example;

/** The letter drawn on a page, where its band spans the sheet. */
const onBand = (band: SectionBand) => (
  <ContainerOuter>
    <RenderBlocks framed blocks={[{ ...letterGallery.example, band }]} />
  </ContainerOuter>
);

export const Default: Story = {
  globals: { theme: 'codeware' },
  args
};

/** Without a signature the letter ends on its last paragraph. */
export const NoSignature: Story = {
  name: 'No signature',
  globals: { theme: 'codeware' },
  args: { ...args, signature: undefined }
};

/** Only the parts that are filled in are drawn. */
export const NameOnly: Story = {
  name: 'Name only',
  globals: { theme: 'codeware' },
  args: { ...args, signature: { name: 'Anna Lindqvist' } }
};

export const BandNone: Story = {
  name: 'Band: none',
  args,
  globals: { theme: 'codeware' },
  parameters: { layout: 'fullscreen' },
  render: () => onBand('none')
};

export const BandSubtle: Story = {
  name: 'Band: subtle',
  args,
  globals: { theme: 'codeware' },
  parameters: { layout: 'fullscreen' },
  render: () => onBand('subtle')
};

export const BandStrong: Story = {
  name: 'Band: strong',
  args,
  globals: { theme: 'codeware' },
  parameters: { layout: 'fullscreen' },
  render: () => onBand('strong')
};

export const BandGradient: Story = {
  name: 'Band: gradient',
  args,
  globals: { theme: 'codeware' },
  parameters: { layout: 'fullscreen' },
  render: () => onBand('gradient')
};

// A11y matrix — explicit export const declarations are required so the
// Storybook CSF parser can statically discover each story. Each export
// becomes an independent vitest test with axe running in 'error' mode.
export const FrostLight = a11yStory({ args }, 'frost', 'light');
export const FrostDark = a11yStory({ args }, 'frost', 'dark');
export const PayloadAdminLight = a11yStory({ args }, 'payload-admin', 'light');
export const PayloadAdminDark = a11yStory({ args }, 'payload-admin', 'dark');
export const SpotlightLight = a11yStory({ args }, 'spotlight', 'light');
export const SpotlightDark = a11yStory({ args }, 'spotlight', 'dark');
export const CodewareLight = a11yStory({ args }, 'codeware', 'light');
export const CodewareDark = a11yStory({ args }, 'codeware', 'dark');
