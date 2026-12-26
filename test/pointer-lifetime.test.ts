import { expect, test } from 'bun:test';
import { fakeTv, HOST, SOCKET_URI } from './fake.js';

// A transport can report both error and close for the same socket. Explore
// each boundary between losing A, requesting B, opening B and sending again.
test('a late close of pointer A cannot clear its replacement B', async () => {
  for (const timing of ['before', 'opening', 'ready', 'never'] as const) {
    const fake = fakeTv();
    const tv = await fake.connect(HOST);
    try {
      const first = fake.sockets.pointer!;
      first.close();
      if (timing === 'before') first.repeatClose();
      const press = tv.press('HOME');
      if (timing === 'opening') first.repeatClose();
      await press;
      const second = fake.sockets.pointer!;
      expect(second).not.toBe(first);
      if (timing === 'ready') first.repeatClose();
      await tv.press('ENTER');
      expect(fake.sockets.pointer).toBe(second);
      expect(fake.requests.filter(({ uri }) => uri === SOCKET_URI)).toHaveLength(2);
      expect(second.sent).toEqual(['type:button\nname:HOME\n\n', 'type:button\nname:ENTER\n\n']);
    } finally {
      tv.close();
      await tv.closed;
      expect(fake.clock.size).toBe(0);
    }
  }
});
