'use strict';
/**
 * Serveur WebSocket minimal (RFC 6455), sans aucune dependance externe.
 * Volontairement reduit a ce dont la surface a besoin : trames texte,
 * ping/pong, close. Permet d'installer le bridge sur une machine hors ligne
 * (Raspberry Pi de scene, PC onPC) sans npm install.
 */

const crypto = require('crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const OP_TEXT = 0x1;
const OP_CLOSE = 0x8;
const OP_PING = 0x9;
const OP_PONG = 0xa;

function accept(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64');
}

function encode(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  const len = data.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  header[0] = 0x80 | opcode; // FIN + opcode
  return Buffer.concat([header, data]);
}

class Connection {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.alive = true;
    this.handlers = { message: [], close: [] };

    socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this._drain();
    });
    socket.on('error', () => this._die());
    socket.on('close', () => this._die());
  }

  on(event, fn) {
    if (this.handlers[event]) this.handlers[event].push(fn);
    return this;
  }

  _emit(event, arg) {
    for (const fn of this.handlers[event]) {
      try { fn(arg); } catch (err) { console.error('[ws] handler:', err.message); }
    }
  }

  _die() {
    if (!this.alive) return;
    this.alive = false;
    this._emit('close');
  }

  /** Extrait toutes les trames completes presentes dans le tampon. */
  _drain() {
    for (;;) {
      const buf = this.buffer;
      if (buf.length < 2) return;

      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) === 0x80;
      let len = buf[1] & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (buf.length < offset + 2) return;
        len = buf.readUInt16BE(offset);
        offset += 2;
      } else if (len === 127) {
        if (buf.length < offset + 8) return;
        const high = buf.readUInt32BE(offset);
        if (high !== 0) { this.close(1009, 'trame trop grande'); return; }
        len = buf.readUInt32BE(offset + 4);
        offset += 8;
      }

      let mask = null;
      if (masked) {
        if (buf.length < offset + 4) return;
        mask = buf.slice(offset, offset + 4);
        offset += 4;
      }

      if (buf.length < offset + len) return; // trame incomplete, on attend

      const payload = Buffer.from(buf.slice(offset, offset + len));
      if (mask) {
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      }
      this.buffer = buf.slice(offset + len);

      if (opcode === OP_TEXT) {
        this._emit('message', payload.toString('utf8'));
      } else if (opcode === OP_PING) {
        this._write(encode(OP_PONG, payload));
      } else if (opcode === OP_CLOSE) {
        this.close(1000, '');
        return;
      }
      // OP_PONG et continuations ignorees : la surface n'envoie que du texte.
    }
  }

  _write(buf) {
    if (!this.alive) return;
    try { this.socket.write(buf); } catch (err) { this._die(); }
  }

  send(obj) {
    this._write(encode(OP_TEXT, typeof obj === 'string' ? obj : JSON.stringify(obj)));
  }

  ping() {
    this._write(encode(OP_PING, Buffer.alloc(0)));
  }

  close(code = 1000, reason = '') {
    if (!this.alive) return;
    const body = Buffer.alloc(2 + Buffer.byteLength(reason));
    body.writeUInt16BE(code, 0);
    body.write(reason, 2);
    this._write(encode(OP_CLOSE, body));
    this.socket.end();
    this._die();
  }
}

/**
 * Branche la gestion des upgrades WebSocket sur un serveur HTTP existant.
 * @param {import('http').Server} server
 * @param {(conn: Connection) => void} onConnection
 */
function attach(server, onConnection) {
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (req.headers.upgrade !== 'websocket' || !key) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept(key) + '\r\n\r\n'
    );
    socket.setNoDelay(true);
    onConnection(new Connection(socket));
  });
}

module.exports = { attach };
