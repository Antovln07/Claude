'use strict';
/**
 * Kontrolgma2 - bridge entre la surface web et la station grandMA2.
 *
 * Pourquoi un bridge : un navigateur ne peut pas ouvrir de socket TCP brut,
 * et le seul canal de telecommande generique de la grandMA2 est le Telnet
 * (TCP 30000). Ce processus tient la session Telnet ouverte et expose la
 * surface en HTTP + WebSocket sur le reseau local.
 *
 *   tablette / AYN Thor  --HTTP+WS-->  bridge  --Telnet 30000-->  grandMA2
 *
 * Aucune dependance npm : `node server/bridge.js` suffit (Node 18+).
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { MA2Telnet } = require('./ma2-telnet');
const ws = require('./ws');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const CONFIG_PATH = process.env.KONTROLGMA2_CONFIG || path.join(ROOT, 'config.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

// ---------------------------------------------------------------- configuration

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    console.error('Configuration absente : ' + CONFIG_PATH);
    console.error('Copier config.example.json vers config.json puis renseigner');
    console.error("l'IP de la console et les identifiants Telnet.");
    process.exit(1);
  }
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (err) {
    console.error('config.json illisible : ' + err.message);
    process.exit(1);
  }
  const missing = ['host', 'user', 'password'].filter((k) => !cfg.console || !cfg.console[k]);
  if (missing.length) {
    console.error('config.json : champ console.' + missing.join(', console.') + ' manquant');
    process.exit(1);
  }
  return cfg;
}

const config = loadConfig();
const templates = Object.assign({
  go: 'Go+ Executor {exec}',
  goBack: 'Go- Executor {exec}',
  off: 'Off Executor {exec}',
  pause: 'Pause Executor {exec}',
  fader: 'Executor {exec} At {value}',
  page: 'Page {page}',
}, config.commandTemplates || {});

const allowRawCommands = config.allowRawCommands !== false;
const accessCode = String((config.server && config.server.accessCode) || '');
const httpPort = (config.server && config.server.port) || 8080;

// ---------------------------------------------------------------- session MA2

const ma2 = new MA2Telnet({
  host: config.console.host,
  port: config.console.port,
  user: config.console.user,
  password: config.console.password,
  throttleMs: config.console.throttleMs,
});

const clients = new Set();

function broadcast(msg) {
  for (const client of clients) client.send(msg);
}

ma2.on('state', (state) => {
  console.log('[ma2] ' + state);
  broadcast({ t: 'state', telnet: state });
});
ma2.on('sent', (line) => broadcast({ t: 'log', dir: 'tx', line: maskSecrets(line) }));
ma2.on('output', (line) => broadcast({ t: 'log', dir: 'rx', line }));
ma2.on('log', (line) => {
  console.log('[ma2] ' + line);
  broadcast({ t: 'log', dir: 'sys', line });
});

/** Le mot de passe Telnet ne doit jamais apparaitre dans le journal de la surface. */
function maskSecrets(line) {
  return line.startsWith('login ') ? 'login ' + config.console.user + ' ******' : line;
}

// ---------------------------------------------------------------- validation

/** Un executeur s'ecrit "101" ou "1.101" (page.executeur). */
function validExec(value) {
  return typeof value === 'string' && /^[0-9]{1,4}(\.[0-9]{1,4})?$/.test(value);
}

function validPage(value) {
  return Number.isInteger(value) && value >= 1 && value <= 9999;
}

/** Niveau de fader en pourcentage, arrondi : la MA2 attend un entier. */
function normalizeLevel(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/**
 * Une commande brute doit rester sur une seule ligne : un retour chariot
 * permettrait d'injecter une seconde commande non validee dans la session.
 */
function sanitizeCommand(value) {
  if (typeof value !== 'string') return null;
  const cmd = value.replace(/[\r\n\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cmd || cmd.length > 200) return null;
  return cmd;
}

function fill(template, values) {
  return template.replace(/\{(\w+)\}/g, (_, key) => (key in values ? String(values[key]) : ''));
}

// ---------------------------------------------------------------- serveur HTTP

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';

  const target = path.join(PUBLIC_DIR, rel);
  // Empeche toute sortie du dossier public via ../
  if (!target.startsWith(PUBLIC_DIR + path.sep) && target !== PUBLIC_DIR) {
    res.writeHead(403).end('403');
    return;
  }
  fs.readFile(target, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(target)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    }).end(data);
  });
}

const server = http.createServer(serveStatic);

// ---------------------------------------------------------------- WebSocket

ws.attach(server, (conn) => {
  let authed = !accessCode;
  clients.add(conn);

  const heartbeat = setInterval(() => conn.ping(), 20000);

  conn.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(conn);
  });

  conn.send({
    t: 'welcome',
    needCode: !!accessCode,
    telnet: ma2.state,
    surface: config.surface || {},
    gamepad: config.gamepad || {},
    allowRawCommands,
  });

  conn.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch (err) { return; }
    if (!msg || typeof msg.t !== 'string') return;

    if (msg.t === 'hello') {
      authed = !accessCode || String(msg.code || '') === accessCode;
      conn.send({ t: 'auth', ok: authed });
      return;
    }
    if (!authed) {
      conn.send({ t: 'auth', ok: false });
      return;
    }

    switch (msg.t) {
      case 'exec': {
        if (!validExec(msg.exec)) return;
        const tpl = templates[msg.action === 'go' ? 'go'
          : msg.action === 'goback' ? 'goBack'
          : msg.action === 'off' ? 'off'
          : msg.action === 'pause' ? 'pause'
          : null];
        if (!tpl) return;
        ma2.send(fill(tpl, { exec: msg.exec }));
        break;
      }
      case 'fader': {
        if (!validExec(msg.exec)) return;
        const level = normalizeLevel(msg.value);
        if (level === null) return;
        // Cle de fusion = l'executeur : seule la derniere position part.
        ma2.send(fill(templates.fader, { exec: msg.exec, value: level }), 'fader:' + msg.exec);
        break;
      }
      case 'page': {
        const page = Number(msg.page);
        if (!validPage(page)) return;
        ma2.send(fill(templates.page, { page }));
        break;
      }
      case 'cmd': {
        if (!allowRawCommands) return;
        const cmd = sanitizeCommand(msg.command);
        if (cmd) ma2.send(cmd);
        break;
      }
      default:
        break;
    }
  });
});

// ---------------------------------------------------------------- demarrage

server.listen(httpPort, () => {
  console.log('Kontrolgma2 - surface sur http://<ip-de-cette-machine>:' + httpPort);
  console.log('Console grandMA2 : ' + config.console.host + ':' + (config.console.port || 30000)
    + ' (utilisateur ' + config.console.user + ')');
  if (!accessCode) console.log('Aucun code d\'acces : reseau de confiance uniquement.');
  ma2.connect();
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log('\nArret.');
    ma2.destroy();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000);
  });
}
