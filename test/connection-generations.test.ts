import { expect, test } from 'bun:test';
import fc from 'fast-check';
import { RefusedError, UnreachableError } from '../src/errors.js';
import { fakeTv, HOST, settle } from './fake.js';

const calls = ['ssap://test/first', 'ssap://test/second'] as const;
const subscriptions = ['ssap://test/left', 'ssap://test/right'] as const;
const events = [
  'replyFirst', 'replySecond', 'refuseSecond', 'updateLeft', 'updateRight',
  'unsubscribeLeft', 'unsubscribeRight', 'timeout', 'close', 'queuedAfterClose'
] as const;
type Event = typeof events[number];
type Outcome = number | 'closed' | 'timeout' | 'refused' | 'unexpected';
const response = (id: string, value: number) => ({ id, type: 'response', payload: { value } });

function outcomeOf(error: unknown): Outcome {
  if (error instanceof RefusedError) return 'refused';
  if (!(error instanceof UnreachableError)) return 'unexpected';
  return error.message.includes('did not answer') ? 'timeout' : 'closed';
}

async function replay(history: readonly Event[]) {
  const fake = fakeTv();
  const first = await fake.connect(HOST, { requestTimeout: 100 });
  const old = fake.sockets.control!;
  const oldPointer = fake.sockets.pointer!;
  fake.silent.add(calls[0]);
  const abandoned = first.call(calls[0]);
  const abandonedResult = abandoned.then(() => undefined, (error: unknown) => error);
  const oldId = fake.requests.at(-1)!.id;
  old.close();
  expect(await abandonedResult).toBeInstanceOf(UnreachableError);
  await first.closed;
  expect(fake.clock.size).toBe(0);
  expect(oldPointer.state).toBe('closed');

  const next = await fake.connect(HOST, { requestTimeout: 100 });
  const control = fake.sockets.control!;
  const pointer = fake.sockets.pointer!;
  fake.silent.add(calls[1]);
  const outcomes: Outcome[][] = [[], []];
  const pending = calls.map((uri, index) => next.call(uri).then(
    (payload) => outcomes[index]!.push(Number(payload.value)),
    (error) => outcomes[index]!.push(outcomeOf(error))
  ));
  const [firstId, secondId] = fake.requests.slice(-2).map(({ id }) => id) as [string, string];
  expect(firstId).toBe(oldId);
  const callbacks: number[][] = [[], []];
  const left = await next.subscribe(subscriptions[0], undefined, (value) => callbacks[0]!.push(Number(value.value)));
  const leftId = fake.requests.at(-1)!.id;
  const right = await next.subscribe(subscriptions[1], undefined, (value) => callbacks[1]!.push(Number(value.value)));
  const rightId = fake.requests.at(-1)!.id;
  const expected: [Outcome?, Outcome?] = [];
  const updates: number[][] = [[], []];
  let leftActive = true;
  let rightActive = true;
  let closed = false;
  try {
    old.deliverQueuedFrame(response(firstId, -1));
    await settle();
    expect(outcomes).toEqual([[], []]);
    expect(fake.clock.size).toBe(2);

    for (const [value, event] of [...history, 'close', 'queuedAfterClose'].entries()) {
      switch (event) {
        case 'replyFirst':
          expected[0] ??= value;
          control.receive(response(firstId, value));
          break;
        case 'replySecond':
          expected[1] ??= value;
          control.receive(response(secondId, value));
          break;
        case 'refuseSecond':
          expected[1] ??= 'refused';
          control.receive({ id: secondId, type: 'error', error: '403 Synthetic refusal' });
          break;
        case 'updateLeft':
          if (leftActive) updates[0]!.push(value);
          control.receive(response(leftId, value));
          break;
        case 'updateRight':
          if (rightActive) updates[1]!.push(value);
          control.receive(response(rightId, value));
          break;
        case 'unsubscribeLeft':
          leftActive = false;
          left.unsubscribe();
          break;
        case 'unsubscribeRight':
          rightActive = false;
          right.unsubscribe();
          break;
        case 'timeout':
          expected[0] ??= 'timeout';
          expected[1] ??= 'timeout';
          await fake.clock.advance(100);
          break;
        case 'close':
          closed = true;
          leftActive = rightActive = false;
          expected[0] ??= 'closed';
          expected[1] ??= 'closed';
          next.close();
          break;
        case 'queuedAfterClose':
          old.deliverQueuedFrame(response(firstId, value));
          if (closed) control.deliverQueuedFrame(response(leftId, value));
          break;
      }
      await settle();
      expect(outcomes).toEqual([expected[0] === undefined ? [] : [expected[0]], expected[1] === undefined ? [] : [expected[1]]]);
      expect(callbacks).toEqual(updates);
      expect(fake.clock.size).toBe(Number(expected[0] === undefined) + Number(expected[1] === undefined));
      expect([old.state, control.state, pointer.state]).toEqual(['closed', closed ? 'closed' : 'open', closed ? 'closed' : 'open']);
    }
  } finally {
    next.close();
    await Promise.all([...pending, next.closed]);
  }
}

test('recycled message IDs cannot deliver replies or callbacks across two control connections', async () => {
  const required: Event[][] = [
    ['replySecond', 'queuedAfterClose', 'replyFirst', 'replyFirst', 'close', 'close'],
    ['updateLeft', 'updateRight', 'unsubscribeLeft', 'updateLeft', 'updateRight', 'refuseSecond', 'timeout']
  ];
  for (const history of required) await replay(history);
  await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom(...events), { maxLength: 40 }), replay), {
    seed: 20261220,
    numRuns: 20
  });
});

test('unsubscribe wins over an update whose delivery is already queued', async () => {
  const fake = fakeTv();
  const tv = await fake.connect(HOST);
  const updates: number[] = [];
  try {
    const subscription = await tv.subscribe(subscriptions[0], undefined, (value) => updates.push(Number(value.value)));
    const id = fake.requests.at(-1)!.id;
    const socket = fake.sockets.control!;
    socket.receive(response(id, 1));
    await settle();
    socket.receive(response(id, 2));
    subscription.unsubscribe();
    socket.receive(response(id, 3));
    await settle();
    expect(updates).toEqual([1]);
    expect(fake.clock.size).toBe(0);
  } finally {
    tv.close();
    await tv.closed;
  }
});

test('a throwing subscription listener closes both sockets and settles a second pending subscription', async () => {
  const fake = fakeTv();
  const tv = await fake.connect(HOST);
  try {
    await tv.subscribe(subscriptions[0], undefined, () => { throw new Error('synthetic listener failure'); });
    const firstId = fake.requests.at(-1)!.id;
    const calls: unknown[] = [];
    fake.silent.add(subscriptions[1]);
    const second = tv.subscribe(subscriptions[1], undefined, (value) => calls.push(value))
      .then(() => undefined, (error: unknown) => error);
    const secondId = fake.requests.at(-1)!.id;
    const control = fake.sockets.control!;
    control.receive(response(firstId, 1));
    expect(await second).toEqual(new Error('synthetic listener failure'));
    await tv.closed;
    control.deliverQueuedFrame(response(secondId, 2));
    await settle();
    expect(calls).toEqual([]);
    expect(Object.values(fake.sockets).map(({ state }) => state)).toEqual(['closed', 'closed']);
    expect(fake.clock.size).toBe(0);
  } finally {
    tv.close();
  }
});
