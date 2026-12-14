import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';

const run = promisify(execFile);
const server = createServer({ key: readFileSync('smoke-key.pem'), cert: readFileSync('smoke-cert.pem') });
const sockets = new WebSocketServer({ server });
const buttons = [];

sockets.on('connection', (socket, request) => {
  socket.on('message', (data) => {
    if (request.url === '/pointer') {
      buttons.push(data.toString());
      return;
    }
    const message = JSON.parse(data);
    if (message.type === 'unsubscribe') return;
    if (message.type === 'subscribe') {
      for (const payload of [{ subscribed: true, state: 'Active' }, { state: 'Active Standby' }]) {
        socket.send(JSON.stringify({ id: message.id, type: 'response', payload }));
      }
      return;
    }
    const response = message.type === 'register'
      ? { type: 'registered', payload: { 'client-key': 'smoke-test' } }
      : { type: 'response', payload: { socketPath: 'wss://127.0.0.1:3001/pointer' } };
    socket.send(JSON.stringify({ id: message.id, ...response }));
  });
});

await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(3001, '127.0.0.1', resolve);
});
try {
  for (const runtime of [process.execPath, 'bun']) {
    await run(runtime, ['package-client.mjs'], { timeout: 20_000 });
    assert.equal(buttons.shift(), 'type:button\nname:HOME\n\n');
    console.log(`Packed package connected to a simulated TV on ${runtime === 'bun' ? 'Bun' : 'Node.js'}`);
  }
  await checkDemo();
  console.log('The lg-webos-remote command serves a working remote');
} finally {
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  await new Promise((resolve) => server.close(resolve));
}

/** What the demo answers when the browser used this name for it. */
async function statusFor(port, host) {
  const [response] = await once(request({ host: '127.0.0.1', port, headers: { host } }).end(), 'response');
  response.resume();
  return response.statusCode;
}

async function checkDemo() {
  const demo = spawn('node_modules/.bin/lg-webos-remote', { env: { ...process.env, PORT: '0', KEYS_FILE: 'keys.json' }, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const [line] = await once(demo.stdout.setEncoding('utf8'), 'data');
    const address = line.match(/http:\/\/localhost:\d+/)[0];
    const get = async (path) => (await fetch(address + path)).json();
    const post = (action, body) => fetch(`${address}/api/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.match(await (await fetch(address)).text(), /lg-webos-remote demo/);
    assert.equal((await post('press', { button: 'HOME' })).status, 502);
    const { port } = new URL(address);
    assert.equal(await statusFor(port, `192.168.1.5:${port}`), 200);
    assert.equal(await statusFor(port, 'example.com'), 403);

    await post('connect', { host: '127.0.0.1' });
    let state;
    for (let i = 0; i < 100 && state?.phase !== 'connected'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      state = await get('/api/state');
    }
    assert.equal(state.phase, 'connected');
    assert.ok(!JSON.stringify(state).includes('smoke-test'), 'the page must not receive the key');
    assert.deepEqual(JSON.parse(readFileSync('keys.json', 'utf8')), { '127.0.0.1': 'smoke-test' });
    assert.equal(statSync('keys.json').mode & 0o777, 0o600);
    assert.equal((await post('press', { button: 'UP' })).status, 200);
    assert.equal(buttons.shift(), 'type:button\nname:UP\n\n');
  } finally {
    demo.kill();
  }
}
