import { buildRegister, buildRequest, buildSubscribe, buildUnsubscribe, readMessage, refusal, registeredKey, type Message, type Payload } from './core/index.js';
import { PairingError, RefusedError, UnreachableError, WebOSError } from './errors.js';
import type { Ports, Socket, SocketKind } from './ports.js';
import { createTv, type Subscription, type Tv } from './tv.js';

const CONNECT_TIMEOUT = 12_000;
const PAIRING_TIMEOUT = 60_000;
const REQUEST_TIMEOUT = 5_000;
const POINTER_URI = 'ssap://com.webos.service.networkinput/getPointerInputSocket';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

export interface ConnectOptions {
  key?: string;
  onPrompt?: () => void;
  /** Cancels setup or closes the connected session. */
  signal?: AbortSignal;
  /** Defaults to 5000 ms per command. */
  requestTimeout?: number;
  /** Override the transport or clock. */
  ports?: Partial<Ports>;
}

type Registration = {
  id: string;
  prompt?: () => void;
  prompted: boolean;
  resolve(key: string): void;
};

type Pending = {
  cancel(): void;
  resolve(payload: Payload): void;
  reject(reason: unknown): void;
  allowClose: boolean;
};

function controlUrl(host: string): URL {
  // Accept DNS names, IPv4, and bare or bracketed IPv6 addresses.
  const name = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  const url = new URL(`wss://${name}:3001`);
  if (url.port !== '3001' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new WebOSError('Expected a TV host name or IP address');
  }
  return url;
}

function pointerUrl(value: unknown, control: URL): string {
  if (typeof value !== 'string') throw new WebOSError('The TV did not return a pointer socket URL');
  const url = new URL(value);
  if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password) {
    throw new WebOSError('The TV returned an invalid pointer socket URL');
  }
  // The pointer socket belongs to the same TV, even if it reports a different name.
  url.hostname = control.hostname;
  return url.href;
}

export function createRemote(defaults: Ports) {
  return async function connect(host: string, options: ConnectOptions = {}): Promise<Tv> {
    options.signal?.throwIfAborted();
    const timeout = options.requestTimeout ?? REQUEST_TIMEOUT;
    if (!Number.isFinite(timeout) || timeout <= 0) throw new RangeError('requestTimeout must be positive');
    const url = controlUrl(host);
    const connection = new Connection({ ...defaults, ...options.ports }, timeout, options.signal);
    try {
      return await connection.start(url, options);
    } catch (error) {
      connection.close(error);
      throw error;
    }
  };
}

class Connection {
  #control?: Socket;
  #pointer?: Promise<Socket>;
  #sockets = new Set<Socket>();
  #stageReject?: (reason: unknown) => void;
  #registration?: Registration;
  #startupTimer?: () => void;
  #pending = new Map<string, Pending>();
  #subscriptions = new Map<string, (payload: Payload) => void>();
  #sequence = 0;
  #ended = false;
  #reason: unknown;
  #closed = deferred<void>();
  #abort = () => this.close(this.signal?.reason);

  constructor(private ports: Ports, private requestTimeout: number, private signal?: AbortSignal) {
    signal?.addEventListener('abort', this.#abort, { once: true });
  }

  async start(url: URL, options: ConnectOptions): Promise<Tv> {
    this.#arm(CONNECT_TIMEOUT, () => new UnreachableError('The TV did not answer during connection'));
    this.#control = await this.#dial(url.href, 'control', (error) => this.close(error, true));
    this.#ensureOpen();
    const key = await this.#register(options);

    this.#ensureOpen();
    this.#arm(CONNECT_TIMEOUT, () => new UnreachableError('The pointer socket did not connect'));
    await this.#openPointer(url);
    this.#ensureOpen();
    this.#startupTimer?.();
    this.#startupTimer = undefined;

    return createTv({
      key,
      closed: this.#closed.promise,
      close: () => this.close(),
      request: (uri, payload, allowClose) => this.#request(uri, payload, allowClose),
      subscribe: (uri, payload, listener) => this.#subscribe(uri, payload, listener),
      button: async (text) => {
        this.#ensureOpen();
        const pointer = await this.#openPointer(url);
        this.#ensureOpen();
        try {
          pointer.send(text);
        } catch (cause) {
          this.#pointer = undefined;
          pointer.close();
          throw new UnreachableError('Could not send to the pointer socket', { cause });
        }
      }
    });
  }

  #ensureOpen() {
    if (this.#ended) throw this.#reason;
  }

  #arm(ms: number, error: () => WebOSError) {
    this.#startupTimer?.();
    this.#startupTimer = this.ports.clock.after(ms, () => this.close(error()));
  }

  #dial(url: string, kind: SocketKind, lost: (error: UnreachableError) => void): Promise<Socket> {
    const { promise, resolve, reject } = deferred<Socket>();
    const fail = (error: UnreachableError) => {
      cancel();
      reject(error);
      lost(error);
    };
    let socket: Socket | undefined;
    const cancel = this.ports.clock.after(CONNECT_TIMEOUT, () => {
      fail(new UnreachableError(`The ${kind} socket did not connect`));
      socket?.close();
    });
    this.#stageReject = (reason) => {
      cancel();
      reject(reason);
    };
    try {
      const opened = this.ports.webSocket(url, kind, {
        ready: () => {
          cancel();
          resolve(opened);
        },
        message: (text) => {
          if (kind === 'control') this.#receive(text);
        },
        closed: (cause) => {
          this.#sockets.delete(opened);
          fail(new UnreachableError(`The ${kind} socket closed`, { cause }));
        }
      });
      socket = opened;
      // A custom factory may have aborted the signal while constructing the socket.
      if (this.#ended) socket.close();
      else this.#sockets.add(socket);
    } catch (cause) {
      fail(new UnreachableError(`Could not open the ${kind} socket`, { cause }));
    }
    return promise;
  }

  /** The button socket is silent between presses, so a proxy may drop it. The next press opens a new one. */
  #openPointer(control: URL): Promise<Socket> {
    if (this.#pointer) return this.#pointer;
    // Declared before the callback that reads it: scriptc cannot compile a closure over a later const.
    let opening: Promise<Socket> | undefined;
    const drop = () => {
      if (this.#pointer === opening) this.#pointer = undefined;
    };
    opening = this.#dialPointer(control, drop);
    opening.catch(drop);
    this.#pointer = opening;
    return opening;
  }

  async #dialPointer(control: URL, lost: () => void): Promise<Socket> {
    const { socketPath } = await this.#request(POINTER_URI);
    this.#ensureOpen();
    return this.#dial(pointerUrl(socketPath, control), 'pointer', lost);
  }

  #register({ key, onPrompt }: ConnectOptions): Promise<string> {
    const { promise, resolve, reject } = deferred<string>();
    const id = this.#nextId();
    this.#stageReject = reject;
    this.#registration = { id, prompt: onPrompt, prompted: false, resolve };
    try {
      this.#control!.send(buildRegister(id, key));
    } catch (cause) {
      this.close(new UnreachableError('Could not send the registration request', { cause }));
    }
    return promise;
  }

  #receive(text: string) {
    if (this.#ended) return;
    const message = readMessage(text);
    if (!message) return;

    const registration = this.#registration;
    if (registration && (!message.id || message.id === registration.id)) {
      this.#readRegistration(message, registration);
      return;
    }

    if (!message.id || (message.type !== 'response' && message.type !== 'error')) return;
    const { id, payload = {} } = message;
    const pending = this.#pending.get(id);
    if (pending) {
      this.#pending.delete(id);
      pending.cancel();
      const denied = refusal(message);
      if (denied) pending.reject(new RefusedError(denied));
      else pending.resolve(payload);
    } else if (this.#subscriptions.has(id)) {
      // Several frames may arrive together. Let consumers of the first reply run before updates.
      queueMicrotask(() => {
        try {
          this.#subscriptions.get(id)?.(payload);
        } catch (error) {
          this.close(error);
        }
      });
    }
  }

  #readRegistration(message: Message, registration: Registration) {
    const denied = refusal(message);
    if (denied) {
      this.close(new RefusedError(denied));
      return;
    }
    if (message.type === 'registered') {
      const key = registeredKey(message);
      if (!key) {
        this.close(new PairingError('The TV registered without returning a key'));
        return;
      }
      this.#registration = undefined;
      this.#stageReject = undefined;
      registration.resolve(key);
    } else if (message.payload?.pairingType === 'PROMPT' && !registration.prompted) {
      registration.prompted = true;
      this.#arm(PAIRING_TIMEOUT, () => new PairingError('On-screen approval timed out'));
      try {
        registration.prompt?.();
      } catch (error) {
        this.close(error);
      }
    }
  }

  #nextId(): string {
    return `webos-${++this.#sequence}`;
  }

  async #request(uri: string, payload?: Payload, allowClose = false): Promise<Payload> {
    this.#ensureOpen();
    const { promise, resolve, reject } = deferred<Payload>();
    const id = this.#nextId();
    this.#sendPending(id, uri, buildRequest(id, uri, payload), { resolve, reject, allowClose });
    return promise;
  }

  #subscribe(uri: string, payload: Payload | undefined, listener: (payload: Payload) => void): Promise<Subscription> {
    return new Promise((resolve, reject) => {
      this.#ensureOpen();
      const id = this.#nextId();
      this.#sendPending(id, uri, buildSubscribe(id, uri, payload), {
        allowClose: false,
        reject,
        resolve: (first) => {
          this.#subscriptions.set(id, listener);
          resolve({
            first,
            unsubscribe: () => {
              if (this.#subscriptions.delete(id)) this.#sendControl(buildUnsubscribe(id));
            }
          });
        }
      }, () => this.#sendControl(buildUnsubscribe(id)));
    });
  }

  #sendPending(id: string, uri: string, message: string, pending: Omit<Pending, 'cancel'>, onTimeout?: () => void) {
    // A payload getter or toJSON may have closed the session during encoding.
    this.#ensureOpen();
    const cancel = this.ports.clock.after(this.requestTimeout, () => {
      this.#pending.delete(id);
      pending.reject(new UnreachableError(`The TV did not answer ${uri} within ${this.requestTimeout} ms`));
      onTimeout?.();
    });
    this.#pending.set(id, { ...pending, cancel });
    this.#sendControl(message);
  }

  #sendControl(message: string) {
    try {
      this.#control!.send(message);
    } catch (cause) {
      this.close(new UnreachableError('Could not send to the control socket', { cause }));
    }
  }

  close(reason: unknown = new UnreachableError('The connection is closed'), peerClosed = false) {
    if (this.#ended) return;
    this.#ended = true;
    this.#reason = reason;
    this.signal?.removeEventListener('abort', this.#abort);
    this.#startupTimer?.();
    this.#startupTimer = undefined;
    this.#stageReject?.(reason);
    this.#stageReject = undefined;
    this.#registration = undefined;
    for (const pending of this.#pending.values()) {
      pending.cancel();
      if (peerClosed && pending.allowClose) pending.resolve({});
      else pending.reject(reason);
    }
    this.#pending.clear();
    this.#subscriptions.clear();
    for (const socket of this.#sockets) {
      try {
        socket.close();
      } catch {
        // A transport failure must not prevent the other socket from closing.
      }
    }
    this.#sockets.clear();
    this.#control = this.#pointer = undefined;
    this.#closed.resolve();
  }
}
