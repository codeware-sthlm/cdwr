// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { openUrl } = vi.hoisted(() => ({ openUrl: vi.fn() }));

vi.mock('../platform', () => ({ platform: { openUrl } }));

const { acceptProposal, store } = await import('./actions');
const { emptyControls } = await import('./state');
const { filled, refinement, REFINE_OPEN } = await import('./view/fixtures');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const [twin] = REFINE_OPEN;
const id = twin?.id ?? '';

/** The desk can send: a host from the fixture's runs, a token, and a fetch that answers `reply` and keeps what it was sent */
const withReply = (reply: () => Promise<Response>) => {
  const sent: unknown[] = [];
  store.state.data.runs = filled().data.runs;
  store.state.data.refinement = refinement();
  store.state.controls = emptyControls({
    supabaseUrl: 'https://x.supabase.co',
    controlToken: 'token',
    fetch: (_url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return reply();
    }
  });
  return sent;
};

const applied = () =>
  Promise.resolve(Response.json({ id: 7, status: 'applied', note: null }));

const pending = () =>
  Promise.resolve(Response.json({ id: 7, status: 'pending', note: null }));

beforeEach(() => {
  openUrl.mockReset();
  openUrl.mockResolvedValue(undefined);
});

describe('acceptProposal', () => {
  it.each(['rewrite', 'split'])(
    'sends refine-accept for a %s, shows it as accepted and opens the ticket in Linear',
    async (action) => {
      const sent = withReply(applied);
      acceptProposal(id, 'COD-1', action);
      expect(store.state.controls.refineSending.has(id)).toBe(true);
      expect(openUrl).toHaveBeenCalledOnce();
      await settle();
      expect(sent).toEqual([
        expect.objectContaining({
          kind: 'refine-accept',
          args: { finding: id }
        })
      ]);
      expect(store.state.data.refinement?.accepts[0]).toMatchObject({
        finding_id: id,
        actor: 'desk',
        state: null
      });
      expect(openUrl).toHaveBeenCalledWith(
        'https://linear.app/codeware/issue/COD-1'
      );
      expect(store.state.controls.refineSending.has(id)).toBe(false);
    }
  );

  it.each(['cancel', 'merge', 're-parent'])(
    'sends refine-accept for a %s, shows it as pending and does not open Linear',
    async (action) => {
      const sent = withReply(pending);
      acceptProposal(id, 'COD-1', action);
      await settle();
      expect(sent).toEqual([
        expect.objectContaining({
          kind: 'refine-accept',
          args: { finding: id }
        })
      ]);
      expect(store.state.data.refinement?.accepts[0]).toMatchObject({
        finding_id: id,
        actor: 'desk',
        action,
        state: 'pending'
      });
      expect(openUrl).not.toHaveBeenCalled();
    }
  );

  it('keeps an accept that was already stored once, as the newest', async () => {
    withReply(applied);
    acceptProposal(id, 'COD-1', 'rewrite');
    await settle();
    acceptProposal(id, 'COD-1', 'rewrite');
    await settle();
    expect(
      store.state.data.refinement?.accepts.filter((a) => a.finding_id === id)
    ).toHaveLength(1);
  });

  it('says why a refused accept did not go through, with Linear already open for a rewrite', async () => {
    withReply(() =>
      Promise.resolve(
        Response.json({ id: 8, status: 'refused', note: 'not a proposal' })
      )
    );
    acceptProposal(id, 'COD-1', 'rewrite');
    await settle();
    expect(store.state.controls.refineNotes.get(id)).toBe('not a proposal');
    expect(
      store.state.data.refinement?.accepts.some((a) => a.finding_id === id)
    ).toBe(false);
    expect(openUrl).toHaveBeenCalledOnce();
  });

  it('says why a refused cancel did not go through, without opening Linear', async () => {
    withReply(() =>
      Promise.resolve(
        Response.json({ id: 8, status: 'refused', note: 'already applied' })
      )
    );
    acceptProposal(id, 'COD-1', 'cancel');
    await settle();
    expect(store.state.controls.refineNotes.get(id)).toBe('already applied');
    expect(openUrl).not.toHaveBeenCalled();
  });

  it('says why a failed request did not go through', async () => {
    withReply(() => Promise.reject(new Error('offline')));
    acceptProposal(id, 'COD-1', 'rewrite');
    await settle();
    expect(store.state.controls.refineNotes.get(id)).toBe('offline');
  });

  it('sends nothing without a control token, or while the same request is in flight', async () => {
    const sent = withReply(applied);
    acceptProposal(id, 'COD-1', 'rewrite');
    acceptProposal(id, 'COD-1', 'rewrite');
    await settle();
    expect(sent).toHaveLength(1);
    expect(openUrl).toHaveBeenCalledOnce();

    store.state.controls = emptyControls(null);
    acceptProposal(id, 'COD-1', 'rewrite');
    await settle();
    expect(sent).toHaveLength(1);
  });
});
