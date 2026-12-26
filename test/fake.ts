import { createRemote } from '../src/connect.js';
import type { ClockPort, SocketEvents, SocketKind, WebSocketPort } from '../src/ports.js';
import type { Payload } from '../src/core/index.js';

export function fakeClock() {
  let now = 0;
  let timers: { at: number; run: () => void }[] = [];
  return {
    after(ms: number, run: () => void) {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => { timers = timers.filter((item) => item !== timer); };
    },
    async advance(ms: number) {
      await settle();
      const until = now + ms;
      timers.sort((a, b) => a.at - b.at);
      while (timers[0] && timers[0].at <= until) {
        const timer = timers.shift()!;
        now = timer.at;
        timer.run();
        await settle();
        timers.sort((a, b) => a.at - b.at);
      }
      now = until;
    },
    get size() { return timers.length; }
  } satisfies ClockPort & { advance(ms: number): Promise<void>; readonly size: number };
}

export const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

export const HOST = '192.0.2.42';
export const POINTER = `wss://${HOST}:3001/pointer`;
export const SOCKET_URI = 'ssap://com.webos.service.networkinput/getPointerInputSocket';

type Request = { id: string; type: string; uri?: string; payload?: Payload };

class FakeSocket {
  state: 'connecting' | 'open' | 'closed' = 'connecting';
  sent: string[] = [];

  constructor(readonly url: string, private events: SocketEvents, private onSend: (text: string) => void) {}

  open() {
    if (this.state !== 'connecting') return;
    this.state = 'open';
    this.events.ready();
  }

  send(text: string) {
    if (this.state !== 'open') throw new Error('Socket is not open');
    this.sent.push(text);
    this.onSend(text);
  }

  receive(body: object) {
    if (this.state === 'open') this.deliverQueuedFrame(body);
  }

  /** Deliver a frame already queued by the transport, even after it closed. */
  deliverQueuedFrame(body: object) {
    this.events.message(JSON.stringify(body));
  }

  /** A transport may follow an error with a second close notification. */
  repeatClose() {
    if (this.state !== 'closed') throw new Error('Socket must have closed first');
    this.events.closed();
  }

  close(cause?: unknown) {
    if (this.state === 'closed') return;
    this.state = 'closed';
    this.events.closed(cause);
  }
}

export function fakeTv({
  registration = 'saved',
  open = 'both',
  pointerReply = true,
  duplicate = false
}: {
  registration?: 'saved' | 'prompt' | 'refuse' | 'silent';
  open?: 'both' | 'control' | 'neither';
  pointerReply?: boolean;
  duplicate?: boolean;
} = {}) {
  const clock = fakeClock();
  const sockets: { control?: FakeSocket; pointer?: FakeSocket } = {};
  const requests: Request[] = [];
  const replies = new Map<string, Payload>();
  const silent = new Set<string>();
  let dropOnPowerOff = false;

  function respond(request: Request, body: object) {
    queueMicrotask(() => {
      const message = { id: request.id, ...body };
      sockets.control?.receive(message);
      if (duplicate) sockets.control?.receive(message);
    });
  }

  const webSocket: WebSocketPort = (url, kind: SocketKind, events) => {
    const socket = new FakeSocket(url, events, (text) => {
      if (kind === 'pointer') return;
      const request: Request = JSON.parse(text);
      requests.push(request);
      if (request.type === 'register') {
        if (registration === 'saved') respond(request, { type: 'registered', payload: { 'client-key': 'test-key' } });
        if (registration === 'prompt') respond(request, { type: 'response', payload: { pairingType: 'PROMPT' } });
        if (registration === 'refuse') respond(request, { type: 'error', error: '403 Pairing rejected' });
      } else if (request.uri === SOCKET_URI) {
        if (pointerReply) respond(request, { type: 'response', payload: { socketPath: POINTER } });
      } else if (request.uri === 'ssap://system/turnOff' && dropOnPowerOff) {
        queueMicrotask(() => socket.close());
      } else if (request.uri && !silent.has(request.uri)) {
        const reply = replies.get(request.uri) ?? { returnValue: true };
        const payload = request.type === 'subscribe' ? { subscribed: true, ...reply } : reply;
        respond(request, { type: 'response', payload });
      }
    });
    sockets[kind] = socket;
    if (open === 'both' || (open === 'control' && kind === 'control')) queueMicrotask(() => socket.open());
    return socket;
  };
  return {
    clock, sockets, requests, replies, silent,
    connect: createRemote({ clock, webSocket }),
    update(id: string, payload: Payload) {
      sockets.control?.receive({ id, type: 'response', payload });
    },
    accept() {
      const register = requests.find((request) => request.type === 'register')!;
      respond(register, { type: 'registered', payload: { 'client-key': 'approved-key' } });
    },
    pointerOpens(value: boolean) { open = value ? 'both' : 'control'; },
    dropOnPowerOff() { dropOnPowerOff = true; }
  };
}
