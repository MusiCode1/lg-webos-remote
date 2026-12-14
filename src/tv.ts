import { buildButton, buildClick, buildMove, buildScroll, readVolume, type Payload, type Volume } from './core/index.js';
import { WebOSError } from './errors.js';

export type MediaAction = 'play' | 'pause' | 'stop' | 'rewind' | 'fastForward';

export interface LaunchOptions {
  contentId?: string;
  params?: Payload;
}

export interface Subscription {
  /** The payload from the TV's first reply. */
  readonly first: Payload;
  unsubscribe(): void;
}

export interface Tv {
  readonly key: string;
  /** Resolves on local close, abort, or loss of the control socket. */
  readonly closed: Promise<void>;
  close(): void;
  call(uri: string, payload?: Payload): Promise<Payload>;
  /** Resolve with the first reply and call the listener for subsequent replies. */
  subscribe(uri: string, payload: Payload | undefined, listener: (payload: Payload) => void): Promise<Subscription>;
  press(name: string): Promise<void>;
  /** Moves the pointer by one relative step, up to ±64 on each axis. The TV ignores larger steps. */
  move(dx: number, dy: number): Promise<void>;
  /** Clicks where the pointer is. */
  click(): Promise<void>;
  scroll(dx: number, dy: number): Promise<void>;
  volume(): Promise<Volume>;
  setVolume(volume: number): Promise<void>;
  volumeUp(): Promise<void>;
  volumeDown(): Promise<void>;
  setMute(mute: boolean): Promise<void>;
  media(action: MediaAction): Promise<void>;
  launch(id: string, options?: LaunchOptions): Promise<void>;
  closeApp(id: string): Promise<void>;
  foregroundApp(): Promise<Payload>;
  listApps(): Promise<Payload[]>;
  sendText(text: string): Promise<void>;
  sendEnter(): Promise<void>;
  sendDelete(): Promise<void>;
  toast(message: string): Promise<void>;
  screenshot(): Promise<string>;
  turnOff(): Promise<void>;
}

interface TvConnection {
  key: string;
  closed: Promise<void>;
  close(): void;
  request(uri: string, payload?: Payload, allowClose?: boolean): Promise<Payload>;
  subscribe: Tv['subscribe'];
  button(text: string): Promise<void>;
}

export function createTv({ key, closed, close, request, subscribe, button }: TvConnection): Tv {
  const command = async (uri: string, payload?: Payload) => { await request(`ssap://${uri}`, payload); };
  return {
    key,
    closed,
    close,
    call: (uri, payload) => request(uri, payload),
    subscribe,
    async press(name) { await button(buildButton(name)); },
    async move(dx, dy) { await button(buildMove(dx, dy)); },
    async click() { await button(buildClick()); },
    async scroll(dx, dy) { await button(buildScroll(dx, dy)); },
    async volume() { return readVolume(await request('ssap://audio/getVolume')); },
    setVolume: (volume) => command('audio/setVolume', { volume: Math.max(0, Math.min(100, volume)) }),
    volumeUp: () => command('audio/volumeUp'),
    volumeDown: () => command('audio/volumeDown'),
    setMute: (mute) => command('audio/setMute', { mute }),
    media: (action) => command(`media.controls/${action}`),
    launch: (id, options) => command('system.launcher/launch', { ...options, id }),
    closeApp: (id) => command('system.launcher/close', { id }),
    foregroundApp: () => request('ssap://com.webos.applicationManager/getForegroundAppInfo'),
    async listApps() {
      const { apps } = await request('ssap://com.webos.applicationManager/listApps');
      if (!Array.isArray(apps)) throw new WebOSError('The TV did not return an app list');
      return apps;
    },
    sendText: (text) => command('com.webos.service.ime/insertText', { text, replace: 0 }),
    sendEnter: () => command('com.webos.service.ime/sendEnterKey'),
    sendDelete: () => command('com.webos.service.ime/deleteCharacters', { count: 1 }),
    toast: (message) => command('system.notifications/createToast', { message }),
    async screenshot() {
      const { imageUri } = await request('ssap://tv/executeOneShot');
      if (typeof imageUri !== 'string' || !imageUri) throw new WebOSError('The TV did not return a screenshot URL');
      return imageUri;
    },
    async turnOff() { await request('ssap://system/turnOff', undefined, true); }
  };
}
