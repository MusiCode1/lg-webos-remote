import type { SocketKind, WebSocketPort } from '../ports.js';

export interface BrowserWebSocketOptions {
  /** Maps each TV URL to its browser-facing WebSocket. */
  create?: (url: string, kind: SocketKind) => WebSocket;
  /** When supplied, both sockets become ready only after this message arrives. */
  readyMessage?: (text: string) => boolean;
}

export function browserWebSocket({
  create = (url) => new WebSocket(url),
  readyMessage
}: BrowserWebSocketOptions = {}): WebSocketPort {
  return (url, kind, events) => {
    const socket = create(url, kind);
    let ready = false;
    const markReady = () => {
      if (ready) return;
      ready = true;
      events.ready();
    };
    if (!readyMessage) socket.addEventListener('open', markReady);
    socket.addEventListener('message', ({ data }) => {
      if (typeof data !== 'string') return;
      if (readyMessage?.(data)) markReady();
      else if (ready) events.message(data);
    });
    socket.addEventListener('error', (event) => events.closed(event));
    socket.addEventListener('close', ({ code, reason }) => {
      events.closed(new Error(reason || `WebSocket closed with code ${code}`));
    });
    return {
      send(text) {
        if (socket.readyState !== 1) throw new Error('WebSocket is not open');
        socket.send(text);
      },
      close: () => socket.close()
    };
  };
}
