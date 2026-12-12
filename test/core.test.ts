import { expect, test } from 'bun:test';
import { buildButton, buildClick, buildMove, buildRegister, buildScroll, splitPointer, buildRequest, readMessage, readVolume, refusal, registeredKey } from '../src/core/index.js';

test('registration keeps the unsigned manifest and omits an absent key', () => {
  const registration = JSON.parse(buildRegister('register-1'));
  expect(registration).toMatchObject({
    id: 'register-1',
    type: 'register',
    payload: { pairingType: 'PROMPT', forcePairing: false, manifest: { manifestVersion: 1 } }
  });
  expect(registration.payload.manifest.permissions).toContain('CONTROL_INPUT_TEXT');
  expect(registration.payload.manifest).not.toHaveProperty('signed');
  expect(registration.payload).not.toHaveProperty('client-key');
  expect(JSON.parse(buildRegister('register-1', 'saved')).payload['client-key']).toBe('saved');
  expect(registeredKey(readMessage('{"type":"registered","payload":{"client-key":"saved"}}')!)).toBe('saved');
});

test('parses valid envelopes and ignores malformed or unrelated data', () => {
  for (const data of ['bad JSON', 'null', '[]', '{}', '{"type":5}']) {
    expect(readMessage(data)).toBeUndefined();
  }
  expect(refusal(readMessage('{"type":"response","payload":{"returnValue":false,"errorText":"No"}}')!)).toBe('No');
  expect(refusal(readMessage('{"type":"error","error":"403 Pairing rejected"}')!)).toBe('403 Pairing rejected');
  expect(refusal(readMessage('{"type":"response","payload":{"returnValue":true}}')!)).toBeUndefined();
});

test('encodes requests and pointer buttons', () => {
  expect(JSON.parse(buildRequest('request-1', 'ssap://test', { test: true }))).toEqual({
    id: 'request-1', type: 'request', uri: 'ssap://test', payload: { test: true }
  });
  expect(buildButton('HOME')).toBe('type:button\nname:HOME\n\n');
  expect(() => buildButton('HOME\n')).toThrow(RangeError);
  expect(buildMove(10, -4)).toBe('type:move\ndx:10\ndy:-4\ndown:0\n\n');
  expect(buildClick()).toBe('type:click\n\n');
  expect(buildScroll(0, -2)).toBe('type:scroll\ndx:0\ndy:-2\n\n');
  for (const bad of [65, -65, 1.5, Number.NaN]) {
    expect(() => buildMove(bad, 0)).toThrow(RangeError);
    expect(() => buildScroll(0, bad)).toThrow(RangeError);
  }
});

test('reads legacy and nested volume reports', () => {
  expect(readVolume({ volume: 12, muted: true })).toEqual({ volume: 12, muted: true });
  expect(readVolume({ volumeStatus: { volume: 0, muteStatus: false } })).toEqual({ volume: 0, muted: false });
  expect(readVolume({ volume: -1, mute: true })).toEqual({ volume: null, muted: true });
});

test('splits a pointer move into steps the TV applies', () => {
  expect(splitPointer(10.4, -3.6)).toEqual([[10, -4]]);
  expect(splitPointer(0, 0)).toEqual([[0, 0]]);
  expect(splitPointer(150, -20)).toEqual([[64, -20], [64, 0], [22, 0]]);
  expect(splitPointer(-500, 500)).toHaveLength(8);
  for (const bad of [501, -501, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(() => splitPointer(bad, 0)).toThrow(RangeError);
    expect(() => splitPointer(0, bad)).toThrow(RangeError);
  }
});
