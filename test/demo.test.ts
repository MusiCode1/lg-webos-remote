import { expect, test } from 'bun:test';
// @ts-ignore The demo is plain JavaScript.
import { readAnswer } from '../examples/demo/find.mjs';

const answer = (...lines: string[]) => ['HTTP/1.1 200 OK', ...lines, '', ''].join('\r\n');
const ST = 'ST: urn:lge-com:service:webos-second-screen:1';

test('the demo reads a TV name from a search answer', () => {
  expect(readAnswer(answer(ST, 'DLNADeviceName.lge.com: %5bLG%5d%20Living%20room'))).toEqual({ name: '[LG] Living room' });
  expect(readAnswer(answer(ST, 'DLNADeviceName.lge.com: 100% TV'))).toEqual({ name: '100% TV' });
  expect(readAnswer(answer(ST))).toEqual({ name: undefined });
});

test('the demo ignores other devices', () => {
  expect(readAnswer(answer('ST: upnp:rootdevice'))).toBeUndefined();
  expect(readAnswer('NOTIFY * HTTP/1.1\r\n' + ST)).toBeUndefined();
});
