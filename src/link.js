const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');

// Every VS Code window runs its own copy of the extension. They agree on one "host" window that
// loads the model, records and listens to the hotkey; the other windows are clients that mirror
// its state and send it their actions. The host is whichever window manages to listen on a named
// pipe first. If it closes, the clients race to listen again and one of them takes over.
//
// Messages are newline-delimited JSON. Bump PROTOCOL when they change, so windows running
// different versions of the extension don't talk to each other.
const PROTOCOL = 1;

class Link extends EventEmitter {
  /** key: identifies one VS Code installation + user data dir (windows that share models). */
  constructor(key) {
    super();
    const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
    this.pipe = `\\\\.\\pipe\\persian-voice-typer-${PROTOCOL}-${hash}`;
    this.role = null; // 'host' | 'client'
    this.server = null;
    this.socket = null; // client: connection to the host
    this.clients = new Map(); // host: id -> socket
    this.nextId = 1;
    this.pending = new Map(); // host: request id -> { client, resolve }
    this.nextRequest = 1;
    this.disposed = false;
  }

  start() {
    this._elect();
  }

  async _elect() {
    for (let attempt = 0; !this.disposed; attempt++) {
      if (await this._listen()) {
        this._setRole('host');
        return;
      }
      if (await this._connect()) {
        this._setRole('client');
        return;
      }
      // The old host is gone and no new one is listening yet; another window may be mid-election.
      await new Promise((r) => setTimeout(r, 100 + Math.random() * 200 + Math.min(attempt, 10) * 50));
    }
  }

  _setRole(role) {
    this.role = role;
    this.emit(role);
  }

  _listen() {
    return new Promise((resolve) => {
      const server = net.createServer((sock) => this._accept(sock));
      server.once('error', () => resolve(false));
      server.listen(this.pipe, () => {
        server.removeAllListeners('error');
        server.on('error', () => {});
        this.server = server;
        resolve(true);
      });
    });
  }

  _connect() {
    return new Promise((resolve) => {
      const sock = net.connect(this.pipe);
      sock.once('error', () => resolve(false));
      sock.once('connect', () => {
        sock.removeAllListeners('error');
        sock.on('error', () => {});
        this.socket = sock;
        readLines(sock, (msg) => this.emit('message', msg));
        sock.on('close', () => {
          if (this.socket !== sock) return;
          this.socket = null;
          this.role = null;
          if (this.disposed) return;
          this.emit('lost');
          this._elect();
        });
        resolve(true);
      });
    });
  }

  _accept(sock) {
    const id = this.nextId++;
    this.clients.set(id, sock);
    sock.on('error', () => {});
    readLines(sock, (msg) => {
      if (msg.t === 'reply') {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          p.resolve(msg.value);
        }
        return;
      }
      this.emit('clientMessage', id, msg);
    });
    sock.on('close', () => {
      this.clients.delete(id);
      for (const [rid, p] of this.pending) {
        if (p.client === id) {
          this.pending.delete(rid);
          p.resolve(undefined);
        }
      }
      if (!this.disposed) this.emit('clientGone', id);
    });
    this.emit('clientJoined', id);
  }

  /** Client: send to the host. */
  send(msg) {
    writeLine(this.socket, msg);
  }

  /** Host: send to one client. */
  sendTo(id, msg) {
    writeLine(this.clients.get(id), msg);
  }

  /** Host: send to every client. */
  broadcast(msg) {
    if (!this.clients.size) return;
    const line = JSON.stringify(msg) + '\n';
    for (const sock of this.clients.values()) {
      if (!sock.destroyed) sock.write(line);
    }
  }

  /** Host: ask one client something and wait for its { t: 'reply', id, value }. */
  request(id, msg) {
    if (!this.clients.has(id)) return Promise.resolve(undefined);
    const rid = this.nextRequest++;
    return new Promise((resolve) => {
      this.pending.set(rid, { client: id, resolve });
      this.sendTo(id, { ...msg, id: rid });
    });
  }

  get windowCount() {
    return this.role === 'host' ? this.clients.size + 1 : 0;
  }

  dispose() {
    this.disposed = true;
    for (const p of this.pending.values()) p.resolve(undefined);
    this.pending.clear();
    for (const sock of this.clients.values()) sock.destroy();
    this.clients.clear();
    this.server?.close();
    this.server = null;
    this.socket?.destroy();
    this.socket = null;
  }
}

function writeLine(sock, msg) {
  if (sock && !sock.destroyed) sock.write(JSON.stringify(msg) + '\n');
}

function readLines(sock, onMessage) {
  let buf = '';
  sock.setEncoding('utf8');
  sock.on('data', (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        onMessage(JSON.parse(line));
      } catch {
        // Ignore a malformed line rather than dropping the connection.
      }
    }
  });
}

module.exports = { Link, PROTOCOL };
