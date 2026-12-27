# lg-webos-remote

Control an LG webOS TV over your local network. Pair once, keep the key, and use the same connection for the remote buttons, volume, apps and media.

The library uses ESM and TypeScript. It supports Node.js 22.12 or later, Bun, and browser builds. The Node.js entry point uses `ws`. Bun and browser builds use their native WebSocket APIs.

![The demo: a remote control, text entry, and the TV's apps](https://raw.githubusercontent.com/MusiCode1/lg-webos-remote/main/docs/demo-light.png)

<p>
  <img src="https://raw.githubusercontent.com/MusiCode1/lg-webos-remote/main/docs/demo-dark.png" width="74%" alt="The demo in dark mode">
  <img src="https://raw.githubusercontent.com/MusiCode1/lg-webos-remote/main/docs/demo-phone.png" width="21%" alt="The demo in a narrow window">
</p>

## Try it

The pictures show the demo, a remote control that opens in the browser:

```bash
npx lg-webos-remote
```

Open the address it prints, on the computer or on your phone, choose your TV, and approve the remote on the TV's screen. The demo finds TVs that are on and on the same network. It keeps the key it gets from the TV in `.lg-webos-remote.json` in your home folder, so you approve it once. There is no password, so anyone on your network can use the page. To keep it to this computer, set `HOST=localhost`. To use another port, set `PORT`.

The code is in [examples/demo](https://github.com/MusiCode1/lg-webos-remote/tree/main/examples/demo).

## Install

```bash
npm install lg-webos-remote
```

## Pair and connect

Use your TV's IP address or host name. The library does not search for TVs. Turn on the TV and allow the connection when the approval prompt appears.

```js
import { connect } from 'lg-webos-remote';

const tv = await connect('192.0.2.42', {
  key: process.env.TV_KEY,
  onPrompt: () => console.log('Approve this remote on the TV')
});

try {
  // On first pairing, save tv.key in a private local store for next time.
  await tv.press('HOME');
  console.log(await tv.volume());
  await tv.launch('youtube.leanback.v4');
} finally {
  tv.close();
}
```

Pass the saved `tv.key` as `key` on your next connection. The key grants access to the TV, so keep it out of logs and shared configuration. `connect()` resolves once the control and button sockets are both ready. Await `tv.closed` to learn when the control socket disconnects or when the session is closed locally. If only the button socket drops, the session stays open and the next `press()` opens a new one.

## Commands

| Method | |
|---|---|
| `press(name)` | Send a button, such as `HOME`, `UP`, `ENTER` or `BACK`. Resolves when sent. |
| `move(dx, dy)`, `click()`, `scroll(dx, dy)` | Move the pointer by one relative step, click where it is, or scroll. Values are rounded, and each must be between -64 and 64: a webOS 7 TV ignored larger steps without an error. For a longer move, send several steps. The TV shows the pointer after a move and keeps it at the screen edges. |
| `volume()` | Get `{ volume, muted }`. Volume is `null` if it is unavailable. |
| `setVolume(level)`, `volumeUp()`, `volumeDown()` | Set a level from 0 to 100 or change it by one step. |
| `setMute(mute)` | Set mute on or off. |
| `media(action)` | `play`, `pause`, `stop`, `rewind` or `fastForward`. |
| `launch(id, { contentId, params }?)`, `closeApp(id)` | Open or close an app by its webOS ID. |
| `listApps()`, `foregroundApp()` | Get the installed apps or the active app's metadata. |
| `sendText(text)`, `sendDelete()`, `sendEnter()` | Insert text, delete one character, or submit the active text field. |
| `toast(message)` | Display a notification. |
| `screenshot()` | Get the image URL returned by the TV. |
| `turnOff()` | Power off. A remote disconnect before the acknowledgement also counts as success. |
| `call(uri, payload?)` | Send any SSAP request and return the response payload. |
| `close()` | Close both sockets and reject outstanding commands. |

For a command with no convenience method:

```js
const inputs = await tv.call('ssap://tv/getExternalInputList');
```

## Subscriptions

Use `tv.subscribe(uri, payload, listener)` for SSAP endpoints that publish updates. For example, on TVs that support power-state updates:

```js
const power = await tv.subscribe(
  'ssap://com.webos.service.tvpower/power/getPowerState',
  undefined,
  (update) => console.log(update.state)
);
console.log(power.first.state);

// When you no longer need updates:
power.unsubscribe();
```

The first reply resolves the subscription and later payloads reach the listener. The same timeout and refusal errors as `call()` apply to the first reply. Closing the connection ends all its subscriptions. Await `tv.closed` to detect a disconnect.

## Options and errors

| Option | |
|---|---|
| `key` | Saved connection key. Omit it for first pairing. |
| `onPrompt` | Called once when the TV asks for approval. |
| `signal` | An `AbortSignal`. Cancel setup or end an active connection with it. |
| `requestTimeout` | Per-command timeout in milliseconds. Defaults to 5000. |
| `ports` | Override the WebSocket transport, the clock, or both. |

Connection and initial registration have 12 seconds. Once the prompt arrives, approval has 60 seconds. Opening the pointer socket after registration has its own 12-second limit.

| Error | |
|---|---|
| `UnreachableError` | The socket could not connect, closed, or the TV did not answer in time. |
| `RefusedError` | The TV rejected registration or a command. |
| `PairingError` | On-screen approval expired or registration did not return a key. |

These errors extend `WebOSError`. A cancelled operation rejects with the abort signal's reason.

## Use from a browser

Browsers validate the TV's certificate and apply their usual page security rules. Use a server that can reach the TV and forward both WebSockets. The example uses a server that waits for its upstream TV socket to open, then sends a `proxy_connected` message on that browser socket.

```js
import { browserWebSocket, connect } from 'lg-webos-remote/browser';

const webSocket = browserWebSocket({
  create(target) {
    const url = new URL('/ws', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('targetUrl', target);
    return new WebSocket(url);
  },
  readyMessage(text) {
    return text === '{"type":"proxy_connected"}';
  }
});

const tv = await connect('192.0.2.42', { ports: { webSocket } });
await tv.press('HOME');
```

Keep TV keys on the server in a browser deployment. Inject the saved key when forwarding registration to the TV. Save the returned key before forwarding the registered response, and replace it with a non-secret marker. Restrict the proxy to the TVs and authenticated clients it should serve.

## Going deeper

The `lg-webos-remote/core` entry point has the pure protocol functions for registration, requests and response decoding. With `createRemote({ webSocket, clock })`, you can supply your own defaults for both ports.

webOS model and firmware determine which commands and button names are available. Node and Bun accept the TV's self-signed certificate for its own WebSocket connection. Use a trusted local network. Powering a TV back on from standby depends on the network and device setup and is outside this API.

The automated tests use a simulated TV. CI also imports the packed package in Node and Bun, and builds its browser bundle.

## Development checks

Use a current Node 22.x release (22.14 or newer) and Bun 1.3.14 for the development checks.
Run `npm ci`, then `npm run check`. To enable local Git checks, run `npm run hooks:install`.
This sets the repository's hooks path for all linked worktrees and refuses to replace
existing hooks. Each worktree needs matching dependencies. To uninstall, check that
`git config --local core.hooksPath` prints `quality/hooks` before running
`git config --local --unset core.hooksPath`.

The commit hook checks the staged snapshot, including the core boundary. The push
hook checks the outgoing revision with ESLint, TypeScript, dependency analysis
and the contract tests. Keep the entry points and mutations in `quality/project.mjs`
in sync with the package exports, binary, examples and tests. Review changes to
the checks, test targets, exclusions and Knip inventory in `quality/baseline.json`.
Knip lists added and removed findings separately by path, kind and symbol.
Inspect consumers before removing exports. Unclassified files, broken tools,
forbidden imports and failed tests stop the check.

The production graph covers Node, Bun, browser, core and demo entries.
The demo uses `readAnswer` locally. Package smoke tests use the executable
and esbuild from a temporary consumer project. Mutation tests exercise zero
volume, cancellation during serialization, pointer replacement and late app lists.

### On-demand review

From a clean checkout, run `npm run review` or set `REVIEW_BASE` to a full commit
SHA to compare changes. CI retains `.quality-output/review.json` for 14 days.
The report includes the Git inventory, both Knip graphs, imports, policy changes,
mutation targets and branch coverage. Coverage measures the Bun behavior suite
on instrumented source. Unloaded modules have zero observed hits. Compiled
JavaScript is tested separately. HTML scripts and external clients are outside
the instrumented graph.

Review the recorded commit alongside the report. Trace decisions from each entry
to observable effects, including cancellation, failure, late replies and cleanup.
Check moved files, duplicate decisions and ignored core outputs. Document a call
path, counterexample, expected and actual effects, control and regression test
for each confirmed issue. The command runs locally and calls no model.

## License

MIT
