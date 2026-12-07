import assert from 'node:assert/strict';
import { connect } from 'lg-webos-remote';
import { buildButton } from 'lg-webos-remote/core';

assert.equal(typeof (await import('lg-webos-remote/browser')).browserWebSocket, 'function');
assert.equal(buildButton('HOME'), 'type:button\nname:HOME\n\n');
const tlsBefore = process.env.NODE_TLS_REJECT_UNAUTHORIZED;

const tv = await connect('127.0.0.1');
try {
  assert.equal(tv.key, 'smoke-test');
  await tv.press('HOME');
  assert.equal(process.env.NODE_TLS_REJECT_UNAUTHORIZED, tlsBefore);
} finally {
  tv.close();
  await tv.closed;
}
