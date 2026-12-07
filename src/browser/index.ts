import { createRemote } from '../connect.js';
import { systemClock } from '../ports.js';
import { browserWebSocket } from './ports.js';

export * from '../public.js';
export { browserWebSocket, type BrowserWebSocketOptions } from './ports.js';

export const connect = createRemote({ webSocket: browserWebSocket(), clock: systemClock });
