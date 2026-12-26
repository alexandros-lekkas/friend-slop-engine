import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { WebSocket } from 'ws';
import { attach } from '../src/party/local.ts';

const server = createServer((_, res) => res.end('vite'));
let at = '';
beforeAll(async () => {
  attach(server);
  // Another listener for upgrades, as Vite has for its own reloads.
  server.on('upgrade', (req, socket) => { if (req.url === '/hmr') socket.end('HTTP/1.1 418 Mine\r\n\r\n'); });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  at = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

function open(query: string, origin = `http://${at}`) {
  const ws = new WebSocket(`ws://${at}${query}`, { origin });
  const heard: any[] = [], waiting: (() => void)[] = [];
  ws.on('message', (d) => { heard.push(String(d) === 'pong' ? 'pong' : JSON.parse(String(d))); waiting.splice(0).forEach((f) => f()); });
  const closed = new Promise<number>((done) => { ws.on('close', done); ws.on('error', () => done(-1)); });
  const next = async (): Promise<any> => { while (!heard.length) await new Promise<void>((f) => waiting.push(f)); return heard.shift(); };
  return { ws, next, closed };
}

test('two players meet, talk through the referee, and one follows the other as the host', async () => {
  const a = open('/party/ws?room=ABCDE&new=1');
  expect(await a.next()).toMatchObject({ t: 'hi', seat: 0, host: 0 });
  const b = open('/party/ws?room=ABCDE');
  const hi = await b.next();
  expect(hi).toMatchObject({ t: 'hi', seat: 1, host: 0 });
  expect(await a.next()).toMatchObject({ t: 'seats', here: [[0, 1], [1, 1]] });
  b.ws.send(JSON.stringify({ t: 'signal', to: 0, line: 'x', data: { candidate: null } }));
  expect(await a.next()).toEqual({ t: 'signal', from: 1, line: 'x', data: { candidate: null } });
  b.ws.send('ping');
  expect(await b.next()).toBe('pong');
  const again = open(`/party/ws?room=ABCDE&token=${hi.token}`);
  expect(await again.next()).toMatchObject({ t: 'hi', seat: 1 });
  expect(await b.closed).toBe(4401);
  a.ws.close(1000);
  let m = await again.next();
  while (m.host !== 1) m = await again.next();
  expect(m).toMatchObject({ t: 'seats', host: 1, epoch: 2, here: [[1, 1]] });
  again.ws.close();
});

test('whoever may not come in hears why', async () => {
  const a = open('/party/ws?room=BBBBB');
  expect(await a.next()).toEqual({ t: 'no', why: 'none' });
  expect(await a.closed).toBe(4404);
  expect(await open('/party/ws?room=12345').closed).toBe(4400);
  expect(await open('/party/ws?room=BBBBB&new=1', 'https://elsewhere.example').closed).toBe(-1);
});

test('all other requests are left alone', async () => {
  expect(await (await fetch(`http://${at}/party/ice`)).json()).toEqual([]);
  expect(await (await fetch(`http://${at}/`)).text()).toBe('vite');
  const hmr = new WebSocket(`ws://${at}/hmr`);
  expect(await new Promise((done) => hmr.on('error', (e) => done(e.message)))).toMatch(/418/);
});
