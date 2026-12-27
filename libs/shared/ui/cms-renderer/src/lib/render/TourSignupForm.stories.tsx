import { a11yStory } from '@codeware/shared/util/storybook';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { fixtureTour } from '../fixtures';

import { TourSignupForm } from './TourSignupForm';

const meta = {
  title: 'cms-renderer/TourSignupForm',
  component: TourSignupForm
} satisfies Meta<typeof TourSignupForm>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Only the fields the form actually reads */
const tour = fixtureTour({
  id: 1,
  title: 'Barolo & Barbaresco Harvest',
  intent: 'booking',
  maxCustomers: 20,
  seatsTaken: 12,
  seatsLeft: 8,
  signupsFull: false,
  signupsClosed: false
});

export const Open: Story = {
  name: 'Open (places left)',
  args: { tour }
};

export const NearlyFull: Story = {
  name: 'Nearly full',
  args: {
    tour: fixtureTour({ ...tour, seatsTaken: 18, seatsLeft: 2 })
  }
};

export const Full: Story = {
  name: 'Full (waiting list)',
  args: {
    tour: fixtureTour({
      ...tour,
      seatsTaken: 20,
      seatsLeft: 0,
      signupsFull: true
    })
  }
};

/**
 * Seats remain, but people are already waiting for them — the form offers the
 * queue rather than a place it would not hand over
 */
export const QueueOnly: Story = {
  name: 'Seats left, queue served first',
  args: {
    tour: fixtureTour({
      ...tour,
      seatsTaken: 16,
      seatsLeft: 4,
      signupsFull: false,
      signupsQueueOnly: true
    })
  }
};

export const NoMaximum: Story = {
  name: 'No maximum set',
  args: {
    tour: fixtureTour({
      ...tour,
      maxCustomers: null,
      seatsLeft: null
    })
  }
};

/**
 * With a terms page configured the customer has something to accept, and the
 * form refuses to submit until they do
 */
export const WithTerms: Story = {
  name: 'With terms to accept',
  args: { tour },
  parameters: {
    signupPolicy: {
      privacyUrl: '/privacy',
      termsUrl: '/terms',
      retentionDays: 365
    }
  }
};

export const WithoutPolicy: Story = {
  name: 'Nothing configured (plain notice)',
  args: { tour },
  parameters: { signupPolicy: null }
};

export const Closed: Story = {
  name: 'Closed for signups',
  args: { tour: fixtureTour({ ...tour, signupsClosed: true }) }
};

const a11yArgs = { tour };

export const FrostLight = a11yStory({ args: a11yArgs }, 'frost', 'light');
export const FrostDark = a11yStory({ args: a11yArgs }, 'frost', 'dark');
export const SpotlightLight = a11yStory(
  { args: a11yArgs },
  'spotlight',
  'light'
);
export const SpotlightDark = a11yStory({ args: a11yArgs }, 'spotlight', 'dark');
