import { a11yStory } from '@codeware/shared/util/storybook';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { DocsSignIn } from './DocsSignIn';

/**
 * What the docs show a visitor who can read none of them, on a site whose
 * docs are kept for members, in place of a 404.
 */
const meta = {
  title: 'cms-renderer/DocsSignIn',
  component: DocsSignIn,
  globals: { theme: 'spotlight' }
} satisfies Meta<typeof DocsSignIn>;

export default meta;
type Story = StoryObj<typeof meta>;

const paths = { loginPath: '/login', codeStep: 'code' };

/** Signed out: a link to the sign-in page, carrying the page to return to. */
export const SignedOut: Story = {
  args: { ...paths, state: 'signed-out' }
};

/**
 * Signed in with the password only: the session still owes the code, so the
 * link goes straight to the code step.
 */
export const CodePending: Story = {
  name: 'Code pending',
  args: { ...paths, state: 'code' }
};

export const FrostLight = a11yStory({ args: SignedOut.args }, 'frost', 'light');
export const FrostDark = a11yStory({ args: CodePending.args }, 'frost', 'dark');
export const SpotlightLight = a11yStory(
  { args: CodePending.args },
  'spotlight',
  'light'
);
export const SpotlightDark = a11yStory(
  { args: SignedOut.args },
  'spotlight',
  'dark'
);
