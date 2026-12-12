import { describe, expect, it } from 'vitest';
import {
  isPrivateIpv4,
  isPrivateIpv6,
  normalizeHostname,
  validateMediaUrl,
  validateRedirectedUrl,
} from '@/engines/inspection/url-policy';
import type { UrlPolicyOptions } from '@/engines/inspection/url-policy';

const POLICY: UrlPolicyOptions = { allowHttpHosts: [] };
const DEV_POLICY: UrlPolicyOptions = { allowHttpHosts: ['localhost', '127.0.0.1'] };

function issues(raw: string, policy = POLICY): readonly string[] {
  const result = validateMediaUrl(raw, policy);
  return result.ok ? [] : result.issues.map((issue) => issue.code);
}

describe('validateMediaUrl', () => {
  it('accepts public HTTPS URLs and strips fragments', () => {
    const result = validateMediaUrl('https://cdn.example.com/clip.mp4#t=10', POLICY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.url.href).toBe('https://cdn.example.com/clip.mp4');
      expect(result.warnings).toHaveLength(0);
    }
  });

  it('rejects empty, malformed and oversized inputs', () => {
    expect(issues('   ')).toEqual(['empty']);
    expect(issues('not a url')).toEqual(['malformed']);
    expect(issues(`https://example.com/${'a'.repeat(5000)}`)).toEqual(['too-long']);
  });

  it('blocks non-HTTP protocols', () => {
    expect(issues('file:///etc/passwd')).toEqual(['protocol-not-allowed']);
    expect(issues('javascript:alert(1)')).toEqual(['protocol-not-allowed']);
    expect(issues('data:text/html,hi')).toEqual(['protocol-not-allowed']);
    expect(issues('ftp://example.com/file.mp4')).toEqual(['protocol-not-allowed']);
  });

  it('blocks plain HTTP unless the exact host is allowlisted', () => {
    expect(issues('http://example.com/video.mp4')).toEqual(['insecure-protocol']);
    const dev = validateMediaUrl('http://localhost:5173/video.mp4', DEV_POLICY);
    expect(dev.ok).toBe(true);
    if (dev.ok) {
      expect(dev.warnings.map((warning) => warning.code)).toContain('http-allowlisted');
    }
  });

  it('does not allowlist subdomains or lookalike hosts', () => {
    expect(issues('http://evil-localhost.com/video.mp4', DEV_POLICY)).toEqual([
      'insecure-protocol',
    ]);
    expect(issues('http://localhost.evil.com/video.mp4', DEV_POLICY)).toEqual([
      'insecure-protocol',
    ]);
  });

  it('allows surrounding whitespace and normalises trailing dots', () => {
    const result = validateMediaUrl('  https://Example.COM./clip.mp4  ', POLICY);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.url.hostname).toBe('example.com');
  });

  it('rejects embedded credentials', () => {
    expect(issues('https://user:pass@example.com/clip.mp4')).toContain(
      'credentials-not-allowed',
    );
  });

  it('blocks localhost, single-label hosts and private suffixes', () => {
    expect(issues('https://localhost/clip.mp4')).toEqual(['local-host']);
    expect(issues('https://app.localhost/clip.mp4')).toEqual(['local-host']);
    expect(issues('https://router.lan/clip.mp4')).toEqual(['local-host']);
    expect(issues('https://intranet/clip.mp4')).toEqual(['local-host']);
    expect(issues('https://printer.local/clip.mp4')).toEqual(['local-host']);
  });

  it('blocks cloud metadata endpoints', () => {
    expect(issues('https://metadata.google.internal/computeMetadata/v1/')).toEqual([
      'metadata-endpoint',
    ]);
    expect(issues('https://169.254.169.254/latest/meta-data/')).toEqual([
      'private-network',
    ]);
  });

  it('blocks private, loopback, link-local and reserved IPv4 ranges', () => {
    for (const host of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '100.64.0.1',
      '169.254.10.10',
      '0.0.0.0',
      '224.0.0.1',
      '255.255.255.255',
      '192.0.2.5',
      '198.18.0.1',
      '203.0.113.20',
    ]) {
      expect(issues(`https://${host}/clip.mp4`), host).toEqual(['private-network']);
    }
  });

  it('accepts public IPv4 literals with a warning', () => {
    const result = validateMediaUrl('https://8.8.8.8/clip.mp4', POLICY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.warnings.map((warning) => warning.code)).toContain('ip-literal');
    }
  });

  it('rejects invalid IPv4 literals', () => {
    expect(issues('https://999.1.1.1/clip.mp4')).toEqual(['malformed']);
    const shorthand = validateMediaUrl('https://1.2.3/clip.mp4', POLICY);
    expect(shorthand.ok).toBe(true);
  });

  it('blocks private IPv6 and onion hosts', () => {
    expect(issues('https://[::1]/clip.mp4')).toEqual(['private-network']);
    expect(issues('https://[fd00::1]/clip.mp4')).toEqual(['private-network']);
    expect(issues('https://[fe80::1]/clip.mp4')).toEqual(['private-network']);
    expect(issues('https://[::ffff:127.0.0.1]/clip.mp4')).toEqual(['private-network']);
    expect(issues('https://hidden.onion/clip.mp4')).toEqual(['onion-host']);
  });

  it('warns on non-standard ports and punycode hosts', () => {
    const result = validateMediaUrl('https://xn--bcher-kva.example:8443/clip.mp4', POLICY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const codes = result.warnings.map((warning) => warning.code);
      expect(codes).toContain('non-standard-port');
      expect(codes).toContain('punycode-host');
    }
  });
});

describe('validateRedirectedUrl', () => {
  const requested = new URL('https://example.com/clip.mp4');

  it('accepts same-origin redirects without extra warnings', () => {
    const result = validateRedirectedUrl(
      requested,
      'https://example.com/other/clip.mp4',
      POLICY,
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.warnings).toHaveLength(0);
  });

  it('accepts cross-origin redirects with a warning', () => {
    const result = validateRedirectedUrl(
      requested,
      'https://cdn.example.net/clip.mp4',
      POLICY,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.warnings.map((warning) => warning.code)).toContain(
        'cross-origin-redirect',
      );
    }
  });

  it('rejects redirects to blocked destinations', () => {
    const result = validateRedirectedUrl(
      requested,
      'http://127.0.0.1/admin',
      POLICY,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map((issue) => issue.code)).toContain('insecure-protocol');
    }
  });
});

describe('IP helpers', () => {
  it('classifies IPv4 ranges', () => {
    expect(isPrivateIpv4('192.168.0.1')).toBe(true);
    expect(isPrivateIpv4('8.8.8.8')).toBe(false);
    expect(isPrivateIpv4('not-an-ip')).toBe(true);
  });

  it('classifies IPv6 ranges', () => {
    expect(isPrivateIpv6('::1')).toBe(true);
    expect(isPrivateIpv6('fd12:3456::1')).toBe(true);
    expect(isPrivateIpv6('2001:4860:4860::8888')).toBe(false);
  });

  it('normalises hostnames', () => {
    expect(normalizeHostname('[::1]')).toBe('::1');
    expect(normalizeHostname('Example.COM.')).toBe('example.com');
  });
});
