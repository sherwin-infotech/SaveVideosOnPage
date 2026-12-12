# Security

SaveVideos is a client-side application with no backend. The threat model therefore
focuses on what a malicious link could make the user's browser do, and on not lying
about content the browser cannot read.

---

## 1. Threat model

| Threat | Mitigation |
| --- | --- |
| A link targets the user's router, intranet or cloud metadata (`169.254.169.254`) | Host policy blocks localhost, private, link-local, reserved and metadata destinations before any request |
| A link uses `javascript:`, `data:`, `file:` or another scheme | Only `http:`/`https:` are accepted; HTTP requires an explicit development allowlist |
| A public URL redirects to an internal address | Every redirect target is re-validated against the same policy; blocked hops throw `blocked-destination` |
| Lookalike hosts or subdomains bypass the HTTP allowlist | Exact, normalised hostname match only; no suffix matching |
| DNS rebinding points a public name at a private IP | Not fully preventable in a browser; see limitations |
| A server sends an HTML page or huge/endless body | HTML/pages are refused; size is capped before and during streaming; partial data is deleted |
| A server lies about its length | Stored size is verified; mismatch is an `integrity` failure |
| A partial file is presented as complete | Readiness requires a closed asset with a completion marker and matching size |
| URL tokens leak into history | History stores host, file name, size and time only — never the URL |
| Supply-chain injection through dependencies | Small dependency set, lockfile committed, no secrets, CI installs with `npm ci` |
| Abuse as a download proxy | There is no proxy. Requests come from the user's browser and are subject to CORS, cookies omitted and normal origin rules |

---

## 2. URL policy

Implemented in `src/engines/inspection/url-policy.ts`.

Accepted:

- `https://` URLs with a public hostname.
- `http://` URLs only for exact hostnames in `VITE_ALLOW_HTTP_HOSTS` (development /
  automated tests). This also exempts only those hosts from the private-network check.

Rejected:

- Non-HTTP(S) protocols (`file:`, `javascript:`, `data:`, `ftp:`, …).
- URLs with embedded usernames or passwords.
- `localhost`, `*.localhost`, `.lan`, `.local`, `.internal`, `.home.arpa` and
  single-label hosts.
- Loopback, private, link-local, CGNAT, multicast, reserved and documentation IPv4
  ranges; loopback, unique-local and link-local IPv6; IPv4-mapped loopback.
- Cloud metadata hostnames and `169.254.169.254`.
- `.onion` hosts.
- Invalid IPv4 literals and inputs over 4096 characters.
- Fragments are stripped; embedded credentials are never accepted.

Warnings (not blocks):

- Allowlisted HTTP, non-standard ports, IP-literal hosts, punycode hosts,
  cross-origin redirects.

Warnings are shown in the inspection details so users can make an informed choice.

---

## 3. Network behaviour

- `fetch` uses `mode: 'cors'`, `credentials: 'omit'`, `redirect: 'follow'`,
  `cache: 'no-store'`.
- No cookies, no auth headers, no ambient credentials.
- Redirects are followed by the browser but the final URL is validated before any
  body bytes are consumed.
- The inspector aborts its request after the configured timeout (15 s default).
- Response bodies are streamed, not buffered wholesale.
- No `XMLHttpRequest`, no WebSocket, no service worker interception.

### CORS and preview

A cross-origin server can allow playback without allowing reads. In that case
SaveVideos returns a limited inspection with `accessible: false` and offers a direct
preview. It does **not** attempt to circumvent CORS, for example via a proxy, an
iframe, a canvas readback or a public CORS proxy.

---

## 4. Content handling

- MIME types are normalised and classified; HTML pages, unknown types and SVG
  (active content) are refused for preparation.
- File names are sanitised: control characters and bidi overrides removed, path
  separators replaced, leading dots stripped, length capped.
- The app never renders remote HTML. Media is displayed only through
  `<video>`, `<audio>` or `<img>` with the original URL.
- Object URLs are created from locally stored bytes and revoked after use.
- Download attributes are set explicitly; the browser download manager receives a
  sanitised file name.

---

## 5. Storage security

- Temporary assets live in the origin's private storage (OPFS/IndexedDB), scoped by
  the browser's origin isolation.
- Nothing is uploaded.
- Assets are deleted after download, cancellation or the retention window.
- History is metadata-only and can be cleared from the UI.
- The memory fallback is capped and explicitly labelled as ephemeral.
- IDB `getFile()` is guarded so a single huge Blob is never created above the
  configured threshold.

---

## 6. Build and supply chain

- No secrets or API keys exist; `.env.example` documents only public build-time
  values.
- No analytics, fonts, CDNs or third-party scripts at runtime.
- CI runs `npm ci`, typecheck, lint, unit tests, build and Playwright tests.
- Architecture tests fail if a server framework, HTTP client dependency or Vite
  proxy configuration is introduced.

---

## 7. Known limitations

- **DNS rebinding.** A hostname that resolves to a private address cannot be detected
  reliably from browser JavaScript without a DNS resolver. Browser Private Network
  Access policies may help but are not universal. Do not treat the hostname check as a
  network firewall.
- **CORS is not authentication.** A server that allows reads may still serve content
  the user is not licensed to download. Users are responsible for respecting
  copyright and terms of service.
- **Preview is not verification.** Playback does not prove that a file is complete or
  downloadable; the UI treats the two separately.
- **DRM.** Encrypted media is not decrypted and is not supported.
- **Cross-tab coordination.** M0 cleanup is TTL-based and conservative. Two tabs can
  each hold temporary assets; neither can coordinate locks yet.
- **Local compromise.** Malware or another script on the same origin can read
  same-origin storage. SaveVideos does not defend against a compromised device.

---

## 8. Reporting a vulnerability

This is a private, unlicensed project. Report issues to the repository owner with a
minimal reproduction. Do not include secrets or personal media URLs in reports.

---

## 9. Security checklist for contributors

- No new network paths that bypass `validateMediaUrl` / `validateRedirectedUrl`.
- No new storage path that exposes an asset before its completion marker.
- No progress or readiness derived from anything except real bytes.
- No new third-party runtime dependency without justification.
- Keep `npm ci` reproducible; never commit `.env` files.
- Add tests for every new refusal or failure state.
