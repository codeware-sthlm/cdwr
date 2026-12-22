import { fakePayload } from '@codeware/shared/util/testing/payload';
import { describe, expect, it, vi } from 'vitest';

import {
  type TourSignupMailInput,
  sendTourSignupEmails
} from './send-tour-signup-emails';

const setup = (overrides: Partial<TourSignupMailInput> = {}) => {
  const sendEmail = vi.fn(async () => undefined);
  const payload = fakePayload({
    sendEmail,
    logger: { error: vi.fn() }
  });

  const input: TourSignupMailInput = {
    payload,
    kind: 'booked',
    locale: 'en',
    from: 'Fjord Tours',
    customer: { name: 'Ada', email: 'ada@example.com' },
    tour: { title: 'Fjord walk', departureLabel: null },
    people: 2,
    notificationRecipients: ['guide@example.com'],
    ...overrides
  };

  return { input, sendEmail };
};

describe('sendTourSignupEmails', () => {
  it('sends both mails from the workspace sender when there is one', async () => {
    const sender = '"Fjord Tours" <hello@fjord.example>';
    const { input, sendEmail } = setup({ sender });

    await sendTourSignupEmails(input);

    expect(sendEmail).toHaveBeenCalledTimes(2);
    for (const [message] of sendEmail.mock.calls as Array<
      [Record<string, unknown>]
    >) {
      expect(message['from']).toBe(sender);
    }
  });

  it('leaves the from key off the message without a sender', async () => {
    const { input, sendEmail } = setup();

    await sendTourSignupEmails(input);

    expect(sendEmail).toHaveBeenCalledTimes(2);
    for (const [message] of sendEmail.mock.calls as Array<
      [Record<string, unknown>]
    >) {
      expect(message).not.toHaveProperty('from');
    }
  });
});
