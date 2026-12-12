# Architecture

SaveVideos is a layered, dependency-injected browser application. The core rule is
simple: **engines never import React, and the UI never talks to the network or to a
storage adapter directly.** Everything flows through explicit contracts composed in a
single place.

---

## 1. Layers

```mermaid
flowchart TB
  subgraph UI["UI layer (React)"]
    Shell["App shell<br/>header · routing · toaster"]
    Pages["Downloader · History · Settings"]
    Primitives["Buttons · panels · progress · toggles"]
  end

  subgraph Feature["Feature layer"]
    Session["DownloadSession<br/>external store + controller"]
    Reducer["Pure reducer<br/>phases · guards"]
    Settings["SettingsStore"]
    History["HistoryService"]
    Notify["NotificationStore"]
    Maint["StorageMaintenance"]
  end

  subgraph Engines["Engines (React-free)"]
    Inspect["Inspection<br/>policy · MIME · platform"]
    Download["Download<br/>fetch · retry · buffer · deliver"]
    Storage["Storage<br/>OPFS · IndexedDB · memory"]
    Processing["Processing registry"]
    Playback["Playback<br/>blob URL registry"]
  end

  subgraph Foundation["Foundation"]
    Platform["Browser capabilities"]
    Shared["Errors · formatting · HTTP · store · filenames"]
    Config["Build-time config"]
  end

  UI --> Feature
  Feature --> Engines
  Feature --> Platform
  Engines --> Shared
  Engines --> Platform
  Feature --> Config
```

| Directory | Responsibility | Allowed dependencies |
| --- | --- | --- |
| `src/app` | Composition root, shell, hash routing, context | features, engines, platform |
| `src/features` | UI, session controller, stores, pages | engines, platform, shared |
| `src/engines` | Pure domain engines and adapters | shared, platform |
| `src/platform` | Runtime capability detection | — |
| `src/shared` | Errors, formatting, HTTP helpers, UI primitives | — |
| `src/config` | Public build-time config | — |

`tests/architecture.test.ts` enforces the boundaries: no React imports in
`src/engines`, no engine/feature imports in `src/shared`, no server framework or
proxy config, and no direct engine construction in the entry point.

---

## 2. Composition root

`src/app/services.ts` wires every dependency once:

```ts
const capabilities = detectBrowserCapabilities();
const inspector   = new HttpMediaInspector({ policy, timeoutMs, canPlayType, … });
const factory     = new StorageBackendFactory({ capabilities, … });
const orchestrator= new StreamingDownloadOrchestrator({ fetcher, … });
const delivery    = new DownloadDeliveryService({ pickFile, … });
const session     = new DownloadSession({ inspector, registry, factory, … });
```

React receives the resulting `AppServices` through context. There is no service
locator and no hidden singleton: tests construct the same graph with fakes.

---

## 3. End-to-end pipeline

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant UI as Downloader UI
  participant S as DownloadSession
  participant I as Inspector
  participant P as Processing registry
  participant Q as Quota manager
  participant F as Storage factory
  participant O as Orchestrator
  participant St as Storage adapter
  participant D as Delivery

  U->>UI: paste URL + Inspect
  UI->>S: inspect(url)
  S->>I: validate + inspect
  I-->>S: MediaInspection | typed error
  S->>P: decideProcessing(inspection)
  P-->>S: direct | preview-only | unsupported
  alt direct
    S->>F: select(preference)
    F-->>S: adapter + fallback notices
    S->>Q: assertCapacity(contentLength)
    S->>O: start(request)
    loop stream chunks
      O->>St: write(chunk)
      O-->>S: real progress
    end
    O->>St: close() + verify size
    O-->>S: StoredAsset
    S-->>UI: phase = ready
    U->>UI: Download
    UI->>S: download()
    S->>D: deliver(asset)
    D-->>S: method + bytes
    S->>St: delete temporary asset
    S-->>UI: phase = completed
  else preview-only
    S-->>UI: preview + explanation, no Download
  else unsupported
    S-->>UI: honest refusal, no network fetch
  end
```

### Inspection

1. `validateMediaUrl` normalises the URL, strips fragments, rejects credentials and
   non-HTTP(S) protocols, and blocks localhost, private/link-local/metadata
   destinations, onion hosts and invalid IP literals.
2. `detectPlatform` refuses pages that would require extraction *before* a request.
3. A `HEAD` request reads `Content-Type`, `Content-Length`, `Accept-Ranges`,
   `Content-Disposition`, `ETag` and `Last-Modified`.
4. If range support is not advertised, a one-byte ranged `GET` probes the truth.
5. Redirects are re-validated; cross-origin hops are allowed with a warning.
6. If metadata is blocked by CORS/network but the type is directly playable, a
   **limited inspection** is returned with `accessible: false`. The UI offers
   preview only.

### Processing decision

`decideProcessing` maps an inspection to one of three modes:

- `direct` — bytes are readable; streaming preparation is possible.
- `preview-only` — the browser can play it but cannot read it (CORS, playlists).
- `unsupported` — HTML pages, unknown types, SVG active content, or no path to bytes.

HLS/DASH and FFmpeg adapters are registered but explicitly `planned`/`unavailable`.
No M0 code assembles playlists or transcodes.

---

## 4. Download orchestration

`StreamingDownloadOrchestrator` owns the byte loop:

- Refuses a declared size above `maxBufferBytes` before fetching.
- Opens the response with CORS, `credentials: omit` and `cache: no-store`.
- Calls `assertFinalUrl` **before** consuming the body, so redirects cannot smuggle
  a private destination.
- Streams chunks into the storage session, enforcing the limit as bytes arrive.
- Retries transient failures with exponential backoff plus bounded jitter.
- Resumes with a `Range` request when the server supports it and bytes were already
  written; otherwise restarts cleanly.
- Detects servers that ignore `Range` and restarts instead of corrupting the file.
- On completion, compares the stored size with the expected total. A mismatch is an
  `integrity` failure and the partial asset is deleted.
- Cancellation aborts the fetch and removes partial data.

Progress is emitted with `receivedBytes`, `totalBytes | null`, `percent | null`,
rate and resumed offset. When the total is unknown, `percent` stays `null`.

---

## 5. Storage strategy

```mermaid
flowchart LR
  A[Storage preference] --> B{OPFS available?}
  B -- yes --> C[OPFS adapter]
  B -- no --> D{IndexedDB available?}
  D -- yes --> E[IndexedDB adapter]
  D -- no --> F[Capped memory adapter]
  C --> G[Write chunks]
  E --> G
  F --> G
  G --> H{close()}
  H --> I[Write .meta.json sidecar<br/>or mark record complete]
  I --> J[Verify stored size]
  J --> K[StoredAsset]
```

| Backend | Completion marker | Notes |
| --- | --- | --- |
| OPFS | `<id>.bin` + `<id>.meta.json` sidecar | Preferred; disk-backed and streamable |
| IndexedDB | `completed: true` record after all chunks | Chunked; `getFile()` materialises chunks |
| Memory | In-process map | Last resort; hard byte cap, gone on reload |

A temporary asset is never listed, never exposed as ready and never deletable
elsewhere until its completion marker exists. `AssetLifecycle` tracks prepared
assets and releases them exactly once. `sweepExpiredAssets` removes abandoned
temporary files older than the TTL at startup — conservatively, so other tabs are
not surprised.

Delivery guards the IndexedDB path: building one giant `Blob` is refused above a
configurable threshold instead of exhausting memory. Large files use File System
Access streaming when available.

---

## 6. Session state machine

`DownloadSession` extends a tiny external store. React subscribes with
`useSyncExternalStore`, so inspection and buffering keep running while the user
visits History or Settings.

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> inspecting: inspect(url)
  inspecting --> unsupported: unsupported-source
  inspecting --> failed: validation / network / HTTP error
  inspecting --> preview_ready: preview-only
  inspecting --> buffering: direct + autoPrepare
  inspecting --> preview_ready: direct + manual
  preview_ready --> buffering: prepare()
  buffering --> preparing: stream closed
  buffering --> cancelled: cancel()
  buffering --> failed: retry exhausted / quota / integrity
  preparing --> ready: size verified
  preparing --> failed: verification failure
  ready --> downloading: download()
  downloading --> completed: handoff succeeded
  downloading --> failed: delivery failure
  downloading --> cancelled: cancel()
  prepared_states --> cancelled: cancel()
  failed --> preview_ready: retry / dismiss
  unsupported --> idle: reset
  cancelled --> idle: reset
  completed --> idle: reset
  failed --> idle: reset
```

Reducer guards are pure and unit-tested:

- `canPrepare` only from `preview-ready`/`failed` with a direct decision.
- `canDownload` only from `ready`/`failed` **and** a complete prepared asset.
- `canCancel` only in busy phases.
- Progress events outside buffering phases are ignored.
- Starting a new inspection clears stale media and prepared state.

The UI derives every label from the phase; it never infers readiness from a preview
element or a byte counter.

---

## 7. React shell

- Hash routing (`#/download`, `#/history`, `#/settings`) works on static hosting
  with no rewrite rules.
- `ServicesProvider` exposes services and subscribes to settings/notifications.
- An error boundary catches render failures and offers a recoverable message.
- Toasts are non-blocking and capped; errors include hints and retry semantics.
- Styling uses Tailwind v4 tokens defined in `src/styles/index.css` with light/dark
  variables, glass panels, refined gradients, visible focus rings and
  `prefers-reduced-motion` handling.

---

## 8. Failure model

All engines throw typed `AppError`s (`src/shared/lib/errors.ts`) with a stable code,
user-facing title, message, optional hint, retryability and optional HTTP status.
The session converts failures to `AppErrorInfo` and the UI renders them as
actionable cards. Unknown errors are wrapped, never swallowed.

Notable codes: `invalid-url`, `blocked-destination`, `cors-blocked`,
`unsupported-source`, `size-limit`, `storage-quota`, `integrity`, `cancelled`,
`retry-exhausted`, `delivery-failed`.
