# Collection data access functions

Read and write Payload collections through functions that scope tenant content and apply access control for you.

Most functions take a `PayloadRuntime` (or a `BasePayload`) and, where they read tenant content, scope by the runtime's tenant and user. Each function's JSDoc states its own access rules, such as when it overrides access, so read it before you rely on one. A few take a bare `BasePayload` and do no user scoping.

The functions also:

- Transform the response where applicable
- Use Payload's generated types for type safety

## Example

`getPageData` fetches a page and the data its listing blocks need, in one call. Apps call it instead of `getPage`, so no data-fetching logic leaks into route files. It returns `null` when the page is not found. This is how the cms site's catch-all route reads a page:

```ts
import { getPageData } from '@codeware/app-cms/data-access';

// payloadRuntime is the cms app's own helper, in apps/cms/src/security
const runtime = await payloadRuntime({ asVisitor: true });
const data = await getPageData(runtime, slugString, { draft });
```

The options are optional. `getPageData` takes `depth` (default `2`), `draft` and `locale`, and returns `{ page, blocksData }`.
