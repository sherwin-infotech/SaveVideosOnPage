# Decisions

Architecture decision records for SaveVideos M0. Each entry states the decision,
the alternatives considered and the consequences.

---

## ADR-001 — Browser-only, no backend or proxy

**Decision.** Ship a static SPA. All network access happens in the user's browser
through `fetch` with `credentials: omit`; there is no server component and no proxy.

**Why.** A backend that fetched arbitrary URLs would become an SSRF and abuse
magnet, would centralise copyrighted content, and would require secrets and
infrastructure. A static site is auditable, cheap to host and honest about who
contacts the media server.

**Consequences.** Cross-origin servers must allow CORS reads for buffering.
When they do not, the UI offers preview only and says so. No universal-platform
extraction is possible, which is intentional.

---

## ADR-002 — Capability-driven pipeline with a processing registry

**Decision.** Every operation passes through validate → inspect → MIME detection →
browser capability check → storage quota check → processing decision → preparation
→ delivery. Processing modes are `direct`, `preview-only` and `unsupported`, produced
by a registry of adapters.

**Why.** Browsers differ widely. A single "download" button that silently fails on
missing streams, storage or codecs is dishonest. The registry lets HLS/DASH/FFmpeg
arrive later without rewriting the UI.

**Consequences.** Playlists and FFmpeg are registered as `planned`/`unavailable`
and cannot be selected. The UI always has a truthful explanation for every refusal.

---

## ADR-003 — OPFS first, chunked IndexedDB fallback, capped memory last

**Decision.** Stream into the Origin Private File System when available, otherwise
into chunked IndexedDB records, otherwise into a memory adapter with an explicit
byte cap (96 MiB by default). A `.meta.json` sidecar (OPFS) or a `completed` flag
(IDB) marks an asset as complete.

**Why.** OPFS writes to disk incrementally and can be read as a `File`/stream.
IndexedDB has broader support but requires chunking to avoid huge single values.
Memory is only acceptable as a tiny last resort.

**Consequences.** A completed marker is the single source of truth for "downloadable".
Partial data is never listed. IndexedDB `getFile()` materialises all chunks, so
delivery refuses to build one huge Blob above 256 MiB and steers users to File System
Access or smaller files.

---

## ADR-004 — Separate preview playback from download readiness

**Decision.** `<video>`/`<audio>` preview uses the source URL directly. Readiness is
derived only from a closed, size-verified stored asset. `accessible: false`
inspections may still yield preview-only UI.

**Why.** Browsers can play cross-origin media without CORS read permission. Treating
a playing preview as proof that bytes are downloadable would be a lie and would fail
late.

**Consequences.** Two independent states: playback support and byte accessibility.
The UI shows both. `Prepared` is never inferred from preview success.

---

## ADR-005 — Custom external store instead of Redux/Zustand

**Decision.** Implement a tiny `Store` base with `useSyncExternalStore` and a pure
reducer plus a `DownloadSession` controller. Engines are dependency-injected.

**Why.** Inspection and buffering must survive route changes. The state graph is
small and highly guarded; a full state library adds ceremony without solving a real
problem. Pure reducers are easy to unit-test.

**Consequences.** State transitions are explicit actions. Controllers own async
operations, cancellation and asset lifecycle. React remains a rendering layer.

---

## ADR-006 — Strict URL policy with an explicit HTTP development allowlist

**Decision.** Allow only `https:` by default. Reject credentials, fragments are
stripped, localhost/private/link-local/metadata/onion hosts and invalid IP literals
are blocked. `VITE_ALLOW_HTTP_HOSTS` may allow exact hostnames over HTTP for local
development and exempts only those exact hosts from the private-network guard.

**Why.** A client-side downloader is still a confused-deputy risk: a user could be
tricked into probing their router, intranet or cloud metadata endpoint. Redirects
must be re-validated for the same reason.

**Consequences.** The allowlist is build-time public config and documented as
development-only. It never permits subdomains or lookalikes. DNS rebinding cannot be
fully solved in a browser; see `SECURITY.md`.

---

## ADR-007 — Typed errors with user-facing recovery text

**Decision.** Engines throw `AppError` with stable codes, titles, messages, hints and
retryability. Raw `TypeError`/`DOMException` values are wrapped at boundaries.

**Why.** Users need to distinguish "CORS blocked", "not enough storage", "integrity
failure" and "cancelled". Tests can assert stable codes without matching prose.

**Consequences.** The UI never renders `[object Object]`. Retry semantics are data,
not guesswork. Unknown errors are still surfaced, not swallowed.

---

## ADR-008 — Streaming with retry, resume and size verification

**Decision.** Read response bodies through a `ReadableStream` reader, write chunks to
the storage session, retry transient failures with exponential backoff plus jitter,
resume with `Range` when possible, and verify the stored size before readiness.

**Why.** Mobile networks drop connections. Restarting a large file from zero is
wasteful; trusting a short body is dangerous. A size mismatch must fail, not produce
a corrupt "ready" file.

**Consequences.** Servers that ignore `Range` are detected and restarted safely. A
short or oversized body becomes an `integrity` failure and partial data is deleted.

---

## ADR-009 — File System Access for large files, browser download otherwise

**Decision.** Use `showSaveFilePicker` + streaming writes when the user asks and the
API exists; otherwise create an object URL from the completed asset and trigger a
normal browser download. Auto mode chooses File System Access at ≥128 MiB.

**Why.** A single Blob for a multi-gigabyte file exhausts memory. Streaming to a
chosen file handle is the only scalable save path on the web.

**Consequences.** The picker requires a user gesture and may be cancelled; that is a
distinct `cancelled` state. Object URLs are revoked after a short delay so the
download can start.

---

## ADR-010 — Metadata-only history in IndexedDB

**Decision.** Record host, file name, MIME type, size, delivery method and timestamp.
Never persist the full URL or query string.

**Why.** History is convenient but URLs often contain signed tokens and personal
identifiers. Storing them would turn a convenience feature into a privacy leak.

**Consequences.** History cannot re-download or deep-link; it is a record, not a
queue. Users can clear it. Storage failures degrade to an in-memory repository.

---

## ADR-011 — Conservative startup cleanup

**Decision.** On startup, sweep temporary assets older than a TTL (24 h default).
Do not aggressively delete everything found.

**Why.** Other tabs may be mid-download. Cross-tab coordination (Web Locks /
BroadcastChannel) is not implemented in M0, so conservative TTL cleanup avoids
breaking active sessions.

**Consequences.** Orphaned files may survive until the next sweep; the UI offers a
manual "Clear temporary storage" action. M1 should add cross-tab coordination.

---

## ADR-012 — Tailwind v4 tokens and accessible primitives

**Decision.** Use Tailwind v4 via `@tailwindcss/vite` with CSS custom-property tokens
for light/dark, plus small in-repo UI primitives (Button, Badge, Panel, ProgressBar,
Toggle, Segmented).

**Why.** A consistent design system with real focus states and reduced-motion support
is cheaper than a component library and keeps the bundle small.

**Consequences.** No decorative dead controls: every button has a handler and a
disabled reason. Theme preference is persisted and applied before first paint.
