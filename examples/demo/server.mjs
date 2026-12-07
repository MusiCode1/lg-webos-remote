#!/usr/bin/env node
// A remote control in your browser:  npx lg-webos-remote
import { readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'lg-webos-remote';
import { findTvs } from './find.mjs';

// Anyone who can open the page can use the TV, so it answers this computer only.
const host = 'localhost';
const port = Number(process.env.PORT ?? 3000);

// ── The saved keys. Each one lets its holder control the TV ──

const keysFile = process.env.KEYS_FILE ?? join(homedir(), '.lg-webos-remote.json');
const keys = await readFile(keysFile, 'utf8').then(JSON.parse, (error) => {
  if (error.code === 'ENOENT') return {};
  throw error;
});

async function saveKey(address, key) {
  if (keys[address] === key) return;
  keys[address] = key;
  await writeFile(`${keysFile}.new`, JSON.stringify(keys, null, 2), { mode: 0o600 });
  await rename(`${keysFile}.new`, keysFile);
}

// ── The TV ──

const found = new Map();
const search = () => findTvs((tv) => found.set(tv.host, tv));
search();
setInterval(search, 10_000);

let session = null;

async function start(address) {
  session?.controller.abort();
  const current = session = { host: address, phase: 'connecting', error: null, tv: null, controller: new AbortController() };
  try {
    const tv = await connect(address, {
      key: keys[address],
      signal: current.controller.signal,
      onPrompt: () => { current.phase = 'prompt'; }
    });
    current.tv = tv;
    current.phase = 'connected';
    void tv.closed.then(() => {
      current.tv = null;
      if (current.phase !== 'off') Object.assign(current, { phase: 'ended', error: 'The TV disconnected.' });
    });
    await saveKey(address, tv.key);
  } catch (error) {
    if (current.tv) console.error(`Could not save the key: ${error.message}`);
    else Object.assign(current, { phase: 'ended', error: error.message });
  }
}

function tv() {
  if (!session?.tv) throw new Error('No TV is connected.');
  return session.tv;
}

const read = {
  '/api/state': async () => ({
    found: [...found.values()],
    saved: Object.keys(keys),
    host: session?.host ?? null,
    phase: session?.phase ?? 'idle',
    error: session?.error ?? null,
    sound: (await session?.tv?.volume().catch(() => null)) ?? null
  }),
  '/api/apps': async () =>
    (await tv().listApps())
      .filter((app) => app.visible !== false && typeof app.title === 'string')
      .map(({ id, title }) => ({ id, title }))
      .sort((a, b) => a.title.localeCompare(b.title))
};

const write = {
  // The page follows the connection through /api/state.
  connect: ({ host: address }) => { void start(String(address).trim()); },
  disconnect: () => {
    session?.controller.abort();
    session = null;
  },
  press: ({ button }) => tv().press(button),
  volumeUp: () => tv().volumeUp(),
  volumeDown: () => tv().volumeDown(),
  mute: ({ muted }) => tv().setMute(muted),
  media: ({ action }) => tv().media(action),
  launch: ({ id }) => tv().launch(id),
  type: ({ text }) => tv().sendText(text),
  erase: () => tv().sendDelete(),
  enter: () => tv().sendEnter(),
  toast: ({ message }) => tv().toast(message),
  off: async () => {
    const current = session;
    await tv().turnOff();
    Object.assign(current, { phase: 'off', error: null });
    current.controller.abort();
  }
};

// ── The page ──

async function readBody(request) {
  let text = '';
  for await (const chunk of request.setEncoding('utf8')) {
    text += chunk;
    if (text.length > 10_000) throw new Error('Too long');
  }
  return JSON.parse(text);
}

const server = createServer(async (request, response) => {
  const send = (status, value) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value ?? null));
  try {
    // Keeps other web sites from using the remote through your browser.
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(request.headers.host ?? '')) return send(403, { error: 'Forbidden' });
    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && url.pathname === '/') {
      const page = await readFile(new URL('index.html', import.meta.url));
      return response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
    }
    if (request.method === 'GET' && Object.hasOwn(read, url.pathname)) return send(200, await read[url.pathname]());
    const action = url.pathname.replace('/api/', '');
    if (request.method === 'POST' && Object.hasOwn(write, action)) {
      if (request.headers['content-type'] !== 'application/json') return send(415, { error: 'Send JSON' });
      await write[action](await readBody(request));
      return send(200);
    }
    send(404, { error: 'Not found' });
  } catch (error) {
    send(502, { error: error.message });
  }
});

server.on('listening', () => console.log(`Open http://${host}:${server.address().port}`));
server.on('error', (error) => {
  // Another program often holds port 3000. Use any free one, unless a port was asked for.
  if (error.code === 'EADDRINUSE' && !process.env.PORT) return server.listen(0, host);
  console.error(error.message);
  process.exit(1);
});
server.listen(port, host);
