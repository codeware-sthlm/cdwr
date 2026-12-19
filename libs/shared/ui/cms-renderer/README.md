# CMS renderer

React components that render Payload content, for any client that depends on the Payload headless CMS.

The client fetches data from the Payload API and uses one or many of the components to render the UI.

## Wrap the app in PayloadProvider

External clients that don't run within the Payload runtime communicate through `PayloadProvider`, a bridge between the client and Payload via React context. Use it near the application root.

The headless app does it in its root route. This is an excerpt of `apps/headless/src/routes/__root.tsx`:

```tsx
import { PayloadProvider, RenderLayout } from '@codeware/shared/ui/cms-renderer';

<PayloadProvider
  value={{
    appInfo: site.appInfo,
    locale: site.locale,
    navigate: (path, newTab) => {
      if (newTab) {
        window.open(path, '_blank');
      } else if (isClientPath(path)) {
        void router.navigate({ href: path });
      } else {
        window.location.assign(path);
      }
    },
    payloadUrl: site.payloadUrl
    // ...the rest of PayloadValue
  }}
>
  <RenderLayout footer={data.footer} navigationTree={data.navigationTree}>
    <Outlet />
  </RenderLayout>
</PayloadProvider>;
```

`PayloadValue` documents every value the provider takes.

## Read values with usePayload

A component under the provider reads the values with `usePayload()`. It throws when there is no provider above it. This is how the form confirmation dialog reads the language:

```tsx
import { usePayload } from '@codeware/shared/ui/cms-renderer';

const { locale } = usePayload();
```

Ensure the current language is provided to `PayloadProvider` and get the current value from `usePayload()` in your components.

## Server-side requirements

The components must be designed for server-side rendering, to be fully compatible with any type of React clients.

## Types

Payload types are used in this project to get type safe components.
