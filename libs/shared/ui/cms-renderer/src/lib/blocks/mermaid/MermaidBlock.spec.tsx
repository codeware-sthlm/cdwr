import { render, screen } from '@testing-library/react';

import { MermaidBlock } from './MermaidBlock';

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn()
}));

const payload = vi.hoisted(() => ({
  resolvedColorScheme: 'light' as 'light' | 'dark' | undefined,
  theme: 'codeware'
}));

vi.mock('mermaid', () => ({ default: mermaid }));

vi.mock('../../providers/PayloadProvider', () => ({
  usePayload: () => payload
}));

// The variables name the block they were read for: its source is the text of
// its figure until it is drawn
vi.mock('./mermaid-theme', () => ({
  mermaidThemeVariables: (host: HTMLElement) => ({
    owner: host.textContent?.match(/flowchart LR|graph [AB]/)?.[0]
  })
}));

const source = 'flowchart LR\n  A --> B';

const drawn = (name = 'drawn') => ({
  svg: `<svg data-testid="${name}"></svg>`
});

describe('MermaidBlock', () => {
  beforeEach(() => {
    mermaid.initialize.mockReset();
    mermaid.render.mockReset();
    payload.resolvedColorScheme = 'light';
    payload.theme = 'codeware';
  });

  it('keeps the default look without theme variables', async () => {
    mermaid.render.mockResolvedValue(drawn());

    render(<MermaidBlock blockType="mermaid" code={source} />);
    const diagram = await screen.findByTestId('mermaid-diagram');

    expect(mermaid.initialize).toHaveBeenLastCalledWith({
      startOnLoad: false,
      securityLevel: 'strict'
    });
    expect(diagram.className).not.toContain('bg-muted');
  });

  it('does not draw the default look again when the scheme changes', async () => {
    mermaid.render.mockResolvedValue(drawn());

    const { rerender } = render(
      <MermaidBlock blockType="mermaid" code={source} />
    );
    await screen.findByTestId('drawn');

    payload.resolvedColorScheme = 'dark';
    rerender(<MermaidBlock blockType="mermaid" code={source} />);
    await Promise.resolve();

    expect(mermaid.render).toHaveBeenCalledTimes(1);
  });

  it('draws the docs variant in the theme variables, in a frame', async () => {
    mermaid.render.mockResolvedValue(drawn());

    render(<MermaidBlock blockType="mermaid" code={source} variant="docs" />);
    const diagram = await screen.findByTestId('mermaid-diagram');

    expect(mermaid.initialize).toHaveBeenLastCalledWith(
      expect.objectContaining({
        theme: 'base',
        themeVariables: { owner: 'flowchart LR' }
      })
    );
    expect(diagram.className).toContain('bg-muted');
    expect(diagram.className).not.toContain('max-w-none');
  });

  it.each([
    {
      name: 'color scheme',
      change: () => {
        payload.resolvedColorScheme = 'dark';
      }
    },
    {
      name: 'theme',
      change: () => {
        payload.theme = 'aurora';
      }
    }
  ])(
    'draws the docs variant again when the $name changes',
    async ({ change }) => {
      mermaid.render.mockResolvedValue(drawn());

      const { rerender } = render(
        <MermaidBlock blockType="mermaid" code={source} variant="docs" />
      );
      await screen.findByTestId('drawn');
      expect(mermaid.render).toHaveBeenCalledTimes(1);

      change();
      rerender(
        <MermaidBlock blockType="mermaid" code={source} variant="docs" />
      );

      await vi.waitFor(() => expect(mermaid.render).toHaveBeenCalledTimes(2));
      // The earlier drawing stays until the new one is there
      expect(screen.getByTestId('mermaid-diagram')).toBeTruthy();
    }
  );

  it('gives two blocks their own variables, initialised just before their render', async () => {
    const calls: Array<string> = [];
    mermaid.initialize.mockImplementation(
      (config: { themeVariables?: { owner: string } }) => {
        calls.push(`init ${config.themeVariables?.owner}`);
      }
    );
    let finishA: () => void = () => undefined;
    mermaid.render.mockImplementation(async (_id: string, text: string) => {
      calls.push(`render ${text}`);
      if (text === 'graph A') {
        await new Promise<void>((resolve) => {
          finishA = resolve;
        });
      }
      return drawn(text);
    });

    const { rerender } = render(
      <MermaidBlock blockType="mermaid" code="graph A" variant="docs" />
    );
    await vi.waitFor(() => expect(calls).toHaveLength(2));

    // A is still drawing when B asks to be
    rerender(
      <>
        <MermaidBlock blockType="mermaid" code="graph A" variant="docs" />
        <MermaidBlock blockType="mermaid" code="graph B" variant="docs" />
      </>
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).toHaveLength(2);

    finishA();
    await vi.waitFor(() => expect(calls).toHaveLength(4));

    expect(calls).toEqual([
      'init graph A',
      'render graph A',
      'init graph B',
      'render graph B'
    ]);
  });

  it('leaves what a newer draw made when an older one fails', async () => {
    const ids: Array<string> = [];
    let failFirst: (error: Error) => void = () => undefined;
    mermaid.render.mockImplementation((id: string) => {
      ids.push(id);
      const element = document.createElement('div');
      element.id = id;
      document.body.appendChild(element);
      return ids.length === 1
        ? new Promise((_resolve, reject) => {
            failFirst = reject;
          })
        : Promise.resolve(drawn());
    });

    const { rerender } = render(
      <MermaidBlock blockType="mermaid" code={source} variant="docs" />
    );
    await vi.waitFor(() => expect(ids).toHaveLength(1));

    payload.resolvedColorScheme = 'dark';
    rerender(<MermaidBlock blockType="mermaid" code={source} variant="docs" />);
    failFirst(new Error('Parse error'));

    await screen.findByTestId('drawn');
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
    expect(document.getElementById(ids[1])).not.toBeNull();
  });

  it('shows the source before the diagram is drawn', async () => {
    let finish: (value: ReturnType<typeof drawn>) => void = () => undefined;
    mermaid.render.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );

    const { container } = render(
      <MermaidBlock blockType="mermaid" code={source} />
    );

    expect(container.textContent).toContain('flowchart LR');
    expect(screen.queryByTestId('mermaid-diagram')).toBeNull();

    // Drawings are taken in turn, so one left pending would hold up the rest
    finish(drawn());
    await screen.findByTestId('drawn');
  });

  it('shows the svg once it is drawn', async () => {
    mermaid.render.mockResolvedValue(drawn());

    const { container } = render(
      <MermaidBlock blockType="mermaid" code={source} caption="The flow" />
    );

    expect(await screen.findByTestId('drawn')).toBeTruthy();
    expect(container.textContent).not.toContain('flowchart LR');
    expect(screen.getByText('The flow')).toBeTruthy();
    expect(mermaid.initialize).toHaveBeenCalledWith(
      expect.objectContaining({ securityLevel: 'strict' })
    );
    expect(mermaid.render).toHaveBeenCalledWith(
      expect.stringMatching(/^mermaid-[a-zA-Z0-9-]+$/),
      source
    );
  });

  it('shows changed source until its own diagram is drawn', async () => {
    mermaid.render.mockResolvedValueOnce(drawn());

    const { container, rerender } = render(
      <MermaidBlock blockType="mermaid" code={source} />
    );
    expect(await screen.findByTestId('drawn')).toBeTruthy();

    mermaid.render.mockRejectedValueOnce(new Error('Parse error'));
    rerender(<MermaidBlock blockType="mermaid" code="flowchart TD" />);

    expect(container.textContent).toContain('flowchart TD');
    expect(screen.queryByTestId('mermaid-diagram')).toBeNull();
  });

  it('keeps the source when drawing fails', async () => {
    mermaid.render.mockRejectedValue(new Error('Parse error'));

    const { container } = render(
      <MermaidBlock blockType="mermaid" code={source} />
    );

    await vi.waitFor(() => expect(mermaid.render).toHaveBeenCalled());
    await Promise.resolve();

    expect(container.textContent).toContain('flowchart LR');
    expect(screen.queryByTestId('mermaid-diagram')).toBeNull();
  });
});
