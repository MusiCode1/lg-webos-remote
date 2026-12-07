import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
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
} finally {
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  await new Promise((resolve) => server.close(resolve));
}
