import { type Danger, confirmKnownUpFront } from './command';

describe('confirmKnownUpFront', () => {
  it.each<Danger>(['mutate', 'destructive', 'spends-money'])(
    'is true for a %s command with no override',
    (danger) => {
      expect(confirmKnownUpFront({ danger }, {})).toBe(true);
    }
  );

  it('is false for a read command with no override', () => {
    expect(confirmKnownUpFront({ danger: 'read' }, {})).toBe(false);
  });

  it('is true for confirm always, even on a read command', () => {
    expect(confirmKnownUpFront({ danger: 'read', confirm: 'always' }, {})).toBe(
      true
    );
  });

  it('is false for confirm never, even on a mutating command', () => {
    expect(
      confirmKnownUpFront({ danger: 'mutate', confirm: 'never' }, {})
    ).toBe(false);
  });

  describe('with confirm production', () => {
    const command = { danger: 'mutate', confirm: 'production' } as const;

    it('is true when the environment is production', () => {
      expect(confirmKnownUpFront(command, { environment: 'production' })).toBe(
        true
      );
    });

    it.each([{ environment: 'preview' }, {}])('is false for %o', (values) => {
      expect(confirmKnownUpFront(command, values)).toBe(false);
    });
  });
});
