import { REGISTRATION_PAYLOAD } from './constants';
import type { WebOSMessage } from './types';

/** החלק הטהור של הפרוטוקול: בניית הודעות ופענוחן, בלי חיבור. */

export function buildRegister(key?: string): WebOSMessage {
    return { type: 'register', payload: { ...REGISTRATION_PAYLOAD, pairingType: 'PROMPT', 'client-key': key } };
}

export type WebOSMeaning = { kind: 'registered'; key: string } | { kind: 'prompt' } | { kind: 'other' };

export function readMessage(message: { type?: string; payload?: any }): WebOSMeaning {
    const key = message.payload?.['client-key'];
    if (message.type === 'registered' && key) return { kind: 'registered', key };
    if (message.type !== 'registered' && message.payload?.pairingType === 'PROMPT') return { kind: 'prompt' };
    return { kind: 'other' };
}

/** מה שהדפדפן מקבל במקום מפתח חיבור שנשמר בשרת. */
export const STORED_KEY = 'stored';

function parse(text: string): any {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

/** בדרך למסך: מוסיף לבקשת הרישום את המפתח ששמור בשרת. */
export function addKey(text: string, key: string | undefined): string {
    const message = parse(text);
    if (!key || message?.type !== 'register') return text;
    return JSON.stringify({ ...message, payload: { ...message.payload, 'client-key': key } });
}

/** בדרך לדפדפן: מוציא את המפתח שהמסך נתן. */
export function takeKey(text: string): { text: string; key?: string } {
    const message = parse(text);
    const meaning = message ? readMessage(message) : { kind: 'other' as const };
    if (meaning.kind !== 'registered') return { text };
    return { text: JSON.stringify({ ...message, payload: { ...message.payload, 'client-key': STORED_KEY } }), key: meaning.key };
}
