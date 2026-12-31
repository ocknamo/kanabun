# Roadmap & remaining TODO

*English | [日本語](./roadmap.ja.md)*

A snapshot of what's built and what's left. For the *why* behind the design,
see [`decisions.md`](./decisions.md).

## Status

| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Scaffold: Bun workspace, tsconfig, CI, coverage | ✅ done |
| 1 | Signals core: `signal`/`computed`/`effect`, batching, cleanup, ownership | ✅ done |
| 2 | JSX runtime + `render` (fine-grained reactive DOM) | ✅ done |
| 3 | Control flow: `<Show>`, `<For>` (keyed); **TodoMVC runs** | ✅ done |
| 4 | Component model & DX | ✅ done — `onMount`, `mergeProps`, `splitProps`, scoped `css`, `context` |
| 5 | Bun integration: `create` / `dev` / `build` CLI | ✅ done |
| 6 | Hardening & ecosystem (router, SSR, etc.) | 🟡 in progress — **router + error boundaries + dev-time warnings + SSR/hydration + async (`resource`/`<Suspense>`) + SSG (`kanabun generate`) + SSR serve layer (`kanabun serve` / `preview`) + CSS HMR done**; rest optional |
| 7 | Islands / partial hydration + ecosystem primitives (`lazy`, `<Portal>`, `<Dynamic>`, head API) + authoring tooling (`kanabun lint`, dev overlay) | 🟡 in progress — **ecosystem primitives (`lazy`, `<Portal>`, `<Dynamic>`, `<Head>`/`<Title>`) + islands core (`<Island>` / `registerIsland` / `hydrateIslands`) + per-island bundle split (CLI `buildIslands` + `hydrateIslandsLazy`) + dev overlay + in-house linter (`kanabun lint`) done**. Design memos: [`decisions.md`](./decisions.md#islands--partial-hydration-phase-7--design-memo) (islands), [`decisions.md`](./decisions.md#dev-overlay-phase-7) (overlay), [`dx.md`](./dx.md#4-an-in-house-linter-kanabun-lint) (linter) |
| 8 | Heavyweight ecosystem: SSR streaming (`renderToStream`), reactive store (`createStore`), `@kanabun/testing` | 🟡 in progress — **`@kanabun/testing` done**; `renderToStream` / `createStore` remain |

Quality bar held throughout: **zero runtime dependencies**, `packages/core`
runtime-independent, 100% line/function coverage on all source files, `tsc`
clean, docs bilingual.

## Remaining TODO

### Phase 4 — component model ✅ done
- [x] **`context` (`createContext` / `useContext`).** Done — **function
  children** (`<Ctx.Provider value={v}>{() => <App/>}</Ctx.Provider>`),
  consistent with the "functions are lazy" convention `<Show>`/`<For>` use. The
  compiler option was rejected (founding constraint); plain eager children see
  only the default (asserted by a test). Implementation rides the owner tree (a
  parent link + a `context` map; `useContext` walks up). See
  [`decisions.md`](./decisions.md#context-phase-4).
- [x] **Scoped CSS.** Done — a runtime, Emotion-style `css\`…\`` helper that
  hashes the body to a class, scopes its rules, and injects one `<style>`
  (deduped). See [`decisions.md`](./decisions.md#scoped-css-phase-4) for the
  options weighed (CSS-modules and Svelte-attribute styles were rejected).

### Phase 6 — hardening & ecosystem (optional)
- [x] **Router** as a separate package (`@kanabun/router`), history-based. Done —
  `<Router>`/`<Routes>`/`<Route>`/`<Link>` + `useNavigate`/`useLocation`/`useParams`,
  over a pluggable history source (`createBrowserSource` / `createHashSource` /
  `createMemorySource` — hash routing works on GitHub Pages with no rewrites).
  `<Routes>` gives exclusive (first-match) routing with a shared `fallback` for
  404s. Rides core's signals + owner-tree context; zero dependencies, 100%
  covered, runtime independent. See [`decisions.md`](./decisions.md#router-phase-6).
  **Nested routing** (layouts + child routes) is done — a `*`-wildcard route is a
  *layout* matched on a prefix; it renders a nested `<Routes>` against the leftover
  path (no `<Outlet>`), and params merge down the chain. **Relative `<Link>` hrefs**
  are done — `<Link href="edit">` / `"../list"` / `"?tab=bio"` resolve against the
  current location with the same semantics a browser uses for an `<a href>` (a pure
  `resolvePath` helper in `location.ts`; `useNavigate()` resolves relatives too, and
  the rendered anchor shows the resolved absolute path while staying reactive).
  External hrefs are left untouched.
- [x] **SSR + hydration.** Done — `renderToString` (core, runtime-independent:
  installs a serializable server DOM so the eager JSX runtime can run with no
  real `document`, builds the tree once, returns `{ html, head }` with scoped-CSS
  collected, then disposes — `onMount` doesn't fire on the server). `hydrate`
  (client) mounts the live app over the server markup. SSG falls out of the same
  `renderToString` run at build time — see **SSG** below. The example
  (`examples/ssr`) is a runnable Bun SSR server + client hydration. Node-level
  node adoption is *not* done and is documented as needing a compiler/markers —
  see [`decisions.md`](./decisions.md#ssr-hydration--ssg-phase-6). Zero deps,
  100% covered, `packages/core` stays runtime-independent.
- [x] **SSG (`kanabun generate`).** Done — a thin CLI prerender loop
  (`packages/cli/src/generate.ts`) over the SSR primitives, no new render path.
  It imports an SSG **config** (`{ routes?, render(path), client?, title?,
  document? }`), runs `renderToString` per route, and writes
  `<outdir>/<route>/index.html` (`/` → `index.html`, `/about/` →
  `about/index.html`). An optional `client` entry is bundled once and referenced
  from every page so the static HTML hydrates; without it the output is
  static-only. A `base` (config or `--base`) prefixes the client script src for
  sub-path deploys (GitHub Pages). Never throws (mirrors `build`). Route
  enumeration is the explicit `routes` array for now (router-driven enumeration /
  `getStaticPaths` for dynamic params + build-time data baking are follow-ups).
  Runnable demo: `examples/ssg`. See
  [`decisions.md`](./decisions.md#kanabun-generate--the-ssg-command).
- [x] **SSR serve layer (`kanabun serve` / `kanabun preview`).** Done (follow-up
  to SSR + SSG) — `serve(config)` / `createSSRHandler` (`packages/cli/src/serve.ts`)
  take an SSR config mirroring the SSG one (`{ render(path), client?, islands?,
  title?, base?, document? }`) and own the Bun plumbing the examples used to
  hand-roll: client bundled once at startup (or per-island chunks via
  `buildIslands` with `islands`), the shared HTML document
  (`packages/cli/src/document.ts`, also used by `generate`), and
  containment-guarded static serving (`resolveWithin` in `paths.ts`, shared with
  the dev server). `preview` (`packages/cli/src/preview.ts`) = `generate` to a
  temp dir + static serving. The four example harnesses
  (`ssr/server.tsx`, `islands/server.tsx`, `islands/serve-split.ts`,
  `ssg/serve.ts`) are now ~10-line configs. See
  [`decisions.md`](./decisions.md#serve--preview--the-ssr-serve-layer-phase-6-follow-up).
- [x] **CSS hot-replacement (HMR)** in the dev server. Done — a `.css` change is
  hot-swapped (the dev server pushes a targeted `css:<path>` message and the
  client re-fetches just the matching `<link rel="stylesheet">` in place, so all
  app state survives; if no stylesheet matches it falls back to a reload). Any
  non-CSS change is still a **full reload**. The message decision is a pure,
  unit-tested helper (`changeMessage`). See
  [`decisions.md`](./decisions.md#css-hmr-phase-6).
- [ ] **Component-level stateful HMR** in the dev server (state preserved across a
  *code* edit). Out of reach without a compiler in this runtime-JSX, no-VDOM
  design — there are no component boundaries or render markers to swap a module
  in against. Non-CSS edits stay a full reload (the deliberate Phase 5
  simplification); CSS edits are now hot-swapped (above). See
  [`decisions.md`](./decisions.md#css-hmr-phase-6).
- [x] **Error boundaries.** Done — `catchError` (core primitive) + `<ErrorBoundary
  fallback={…}>`. Catches errors thrown while *creating* or *reactively updating*
  children and renders a fallback instead of crashing; `reset` rebuilds the
  subtree. Rides the owner tree (an error handler is stored as context under a
  private symbol; a throw walks up to the nearest one, else rethrows). Zero
  dependencies, 100% covered, runtime independent. See
  [`decisions.md`](./decisions.md#error-boundaries-phase-6).
- [x] **Async / Suspense** primitives. Done — `resource(fetcher)` /
  `resource(source, fetcher)` turns an async function into reactive state: a value
  accessor plus `loading`/`error` accessors and `{ mutate, refetch }` actions. It
  is race-safe (a stale fetch never clobbers a newer one), re-runs when its
  reactive `source` changes, and idles while the source is unready (`false`/
  `null`/`undefined`). `<Suspense fallback>` shows the fallback while a child
  resource loads *for the first time*, then reveals the children (built once under
  the boundary, kept alive while hidden — like `<Show>` with an element child); a
  later `refetch()` keeps the last value on screen (read `loading()` for an inline
  spinner). Wrap the children in a **function** so the resources are created under
  the boundary, same convention as `<Show>`/context. Errors surface via
  `resource.error()` (not auto-routed to an `<ErrorBoundary>`). Rides core's
  signals + owner-tree context; zero dependencies, 100% covered, runtime
  independent. See [`decisions.md`](./decisions.md#async--suspense-phase-6).
- [x] **Dev-time warnings.** Done — opt-in runtime diagnostics (`setDev(true)`;
  `kanabun dev` enables them automatically via `globalThis.__KANABUN_DEV__`).
  Flags owner-less `effect()`/`onMount()`/`onCleanup()` and signal writes inside
  a computed; deduped, with a settable sink (`setWarnHandler`). The "reading a
  signal you meant to pass as a thunk" case isn't robustly detectable without a
  compiler — see [`decisions.md`](./decisions.md#dev-time-warnings-phase-6) for
  why, and for what *is* detectable. Zero dependencies, 100% covered, runtime
  independent.

### Phase 7 — Islands + ecosystem primitives + authoring tooling (planned)

**Islands.** Explicit, manual islands (no compiler, no resumability) — only marked components
hydrate; the static shell ships no client JS. Full rationale and scope
boundaries in [`decisions.md`](./decisions.md#islands--partial-hydration-phase-7--design-memo).
- [x] **`<Island>` boundary + registry (core).** Done — `<Island name props>`
  looks the component up in a registry (`registerIsland(name, Component)`) and, on
  the server, renders it inside a `<div data-island data-props>` wrapper (props
  JSON-serialized into the attribute, so first paint / SEO are unchanged). On the
  client, `hydrateIslands()` queries every `[data-island]`, deserializes the props,
  resolves the component from the same registry, and `hydrate`s only those —
  nothing else executes. `defineIslands({ Counter, … })` is the type-safe path: a
  typed map whose keys constrain `<Island name>` (a typo / unregistered name is a
  compile error) and whose components type `props`, over the same runtime.
  Reuses `renderToString` (server) + `hydrate` (per
  container) — no third render path. Props are JSON-serializable only (no
  closures/signals cross the boundary); each island is its own root (context /
  owner tree do not cross — share state via a module-level singleton signal).
  Runnable demo: `examples/islands` (a static shell + two independent counter
  islands). `packages/core/src/islands.ts`. See
  [`decisions.md`](./decisions.md#islands--partial-hydration-phase-7--design-memo).
- [x] **Per-island bundle split (CLI).** Done — `buildIslands({ islands })`
  (`packages/cli/src/islands.ts`) bundles each island as its own entry with
  `splitting: true` (shared code, e.g. the core runtime, hoisted into shared
  chunks) and writes a small unbundled bootstrap (`islands.js`) that maps each
  island name to a dynamic `import()` of its chunk and hands them to core's
  `hydrateIslandsLazy`. At runtime a page pulls in **only the chunks for the
  islands it contains** (an island registered but absent is never fetched). The
  bootstrap stays unbundled so the only bundler work is the static, multi-entry
  island build; core stays runtime-independent. Runnable demo:
  `examples/islands/serve-split.ts`. See
  [`decisions.md`](./decisions.md#islands--partial-hydration-phase-7--design-memo).
- Out of scope (documented): automatic island detection and node-level adoption
  (both need a compiler), and resumability (contradicts the runtime-JSX design).

**Authoring tooling.**
- [x] **In-house linter (`kanabun lint`).** Done — static analysis catching the
  slip the runtime can't: a zero-arg accessor call in a JSX reactive position
  (`{count()}` where `{count}` / `{() => …}` was meant), which reads once and
  silently stops updating. The flagship rule `reactive-call-in-jsx` walks each JSX
  child / non-`on*` attribute and flags such calls (skipping nested
  arrows/functions, which are already deferred thunks; `on*` props are events).
  **Not** an ESLint plugin (ESLint is an external dependency; kanabun ships zero
  deps) — a first-party `kanabun lint [globs]` command in the Bun layer
  (`packages/cli/src/lint.ts`), reusing the pinned `typescript` dev dep via a
  plain `import("typescript")` (no runtime dep). Reports `file:line:col rule
  message`, exits non-zero on findings (a CI gate). Never throws (mirrors
  `build`/`generate`). It's the *syntactic* level from the design sketch;
  semantic accessor-type resolution (near-zero false positives via a
  `TypeChecker`) is a documented follow-up. Opt-in, dev-only authoring tooling,
  *not* a runtime compiler. See
  [`dx.md`](./dx.md#4-an-in-house-linter-kanabun-lint).
- [x] **Dev overlay.** Done — `kanabun dev` surfaces problems on-screen, not just
  in the console: a panel pinned to the bottom of the viewport collects dev
  warnings, uncaught errors, and unhandled promise rejections (count badge +
  dismiss button). It's the *consumer* of the warning seam: rather than reaching
  across module graphs to call core's `setWarnHandler`, it taps that sink's
  default destination — patching `console.warn`/`console.error` (still forwarding
  to the originals) plus `window` `error`/`unhandledrejection` listeners — so it
  sees every dev warning with no cross-bundle wiring and no core change. Like the
  CSS hot-swap client, it's a real, unit-tested function (`devOverlay`) serialised
  into the page via `.toString()` and installed by a classic inline `<script>`
  before the deferred app module (so the earliest errors are caught). Dev-only,
  lives in the CLI/Bun layer (`packages/cli/src/dev.ts`); core stays
  runtime-independent. `<ErrorBoundary>`-handled errors show their fallback in-app
  by design and reach the overlay only if logged. See
  [`decisions.md`](./decisions.md#dev-overlay-phase-7).

**Ecosystem primitives.** — all done in core (runtime-independent, zero deps, 100% covered).
- [x] **`lazy()`.** Done — defer a component behind a dynamic `import()` so a
  bundler code-splits at the boundary; integrates with the already-shipped
  `<Suspense>` (it loads on first render and suspends the nearest boundary). The
  module is loaded **once** and cached (remounting doesn't re-import); a failed
  import is held as the underlying `resource`'s rejection (not auto-routed to an
  `<ErrorBoundary>`, mirroring `resource`). `packages/core/src/lazy.ts`.
- [x] **`<Portal>`.** Done — render children into a different DOM node (default
  `document.body`, or a `mount` target) for modals / tooltips / toasts. The
  children stay **owned by the current reactive tree**: their reactivity is
  created under the owner that renders the `<Portal>`, and disposal follows that
  owner (not the DOM location) — so unmounting removes the portaled nodes. They're
  bracketed by two comment markers in the target so the exact range (including
  nodes a reactive child adds later) is removed on cleanup; nothing renders in the
  original place. `packages/core/src/portal.ts`.
- [x] **`<Dynamic>`.** Done — render a host (tag name or component) chosen at
  runtime and reactively swap it as the value changes (remaining props/children
  forwarded). `component` follows the **function-is-reactive** convention:
  `component="div"` is a static tag, `component={() => …}` is an accessor (it may
  return a tag name or a component). Because a component is itself a function, a
  *static* component is passed through an accessor too (`component={() => MyComp}`),
  which keeps the two unambiguous with no compiler. `packages/core/src/dynamic.ts`.
- [x] **Head / metadata API (`<Head>` / `<Title>`).** Done — per-page `<head>`
  content over the `head` channel `renderToString` already returns. `<Head>`
  appends its children to `document.head` (on the server, to the server document's
  `<head>`, so it lands in the serialized `head`); `<Title>` is sugar for a
  `<title>` in `<head>` (reactive text). Content is owned by the current tree —
  reactive attributes/text update in place and the nodes are removed on the
  owner's disposal (so per-page tags don't leak across pages). For SSR,
  `renderToString` reads `<head>` *before* disposal, so `<Head>`/`<Title>` cleanup
  doesn't strip it. `packages/core/src/head.ts`.

### Phase 8 — heavyweight ecosystem (deferred from Phase 7) (planned)
Larger pieces consciously kept out of Phase 7 — each is a substantial subsystem
(a new render path, a proxy layer, or a separate package) rather than a small
primitive. None is required for the founding goal; all must hold the same bar
(zero deps, `packages/core` runtime-independent, 100% coverage, `tsc` clean).
- [ ] **SSR streaming (`renderToStream`).** Today `renderToString` builds the
  whole tree eagerly and returns one buffered HTML string. Streaming would flush
  markup as it's produced and resolve `<Suspense>` boundaries out-of-order (ship
  the fallback, then patch in resolved content) for a better TTFB. Heavy because
  it needs an *async* render path distinct from the synchronous eager one, plus a
  client that stitches the streamed-in chunks — not a tweak to `renderToString`.
- [ ] **Reactive store (`createStore`).** A nested, proxy-based store for deep
  object/array state with path-level fine-grained updates (and a `produce`-style
  setter), beyond today's flat signals. Heavy because it adds a proxy layer and a
  new update API surface; must stay zero-dep and runtime-independent (core).
- [x] **`@kanabun/testing` utilities.** Done — a first-party test-helper package
  (`packages/testing/`) so app authors can unit-test components without jsdom:
  the in-repo DOM mock (moved from core — `files: ["src"]` is the publish
  boundary, so a cross-package relative import couldn't ship), `renderTest`
  (render into a mock container; auto-installs the mock `document` when absent
  and restores it on `dispose`), query helpers (`childByTag` direct children /
  `queryByTag`+`queryAllByTag`/`queryByClass`+`queryAllByClass`+`hasClass`
  subtree, document order), `fireEvent` (+ `.click` over a `leftClick` payload,
  `.keyDown`; `typeAndEnter`/`setValue` for inputs), and `tick` (one macrotask —
  flushes `onMount`/resource microtasks too). Zero dependencies,
  runtime-independent (no `bun:test` import — hooks stay in user land), 100%
  covered: the mock was promoted from a coverage-ignored fixture to covered
  product code. The core + router suites are the first consumers — every
  DOM-using spec imports these helpers instead of hand-rolling them. Dev-only
  for consumers (a devDependency), published like the other packages. See
  [`decisions.md`](./decisions.md#kanabuntesting-phase-8).
  **Follow-ups (agreed, two stages):**
  - [x] **Stage 1 — absorb the remaining spec helpers.** Done — `deferred<T>()`
    (was copy-pasted in `async.spec.ts` / `lazy.spec.ts`), `docBody()` /
    `docHead()` typed accessors (were hand-rolled in `portal` / `islands` /
    `head` / `css` specs; throw a pointer at `installDOM` when no document is
    installed), `childById` / `queryById` (`control-flow.spec.ts`'s `byId`,
    named symmetrically with `childByTag` / `queryByTag`), `styles()` /
    `ruleFor()` (`css.spec.ts`'s scoped-CSS inspectors; `ruleFor` now *throws*
    unless exactly one rule matches instead of asserting — the package never
    imports `bun:test`), and `captureWarnings()` (`dev.spec.ts`'s sink
    collector; restore with `setWarnHandler(null)` — core's process-wide
    dedupe is out of its reach, see the docstring). `source.spec.ts`'s
    `fakeWindow` / `fakeHashWindow` copies were deduped into
    `router-test-utils.ts` (router-local, not this package).
  - [x] **Stage 2 — testing-library-style ergonomics (partial adoption).**
    Done — a `getBy*` / `queryBy*` two-tier API over the same lookups
    (`getByTag` / `getByClass` / `getById` / `getByText`). `getBy*` asserts a
    single match — it throws `Unable to find …` on a miss and `Found N
    elements … (expected exactly one)` on a duplicate, each with the serialized
    tree — matching testing-library's contract; `queryBy*` returns the *first*
    match (or `undefined`), and `queryAllBy*` returns all (`queryAllByText` /
    `queryAllById` were added so the text/id `getBy*` could count too).
    `getByText` / `queryByText` match an element's *own* text (direct text-node
    children joined, child elements excluded — the innermost element wins,
    ancestors don't also match; string equality or a RegExp, no whitespace
    normalization), `within(root)` binds every subtree query, and `renderTest`
    returns the container-bound queries (`RenderTestResult extends
    BoundQueries`). Deliberately *not* adopted:
    `getByRole` (needs an implicit-ARIA table — conflicts with the
    deliberately minimal mock), `findBy*`/`waitFor` (reactivity is
    synchronous; `await tick()` suffices), and user-event (the mock has no
    bubbling/default actions — `fireEvent`'s honesty is the point).
- (Also tracked elsewhere, not Phase 8: SSG dynamic params / `getStaticPaths` +
  build-time data baking remain a **Phase 6 (SSG)** follow-up; the router VRT
  baseline is a CI chore under *Known minor items*.)

### DX & type precision
- [x] Tighten `JSX.IntrinsicElements`. **Event handlers** — `on*` props are
  typed as `EventHandler<E>` functions (a typed event), so "forgot the `() =>`"
  (`onClick={count.set(…)}`) is a compile error, while conditional handlers
  (`undefined`) and the `void`/`undefined` distinction are handled precisely.
  **Per-element attributes** are now typed too — `IntrinsicElements` maps common
  elements to their own shapes (`a`/`input`/`button`/…), every attribute typed
  `Attr<T>` (the value *or* a reactive accessor, honouring the convention), so a
  mistyped attribute (`disabled="yes"`, `<button type="email">`) is a compile
  error with per-element autocomplete. Unlisted elements / unknown attributes
  (`data-*`/`aria-*`) stay permissive via an `[attr]: any` fallback. See
  [`dx.md`](./dx.md#1-type-level-checks-compile-time).
- [x] Precise `splitProps` return type — a tuple of `Pick` per key group then a
  trailing `Omit` for the rest (`SplitProps<T, K>`, via a `const` type parameter
  so literal keys survive inference), instead of the old loose
  `Array<Partial<T>>`.

> The three layers that *do* catch mistakes (types, runtime dev warnings, tests)
> are consolidated in [`dx.md`](./dx.md) — including what can't be caught without
> a compiler and the linter that would close that gap.

### Tooling & publishing
- [x] **Publish** the packages to npm. Done — `core`, `cli`, `router` and
  `testing` are all published. A `create`-scaffolded `package.json` references
  the version of the CLI that generated it (the packages are released in
  lockstep), and the quickstart runs from npm.
- [ ] Versioning / release strategy.

> The in-house linter (`kanabun lint`) now lives in **Phase 7** (authoring
> tooling), alongside islands — see above.

### Known minor items (from reviews)
- [ ] Dev server does a `realpath` stat per request for containment, in addition
  to Bun's own resolution (double stat). Fine for a dev server; note only.
- [ ] `parseArgs` treats `--a --b` as `a=true` (no value consumed); acceptable
  for current flags, document if it grows.

## Open design decisions

None open for Phase 4 — it's complete. The remaining work is Phase 6 / DX
(optional), listed above.

(Resolved: **`context` children model** — **function children**, over a compiler
or deferring. And **scoped CSS** — a runtime Emotion-style `css` helper, over a
build step or CSS-modules/Svelte-attribute shapes. See `decisions.md`.)

These mirror the original brief's "hard parts": the signal semantics (Phase 1)
and keyed lists (Phase 3) are solved; stateful HMR (Phase 5/6) was consciously
deferred to full-reload.
