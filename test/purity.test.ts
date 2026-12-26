import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { checkCore, readCore } from './core-boundary.js';

test('the published protocol core has only core imports and no direct runtime I/O', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  expect(pkg.exports['./core']).toEqual({ types: './dist/core/index.d.ts', default: './dist/core/index.js' });
  checkCore(readCore(fileURLToPath(new URL('../src/core/', import.meta.url))));
});

test('comments, data keys, local bindings and deterministic calculations are allowed', () => {
  checkCore(new Map([
    ['index.ts', 'export * from "./nested/values.js";'],
    ['nested/values.ts', `
      // Date and fetch are words here.
      export function scale(window: number) {
        const { floor } = Math;
        return { window, process: "console", ticks: floor(Math.abs(window)) };
      }
    `]
  ]));
});

test('a nested helper cannot introduce an ambient effect or a dependency through a barrel', () => {
  for (const [rule, snippet] of [
    ['ambient', 'export const stamp = () => Date.now();'],
    ['ambient', 'const log = console.log;'],
    ['ambient', 'const copy = { fetch };'],
    ['ambient', 'const { random: next } = Math;'],
    ['ambient', 'const rand = Math["random"];'],
    ['import', 'export * from "../../ports.js";'],
    ['import', 'const load = (name: string) => import(name);']
  ] as const) {
    expect(() => checkCore(new Map([
      ['index.ts', 'export * from "./nested/values.js";'],
      ['nested/values.ts', snippet]
    ]))).toThrow('[core-' + rule + '] core/nested/values.ts:1');
  }
  expect(() => checkCore(new Map([
    ['index.ts', '/// <reference no-default-lib="true"/>\nexport const pick = Math.random;']
  ]))).toThrow('[core-coverage] core/index.ts');
  expect(() => checkCore(new Map())).toThrow('[core-coverage] core/index.ts');
});

test('the origin of a random number generator survives a module alias', () => {
  expect(() => checkCore(new Map([
    ['index.ts', 'import { numbers } from "./values.js"; export const next = () => numbers.random();'],
    ['values.ts', 'export const numbers = Math;']
  ]))).toThrow('[core-ambient] core/index.ts:1');
});
