// Finds the LG TVs on your network. The library itself starts from an address you know.
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';

const SEARCH = [
  'M-SEARCH * HTTP/1.1',
  'HOST: 239.255.255.250:1900',
  'MAN: "ssdp:discover"',
  'MX: 2',
  'ST: urn:lge-com:service:webos-second-screen:1',
  '', ''
].join('\r\n');

/** Reads the TV's name from its answer, or nothing when the answer is from another device. */
export function readAnswer(text) {
  const header = (name) => text.match(new RegExp(`^${name}:[ \\t]*(.+?)\\s*$`, 'im'))?.[1];
  if (!text.startsWith('HTTP/1.1 200') || !header('ST')?.includes('webos-second-screen')) return undefined;
  const name = header('DLNADeviceName\\.lge\\.com');
  try {
    return { name: name && decodeURIComponent(name) };
  } catch {
    return { name };
  }
}

/** Calls `onFound` with the address and name of each TV that answers. */
export function findTvs(onFound) {
  const addresses = Object.values(networkInterfaces()).flat()
    .filter((item) => item.family === 'IPv4' && !item.internal)
    .map((item) => item.address);
  for (const address of addresses) {
    const socket = createSocket('udp4');
    let done = false;
    const close = () => {
      if (done) return;
      done = true;
      socket.close();
    };
    // Some networks, such as a VPN, do not carry this kind of search.
    socket.on('error', close);
    socket.on('message', (data, from) => {
      const answer = readAnswer(data.toString());
      if (answer) onFound({ host: from.address, name: answer.name ?? from.address });
    });
    socket.bind(0, address, () => {
      try {
        socket.setMulticastInterface(address);
      } catch {
        return close();
      }
      socket.send(SEARCH, 1900, '239.255.255.250', (error) => { if (error) close(); });
      setTimeout(close, 4000);
    });
  }
}
