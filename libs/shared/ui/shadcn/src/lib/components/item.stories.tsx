import { a11yStory } from '@codeware/shared/util/storybook';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { Item, ItemContent, ItemDescription, ItemTitle } from './item';

const meta = {
  title: 'Shadcn/Item'
} satisfies Meta;

export default meta;

export const Demo: StoryObj = {
  render: () => (
    <Item variant="outline">
      <ItemContent>
        <ItemTitle>COD-1</ItemTitle>
        <ItemDescription>Waiting for review</ItemDescription>
      </ItemContent>
    </Item>
  )
};

export const FrostLight = a11yStory(Demo, 'frost', 'light');
export const FrostDark = a11yStory(Demo, 'frost', 'dark');
export const PayloadAdminLight = a11yStory(Demo, 'payload-admin', 'light');
export const PayloadAdminDark = a11yStory(Demo, 'payload-admin', 'dark');
export const SpotlightLight = a11yStory(Demo, 'spotlight', 'light');
export const SpotlightDark = a11yStory(Demo, 'spotlight', 'dark');
export const CodewareLight = a11yStory(Demo, 'codeware', 'light');
export const CodewareDark = a11yStory(Demo, 'codeware', 'dark');
