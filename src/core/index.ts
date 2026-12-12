import { REGISTRATION_PAYLOAD } from './manifest.js';

export type Payload = Record<string, unknown>;

export interface Message {
  type: string;
  id?: string;
  payload?: Payload;
  error?: string;
}

export interface Volume {
  volume: number | null;
  muted: boolean;
}

function record(value: unknown): Payload | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Payload : undefined;
}

export function readMessage(text: string): Message | undefined {
  try {
    const value = record(JSON.parse(text));
    if (typeof value?.type !== 'string') return undefined;
    return {
      type: value.type,
      id: typeof value.id === 'string' ? value.id : undefined,
      payload: record(value.payload),
      error: typeof value.error === 'string' ? value.error : undefined
    };
  } catch {
    return undefined;
  }
}

export function buildRegister(id: string, key?: string): string {
  return JSON.stringify({
    id,
    type: 'register',
    payload: { ...REGISTRATION_PAYLOAD, pairingType: 'PROMPT', 'client-key': key }
  });
}

export function buildRequest(id: string, uri: string, payload?: Payload): string {
  return JSON.stringify({ id, type: 'request', uri, payload });
}

export function buildButton(name: string): string {
  if (!name || /[\r\n]/.test(name)) throw new RangeError('Expected a single button name');
  return `type:button\nname:${name}\n\n`;
}

const MAX_POINTER_STEP = 500;

function pointerDelta(value: number, name: string): number {
  if (!Number.isFinite(value) || Math.abs(value) > MAX_POINTER_STEP) {
    throw new RangeError(`Expected ${name} between -${MAX_POINTER_STEP} and ${MAX_POINTER_STEP}`);
  }
  return Math.round(value);
}

/** Moves the pointer relative to where it is. The TV clamps it at the screen edges. */
export function buildMove(dx: number, dy: number): string {
  return `type:move\ndx:${pointerDelta(dx, 'dx')}\ndy:${pointerDelta(dy, 'dy')}\ndown:0\n\n`;
}

/** Clicks where the pointer is. */
export function buildClick(): string {
  return 'type:click\n\n';
}

export function buildScroll(dx: number, dy: number): string {
  return `type:scroll\ndx:${pointerDelta(dx, 'dx')}\ndy:${pointerDelta(dy, 'dy')}\n\n`;
}

export function registeredKey(message: Message): string | undefined {
  const key = message.payload?.['client-key'];
  return message.type === 'registered' && typeof key === 'string' && key ? key : undefined;
}

export function refusal(message: Message): string | undefined {
  if (message.type !== 'error' && message.payload?.returnValue !== false) return undefined;
  const detail = message.error ?? message.payload?.errorText;
  return typeof detail === 'string' && detail ? detail : 'The TV refused the request';
}

export function readVolume(payload: Payload): Volume {
  const status = record(payload.volumeStatus) ?? payload;
  return {
    volume: typeof status.volume === 'number' && status.volume >= 0 ? status.volume : null,
    muted: Boolean(status.muteStatus ?? status.muted ?? status.mute)
  };
}
