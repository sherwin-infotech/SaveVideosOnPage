import { describe, expect, it } from 'vitest';
import {
  detectMime,
  extensionFromName,
  extensionFromUrl,
  looksLikeDirectMediaUrl,
  normalizeMimeType,
} from '@/engines/inspection/mime';
import { detectPlatform } from '@/engines/inspection/platform';

describe('detectMime', () => {
  it('trusts a specific Content-Type header', () => {
    const result = detectMime({
      contentType: 'video/mp4; charset=binary',
      url: 'https://example.com/download',
    });
    expect(result).toMatchObject({
      mimeType: 'video/mp4',
      kind: 'video',
      extension: 'mp4',
      source: 'header',
      playlistFormat: null,
    });
  });

  it('infers from the URL extension when the header is generic', () => {
    const result = detectMime({
      contentType: 'application/octet-stream',
      url: 'https://example.com/media/clip.webm?token=1',
    });
    expect(result.kind).toBe('video');
    expect(result.mimeType).toBe('video/webm');
    expect(result.source).toBe('extension');
    expect(result.warnings).toHaveLength(1);
  });

  it('infers from Content-Disposition when the URL has no extension', () => {
    const result = detectMime({
      contentType: 'application/octet-stream',
      url: 'https://example.com/download?id=4',
      fileName: 'Voice Memo.m4a',
    });
    expect(result.kind).toBe('audio');
    expect(result.extension).toBe('m4a');
  });

  it('detects HLS and DASH playlists before normal media handling', () => {
    const hls = detectMime({
      contentType: 'application/vnd.apple.mpegurl',
      url: 'https://example.com/live',
    });
    expect(hls).toMatchObject({ kind: 'playlist', playlistFormat: 'hls', extension: 'm3u8' });

    const dash = detectMime({
      contentType: null,
      url: 'https://example.com/manifest.mpd',
    });
    expect(dash).toMatchObject({ kind: 'playlist', playlistFormat: 'dash' });
  });

  it('marks HTML pages as page kind', () => {
    const result = detectMime({
      contentType: 'text/html; charset=utf-8',
      url: 'https://example.com/watch',
    });
    expect(result.kind).toBe('page');
    expect(result.mimeType).toBe('text/html');
  });

  it('returns unknown for unidentifiable responses', () => {
    const result = detectMime({
      contentType: 'application/pdf',
      url: 'https://example.com/document',
    });
    expect(result.kind).toBe('unknown');
    expect(result.mimeType).toBe('application/pdf');
    expect(result.source).toBe('header');
  });

  it('warns when the extension conflicts with the header kind', () => {
    const result = detectMime({
      contentType: 'audio/mpeg',
      url: 'https://example.com/clip.mp4',
    });
    expect(result.kind).toBe('audio');
    expect(result.warnings.join(' ')).toContain('Content-Type header is used');
  });

  it('handles a missing header and missing extension', () => {
    const result = detectMime({ contentType: null, url: 'https://example.com/media' });
    expect(result).toMatchObject({
      mimeType: null,
      kind: 'unknown',
      extension: null,
      source: 'none',
    });
  });
});

describe('MIME helpers', () => {
  it('normalises headers', () => {
    expect(normalizeMimeType(' Video/MP4 ; codecs="avc1" ')).toBe('video/mp4');
    expect(normalizeMimeType(';;')).toBeNull();
    expect(normalizeMimeType(null)).toBeNull();
  });

  it('extracts extensions safely', () => {
    expect(extensionFromUrl('https://example.com/a/b/clip.MP4?x=1')).toBe('mp4');
    expect(extensionFromUrl('https://example.com/a/b/clip')).toBeNull();
    expect(extensionFromUrl('not a url')).toBeNull();
    expect(extensionFromName('Track 01.flac')).toBe('flac');
    expect(extensionFromName(null)).toBeNull();
  });

  it('recognises direct media URLs only by extension', () => {
    expect(looksLikeDirectMediaUrl('https://example.com/clip.mp4')).toBe(true);
    expect(looksLikeDirectMediaUrl('https://example.com/clip.m3u8')).toBe(true);
    expect(looksLikeDirectMediaUrl('https://youtube.com/watch?v=abc')).toBe(false);
  });
});

describe('platform policy', () => {
  it('refuses known platform pages that would need extraction', () => {
    const detection = detectPlatform(new URL('https://www.youtube.com/watch?v=abc'));
    expect(detection.isKnownPlatform).toBe(true);
    expect(detection.requiresExtraction).toBe(true);
    expect(detection.note).toContain('YouTube');
  });

  it('allows direct media files on platform infrastructure', () => {
    const detection = detectPlatform(new URL('https://youtube.com/clip.mp4'));
    expect(detection.requiresExtraction).toBe(false);
  });

  it('treats ordinary hosts as generic', () => {
    const detection = detectPlatform(new URL('https://cdn.example.com/a.mp4'));
    expect(detection.isKnownPlatform).toBe(false);
    expect(detection.requiresExtraction).toBe(false);
  });
});
