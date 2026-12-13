'use client';
import { Toaster } from '@codeware/shared/ui/shadcn/components/sonner';
import type { SignupPolicy } from '@codeware/shared/util/payload-api';
import type {
  FormSubmission,
  SiteSettingsGeneral,
  TenantIconConfig
} from '@codeware/shared/util/payload-types';
import { type ReactNode, createContext, use, useMemo, useRef } from 'react';

import type { AppInfo } from '../about/AppAbout';

import { type AnchorTargets, AnchorTargetsContext } from './anchor-targets';

/**
 * What the browser sends so the server can tell a person from a script.
 *
 * Collected by the renderer and passed straight through to the host's own
 * route, which is where it is checked — see `@codeware/shared/util/human-check`.
 */
export type HumanCheckProof = {
  /** Turnstile's token, empty where the site draws no widget */
  token: string;
  /** A field no person can see, so anything in it came from a script */
  honeypot: string;
  /**
   * Milliseconds between the form being drawn and sent, measured in the
   * browser from a monotonic clock.
   *
   * A duration rather than a timestamp on purpose: comparing a browser's
   * wall clock against the server's refuses anyone whose clock runs fast,
   * and the visitor cannot tell why.
   */
  elapsedMs: number;
};

type FormSubmitData = {
  form: FormSubmission['form'];
  humanCheck: HumanCheckProof;
} & {
  submissionData: Array<
    Pick<
      NonNullable<FormSubmission['submissionData']>[number],
      'field' | 'value'
    >
  >;
};

export type FormSubmitResponse =
  | {
      success: true;
      data: FormSubmission;
    }
  | {
      success: false;
      data: { error: string };
    };

/** What a customer sends to sign up for a tour */
export type TourSignupData = {
  tour: number;
  name: string;
  email: string;
  phone?: string;
  /** People the signup is for — the capacity unit */
  people: number;
  /**
   * Whether the customer ticked the terms box. The server stamps the time
   * itself — a client-sent timestamp would be worth nothing as a record.
   */
  acceptedTerms?: boolean;
  humanCheck: HumanCheckProof;
};

export type TourSignupResponse =
  | {
      success: true;
      /** Decided by the server from the tour's capacity, not by the client */
      data: { id: number; status: 'booked' | 'waiting' };
    }
  | {
      success: false;
      data: { error: string };
    };

/** Attributes that mark an element as the dark scheme of a theme */
export type DarkScope = {
  className?: string;
} & Record<`data-${string}`, string>;

export type PayloadValue = {
  /**
   * Provide the running app's build metadata (name, version, sha, deployEnv,
   * build time). Each app supplies its own — the About block renders it
   * app-agnostically via `usePayload().appInfo`.
   */
  appInfo: AppInfo;

  /**
   * Provide a tenant icon for a branded user experience.
   * This is used by components that render blocks with icons for tenants.
   *
   * Pass the icon from the tenant configuration. `TenantIcon` renders an uploaded icon's
   * `fileUrl` as it is, since the admin renders it too, outside this provider. So the
   * cms site passes it through `siteUploadUrl` first, and an external client may make
   * a relative one absolute on the cms host.
   * Set to `null` to suppress icon marks even when a block has it enabled.
   */
  iconConfig: TenantIconConfig | null;

  /**
   * Text shown next to the icon in the header. `null` shows the icon only.
   */
  brandLabel: string | null;

  /**
   * How the site icon is coloured in the header and footer: `own` takes the
   * text colour around it, `brand` the link colour, `muted` the muted colour.
   */
  iconStyle: NonNullable<SiteSettingsGeneral['iconStyle']>;

  /**
   * Provide a function that returns the current URL path.
   * This is used for active route detection in navigation components.
   *
   * Example implementations:
   * - Next.js: `usePathname()` from 'next/navigation'
   * - Remix: `useLocation().pathname` from '@remix-run/react'
   * - React Router: `useLocation().pathname` from 'react-router-dom'
   *
   * A site with language prefixes returns the path without one, since the
   * navigation compares it with the links' unprefixed urls.
   *
   * @returns The current URL path (e.g., '/blog/my-post')
   */
  getCurrentPath: () => string;

  /**
   * Provide a reader for one query string parameter.
   *
   * Separate from `getCurrentPath`, which returns the path alone. Used to
   * arrive at a particular entry — `?block=hero` — without giving the
   * gallery a route of its own.
   *
   * Example implementations:
   * - Next.js: `useSearchParams().get(name)`
   * - Remix: `new URLSearchParams(useLocation().search).get(name)`
   *
   * @param name - The parameter to read
   * @returns Its value, or `null` when absent
   */
  getSearchParam: (name: string) => string | null;

  /**
   * Provide a navigate function based on your framework.
   * It's used to navigate to a path or URL.
   *
   * The `path` value can be a local path or an absolute URL.
   * The implementation is up to the app developer but it's recommended to:
   * - setup route definitions to local paths in your app
   * - apply external URL handling to absolute URLs (e.g. `window.location.href`)
   *
   * @param path - The path to navigate to.
   * @param newTab - Whether to open the link in a new tab.
   */
  navigate: (path: string, newTab?: boolean) => void;

  /**
   * Provide the base URL to Payload.
   *
   * For an external client, e.g. the headless app, this is the fully qualified Payload CMS host.
   * For the cms app's own site, this is `''`: it serves both the frontend and the Payload API,
   * so the paths the renderer builds stay on whichever domain the visitor used.
   * An absolute upload url from Payload is on `serverURL`, the primary domain,
   * so on the cms site it is cut to its path (`siteUploadUrl`) and loads from
   * that domain too. On an external client it is used as it is.
   *
   * This is used e.g. to render media images properly.
   *
   * Example: `'https://cms.domain.io'` or `''`
   */
  payloadUrl: string;

  /**
   * Provide a function to update the color scheme.
   * This is used by the color scheme switch component.
   *
   * Example implementations:
   * - Next.js with next-themes: `setTheme` from `useTheme()` hook
   * - Custom: Update your color scheme state/context
   *
   * @param colorScheme - The color scheme to set ('light', 'dark', or 'system')
   */
  setColorScheme: (colorScheme: 'light' | 'dark' | 'system') => void;

  /**
   * Provide a function to handle form submissions server-side.
   * This will allow for secure authentication requests via api key tokens.
   *
   * Post to a route on **your own origin** and let that route talk to Payload
   * with the api key. Two things depend on it: the tenant api key must never
   * reach the browser, and no browser request may go cross-origin to the cms —
   * the api is not reachable from other origins by design.
   *
   * ```ts
   * // In the browser: same-origin only, no credentials of any kind
   * const response = await fetch('/form-submission', {
   *   body: JSON.stringify(postBody),
   *   headers: { 'Content-Type': 'application/json' },
   *   method: 'POST'
   * });
   *
   * // In that route, on the server: the api key stays here
   * await post('form-submissions', getPayloadRequestOptions(...));
   * ```
   *
   * @param data - The form submission data.
   * @returns The form submission response.
   */
  submitForm: (data: FormSubmitData) => Promise<FormSubmitResponse>;

  /**
   * Provide a function to handle tour signups server-side, the same way as
   * `submitForm` — the tenant api key must never reach the browser.
   *
   * The response carries the status the server decided: a customer signing up
   * for a full tour is put on the waiting list, and the form has to say so.
   *
   * Same shape as `submitForm`: post to your own origin, and let that route
   * reach the cms.
   *
   * ```ts
   * const response = await fetch('/tour-signup', {
   *   body: JSON.stringify(data),
   *   headers: { 'Content-Type': 'application/json' },
   *   method: 'POST'
   * });
   * ```
   *
   * @param data - The customer's signup details.
   * @returns The signup response.
   */
  submitTourSignup: (data: TourSignupData) => Promise<TourSignupResponse>;

  /**
   * Provide what the tour signup form must disclose about personal data —
   * the workspace's privacy and terms pages, and how long details are kept.
   *
   * Resolve it from site settings with `resolveSignupPolicy`. Omit only when
   * the app renders no tour signup form at all.
   */
  signupPolicy?: SignupPolicy | null;

  /**
   * The public key the human-check widget is drawn with.
   *
   * Omit it and a form still carries the hidden field and the time it took to
   * fill in, which the host's route checks either way. The secret that
   * verifies a token never leaves the server, so it is not here.
   *
   * Flat while it is one value. A second setting — another verifier, a
   * per-tenant fill time — would make an object worth the indirection, and
   * widening it then is a smaller change than guessing at it now.
   */
  humanCheckSiteKey?: string | null;

  /**
   * Provide the current color scheme state.
   *
   * Use your color scheme state value to make this value reflect changes automatically.
   * This can be 'light', 'dark', or 'system' for auto-detection.
   */
  colorScheme: 'light' | 'dark' | 'system' | undefined;

  /**
   * The site's color scheme *policy*, as opposed to `colorScheme` above which
   * is the current state.
   *
   * `null` means the visitor may switch and the switch is rendered. A value
   * locks the site to that scheme, and no switch is shown.
   */
  lockedColorScheme: 'light' | 'dark' | null;

  /**
   * How the header and its controls are drawn.
   *
   * Read from context rather than passed down, so the navigation and both
   * toggles cannot disagree about it.
   */
  chrome: 'flat' | 'outlined';

  /**
   * Themes the site may render, each as the value its `data-theme` attribute
   * takes plus the name to show for it.
   *
   * A single entry means no theme selector is rendered. `value` is a plain
   * string, not a union: themes authored at runtime are not known at build
   * time, and the host supplies their labels the same way.
   */
  themes: Array<{ value: string; label: string }>;

  /**
   * The active theme — matches `data-theme` on the document element.
   */
  theme: string;

  /**
   * Provide a function to switch the active theme.
   *
   * The host is responsible for persisting the choice and re-rendering with it,
   * so the server and the document agree on first paint.
   *
   * @param theme - One of `themes`
   */
  setTheme: (theme: string) => void;

  /**
   * The attributes that scope the active theme's dark tokens to an element.
   *
   * A strong band draws its blocks in the theme's dark scheme by carrying
   * these. A site scopes a theme as `[data-theme='x'].dark`, which is the
   * default; a host that scopes it differently, like Storybook, says how.
   */
  darkScope?: (theme: string) => DarkScope;

  /**
   * The resolved color scheme (what is actually displayed).
   * When the color scheme is 'system', this will be 'light' or 'dark' based on
   * system preference.
   */
  resolvedColorScheme?: 'light' | 'dark';

  /**
   * Provide the current locale/language code.
   *
   * This is used by components that need to display localized text.
   * Common values: 'en', 'sv', etc.
   *
   * Example implementations:
   * - From URL params, user preferences, or tenant configuration
   *
   * @example 'en', 'sv'
   */
  locale: string;

  /**
   * Provide a function that returns an internal site path in the visitor's
   * language, so a link keeps them on the language they are reading.
   *
   * Called with a path such as `/about`; anything that is not an internal
   * site path (a full url, an anchor, an upload) must come back as it is.
   * Must be idempotent: a path that already carries a language prefix is
   * returned unchanged. Omit it for a site without language prefixes.
   */
  localizePath?: (path: string) => string;

  /**
   * The language switcher's entries, computed by the host for the current
   * page. `href` is the same page in that language. Fewer than two entries
   * means no switcher is rendered.
   */
  languages?: Array<{
    code: string;
    label: string;
    href: string;
    current: boolean;
  }>;
};

/** What consumers read: the optional localizing values always present */
type PayloadContextValue = PayloadValue &
  Required<Pick<PayloadValue, 'localizePath' | 'languages'>>;

type PayloadProviderProps = {
  children: ReactNode;
  value: PayloadValue;
};

// Create a context
const Context = createContext<PayloadContextValue | null>(null);

/**
 * This provider is used to pass values to the Payload components.
 *
 * This component also setup shadcn sonner component for notifications.
 * @see https://ui.shadcn.com/docs/components/sonner
 */
export function PayloadProvider({ children, value }: PayloadProviderProps) {
  // The toaster is a singleton, so only the outermost provider brings one.
  // Nesting to override part of the value is legitimate; two toast regions
  // are not — they land as duplicate landmarks with the same name.
  const nested = use(Context) !== null;

  // Overlays that a `#anchor` link opens. Kept in a ref: registering one
  // must not re-render every consumer of the context
  const targets = useRef(new Map<string, () => void>());
  const anchorTargets = useMemo<AnchorTargets>(
    () => ({
      register: (anchor, open) => {
        targets.current.set(anchor, open);
        return () => {
          if (targets.current.get(anchor) === open) {
            targets.current.delete(anchor);
          }
        };
      },
      open: (anchor) => {
        const open = targets.current.get(anchor);
        open?.();
        return !!open;
      }
    }),
    []
  );

  // In-page links are handled here rather than by the app: both apps hand a
  // `#` to their router, which cannot open an overlay, and the headless
  // router would answer with a full page load
  const wrapped = useMemo<PayloadContextValue>(() => {
    const localizePath = value.localizePath ?? ((path: string) => path);

    return {
      ...value,
      localizePath,
      languages: value.languages ?? [],
      navigate: (path, newTab) => {
        if (!newTab && path.startsWith('#')) {
          const id = path.slice(1);
          if (!anchorTargets.open(id)) {
            const element = document.getElementById(id);
            if (element) {
              element.scrollIntoView({ behavior: 'smooth', block: 'start' });
              history.replaceState(null, '', path);
            } else {
              // Nothing to scroll to yet: an overlay that registers later
              // listens for the hash change and can still open
              window.location.hash = id;
            }
          }
          return;
        }
        // Idempotent, so safe when the caller has localized already
        value.navigate(
          path.startsWith('/') ? localizePath(path) : path,
          newTab
        );
      }
    };
  }, [value, anchorTargets]);

  return (
    <AnchorTargetsContext.Provider value={anchorTargets}>
      <Context.Provider value={wrapped}>
        {children}
        {!nested && <Toaster theme={value.resolvedColorScheme ?? 'system'} />}
      </Context.Provider>
    </AnchorTargetsContext.Provider>
  );
}

/**
 * Hook to get access to the Payload context value,
 * which is set in the app root using the `PayloadProvider`.
 *
 * @throws If not context value has been set with `PayloadProvider`.
 */
export const usePayload = () => {
  const context = use(Context);
  if (!context) {
    throw new Error('usePayload must be used within a PayloadProvider');
  }
  return context;
};
