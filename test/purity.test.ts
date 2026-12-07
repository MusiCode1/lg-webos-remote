import { expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';

test('the protocol core imports only other core modules and has no runtime I/O', () => {
  const dir = new URL('../src/core/', import.meta.url);
  for (const file of readdirSync(dir).filter((entry) => entry.endsWith('.ts'))) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    for (const match of source.matchAll(/(?:from\s+|import\s*(?:\(\s*)?)['"]([^'"]+)['"]/g)) {
      expect(match[1]).toMatch(/^\.\/[\w-]+\.js$/);
    }
    expect(source).not.toMatch(/\b(?:process|globalThis|window|document|WebSocket|fetch|Date|performance|crypto|setTimeout|setInterval)\b|\bMath\.random\b/);
  }
});
