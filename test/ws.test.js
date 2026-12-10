'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const crypto = require('crypto');
const WS = require('../lib/ws');

/** Trame serveur (non masquée). */
function sframe(opcode, payload, fin = true) {
  const data = Buffer.from(payload);
  const head = data.length < 126 ? Buffer.from([(fin ? 0x80 : 0) | opcode, data.length]) : Buffer.from([(fin ? 0x80 : 0) | opcode, 126, data.length >> 8, data.length & 255]);
  return Buffer.concat([head, data]);
}

function server(onSocket) {
  const srv = http.createServer((req, res) => { res.writeHead(403); res.end(); });
  srv.on('upgrade', (req, sock) => {
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + WS.GUID).digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    onSocket(sock, req);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

test('trames : aller-retour masqué, longueurs 125 / 126+', () => {
  ['x', 'a'.repeat(125), 'b'.repeat(300), 'c'.repeat(70000)].forEach((s) => {
    const { frames, rest } = WS.parse(WS.frame(1, s));
    assert.strictEqual(rest.length, 0);
    assert.strictEqual(frames[0].payload.toString(), s);
  });
  const half = WS.frame(1, 'bonjour').subarray(0, 5);
  assert.deepStrictEqual(WS.parse(half).frames, []);
});

test('connexion : en-tête, envoi, messages fragmentés, ping, fermeture', async () => {
  let got = null;
  let headers = null;
  const pong = [];
  let gotPong;
  const pongP = new Promise((r) => { gotPong = r; });
  const srv = await server((sock, req) => {
    headers = req.headers;
    let buf = Buffer.alloc(0);
    sock.on('data', (c) => {
      buf = Buffer.concat([buf, c]);
      const r = WS.parse(buf);
      buf = Buffer.from(r.rest);
      r.frames.forEach((f) => {
        if (f.opcode === 1) {
          got = JSON.parse(f.payload.toString());
          sock.write(sframe(9, 'p'));
          sock.write(Buffer.concat([sframe(1, '{"action":"notifi', false), sframe(0, 'cation","n":1}')]));
        }
        if (f.opcode === 10) { pong.push(f.payload.toString()); gotPong(); }
      });
    });
  });
  const ws = WS.connect(`ws://127.0.0.1:${srv.address().port}/api/v16/ws/event`, { 'X-Fbx-App-Auth': 'sess' });
  await new Promise((r) => ws.on('open', r));
  ws.send({ action: 'register', events: ['a'] });
  const msg = await new Promise((r) => ws.on('message', r));
  assert.deepStrictEqual(msg, { action: 'notification', n: 1 });
  assert.deepStrictEqual(got, { action: 'register', events: ['a'] });
  assert.strictEqual(headers['x-fbx-app-auth'], 'sess');
  await pongP;
  assert.deepStrictEqual(pong, ['p']);
  const closed = new Promise((r) => ws.on('close', r));
  ws.close();
  assert.strictEqual(await closed, 'closed');
  srv.close();
});

test('refus HTTP (session expirée) : fermeture avec le code', async () => {
  const srv = http.createServer((req, res) => { res.writeHead(403); res.end(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const ws = WS.connect(`ws://127.0.0.1:${srv.address().port}/x`);
  ws.on('error', () => {});
  assert.strictEqual(await new Promise((r) => ws.on('close', r)), 'http_403');
  srv.close();
});
