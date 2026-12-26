import { expect, test } from 'bun:test';
import fc from 'fast-check';
import type { Payload } from '../src/core/index.js';
import { PairingError, RefusedError, UnreachableError } from '../src/errors.js';
import { fakeTv, HOST, POINTER, settle, SOCKET_URI } from './fake.js';

function expectClosed(fake: ReturnType<typeof fakeTv>) {
  for (const socket of Object.values(fake.sockets)) expect(socket.state).toBe('closed');
  expect(fake.clock.size).toBe(0);
}

function failureOf(task: Promise<unknown>): Promise<unknown> {
  return task.then(() => { throw new Error('Expected the operation to fail'); }, (error) => error);
}

test('reuses a saved key, opens both sockets, and closes idempotently', async () => {
  const fake = fakeTv();
  const tv = await fake.connect(HOST, { key: 'test-key' });
  expect(tv.key).toBe('test-key');
  expect(fake.requests[0]?.payload?.['client-key']).toBe('test-key');
  expect(fake.sockets.pointer?.url).toBe(POINTER);
  await tv.press('HOME');
  expect(fake.sockets.pointer?.sent).toEqual(['type:button\nname:HOME\n\n']);
  tv.close();
  tv.close();
  await tv.closed;
  expectClosed(fake);
});

test('pointer moves, clicks and scrolls go over the button socket in order', async () => {
  const fake = fakeTv();
  const tv = await fake.connect(HOST, { key: 'test-key' });
  await Promise.all([tv.move(5, -7), tv.click(), tv.scroll(0, 3)]);
  expect(fake.sockets.pointer?.sent).toEqual([
    'type:move\ndx:5\ndy:-7\ndown:0\n\n',
    'type:click\n\n',
    'type:scroll\ndx:0\ndy:3\n\n',
  ]);
  await expect(tv.move(65, 0)).rejects.toBeInstanceOf(RangeError);
  tv.close();
  await tv.closed;
});

test('first pairing allows 60 seconds and ignores duplicate prompt and registration', async () => {
  const fake = fakeTv({ registration: 'prompt', duplicate: true });
  let prompts = 0;
  const connecting = fake.connect(HOST, { onPrompt: () => { prompts++; } });
  await fake.clock.advance(59_999);
  expect(prompts).toBe(1);
  fake.accept();
  const tv = await connecting;
  expect(tv.key).toBe('approved-key');
  expect(fake.requests.filter((request) => request.uri === SOCKET_URI)).toHaveLength(1);
  tv.close();
  expectClosed(fake);
});

test('explicit refusal is reported immediately', async () => {
  const fake = fakeTv({ registration: 'refuse' });
  await expect(fake.connect(HOST)).rejects.toBeInstanceOf(RefusedError);
  expectClosed(fake);
});

for (const stage of ['handshake', 'registration', 'prompt', 'pointer discovery', 'pointer handshake'] as const) {
  const options = {
    handshake: { open: 'neither' },
    registration: { registration: 'silent' },
    prompt: { registration: 'prompt' },
    'pointer discovery': { pointerReply: false },
    'pointer handshake': { open: 'control' }
  } as const;

  test(`times out during ${stage} and releases all sockets and timers`, async () => {
    const fake = fakeTv(options[stage]);
    const failed = failureOf(fake.connect(HOST));
    await fake.clock.advance(stage === 'prompt' ? 60_000 : 12_000);
    expect(await failed).toBeInstanceOf(stage === 'prompt' ? PairingError : UnreachableError);
    expectClosed(fake);
  });

  test(`aborts during ${stage} and releases all sockets and timers`, async () => {
    const fake = fakeTv(options[stage]);
    const controller = new AbortController();
    const reason = new Error('Cancelled');
    const failed = failureOf(fake.connect(HOST, { signal: controller.signal }));
    await settle();
    controller.abort(reason);
    expect(await failed).toBe(reason);
    expectClosed(fake);
  });
}

test('a pre-aborted connection opens no socket', async () => {
  const fake = fakeTv();
  const reason = new Error('Already cancelled');
  await expect(fake.connect(HOST, { signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
  expect(fake.sockets).toEqual({});
  expectClosed(fake);
});

test('pointer socket failure after registration closes the control socket', async () => {
  const fake = fakeTv({ open: 'control' });
  const failed = failureOf(fake.connect(HOST));
  await settle();
  fake.sockets.pointer!.close(new Error('Pointer handshake failed'));
  expect(await failed).toBeInstanceOf(UnreachableError);
  expectClosed(fake);
});

test('losing the button socket keeps the session, and the next presses reopen it once, in order', async () => {
  const fake = fakeTv();
  const tv = await fake.connect(HOST);
  let closed = false;
  void tv.closed.then(() => { closed = true; });
  const lost = fake.sockets.pointer!;
  lost.close(new Error('Idle timeout'));
  await settle();
  expect(closed).toBe(false);
  expect(await tv.call('ssap://test')).toEqual({ returnValue: true });

  await Promise.all([tv.press('UP'), tv.press('DOWN'), tv.press('ENTER')]);
  expect(fake.sockets.pointer).not.toBe(lost);
  expect(fake.sockets.pointer!.sent.map((text) => text.match(/name:(.*)/)![1])).toEqual(['UP', 'DOWN', 'ENTER']);
  expect(fake.requests.filter((request) => request.uri === SOCKET_URI)).toHaveLength(2);
  tv.close();
  await tv.closed;
  expectClosed(fake);
});

test('a button socket that will not reopen fails the press, and a later press tries again', async () => {
  const fake = fakeTv();
  const tv = await fake.connect(HOST);
  fake.pointerOpens(false);
  fake.sockets.pointer!.close();
  const failed = failureOf(tv.press('HOME'));
  await fake.clock.advance(12_000);
  expect(await failed).toBeInstanceOf(UnreachableError);
  expect(fake.sockets.pointer!.state).toBe('closed');

  fake.pointerOpens(true);
  await tv.press('HOME');
  expect(fake.sockets.pointer!.sent).toEqual(['type:button\nname:HOME\n\n']);
  tv.close();
  expectClosed(fake);
});

test('closing while the button socket reopens rejects the press', async () => {
  const fake = fakeTv();
  const tv = await fake.connect(HOST);
  fake.pointerOpens(false);
  fake.sockets.pointer!.close();
  const failed = failureOf(tv.press('HOME'));
  await settle();
  tv.close();
  expect(await failed).toBeInstanceOf(UnreachableError);
  expectClosed(fake);
});

test('disconnect rejects open requests immediately and signals close', async () => {
  const fake = fakeTv();
  fake.silent.add('ssap://test');
  const tv = await fake.connect(HOST);
  const first = failureOf(tv.call('ssap://test'));
  const second = failureOf(tv.call('ssap://test'));
  fake.sockets.control!.close();
  expect(await first).toBeInstanceOf(UnreachableError);
  expect(await second).toBeInstanceOf(UnreachableError);
  await tv.closed;
  await expect(tv.press('HOME')).rejects.toBeInstanceOf(UnreachableError);
  expectClosed(fake);
});

test('abort on a connected session rejects commands and closes both sockets', async () => {
  const fake = fakeTv();
  fake.silent.add('ssap://test');
  const controller = new AbortController();
  const tv = await fake.connect(HOST, { signal: controller.signal });
  const reason = new Error('Cancelled after connecting');
  const failed = failureOf(tv.call('ssap://test'));
  controller.abort(reason);
  expect(await failed).toBe(reason);
  await tv.closed;
  expectClosed(fake);
});

test('power off succeeds when the TV disconnects before its reply', async () => {
  const fake = fakeTv();
  fake.dropOnPowerOff();
  const tv = await fake.connect(HOST);
  fake.silent.add('ssap://test');
  const failed = failureOf(tv.call('ssap://test'));
  await tv.turnOff();
  expect(await failed).toBeInstanceOf(UnreachableError);
  await tv.closed;
  expectClosed(fake);
});

test('power off still reports a refusal or a local close', async () => {
  const fake = fakeTv();
  const tv = await fake.connect(HOST);
  fake.replies.set('ssap://system/turnOff', { returnValue: false });
  await expect(tv.turnOff()).rejects.toBeInstanceOf(RefusedError);
  fake.silent.add('ssap://system/turnOff');
  const failed = failureOf(tv.turnOff());
  tv.close();
  expect(await failed).toBeInstanceOf(UnreachableError);
  expectClosed(fake);
});

test('a command timeout clears its timer and later calls still work', async () => {
  const fake = fakeTv();
  fake.silent.add('ssap://silence');
  const tv = await fake.connect(HOST, { requestTimeout: 100 });
  const failed = failureOf(tv.call('ssap://silence'));
  await fake.clock.advance(100);
  expect(await failed).toBeInstanceOf(UnreachableError);
  expect(await tv.call('ssap://other')).toEqual({ returnValue: true });
  tv.close();
  expectClosed(fake);
});

const POWER_URI = 'ssap://com.webos.service.tvpower/power/getPowerState';

test('a subscription resolves once and receives subsequent payloads in order', async () => {
  const fake = fakeTv();
  fake.silent.add(POWER_URI);
  const tv = await fake.connect(HOST);
  const received: Payload[] = [];
  const opening = tv.subscribe(POWER_URI, { example: true }, (payload) => received.push(payload));
  const request = fake.requests.at(-1)!;
  expect(request).toMatchObject({ type: 'subscribe', uri: POWER_URI, payload: { example: true } });
  const ready = opening.then(({ first }) => received.push(first));
  fake.update(request.id, { subscribed: true, state: 'Active' });
  fake.update(request.id, { state: 'Active Standby' });
  fake.update(request.id, { state: 'Screen Off' });
  fake.update('another-id', { state: 'Suspend' });
  await ready;
  await settle();
  expect(received).toEqual([
    { subscribed: true, state: 'Active' },
    { state: 'Active Standby' },
    { state: 'Screen Off' }
  ]);
  expect(await tv.call('ssap://test')).toEqual({ returnValue: true });

  const { unsubscribe } = await opening;
  fake.update(request.id, { state: 'Suspend' });
  unsubscribe();
  unsubscribe();
  fake.update(request.id, { state: 'Active' });
  await settle();
  expect(fake.requests.filter(({ type }) => type === 'unsubscribe')).toEqual([{ id: request.id, type: 'unsubscribe' }]);
  expect(received).toHaveLength(3);
  tv.close();
  expectClosed(fake);
});

test('refused and timed out subscriptions do not receive updates', async () => {
  const fake = fakeTv();
  fake.replies.set(POWER_URI, { returnValue: false, errorText: 'Not supported' });
  const tv = await fake.connect(HOST, { requestTimeout: 100 });
  const received: Payload[] = [];
  const listener = (payload: Payload) => received.push(payload);
  await expect(tv.subscribe(POWER_URI, undefined, listener)).rejects.toBeInstanceOf(RefusedError);
  fake.update(fake.requests.at(-1)!.id, { state: 'Active' });

  fake.silent.add(POWER_URI);
  const failed = failureOf(tv.subscribe(POWER_URI, undefined, listener));
  const { id } = fake.requests.at(-1)!;
  await fake.clock.advance(100);
  expect(await failed).toBeInstanceOf(UnreachableError);
  expect(fake.requests.at(-1)).toEqual({ id, type: 'unsubscribe' });
  fake.update(id, { subscribed: true, state: 'Active' });
  await settle();
  expect(received).toEqual([]);
  expect(await tv.call('ssap://test')).toEqual({ returnValue: true });
  tv.close();
  expectClosed(fake);
});

test('disconnect clears active subscriptions and rejects pending subscriptions', async () => {
  const fake = fakeTv();
  const tv = await fake.connect(HOST);
  const received: Payload[] = [];
  const listener = (payload: Payload) => received.push(payload);
  const active = await tv.subscribe(POWER_URI, undefined, listener);
  const { id } = fake.requests.at(-1)!;
  fake.silent.add(POWER_URI);
  const failed = failureOf(tv.subscribe(POWER_URI, undefined, listener));
  fake.update(id, { state: 'Active' });
  fake.sockets.control!.close();
  expect(await failed).toBeInstanceOf(UnreachableError);
  await tv.closed;
  active.unsubscribe();
  expect(received).toEqual([]);
  expect(fake.requests.some(({ type }) => type === 'unsubscribe')).toBe(false);
  expectClosed(fake);
});

test('volume, media, app, input and capture commands work with duplicate replies', async () => {
  const fake = fakeTv({ duplicate: true });
  const tv = await fake.connect(HOST);
  fake.replies.set('ssap://audio/getVolume', { volumeStatus: { volume: 22, muted: true } });
  expect(await tv.volume()).toEqual({ volume: 22, muted: true });
  fake.replies.set('ssap://audio/getVolume', { volume: 23, mute: false });
  expect(await tv.volume()).toEqual({ volume: 23, muted: false });
  await tv.setVolume(101);
  await tv.setMute(false);
  await tv.volumeUp();
  await tv.volumeDown();
  for (const action of ['play', 'pause', 'stop', 'rewind', 'fastForward'] as const) await tv.media(action);
  await tv.launch('app', { params: { contentTarget: 'example' } });
  await tv.closeApp('app');
  fake.replies.set('ssap://com.webos.applicationManager/listApps', { apps: [{ id: 'app' }] });
  expect(await tv.listApps()).toEqual([{ id: 'app' }]);
  fake.replies.set('ssap://com.webos.applicationManager/getForegroundAppInfo', { appId: 'app' });
  expect(await tv.foregroundApp()).toEqual({ appId: 'app' });
  await tv.sendText('hello');
  await tv.sendEnter();
  await tv.sendDelete();
  await tv.toast('hello');
  fake.replies.set('ssap://tv/executeOneShot', { imageUri: 'https://tv.example/screenshot.jpg' });
  expect(await tv.screenshot()).toBe('https://tv.example/screenshot.jpg');
  expect(fake.requests.slice(4).map(({ uri, payload }) => [uri?.slice(7), payload])).toEqual([
    ['audio/setVolume', { volume: 100 }], ['audio/setMute', { mute: false }],
    ['audio/volumeUp', undefined], ['audio/volumeDown', undefined],
    ['media.controls/play', undefined], ['media.controls/pause', undefined], ['media.controls/stop', undefined],
    ['media.controls/rewind', undefined], ['media.controls/fastForward', undefined],
    ['system.launcher/launch', { id: 'app', params: { contentTarget: 'example' } }], ['system.launcher/close', { id: 'app' }],
    ['com.webos.applicationManager/listApps', undefined], ['com.webos.applicationManager/getForegroundAppInfo', undefined],
    ['com.webos.service.ime/insertText', { text: 'hello', replace: 0 }],
    ['com.webos.service.ime/sendEnterKey', undefined], ['com.webos.service.ime/deleteCharacters', { count: 1 }],
    ['system.notifications/createToast', { message: 'hello' }], ['tv/executeOneShot', undefined]
  ]);
  tv.close();
  expectClosed(fake);
});

test('interleaved SSAP replies, timeouts, unsubscribe and close respect each request lifetime', async () => {
  const events = ['reply', 'update', 'unsubscribe', 'timeout', 'close'] as const;
  type Event = typeof events[number];
  async function replay(history: readonly Event[]) {
    const fake = fakeTv();
    const tv = await fake.connect(HOST, { requestTimeout: 100 });
    const updates: number[] = [];
    const subscription = await tv.subscribe(POWER_URI, undefined, (value) => updates.push(Number(value.seq)));
    const subscriptionId = fake.requests.at(-1)!.id;
    fake.silent.add('ssap://test');
    const outcomes: (number | string)[] = [];
    const call = tv.call('ssap://test').then(
      (value) => outcomes.push(Number(value.seq)),
      (error) => outcomes.push(error instanceof UnreachableError ? 'unreachable' : 'unexpected')
    );
    const callId = fake.requests.at(-1)!.id;
    const expected: number[] = [];
    let subscribed = true;
    let outcome: number | string | undefined;
    for (const [seq, event] of [...history, 'close', 'reply', 'update'].entries()) {
      switch (event) {
        case 'reply':
          outcome ??= seq;
          fake.update(callId, { seq });
          break;
        case 'update':
          if (subscribed) expected.push(seq);
          fake.update(subscriptionId, { seq });
          break;
        case 'unsubscribe':
          subscribed = false;
          subscription.unsubscribe();
          break;
        case 'timeout':
          outcome ??= 'unreachable';
          await fake.clock.advance(100);
          break;
        case 'close':
          outcome ??= 'unreachable';
          subscribed = false;
          tv.close();
          break;
      }
      await settle();
      expect(outcomes).toEqual(outcome === undefined ? [] : [outcome]);
      expect(updates).toEqual(expected);
      expect(fake.clock.size).toBe(outcome === undefined ? 1 : 0);
    }
    await call;
    await tv.closed;
    expectClosed(fake);
  }

  await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom(...events), { maxLength: 20 }), replay), {
    numRuns: 100,
    examples: [[['update', 'update', 'reply', 'reply', 'unsubscribe', 'update', 'timeout']]]
  });
});

for (const operation of ['call', 'subscribe'] as const) {
  for (const end of ['abort', 'close'] as const) {
    test(`${operation} stops if the connection ends during payload encoding (${end})`, async () => {
      const fake = fakeTv();
      const controller = new AbortController();
      const tv = await fake.connect(HOST, { signal: controller.signal, requestTimeout: 100 });
      const reason = new Error('cancel during encoding');
      const payload = {
        toJSON() {
          if (end === 'abort') controller.abort(reason);
          else tv.close();
          return { value: 1 };
        }
      };
      const uri = 'ssap://test';
      const failed = failureOf(operation === 'call'
        ? tv.call(uri, payload)
        : tv.subscribe(uri, payload, () => { throw new Error('unexpected update'); }));
      await tv.closed;
      const timers = fake.clock.size;
      // Let a mistakenly scheduled timeout settle too, so a regression reports its cause.
      await fake.clock.advance(100);
      const error = await failed;
      expect(timers).toBe(0);
      if (end === 'abort') expect(error).toBe(reason);
      else {
        expect(error).toBeInstanceOf(UnreachableError);
        expect((error as Error).message).toBe('The connection is closed');
      }
      expect(fake.requests.some((request) => request.uri === uri)).toBe(false);
      expectClosed(fake);
    });
  }
}
