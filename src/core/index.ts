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

/**
 * The largest step the TV applies in one message. Measured on webOS 7: steps of 65 move the pointer,
 * and steps of 66 or more are ignored without an error.
 */
export const MAX_POINTER_STEP = 64;
/** The largest total that `splitPointer` accepts in one call. */
export const MAX_POINTER_MOVE = 500;

function pointerStep(value: number, name: string): number {
  if (!Number.isInteger(value) || Math.abs(value) > MAX_POINTER_STEP) {
    throw new RangeError(`Expected ${name} to be an integer between -${MAX_POINTER_STEP} and ${MAX_POINTER_STEP}`);
  }
  return value;
}

/** Moves the pointer by one step, relative to where it is. The TV keeps it inside the screen. */
export function buildMove(dx: number, dy: number): string {
  return `type:move\ndx:${pointerStep(dx, 'dx')}\ndy:${pointerStep(dy, 'dy')}\ndown:0\n\n`;
}

/** Clicks where the pointer is. */
export function buildClick(): string {
  return 'type:click\n\n';
}

export function buildScroll(dx: number, dy: number): string {
  return `type:scroll\ndx:${pointerStep(dx, 'dx')}\ndy:${pointerStep(dy, 'dy')}\n\n`;
}

/** Rounds a relative move and splits it into steps the TV applies. */
export function splitPointer(dx: number, dy: number): Array<[number, number]> {
  for (const [name, value] of [['dx', dx], ['dy', dy]] as const) {
    if (!Number.isFinite(value) || Math.abs(value) > MAX_POINTER_MOVE) {
      throw new RangeError(`Expected ${name} between -${MAX_POINTER_MOVE} and ${MAX_POINTER_MOVE}`);
    }
  }
  const clamp = (value: number) => Math.max(-MAX_POINTER_STEP, Math.min(MAX_POINTER_STEP, value));
  let x = Math.round(dx);
  let y = Math.round(dy);
  const steps: Array<[number, number]> = [];
  do {
    const step: [number, number] = [clamp(x), clamp(y)];
    steps.push(step);
    x -= step[0];
    y -= step[1];
  } while (x !== 0 || y !== 0);
  return steps;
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
