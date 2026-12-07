import WebSocket from 'ws';
import type { WebSocketPort } from '../ports.js';

export const nodeWebSocket: WebSocketPort = (url, _kind, events) => {
  // TVs commonly use a self-signed certificate. Scope the TLS setting to this socket.
  const socket = new WebSocket(url, { rejectUnauthorized: false });
  socket.on('open', events.ready);
  socket.on('message', (data, binary) => {
    if (!binary) events.message(data.toString());
  });
  socket.on('error', events.closed);
  socket.on('close', (code) => events.closed(new Error(`WebSocket closed with code ${code}`)));
  return {
    send(text) {
      if (socket.readyState !== WebSocket.OPEN) throw new Error('WebSocket is not open');
      socket.send(text);
    },
    close: () => socket.close()
  };
};
