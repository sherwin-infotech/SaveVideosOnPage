# Roadmap

SaveVideos is built incrementally. M0 is a complete, honest foundation: it can
inspect, buffer, verify and save a single direct media URL, and it refuses
everything it cannot do instead of faking success.

---

## M0 — Foundation (shipped)

**Scope.** One URL at a time, direct progressive media only.

- Static React + Vite + TypeScript SPA, no backend, no proxy, no secrets.
- Strict URL policy: HTTPS only, dangerous protocols and private/metadata
  destinations blocked, redirects re-validated, explicit dev-only HTTP allowlist.
- Inspection: HEAD/GET metadata, MIME detection, redirect validation, CORS-aware
  `accessible` flag, platform-page refusal.
- Capability-driven processing registry (`direct`, `preview-only`, `unsupported`).
- Storage: OPFS first, chunked IndexedDB fallback, capped memory last; completion
  marker plus size verification is the only definition of "ready".
- Streaming pipeline: `ReadableStream` reader, retry with backoff and jitter,
  `Range` resume, cancellation, partial-data deletion.
- Delivery: File System Access streaming save where available, object-URL browser
  download otherwise; URLs revoked after the download starts.
- Honest UI phases: inspecting, unsupported, preview available, buffering,
  preparing, ready, downloading, completed, cancelled, failed.
- Metadata-only history, persisted settings, accessible dark/light design.
- 174 unit/integration tests and 15 Playwright tests, CI, and full docs.

**Explicit non-goals in M0.** Universal platform support, DRM, live streams,
playlists, cross-tab coordination, background downloads after tab close.

---

## M1 — Multi-source and robustness (next)

The M1 theme is *breadth without dishonesty*: add formats and coordination while
keeping every refusal truthful.

### 1. Cross-tab coordination

- Web Locks (`navigator.locks`) around sweeps and delivery.
- `BroadcastChannel` so tabs announce active temporary assets.
- Replace TTL-only cleanup with TTL **and** liveness so one tab never deletes
  another tab's in-progress file.
- A single "storage in use" indicator shared across tabs.

### 2. HLS and DASH adapters

- Register real adapters behind `src/engines/processing/registry.ts`.
- Parse manifests, select a rendition by resolution/bitrate, fetch segments with
  bounded concurrency, concatenate to the storage session.
- Progress from bytes written vs. an advertised segment total; unknown totals stay
  `null`.
- Refuse encrypted/DRM manifests with a clear `unsupported` reason.

### 3. Optional FFmpeg.wasm remux

- Lazy-load a pinned FFmpeg.wasm build only when a container needs remuxing.
- Run in a dedicated Web Worker; never block the UI thread.
- Hard memory ceiling; refuse rather than crash.
- Must remain opt-in and must not turn the app into a general transcoder.

### 4. Queue and batch

- A persistent queue in IndexedDB with sequential (not parallel) preparation to
  respect bandwidth and quota.
- Per-item cancel/retry, global pause.
- Queue state survives reload; no auto-start after reload without consent.

### 5. Better resume across sessions

- Persist enough metadata to resume an interrupted asset after a reload, with an
  explicit user prompt.
- Validate `ETag`/`Last-Modified` before resuming; restart when the source changed.

### 6. Subtitles and sidecars

- Detect and fetch subtitle tracks when a manifest declares them.
- Save alongside the media with sanitised names; never claim they are embedded.

### 7. Diagnostics and observability

- An in-app diagnostics panel: capability report, storage usage, last error code,
  retry history. No telemetry leaves the device.
- Exportable redacted diagnostics bundle (no URLs, no tokens).

---

## M2 — Distribution and polish

- Optional PWA install with an update prompt; still no background network service.
- Keyboard-first command palette and shortcuts.
- Localization scaffold.
- Performance budgets in CI (bundle size, first paint).
- Visual regression tests for the core states.
- Import/export of settings.

---

## Deliberately out of scope

These are not "not yet"; they conflict with the product's constraints.

- **A backend or CORS proxy.** It would centralise copyrighted content, create an
  SSRF surface and require secrets. If a site needs one, SaveVideos says so.
- **Extracting YouTube/Instagram/TikTok by guessing internal endpoints.** These
  break constantly and violate terms of service; the app refuses platform pages.
- **DRM circumvention.** Encrypted media is not supported and will not be.
- **Universal "any URL works" claims.** Every refusal names the real reason.
- **Fake progress or preview-as-ready.** Readiness is bytes on disk, always.
- **Background downloading after the tab closes.** Browsers do not guarantee it;
  we do not pretend otherwise.

---

## Guiding invariants for every milestone

1. A file is downloadable only after it is fully stored and size-verified.
2. Progress is never invented; unknown totals show received bytes.
3. Every blocked or unsupported case has a specific, human explanation.
4. No new network path bypasses URL validation.
5. No new runtime dependency without a written reason.
6. Every new refusal ships with a test that asserts its error code.
