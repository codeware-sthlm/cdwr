/** What `themeVariablesFrom` needs to read the site's tokens */
export type TokenReader = {
  /** The colour of a token, as a value Mermaid can parse */
  color: (token: string) => string;
  /** The font stack of a token */
  font: (token: string) => string;
};

/**
 * Mermaid's `themeVariables` for the `base` theme, from the site's tokens.
 *
 * The variables are tokens read from the page rather than colours of their
 * own, so a diagram follows the theme as well as the colour scheme.
 */
export const themeVariablesFrom = (
  read: TokenReader,
  darkMode: boolean
): Record<string, string | boolean> => {
  const background = read.color('--background');
  const foreground = read.color('--foreground');
  const muted = read.color('--muted');
  const border = read.color('--input');
  const line = read.color('--muted-foreground');

  return {
    darkMode,
    fontFamily: read.font('--font-mono'),
    background: muted,
    textColor: foreground,
    titleColor: foreground,
    lineColor: line,
    // Nodes stand out from the muted frame of the diagram
    primaryColor: background,
    primaryTextColor: foreground,
    primaryBorderColor: border,
    secondaryColor: muted,
    secondaryTextColor: foreground,
    secondaryBorderColor: border,
    tertiaryColor: muted,
    tertiaryTextColor: foreground,
    tertiaryBorderColor: border,
    mainBkg: background,
    nodeBorder: border,
    nodeTextColor: foreground,
    clusterBkg: muted,
    clusterBorder: border,
    edgeLabelBackground: muted,
    noteBkgColor: muted,
    noteTextColor: foreground,
    noteBorderColor: border,
    actorBkg: background,
    actorBorder: border,
    actorTextColor: foreground,
    actorLineColor: line,
    signalColor: line,
    signalTextColor: foreground,
    labelBoxBkgColor: background,
    labelBoxBorderColor: border,
    labelTextColor: foreground
  };
};

/** Whether an `rgb()` or `rgba()` colour is dark; `false` when unparsable */
export const isDarkColor = (color: string): boolean => {
  if (!/^rgba?\(/.test(color)) return false;

  const channels = color
    .match(/\d+(?:\.\d+)?/g)
    ?.slice(0, 3)
    .map(Number);
  if (channels?.length !== 3) return false;

  const [r, g, b] = channels;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5;
};

/** The colour as `rgb()` or `rgba()`, which Mermaid can parse, unlike `oklch()` */
const toRgb = (value: string): string => {
  const context = document
    .createElement('canvas')
    .getContext('2d', { willReadFrequently: true });
  // No canvas, no conversion: the value is the best there is
  if (!context) return value;

  context.fillStyle = value;
  context.clearRect(0, 0, 1, 1);
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;

  return a === 255
    ? `rgb(${r}, ${g}, ${b})`
    : `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
};

/**
 * Mermaid's `themeVariables` from the tokens in effect at `host`, so the
 * theme and the colour scheme the host sits under decide the colours.
 */
export const mermaidThemeVariables = (
  host: HTMLElement
): Record<string, string | boolean> => {
  const read = <T>(
    style: Partial<Pick<CSSStyleDeclaration, 'color' | 'fontFamily'>>,
    pick: (computed: CSSStyleDeclaration) => T
  ): T => {
    const probe = document.createElement('span');
    Object.assign(probe.style, style);
    host.appendChild(probe);
    const value = pick(getComputedStyle(probe));
    probe.remove();
    return value;
  };

  return themeVariablesFrom(
    {
      color: (token) =>
        toRgb(read({ color: `var(${token})` }, (computed) => computed.color)),
      font: (token) =>
        read(
          { fontFamily: `var(${token}, ui-monospace, monospace)` },
          (computed) => computed.fontFamily
        )
    },
    // The scope the host sits in decides, which is not always the page's
    // scheme: a strong band is dark on a light page
    isDarkColor(toRgb(read({ color: 'var(--background)' }, (c) => c.color)))
  );
};
