import { browserWebSocket } from './browser/ports.js';
import { createRemote } from './connect.js';
import { systemClock } from './ports.js';

export * from './public.js';

type BunWebSocket = new (url: string, options: { tls: { rejectUnauthorized: boolean } }) => WebSocket;

const NativeWebSocket = WebSocket as unknown as BunWebSocket;

export const connect = createRemote({
  webSocket: browserWebSocket({
    create: (url) => new NativeWebSocket(url, { tls: { rejectUnauthorized: false } })
  }),
  clock: systemClock
});
