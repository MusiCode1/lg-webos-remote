export type SocketKind = 'control' | 'pointer';

export interface Socket {
  send(text: string): void;
  /** Closes the socket even while it is connecting. */
  close(): void;
}

export interface SocketEvents {
  ready(): void;
  message(text: string): void;
  closed(cause?: unknown): void;
}

/** Returns the socket immediately and reports its events asynchronously. */
export type WebSocketPort = (url: string, kind: SocketKind, events: SocketEvents) => Socket;

export interface ClockPort {
  /** Schedules a callback and returns a function that cancels it. */
  after(ms: number, callback: () => void): () => void;
}

export interface Ports {
  webSocket: WebSocketPort;
  clock: ClockPort;
}

export const systemClock: ClockPort = {
  after(ms, callback) {
    const timer = setTimeout(callback, ms);
    return () => clearTimeout(timer);
  }
};
