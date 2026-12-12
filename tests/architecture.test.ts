import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const SRC = join(ROOT, 'src');

function collect(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) files.push(...collect(full));
    else if (/\.(ts|tsx)$/.test(entry)) files.push(full);
  }
  return files;
}

const sourceFiles = collect(SRC);

function importsOf(file: string): string[] {
  const code = readFileSync(file, 'utf8');
  const matches = code.matchAll(/from\s+['"]([^'"]+)['"]/g);
  return [...matches].map((match) => match[1] ?? '');
}

describe('architecture boundaries', () => {
  it('keeps engines free of React and application/UI imports', () => {
    const violations: string[] = [];
    for (const file of sourceFiles) {
      const path = relative(ROOT, file).replace(/\\/g, '/');
      if (!path.startsWith('src/engines/')) continue;
      for (const specifier of importsOf(file)) {
        if (specifier === 'react' || specifier.startsWith('react/')) {
          violations.push(`${path} imports ${specifier}`);
        }
        if (specifier.startsWith('@/app') || specifier.startsWith('@/features')) {
          violations.push(`${path} imports ${specifier}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('keeps shared utilities free of engine and feature imports', () => {
    const violations: string[] = [];
    for (const file of sourceFiles) {
      const path = relative(ROOT, file).replace(/\\/g, '/');
      if (!path.startsWith('src/shared/')) continue;
      for (const specifier of importsOf(file)) {
        if (specifier.startsWith('@/engines') || specifier.startsWith('@/features')) {
          violations.push(`${path} imports ${specifier}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('does not ship a server framework, HTTP client dependency or proxy config', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const dependencies = {
      ...(pkg.dependencies ?? {}),
      ...(pkg.devDependencies ?? {}),
    };
    for (const forbidden of ['express', 'fastify', 'koa', 'axios', 'next', 'node-fetch']) {
      expect(Object.keys(dependencies)).not.toContain(forbidden);
    }

    const viteConfig = readFileSync(join(ROOT, 'vite.config.ts'), 'utf8');
    expect(viteConfig).not.toMatch(/\bproxy\s*:/);
  });

  it('never references a backend API endpoint or secret at build time', () => {
    const pkg = readFileSync(join(ROOT, 'package.json'), 'utf8');
    expect(pkg).not.toMatch(/API_KEY|SECRET|TOKEN/);

    const config = readFileSync(join(SRC, 'config', 'app-config.ts'), 'utf8');
    expect(config).not.toMatch(/API_KEY|SECRET|TOKEN/);
  });

  it('keeps the application entry free of direct engine construction', () => {
    const main = readFileSync(join(SRC, 'main.tsx'), 'utf8');
    expect(main).toContain('createAppServices');
    expect(main).not.toMatch(/new (HttpMediaInspector|OpfsStorageAdapter|IndexedDbStorageAdapter)/);
  });
});
