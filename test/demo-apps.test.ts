import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { settle } from './fake.js';

const page = readFileSync(new URL('../examples/demo/index.html', import.meta.url), 'utf8');
const script = /<script type="module">([\s\S]+?)<\/script>/.exec(page)![1]!;

// Exercise the real polling loop with deferred app replies, without real timers or TVs.
function demo() {
  let host: string | null = 'A';
  let refresh!: () => Promise<void>;
  const replies: Array<ReturnType<typeof Promise.withResolvers<Response>>> = [];
  const apps = {
    textContent: '',
    replaceChildren(...buttons: { textContent: string }[]) {
      this.textContent = buttons.map((button) => button.textContent).join();
    }
  };
  const element = { dataset: {}, replaceChildren() {}, setAttribute() {}, querySelector: () => ({ setAttribute() {} }) };
  runInNewContext(script, {
    document: {
      getElementById: (id: string) => id === 'apps' ? apps : element,
      querySelectorAll: () => [],
      createElement: () => ({})
    },
    addEventListener() {},
    setInterval(callback: typeof refresh) { refresh = callback; },
    fetch(path: string) {
      if (path === '/api/state') return Response.json({ host, phase: host ? 'connected' : 'idle', found: [], saved: [] });
      if (path !== '/api/apps') throw new Error('unexpected request ' + path);
      const reply = Promise.withResolvers<Response>();
      replies.push(reply);
      return reply.promise;
    }
  });
  return { apps, replies, async poll(next: string | null) { host = next; await refresh(); } };
}

for (const disconnect of [false, true]) {
  for (const lateError of [false, true]) {
    test(`app list follows the new TV (disconnect=${disconnect}, old error=${lateError})`, async () => {
      const { apps, replies, poll } = demo();
      await settle();
      expect(replies).toHaveLength(1);
      if (disconnect) await poll(null);
      await poll('B');
      await poll('B');
      expect(replies).toHaveLength(2);
      replies[1]!.resolve(Response.json([{ id: 'b', title: 'TV B' }]));
      await settle();
      expect(apps.textContent).toBe('TV B');
      if (lateError) replies[0]!.reject(new Error('old error'));
      else replies[0]!.resolve(Response.json([{ id: 'a', title: 'TV A' }]));
      await settle();
      expect(apps.textContent).toBe('TV B');
    });
  }
}
