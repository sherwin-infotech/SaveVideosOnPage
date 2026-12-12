/**
 * URL policy for SaveVideos.
 *
 * The browser is the only client, so this is the last line of defence before
 * the app contacts a destination. It:
 *  - requires HTTPS (HTTP only for an explicit development allowlist),
 *  - rejects credentials embedded in URLs,
 *  - blocks loopback, private, link-local, CGNAT and metadata destinations,
 *  - removes fragments and normalises the URL,
 *  - revalidates the final URL after redirects.
 *
 * Known limitation: JavaScript cannot resolve DNS before `fetch`, so a public
 * hostname that resolves to a private address (DNS rebinding) cannot be
 * detected client-side. CORS still prevents reading such responses without
 * explicit server opt-in. See docs/SECURITY.md.
 */

export type UrlIssueCode =
  | 'empty'
  | 'too-long'
  | 'malformed'
  | 'protocol-not-allowed'
  | 'insecure-protocol'
  | 'credentials-not-allowed'
  | 'missing-host'
  | 'local-host'
  | 'private-network'
  | 'metadata-endpoint'
  | 'onion-host'
  | 'invalid-ip';

export type UrlWarningCode =
  | 'http-allowlisted'
  | 'non-standard-port'
  | 'ip-literal'
  | 'punycode-host'
  | 'cross-origin-redirect';

export interface UrlIssue {
  readonly code: UrlIssueCode;
  readonly message: string;
}

export interface UrlWarning {
  readonly code: UrlWarningCode;
  readonly message: string;
}

export interface UrlPolicyOptions {
  /** Exact hostnames exempt from HTTPS and private-network checks. Dev only. */
  readonly allowHttpHosts: readonly string[];
  readonly maxLength?: number;
}

export type UrlValidationResult =
  | { readonly ok: true; readonly url: URL; readonly warnings: readonly UrlWarning[] }
  | { readonly ok: false; readonly issues: readonly UrlIssue[] };

const DEFAULT_MAX_LENGTH = 4096;

const LOCAL_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.intranet',
  '.lan',
  '.home.arpa',
] as const;

const METADATA_HOSTS = new Set([
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  'instance-data.ec2.internal',
  'metadata.azure.internal',
]);

export function validateMediaUrl(
  raw: string,
  options: UrlPolicyOptions,
): UrlValidationResult {
  const issues: UrlIssue[] = [];
  const warnings: UrlWarning[] = [];
  const maxLength = options.maxLength ?? DEFAULT_MAX_LENGTH;
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return { ok: false, issues: [{ code: 'empty', message: 'Enter a media URL.' }] };
  }
  if (trimmed.length > maxLength) {
    return {
      ok: false,
      issues: [
        {
          code: 'too-long',
          message: `The URL is longer than the supported ${maxLength} characters.`,
        },
      ],
    };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return {
      ok: false,
      issues: [
        {
          code: 'malformed',
          message: 'This is not a valid absolute URL. Include https:// and the full path.',
        },
      ],
    };
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return {
      ok: false,
      issues: [
        {
          code: 'protocol-not-allowed',
          message: 'Only HTTPS URLs are supported. Other protocols are blocked.',
        },
      ],
    };
  }

  if (url.username !== '' || url.password !== '') {
    issues.push({
      code: 'credentials-not-allowed',
      message: 'URLs containing embedded usernames or passwords are not supported.',
    });
  }

  const hostname = normalizeHostname(url.hostname);
  if (hostname.length === 0) {
    issues.push({ code: 'missing-host', message: 'The URL has no hostname.' });
  }

  const allowlisted = options.allowHttpHosts.some(
    (host) => host.trim().toLowerCase() === hostname,
  );

  if (url.protocol === 'http:') {
    if (!allowlisted) {
      issues.push({
        code: 'insecure-protocol',
        message:
          'Plain HTTP is blocked. Use an HTTPS URL. HTTP is only allowed for explicitly configured local development hosts.',
      });
    } else {
      warnings.push({
        code: 'http-allowlisted',
        message:
          'This HTTP host is explicitly allowlisted for local development. Do not use this configuration in production.',
      });
    }
  }

  if (!allowlisted && hostname.length > 0) {
    issues.push(...inspectHostname(hostname));
  }

  if (url.port !== '' && url.port !== '443' && url.port !== '80') {
    warnings.push({
      code: 'non-standard-port',
      message: `The source uses the non-standard port ${url.port}.`,
    });
  }

  if (isIpLiteral(hostname)) {
    warnings.push({
      code: 'ip-literal',
      message: 'The source is an IP address rather than a domain name.',
    });
  }

  if (hostname.startsWith('xn--') || hostname.includes('.xn--')) {
    warnings.push({
      code: 'punycode-host',
      message:
        'The hostname uses internationalised (punycode) characters. Verify that it is the site you expect.',
    });
  }

  if (issues.length > 0) return { ok: false, issues };

  const normalized = new URL(url.href);
  normalized.hash = '';
  if (normalized.hostname.endsWith('.')) {
    normalized.hostname = normalized.hostname.replace(/\.+$/, '');
  }
  return { ok: true, url: normalized, warnings };
}

/** Validates the URL the browser actually ended up at after redirects. */
export function validateRedirectedUrl(
  requested: URL,
  responseUrl: string,
  options: UrlPolicyOptions,
): UrlValidationResult {
  const result = validateMediaUrl(responseUrl, options);
  if (!result.ok) return result;
  if (result.url.origin !== requested.origin) {
    return {
      ok: true,
      url: result.url,
      warnings: [
        ...result.warnings,
        {
          code: 'cross-origin-redirect',
          message: `The source redirected to ${result.url.host}.`,
        },
      ],
    };
  }
  return result;
}

export function normalizeHostname(hostname: string): string {
  let host = hostname.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  // A fully-qualified name with a trailing dot is equivalent.
  while (host.endsWith('.')) host = host.slice(0, -1);
  return host;
}

export function isIpLiteral(hostname: string): boolean {
  return isIpv4Literal(hostname) || hostname.includes(':');
}

function inspectHostname(host: string): UrlIssue[] {
  const issues: UrlIssue[] = [];
  const blocked = (code: UrlIssueCode, message: string) => {
    issues.push({ code, message });
  };

  if (METADATA_HOSTS.has(host) || host.includes('metadata.google')) {
    blocked(
      'metadata-endpoint',
      'Cloud metadata endpoints are blocked because they can expose credentials.',
    );
    return issues;
  }

  if (host === 'localhost' || LOCAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    blocked('local-host', 'Localhost and private network names cannot be used.');
    return issues;
  }

  if (host.endsWith('.onion')) {
    blocked('onion-host', 'Onion addresses are not supported.');
    return issues;
  }

  if (isIpv4Literal(host)) {
    if (!isValidIpv4(host)) {
      blocked('invalid-ip', 'The IPv4 address in the URL is not valid.');
      return issues;
    }
    if (isPrivateIpv4(host)) {
      blocked(
        'private-network',
        'Private, loopback, link-local and reserved IPv4 destinations are blocked.',
      );
    }
    return issues;
  }

  if (host.includes(':')) {
    if (isPrivateIpv6(host)) {
      blocked(
        'private-network',
        'Loopback, unique-local, link-local and multicast IPv6 destinations are blocked.',
      );
    }
    return issues;
  }

  if (!host.includes('.')) {
    blocked('local-host', 'Single-label hostnames are treated as intranet destinations.');
  }

  return issues;
}

function isIpv4Literal(host: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

function isValidIpv4(host: string): boolean {
  return host.split('.').every((part) => {
    const value = Number(part);
    return Number.isInteger(value) && value >= 0 && value <= 255;
  });
}

export function isPrivateIpv4(host: string): boolean {
  if (!isValidIpv4(host)) return true;
  const parts = host.split('.').map(Number);
  const a = parts[0] as number;
  const b = parts[1] as number;
  const c = parts[2] as number;

  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

export function isPrivateIpv6(host: string): boolean {
  const normalized = host.toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('fe8') || normalized.startsWith('fe9')) return true;
  if (normalized.startsWith('fea') || normalized.startsWith('feb')) return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  if (normalized.startsWith('ff')) return true; // multicast
  // IPv4-mapped addresses can point at loopback/private space.
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    if (isIpv4Literal(mapped)) return isPrivateIpv4(mapped);
    return true;
  }
  return false;
}
