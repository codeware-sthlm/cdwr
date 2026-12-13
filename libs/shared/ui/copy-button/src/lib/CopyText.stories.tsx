import { a11yStory } from '@codeware/shared/util/storybook';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { CopyText } from './CopyText';

const meta = {
  title: 'Shared UI/Copy text',
  component: CopyText,
  args: {
    text: 'demo@salon.cdwr.io',
    label: 'Copy the email',
    copiedLabel: 'Copied'
  },
  render: (args) => (
    <p className="text-sm">
      Log in as <CopyText {...args} />
    </p>
  )
} satisfies Meta<typeof CopyText>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Swedish: Story = {
  args: { label: 'Kopiera e-postadressen', copiedLabel: 'Kopierat' }
};

export const FrostLight = a11yStory(Default, 'frost', 'light');
export const FrostDark = a11yStory(Default, 'frost', 'dark');
