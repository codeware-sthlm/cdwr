import {
  Component,
  type ComponentType,
  type ReactNode,
  StrictMode,
  useEffect
} from 'react';
import { createRoot } from 'react-dom/client';

// Mounts one reel mockup: `?lane=<desk|admin|site|code>&file=<name>.tsx`. The page tells
// `cdwr agent shots` it is done through `body[data-shots]`: `ready`, or `error` with the reason in
// `data-shots-error`.

type Mockup = { default?: ComponentType };

// The command copies the reel's files here; the folder is hidden and gitignored
const mockups = import.meta.glob<Mockup>('./.reel/*.tsx', {
  exhaustive: true
});

const fail = (message: string): void => {
  document.body.dataset['shots'] = 'error';
  document.body.dataset['shotsError'] = message;
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Marks the page ready once the mockup has rendered and the fonts are in */
const Ready = ({ children }: { children: ReactNode }) => {
  useEffect(() => {
    let live = true;
    void document.fonts.ready.then(() =>
      requestAnimationFrame(() => {
        if (live) document.body.dataset['shots'] = 'ready';
      })
    );
    return () => {
      live = false;
    };
  }, []);
  return children;
};

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown) {
    fail(`The mockup threw while rendering: ${messageOf(error)}`);
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

const main = async (): Promise<void> => {
  const params = new URLSearchParams(location.search);
  const lane = params.get('lane') ?? '';
  const file = params.get('file') ?? '';
  const desk = lane === 'desk';

  // The lane's own stylesheet: the desk's, the cms site's (with the site's default theme), or the
  // cms admin's for admin and code
  if (desk) {
    await import('./desk.css');
  } else if (lane === 'site') {
    document.documentElement.dataset['theme'] = 'spotlight';
    await import('./site.css');
  } else {
    document.documentElement.dataset['theme'] = 'light';
    await import('./admin.css');
  }

  // Only a key the glob found, so a crafted `file` never reaches an inherited property
  const key = `./.reel/${file}`;
  const load = Object.hasOwn(mockups, key) ? mockups[key] : undefined;
  if (!file || !load) {
    fail(`No mockup file ${file || '(none given)'} in the reel`);
    return;
  }
  const Mockup = (await load()).default;
  if (!Mockup) {
    fail(`${file} has no default export`);
    return;
  }

  const root = document.getElementById('root');
  if (!root) {
    fail('No #root element');
    return;
  }
  createRoot(root).render(
    <StrictMode>
      <Boundary>
        <Ready>
          <div className={desk || lane === 'site' ? undefined : 'twp'}>
            <Mockup />
          </div>
        </Ready>
      </Boundary>
    </StrictMode>
  );
};

main().catch((error: unknown) => fail(messageOf(error)));
