import {
  type TokenReader,
  isDarkColor,
  themeVariablesFrom
} from './mermaid-theme';

const reader: TokenReader = {
  color: (token) => `color(${token})`,
  font: (token) => `font(${token})`
};

describe('themeVariablesFrom', () => {
  it.each([{ darkMode: false }, { darkMode: true }])(
    'passes darkMode $darkMode on',
    ({ darkMode }) => {
      expect(themeVariablesFrom(reader, darkMode).darkMode).toBe(darkMode);
    }
  );

  it('draws nodes from the background, text from the foreground and lines muted', () => {
    expect(themeVariablesFrom(reader, false)).toEqual(
      expect.objectContaining({
        primaryColor: 'color(--background)',
        primaryTextColor: 'color(--foreground)',
        primaryBorderColor: 'color(--input)',
        lineColor: 'color(--muted-foreground)',
        background: 'color(--muted)',
        fontFamily: 'font(--font-mono)'
      })
    );
  });

  it('holds only values that mermaid takes', () => {
    const values = Object.entries(themeVariablesFrom(reader, true)).filter(
      ([name]) => name !== 'darkMode'
    );

    expect(values.every(([, value]) => typeof value === 'string')).toBe(true);
  });
});

describe('isDarkColor', () => {
  it.each([
    { color: 'rgb(255, 255, 255)', dark: false },
    { color: 'rgb(9, 9, 11)', dark: true },
    { color: 'rgba(0, 0, 0, 0.500)', dark: true },
    { color: 'rgb(250, 250, 250)', dark: false },
    { color: 'oklch(0.2 0 0)', dark: false },
    { color: '', dark: false }
  ])('says $dark of $color', ({ color, dark }) => {
    expect(isDarkColor(color)).toBe(dark);
  });
});
