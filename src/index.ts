import { createRemote } from './connect.js';
import { nodeWebSocket } from './node/ports.js';
import { systemClock } from './ports.js';

export * from './public.js';

export const connect = createRemote({ webSocket: nodeWebSocket, clock: systemClock });
