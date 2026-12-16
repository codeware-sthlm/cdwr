import { render, screen } from '@testing-library/react';

import { MermaidBlock } from './MermaidBlock';

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn()
}));

vi.mock('mermaid', () => ({ default: mermaid }));

const source = 'flowchart LR\n  A --> B';

describe('MermaidBlock', () => {
  beforeEach(() => {
    mermaid.initialize.mockReset();
    mermaid.render.mockReset();
  });

  it('shows the source before the diagram is drawn', () => {
    mermaid.render.mockReturnValue(new Promise(() => undefined));

    const { container } = render(
      <MermaidBlock blockType="mermaid" code={source} />
    );

    expect(container.textContent).toContain('flowchart LR');
    expect(screen.queryByTestId('mermaid-diagram')).toBeNull();
  });

  it('shows the svg once it is drawn', async () => {
    mermaid.render.mockResolvedValue({
      svg: '<svg data-testid="drawn"></svg>'
    });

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
    mermaid.render.mockResolvedValueOnce({
      svg: '<svg data-testid="drawn"></svg>'
    });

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
