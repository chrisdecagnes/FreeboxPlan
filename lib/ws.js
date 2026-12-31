'use strict';

/**
 * Client WebSocket minimal (RFC 6455), sans dépendance : juste ce qu'il faut pour
 * l'API d'événements de Freebox OS (messages texte JSON, ping/pong, fermeture).
 *
 *   const ws = connect('ws://mafreebox.freebox.fr/api/v16/ws/event', { 'X-Fbx-App-Auth': token });
 *   ws.on('open', …); ws.on('message', (obj) => …); ws.on('close', …); ws.send({ … });
 */
const http = require('http');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** Trame client (toujours masquée). */
function frame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload || '');
  const len = data.length;
  const head = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
  head[0] = 0x80 | opcode;
  if (len < 126) head[1] = 0x80 | len;
  else if (len < 65536) { head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); } else { head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2); }
  const mask = crypto.randomBytes(4);
  const body = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) body[i] = data[i] ^ mask[i % 4];
  return Buffer.concat([head, mask, body]);
}

/**
 * Découpe un tampon en trames. Renvoie { frames: [{ fin, opcode, payload }], rest }.
 * Accepte les trames masquées ou non (le serveur n'en masque pas, les tests si).
 */
function parse(buf) {
  const frames = [];
  let off = 0;
  for (;;) {
    if (buf.length - off < 2) break;
    const b0 = buf[off];
    const b1 = buf[off + 1];
    let len = b1 & 0x7f;
    let p = off + 2;
    if (len === 126) { if (buf.length - p < 2) break; len = buf.readUInt16BE(p); p += 2; } else if (len === 127) {
      if (buf.length - p < 8) break;
      len = Number(buf.readBigUInt64BE(p)); p += 8;
    }
    const masked = (b1 & 0x80) !== 0;
    let mask = null;
    if (masked) { if (buf.length - p < 4) break; mask = buf.subarray(p, p + 4); p += 4; }
    if (buf.length - p < len) break;
    let payload = Buffer.from(buf.subarray(p, p + len));
    if (mask) for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
    frames.push({ fin: (b0 & 0x80) !== 0, opcode: b0 & 0x0f, payload });
    off = p + len;
    payload = null;
  }
  return { frames, rest: buf.subarray(off) };
}

function connect(url, headers = {}, { timeout = 10000 } = {}) {
  const ee = new EventEmitter();
  const u = new URL(url);
  const key = crypto.randomBytes(16).toString('base64');
  let socket = null;
  let closed = false;
  const finish = (why) => {
    if (closed) return;
    closed = true;
    if (socket) socket.destroy();
    ee.emit('close', why);
  };

  const req = http.request({
    host: u.hostname,
    port: u.port || 80,
    path: u.pathname + u.search,
    timeout,
    headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key, ...headers,
    },
  });
  req.on('timeout', () => { req.destroy(); finish('timeout'); });
  req.on('error', (e) => { ee.emit('error', e); finish('error'); });
  req.on('response', (res) => { res.resume(); finish(`http_${res.statusCode}`); });
  req.on('upgrade', (res, sock, head) => {
    const expect = crypto.createHash('sha1').update(key + GUID).digest('base64');
    if (res.headers['sec-websocket-accept'] !== expect) { sock.destroy(); finish('bad_handshake'); return; }
    socket = sock;
    sock.setTimeout(0);
    let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    let parts = [];
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const r = parse(buf);
      buf = Buffer.from(r.rest);
      r.frames.forEach((f) => {
        if (f.opcode === 0x9) sock.write(frame(0xA, f.payload));
        else if (f.opcode === 0x8) { if (!closed) sock.write(frame(0x8, f.payload.subarray(0, 2))); finish('closed_by_server'); } else if (f.opcode === 0x1 || f.opcode === 0x0) {
          parts.push(f.payload);
          if (f.fin) {
            const text = Buffer.concat(parts).toString('utf8');
            parts = [];
            let obj = null;
            try { obj = JSON.parse(text); } catch (e) { obj = null; }
            if (obj) ee.emit('message', obj);
          }
        }
      });
    };
    sock.on('data', onData);
    sock.on('close', () => finish('socket_closed'));
    sock.on('error', (e) => { ee.emit('error', e); finish('error'); });
    ee.emit('open');
    if (buf.length) onData(Buffer.alloc(0));
  });
  req.end();

  ee.send = (obj) => { if (socket && !closed) socket.write(frame(0x1, JSON.stringify(obj))); };
  ee.close = () => {
    if (socket && !closed) { try { socket.write(frame(0x8, Buffer.from([0x03, 0xE8]))); } catch (e) { /* déjà fermé */ } }
    finish('closed');
  };
  return ee;
}

module.exports = {
  connect, frame, parse, GUID,
};
