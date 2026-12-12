/**
 * Lightweight, dependency-free extraction from a public Instagram post page.
 *
 * The parser only reads what the page already exposes (Open Graph tags,
 * JSON-LD, and embedded public JSON). It never calls a private API, never signs
 * in and never guesses an undocumented endpoint. If Instagram does not permit
 * the browser to read the page, the adapter returns a blocked result instead of
 * pretending extraction succeeded.
 */

import type { InstagramAssetRole } from './types';

export interface InstagramCandidate {
  readonly role: InstagramAssetRole;
  readonly url: string;
  readonly thumbnailUrl: string | null;
  readonly width: number | null;
  readonly height: number | null;
  /** True when this image is the poster of a video rather than its own slide. */
  readonly isPoster?: boolean;
}

export interface ExtractedInstagramMetadata {
  readonly title: string | null;
  readonly caption: string | null;
  readonly thumbnailUrl: string | null;
  readonly candidates: readonly InstagramCandidate[];
  readonly usedFallbackScan: boolean;
}

const MAX_JSON_DEPTH = 40;
const MAX_JSON_NODES = 60_000;

export function extractInstagramMetadata(html: string): ExtractedInstagramMetadata {
  const metas = readMetaTags(html);
  const title = firstNonEmpty(
    metas.get('og:title'),
    metas.get('twitter:title'),
    readTitleTag(html),
  );
  const caption = firstNonEmpty(
    metas.get('og:description'),
    metas.get('description'),
    metas.get('twitter:description'),
  );
  const ogImage = normalizeMediaUrl(
    firstNonEmpty(metas.get('og:image'), metas.get('og:image:secure_url'), metas.get('twitter:image')),
  );
  const ogVideo = normalizeMediaUrl(
    firstNonEmpty(
      metas.get('og:video'),
      metas.get('og:video:url'),
      metas.get('og:video:secure_url'),
      metas.get('twitter:player:stream'),
    ),
  );

  const candidates: InstagramCandidate[] = [];
  const add = (candidate: InstagramCandidate | null): void => {
    if (candidate) candidates.push(candidate);
  };

  if (ogVideo) {
    add({
      role: 'video',
      url: ogVideo,
      thumbnailUrl: ogImage,
      width: null,
      height: null,
    });
  }

  for (const root of readJsonRoots(html)) {
    walkJson(root, (node) => {
      collectNode(node, candidates);
    });
  }

  collectJsonLd(html, add);

  // Last-resort scan for escaped URLs when the page structure changed and no
  // structured media could be parsed. Running it unconditionally would treat a
  // video slide's `display_url` poster as an extra carousel item.
  const scannedBefore = candidates.length;
  if (candidates.length === 0) {
    for (const url of scanEscapedUrls(html, 'video_url')) {
      add({ role: 'video', url, thumbnailUrl: ogImage, width: null, height: null });
    }
    for (const url of scanEscapedUrls(html, 'display_url')) {
      add({ role: 'image', url, thumbnailUrl: url, width: null, height: null });
    }
    for (const url of scanEscapedUrls(html, 'thumbnail_src')) {
      add({ role: 'image', url, thumbnailUrl: url, width: null, height: null });
    }
  }

  const deduped = dedupeCandidates(candidates);
  const firstImage = deduped.find((candidate) => candidate.role === 'image');
  const thumbnailUrl = ogImage ?? firstImage?.url ?? null;

  // A video post exposes one poster image. Treat it as its own downloadable
  // item. For carousels the first slide is already an image item, so avoid a
  // duplicate entry that points at a differently sized crop.
  const hasImageCandidate = deduped.some((candidate) => candidate.role === 'image');
  if (thumbnailUrl && !hasImageCandidate) {
    add({
      role: 'image',
      url: thumbnailUrl,
      thumbnailUrl,
      width: null,
      height: null,
      isPoster: true,
    });
  }

  return {
    title,
    caption,
    thumbnailUrl,
    candidates: dedupeCandidates(candidates),
    usedFallbackScan: candidates.length > scannedBefore,
  };
}

function readMetaTags(html: string): Map<string, string> {
  const values = new Map<string, string>();
  const metaPattern = /<meta\b[^>]*>/gi;
  for (const match of html.matchAll(metaPattern)) {
    const tag = match[0];
    const key = readAttribute(tag, 'property') ?? readAttribute(tag, 'name');
    const content = readAttribute(tag, 'content');
    if (!key || !content) continue;
    const normalized = key.trim().toLowerCase();
    if (!values.has(normalized)) values.set(normalized, decodeHtmlEntities(content).trim());
  }
  return values;
}

function readTitleTag(html: string): string | null {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return match?.[1] ? decodeHtmlEntities(stripTags(match[1])).trim() || null : null;
}

function readAttribute(tag: string, name: string): string | null {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = pattern.exec(tag);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? null;
}

function readJsonRoots(html: string): unknown[] {
  const roots: unknown[] = [];
  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(scriptPattern)) {
    const attributes = match[1] ?? '';
    const body = match[2] ?? '';
    if (!body.includes('shortcode_media') && !body.includes('carousel_media')) continue;
    const type = readAttribute(attributes, 'type');
    if (type && !/json/i.test(type)) continue;

    const parsed = tryParseJson(body.trim());
    if (parsed !== null) {
      roots.push(parsed);
      continue;
    }

    const balanced = findBalancedJson(body, ['"xdt_shortcode_media"', '"shortcode_media"']);
    if (balanced) {
      const recovered = tryParseJson(balanced);
      if (recovered !== null) roots.push(recovered);
    }
  }
  return roots;
}

function collectJsonLd(html: string, add: (candidate: InstagramCandidate | null) => void): void {
  const pattern = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(pattern)) {
    const parsed = tryParseJson((match[1] ?? '').trim());
    if (parsed === null) continue;
    visitJsonLd(parsed, add);
  }
}

function visitJsonLd(
  value: unknown,
  add: (candidate: InstagramCandidate | null) => void,
): void {
  if (Array.isArray(value)) {
    for (const entry of value) visitJsonLd(entry, add);
    return;
  }
  if (!isRecord(value)) return;

  const graph = value['@graph'];
  if (Array.isArray(graph)) {
    for (const entry of graph) visitJsonLd(entry, add);
  }

  const type = typeof value['@type'] === 'string' ? value['@type'].toLowerCase() : '';
  const thumbnail = normalizeMediaUrl(asString(value['thumbnailUrl']));
  const contentUrl = normalizeMediaUrl(asString(value['contentUrl']) ?? asString(value['url']));
  const width = asInteger(value['width']);
  const height = asInteger(value['height']);

  if (type.includes('video') && contentUrl) {
    add({ role: 'video', url: contentUrl, thumbnailUrl: thumbnail, width, height });
  } else if (type.includes('image') && contentUrl) {
    add({ role: 'image', url: contentUrl, thumbnailUrl: thumbnail ?? contentUrl, width, height });
  }

  const video = value['video'];
  if (video) visitJsonLd(video, add);
}

function walkJson(root: unknown, visit: (node: Record<string, unknown>) => void): void {
  let visited = 0;

  const walk = (value: unknown, depth: number): void => {
    if (depth > MAX_JSON_DEPTH || visited > MAX_JSON_NODES) return;
    visited += 1;
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry, depth + 1);
      return;
    }
    if (!isRecord(value)) return;
    visit(value);
    for (const key of Object.keys(value)) walk(value[key], depth + 1);
  };

  walk(root, 0);
}

function collectNode(node: Record<string, unknown>, out: InstagramCandidate[]): void {
  const isVideo = node['is_video'] === true;
  const videoUrl = normalizeMediaUrl(
    asString(node['video_url']) ?? pickLargest(node['video_versions']),
  );
  const imageUrl = normalizeMediaUrl(
    asString(node['display_url']) ?? pickLargestImage(node['image_versions2']),
  );
  const thumbnailUrl =
    normalizeMediaUrl(asString(node['thumbnail_src']) ?? asString(node['thumbnail_url'])) ??
    imageUrl;
  const width = asInteger(node['width']) ?? asInteger(node['original_width']);
  const height = asInteger(node['height']) ?? asInteger(node['original_height']);

  if (isVideo && videoUrl) {
    out.push({ role: 'video', url: videoUrl, thumbnailUrl, width, height });
    return;
  }
  if (imageUrl) {
    out.push({
      role: 'image',
      url: imageUrl,
      thumbnailUrl: thumbnailUrl ?? imageUrl,
      width,
      height,
    });
    return;
  }
  if (videoUrl) {
    out.push({ role: 'video', url: videoUrl, thumbnailUrl, width, height });
  }
}

function pickLargest(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  let best: { url: string; score: number } | null = null;
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const url = asString(entry['url']);
    if (!url) continue;
    const score = (asInteger(entry['width']) ?? 0) * (asInteger(entry['height']) ?? 0);
    if (!best || score > best.score) best = { url, score };
  }
  return best?.url ?? null;
}

function pickLargestImage(value: unknown): string | null {
  if (!isRecord(value)) return null;
  return pickLargest(value['candidates']);
}

function scanEscapedUrls(html: string, key: string): string[] {
  const pattern = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, 'g');
  const urls: string[] = [];
  for (const match of html.matchAll(pattern)) {
    const raw = match[1];
    if (!raw) continue;
    const decoded = decodeJsonString(raw);
    const normalized = normalizeMediaUrl(decoded);
    if (normalized) urls.push(normalized);
  }
  return urls;
}

function decodeJsonString(raw: string): string {
  try {
    const value = JSON.parse(`"${raw}"`);
    return typeof value === 'string' ? value : raw;
  } catch {
    return raw.replace(/\\\//g, '/').replace(/\\u0026/gi, '&');
  }
}

function findBalancedJson(source: string, keys: readonly string[]): string | null {
  for (const key of keys) {
    const keyIndex = source.indexOf(key);
    if (keyIndex < 0) continue;
    const start = source.lastIndexOf('{', keyIndex);
    if (start < 0) continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < source.length; index += 1) {
      const character = source[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (character === '\\') escaped = true;
        else if (character === '"') inString = false;
        continue;
      }
      if (character === '"') {
        inString = true;
        continue;
      }
      if (character === '{') depth += 1;
      else if (character === '}') {
        depth -= 1;
        if (depth === 0) return source.slice(start, index + 1);
      }
    }
  }
  return null;
}

function tryParseJson(value: string): unknown | null {
  if (!value.startsWith('{') && !value.startsWith('[')) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function dedupeCandidates(candidates: readonly InstagramCandidate[]): InstagramCandidate[] {
  const seen = new Map<string, InstagramCandidate>();
  for (const candidate of candidates) {
    const existing = seen.get(candidate.url);
    if (!existing) {
      seen.set(candidate.url, candidate);
      continue;
    }
    if (existing.role === 'image' && candidate.role === 'video') {
      seen.set(candidate.url, candidate);
    }
  }
  return [...seen.values()];
}

export function normalizeMediaUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  let candidate = decodeHtmlEntities(value)
    .replace(/\\u0026/gi, '&')
    .replace(/\\\//g, '/')
    .trim();
  if (candidate.length === 0) return null;
  if (candidate.startsWith('//')) candidate = `https:${candidate}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.href;
  } catch {
    return null;
  }
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_, digits: string) => {
      const code = Number.parseInt(digits, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, '');
}

function firstNonEmpty(...values: readonly (string | null | undefined)[]): string | null {
  for (const value of values) {
    if (value && value.trim().length > 0) return value.trim();
  }
  return null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function asInteger(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
