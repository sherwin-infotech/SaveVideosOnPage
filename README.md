# SaveVideos

Browser-first media downloader for **direct media URLs** (videos, audio and images).

SaveVideos is a static single-page application. There is no backend, no proxy, no
account and no analytics. Your browser contacts the media server directly, streams
the bytes into private browser storage, verifies that the file is complete, and only
then offers it for saving to your device.

> **Milestone M0 — foundation.** The direct-URL pipeline is complete and honest.
> Playlist assembly (HLS/DASH) and transcoding adapters are declared as unavailable.
> See [docs/ROADMAP.md](docs/ROADMAP.md) for the M1 plan.

---

## What it does

- Validates every URL against a strict public-HTTPS policy before any network I/O.
- Inspects public headers (HEAD plus a one-byte range probe) to learn the MIME type,
  size, range support and file name.
- Detects browser capabilities at runtime (streams, OPFS, IndexedDB, File System
  Access, quota, autoplay) and never claims a capability the browser lacks.
- Streams the response body chunk-by-chunk into **OPFS** (preferred), a **chunked
  IndexedDB** fallback, or an explicitly capped in-memory fallback.
- Reports real progress: bytes actually written, and a percentage only when the total
  size is known. It never fabricates progress from a timer.
- Marks a file downloadable **only after** the stream closes and the stored size is
  verified.
- Saves via the File System Access API when available, otherwise through the browser
  download manager.
- Deletes temporary data on completion, cancellation and after a retention window.
- Keeps a metadata-only download history (host, file name, size, time — never full
  URLs), stored in IndexedDB.
- Ships a responsive, accessible, dark/light UI with reduced-motion support.

## What it deliberately does not do

- It attempts public Instagram Reels, photo posts and carousels only through metadata
  the browser is permitted to read. When Instagram blocks cross-origin reads — the
  normal case — it shows the official embed and explains the block instead of
  pretending extraction worked.
- It does not extract media from YouTube, TikTok or other platform pages,
  and it does not guess undocumented endpoints.
- It does not bypass CORS, authentication, paywalls, DRM or terms of service.
- It does not proxy, relay or upload your URLs to a server.
- It does not promise universal format support; playlists and unknown types are
  refused or preview-only.
- It does not fake success. A failure is shown as a failure with a recovery path.

Only download media you own or are permitted to access.

---

## Stack

| Area | Choice |
| --- | --- |
| UI | React 19, TypeScript 5.9 (strict), Tailwind CSS 4, Lucide React |
| Build | Vite 7 |
| State | Custom external store + pure reducer (no Redux/Zustand) |
| Storage | Origin Private File System, IndexedDB, capped memory |
| Network | Fetch + Streams, `AbortController` |
| Tests | Vitest 3, React Testing Library, `fake-indexeddb`, Playwright |
| Lint | ESLint 10 + typescript-eslint 8 |

Exact versions are pinned in `package-lock.json`.

---

## Quick start

Requirements: Node.js **20.19+** (or 22.12+), npm 10+.

```bash
npm ci
npm run dev
```

Open the printed local URL. Paste a **direct** media URL, for example a public
`https://…/clip.mp4` that allows browser reads.

> Cross-origin servers must send permissive CORS headers for buffering to work.
> When they do not, the UI says so and offers a direct preview only.

### Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite development server |
| `npm run build` | Typecheck, then production build to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | TypeScript project references, no emit |
| `npm run lint` | ESLint over source, tests and config |
| `npm test` | Vitest unit + integration suites |
| `npm run test:coverage` | Vitest with V8 coverage |
| `npm run test:e2e` | Playwright browser tests (local fixtures only) |
| `npm run test:e2e:ui` | Playwright interactive UI |

Playwright needs a browser once per machine:

```bash
npx playwright install chromium
```

---

## Configuration

Configuration is build-time and public; every `VITE_*` value is inlined into the
client bundle. There are no secrets because there is no backend. Copy `.env.example`
to `.env` and adjust as needed.

| Variable | Default | Meaning |
| --- | --- | --- |
| `VITE_MAX_BUFFER_BYTES` | `2147483648` (2 GiB) | Hard ceiling for one prepared asset |
| `VITE_ALLOW_HTTP_HOSTS` | empty | Exact hosts allowed over plain HTTP and exempt from the private-network guard. **Development only.** |
| `VITE_TEMP_ASSET_TTL_MS` | `86400000` (24 h) | Age after which abandoned temporary assets are swept |

See [docs/CONFIGURATION.md](docs/CONFIGURATION.md) for details.

---

## How the pipeline works

```
URL → policy validation → platform refusal → metadata inspection
    → MIME + capability decision → storage selection → quota check
    → stream to OPFS/IDB/memory (retry + resume) → close + verify size
    → ready → File System Access or browser download → cleanup
```

Key guarantees:

- **No partial downloads.** The Download button is only enabled in the `ready`
  phase, which requires a closed, size-verified asset.
- **No silent proxying.** All requests are made by the browser with `credentials:
  omit`; redirects are re-validated against the same policy.
- **No fake progress.** Percentages come from `Content-Length` or `Content-Range`;
  unknown sizes show received bytes only.
- **No unbounded RAM.** IndexedDB stores chunks; memory is a last resort with an
  explicit cap and a refusal for larger files.

The UI phases are explicit: `idle`, `inspecting`, `unsupported`, `preview-ready`,
`buffering`, `preparing`, `ready`, `downloading`, `completed`, `cancelled`, `failed`.

Full design: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Browser support

| Capability | Effect when missing |
| --- | --- |
| Response streaming | Preparation is refused (preview may still work) |
| OPFS | Falls back to IndexedDB, then capped memory |
| IndexedDB | Falls back to capped memory |
| File System Access | Falls back to the browser download manager |
| Storage quota reporting | Size checks are best-effort |
| Clipboard API | Manual paste with the keyboard |

Current Chrome, Edge, Firefox and Safari are supported. Private windows may block
storage APIs; the app detects and explains this instead of failing silently.

---

## Testing

```bash
npm test             # 198 unit/integration tests
npm run test:e2e     # Playwright with route-intercepted local fixtures
```

Unit tests cover URL policy, MIME detection, the inspector, retries/resume,
orchestration, storage adapters, quota, lifecycle, delivery, settings, history,
the session reducer/controller, Instagram URL recognition/parsing/CORS handling,
browser capability detection and architecture boundaries. E2E tests intercept
same-origin fixtures — including Instagram-shaped page and media responses — and
never contact real sites.

See [docs/TESTING.md](docs/TESTING.md).

---

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — layers, pipeline, state machine, storage
- [Decisions](docs/DECISIONS.md) — ADR-style rationale
- [Security](docs/SECURITY.md) — threat model and URL policy
- [Configuration](docs/CONFIGURATION.md) — environment variables
- [Testing](docs/TESTING.md) — suites and fixtures
- [Roadmap](docs/ROADMAP.md) — M1 and beyond

---

## License

Unlicensed / private project. All rights reserved.
