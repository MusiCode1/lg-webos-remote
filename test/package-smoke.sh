#!/usr/bin/env bash
set -euo pipefail

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
tarball=$(npm pack --silent --pack-destination "$scratch" | tail -n 1)
npm install --prefix "$scratch" --no-audit --no-fund --no-package-lock "$scratch/$tarball"

cp test/package-client.mjs test/package-smoke.mjs "$scratch/"
(
  cd "$scratch"
  openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj '/CN=localhost' \
    -keyout smoke-key.pem -out smoke-cert.pem 2>/dev/null
  node package-smoke.mjs
)

cat > "$scratch/browser.mjs" <<'JS'
import { connect } from 'lg-webos-remote';
import { browserWebSocket } from 'lg-webos-remote/browser';
import { buildButton } from 'lg-webos-remote/core';
export { connect, browserWebSocket, buildButton };
JS
./node_modules/.bin/esbuild "$scratch/browser.mjs" --bundle --platform=browser --format=esm \
  --outfile="$scratch/browser-bundle.mjs" --metafile="$scratch/browser-meta.json"
node --input-type=module - "$scratch" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const dir = process.argv[2];
const { inputs } = JSON.parse(readFileSync(dir + '/browser-meta.json', 'utf8'));
assert.ok(!Object.keys(inputs).some(input => /node_modules\/(ws\/|lg-webos-remote\/dist\/(?:node\/|bun\.js))/.test(input)));
const browser = await import(pathToFileURL(dir + '/browser-bundle.mjs'));
assert.equal(typeof browser.connect, 'function');
assert.equal(typeof browser.browserWebSocket, 'function');
assert.equal(browser.buildButton('HOME'), 'type:button\nname:HOME\n\n');
console.log('Packed browser bundle imports without Node.js code or ws');
JS
