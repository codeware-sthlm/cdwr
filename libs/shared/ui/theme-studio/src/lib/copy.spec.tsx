import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { defaultThemeStudioCopy } from './copy';
import { ThemeStudio } from './ThemeStudio';

afterEach(cleanup);

describe('theme studio copy', () => {
  it('renders the English defaults when no copy is passed', () => {
    render(<ThemeStudio />);

    expect(screen.getByText(defaultThemeStudioCopy.baseColour)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: defaultThemeStudioCopy.shuffleLabel })
    ).toBeTruthy();
  });

  it('replaces a text with the one passed and keeps the rest', () => {
    render(<ThemeStudio copy={{ baseColour: 'Grundfärg' }} />);

    expect(screen.getByText('Grundfärg')).toBeTruthy();
    expect(screen.queryByText(defaultThemeStudioCopy.baseColour)).toBeNull();
    expect(screen.getByText(defaultThemeStudioCopy.brandColour)).toBeTruthy();
  });

  it('keeps the default for a key the host sets to undefined', () => {
    render(
      <ThemeStudio copy={{ baseColour: undefined, brandColour: 'Märke' }} />
    );

    expect(screen.getByText(defaultThemeStudioCopy.baseColour)).toBeTruthy();
    expect(screen.getByText('Märke')).toBeTruthy();
  });

  it('takes the confirm button’s text from the prop before the copy', () => {
    render(
      <ThemeStudio
        onSelect={() => undefined}
        selectLabel="Fork it"
        copy={{ selectTheme: 'Använd temat' }}
      />
    );

    expect(screen.getByRole('button', { name: 'Fork it' })).toBeTruthy();
  });
});
