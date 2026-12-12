# Testing

SaveVideos has two layers of tests: fast Vitest suites for logic and engines, and
Playwright end-to-end tests for real browser behaviour. Neither layer touches the
public internet.

```bash
npm test               # Vitest, single run
npm run test:watch     # Vitest, watch mode
npm run test:coverage  # Vitest with coverage thresholds
npm run test:e2e       # Playwright (starts its own dev server)
npm run test:e2e:ui    # Playwright interactive UI
```

---

## 1. Test layout

```
tests/
  setup.ts                         jsdom shims, fake-indexeddb, matchers
  architecture.test.ts             guards against backend/proxy regressions
  unit/
    url-policy.test.ts             scheme, host and redirect policy
    mime.test.ts                   MIME normalisation and classification
    inspector.test.ts             metadata, CORS-failure, HTML and platform refusal
    processing-registry.test.ts   direct / preview-only / unsupported selection
    storage-memory-opfs.test.ts   memory cap, OPFS streaming, completion markers
    storage-indexeddb.test.ts     chunking, getFile guard, delete and sweep
    storage-factory-quota-lifecycle.test.ts  backend choice, quota, TTL sweep
    orchestrator.test.ts          pipeline order, readiness, cancel, errors
    retry-http-capabilities-blob.test.ts     retry/backoff, headers, capabilities, blob registry
    delivery.test.ts              FSA vs browser download, revoke, cancellation
    download-state.test.ts        pure reducer transitions and invariants
    download-session.test.ts      controller lifecycle and cleanup
    history.test.ts               metadata-only persistence and limit
    settings-notifications.test.ts  settings persistence, theme, toasts
  unit/helpers/fake-opfs.ts       deterministic OPFS double
  e2e/
    app-shell.spec.ts             navigation, settings, capabilities, a11y, mobile
    downloader.spec.ts            URL safety and the full pipeline
    helpers/media-fixtures.ts     routed media fixtures and byte factory
```

---

## 2. What the unit layer guarantees

| Area | Assertions |
| --- | --- |
| URL policy | `javascript:`/`data:`/`file:` rejected before any request; HTTP refused unless allowed; loopback/private/link-local/metadata hosts blocked; credentials and `.onion` blocked; redirect targets re-validated; exact-host allowlist only |
| MIME | charset stripped, parameter order irrelevant, HTML/SVG/unknown classified as undownloadable, video/audio/image accepted, octet-stream treated as opaque |
| Inspection | headers read, redirected URL validated, CORS failure becomes `accessible: false` preview-only, timeout aborts, HTML pages and platform pages refused without guessing endpoints |
| Processing | `direct`, `preview-only`, `unsupported` selection; planned adapters (HLS/DASH/FFmpeg) cannot be chosen |
| Storage | memory hard cap; OPFS `.bin` + `.meta.json` completion marker; IndexedDB chunk boundaries; oversized `getFile()` refused; delete and TTL sweep remove both data and metadata |
| Quota | insufficient-space refusal before writing; estimate failure degrades with a warning |
| Download | retry with backoff/jitter, `Range` resume, short/long body rejected as `integrity`, abort deletes partial data, reader cancelled |
| Delivery | FSA picker writes chunks; browser download revokes the object URL after the delay; picker cancellation is distinct from failure |
| State | every legal phase transition; illegal transitions ignored; progress is `null` when the total is unknown; readiness only after a completed asset |
| History | URL never persisted; limit enforced; storage failure degrades to memory |
| Settings | theme applied before paint, preferences persist, notification expiry |

The reducer is pure (`src/features/downloader/download-session-state.ts`), so most
edge cases are tested without timers or DOM.

---

## 3. What the E2E layer guarantees

Playwright runs real Chromium against the Vite dev server. All media requests are
intercepted with local route fixtures (`tests/e2e/helpers/media-fixtures.ts`), so
the suite is deterministic and offline.

`app-shell.spec.ts`:

- renders the downloader workspace and primary navigation;
- navigates download → history → settings without a reload;
- persists a settings change across navigation;
- reports capabilities and build limits honestly;
- stays usable at a 375 px mobile viewport with no horizontal overflow;
- exposes a skip link and semantic landmarks for keyboard users.

`downloader.spec.ts`:

- rejects dangerous protocols before any network request;
- rejects plain HTTP for non-allowlisted hosts;
- rejects private-network and cloud-metadata destinations;
- refuses platform pages instead of guessing media endpoints;
- inspects, buffers, verifies and delivers a complete file (download event fires);
- keeps preview-only sources previewable but **not** downloadable;
- cancels buffering and deletes partial data;
- starts manual preparation only when automatic preparation is off;
- clears a completed workspace without keeping the prepared file.

The download test is the honesty test: it asserts that the `download` event only
fires after the asset is complete, not when the preview appears.

---

## 4. Architecture test

`tests/architecture.test.ts` fails the build if the project drifts from its
constraints:

- no server framework (`express`, `fastify`, `koa`, `hono`, …) in dependencies;
- no HTTP client dependency (`axios`, `got`, `node-fetch`, …);
- no Vite proxy configuration in `vite.config.ts`;
- no `mock`/`fake` success path shipped in `src/`.

This keeps "browser-only, no backend" a tested property rather than a promise.

---

## 5. Coverage

`npm run test:coverage` enforces:

| Metric | Threshold |
| --- | --- |
| lines | 60% |
| functions | 60% |
| statements | 60% |
| branches | 55% |

Excluded: `src/main.tsx`, declaration files, test files and `types.ts` contracts.
UI components are exercised mostly through E2E; the thresholds target the engines
where correctness matters most.

---

## 6. Fixtures and determinism

- `FIXTURE_BYTES` is a 64 KiB pseudo-random buffer generated locally; no sample
  media is committed.
- `installMediaRoute(page, options)` intercepts the fixture URL and can emulate:
  full content, unknown length, CORS-blocked reads, short bodies, aborts and
  redirects.
- `fake-indexeddb` and `fake-opfs.ts` make storage tests synchronous and isolated.
- Timers are controlled with `vi.useFakeTimers()` where retry/backoff is involved.
- No test hits a third-party host, so results are identical offline and in CI.

---

## 7. Running in CI

`.github/workflows/ci.yml` runs typecheck, lint, unit tests, build and the
Playwright suite on Node 22. On failure it uploads the Playwright report and test
results. See [CONFIGURATION.md](CONFIGURATION.md#6-ci).

---

## 8. Adding tests

- A new refusal, failure state or storage backend needs a unit test that asserts
  the **stable error code**, not English prose.
- A new storage path must prove that incomplete data is never reported ready.
- A new network path must prove it validates URLs and redirects.
- A new UI phase must appear in both the reducer test and, if user-visible, an
  E2E assertion.
- Prefer local fixtures. Never add a test that depends on a live third-party URL.
