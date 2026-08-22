'use strict';
/**
 * Genere la surface en mode demo, sans bridge ni console.
 *
 * Le principe : on assemble le VRAI index.html, le VRAI style.css et le VRAI
 * app.js, et on glisse devant un faux WebSocket qui rejoue le protocole du
 * bridge et traduit les intentions avec les gabarits de config.example.json.
 * La demo execute donc le code client de production - impossible qu'elle
 * derive de l'application reelle.
 *
 * Deux sorties :
 *   public/demo.html      document complet, servi par le bridge ou ouvert
 *                         directement depuis le disque
 *   <dist>/demo-frag.html fragment sans <html>/<head>/<body>, pour publier
 *                         la demo en page hebergee
 *
 *   node tools/build-demo.js [dossier-de-sortie-du-fragment]
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const fragDir = process.argv[2] || path.join(ROOT, 'dist');

const read = (file) => fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8');

const html = read('index.html');
const css = read('style.css');
const app = read('app.js');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));

// ---------------------------------------------------------------- extraction

/** Recupere le contenu de <body> sans les balises de document. */
function bodyOf(document) {
  const match = document.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (!match) throw new Error('index.html : <body> introuvable');
  return match[1]
    .replace(/\s*<script src="app\.js"><\/script>\s*/i, '\n')
    .trim();
}

const body = bodyOf(html);

// ---------------------------------------------------------------- faux bridge

/**
 * Le faux bridge tient le meme protocole que server/bridge.js : welcome, auth,
 * state, log. Il applique les memes gabarits, pour que le journal affiche la
 * commande Telnet exacte qui partirait vers la console.
 */
const fakeBridge = `
(function () {
  'use strict';

  var CONFIG = ${JSON.stringify({
    surface: config.surface,
    gamepad: config.gamepad,
    commandTemplates: config.commandTemplates,
  }, null, 2)};

  var ACTIONS = {
    go: 'go', goback: 'goBack', off: 'off', pause: 'pause',
    flashon: 'flashOn', flashoff: 'flashOff', toggle: 'toggle'
  };

  function fill(template, values) {
    return String(template).replace(/\\{(\\w+)\\}/g, function (whole, key) {
      return key in values ? String(values[key]) : '';
    });
  }

  /** Traduit une intention de surface en ligne de commande grandMA2. */
  function translate(msg) {
    var t = CONFIG.commandTemplates;
    switch (msg.t) {
      case 'exec':
        var key = ACTIONS[msg.action];
        return key ? fill(t[key], { exec: msg.exec }) : null;
      case 'fader':
        return fill(t.fader, { exec: msg.exec, value: Math.round(msg.value) });
      case 'page':
        return fill(t.page, { page: msg.page });
      case 'master':
        return fill(t.master, { master: msg.master, value: Math.round(msg.value) });
      case 'tap':
        return fill(t.learn, { master: msg.master });
      case 'cmd':
        return String(msg.command || '').replace(/\\s+/g, ' ').trim();
      default:
        return null;
    }
  }

  /**
   * Remplace WebSocket avant le chargement de app.js. Le code client ne sait
   * pas qu'il parle a une simulation : il envoie ses intentions normalement.
   */
  function FakeSocket() {
    var self = this;
    this.readyState = 0;
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
    this.onerror = null;

    setTimeout(function () {
      self.readyState = 1;
      if (self.onopen) self.onopen({});
      self._deliver({
        t: 'welcome',
        needCode: false,
        telnet: 'online',
        surface: CONFIG.surface,
        gamepad: CONFIG.gamepad,
        allowRawCommands: true
      });
      self._deliver({
        t: 'log', dir: 'sys',
        line: 'mode démo — aucune console connectée, rien ne part sur le réseau'
      });
      self._deliver({
        t: 'log', dir: 'rx',
        line: 'les lignes en ambre sont celles qui partiraient en Telnet'
      });
    }, 60);
  }

  FakeSocket.prototype._deliver = function (obj) {
    if (this.onmessage) this.onmessage({ data: JSON.stringify(obj) });
  };

  FakeSocket.prototype.send = function (raw) {
    var msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }
    if (msg.t === 'hello') { this._deliver({ t: 'auth', ok: true }); return; }

    var command = translate(msg);
    if (!command) return;
    this._deliver({ t: 'log', dir: 'tx', line: command });
    // La console repondrait ; on simule un accuse pour les commandes libres.
    if (msg.t === 'cmd') {
      this._deliver({ t: 'log', dir: 'rx', line: 'commande acceptée (simulé)' });
    }
  };

  FakeSocket.prototype.close = function () {
    this.readyState = 3;
    if (this.onclose) this.onclose({});
  };

  FakeSocket.OPEN = 1;
  window.WebSocket = FakeSocket;
})();
`;

// ---------------------------------------------------------------- bandeau demo

const demoBadge = `
    <span class="demo-badge" title="Aucune console connectée">DÉMO</span>`;

const demoCss = `
/* ---------------------------------------------------------------- mode demo */

.demo-badge {
  padding: 2px 7px;
  border: 1px solid var(--accent);
  border-radius: 6px;
  background: var(--accent-dim);
  color: var(--accent);
  font-size: 10px; font-weight: 700; letter-spacing: 1px;
  flex: 0 0 auto;
}
`;

// Le bandeau se glisse juste apres le nom, dans la barre haute.
const bodyWithBadge = body.replace(
  '<span class="brand-state" id="status-text">hors ligne</span>',
  '<span class="brand-state" id="status-text">hors ligne</span>' + demoBadge
);
if (bodyWithBadge === body) throw new Error('index.html : ancre du bandeau démo introuvable');

// ---------------------------------------------------------------- assemblage

const title = 'Kontrolgma2';
const head = '<title>' + title + '</title>\n<style>\n' + css + demoCss + '</style>';
const scripts = '<script>\n' + fakeBridge + '</script>\n<script>\n' + app + '</script>';

const fragment = head + '\n' + bodyWithBadge + '\n' + scripts + '\n';

const document = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1, user-scalable=no" />
<meta name="theme-color" content="#0b0d10" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
${head}
</head>
<body>
${bodyWithBadge}
${scripts}
</body>
</html>
`;

fs.writeFileSync(path.join(PUBLIC_DIR, 'demo.html'), document);
fs.mkdirSync(fragDir, { recursive: true });
fs.writeFileSync(path.join(fragDir, 'demo-frag.html'), fragment);

const kb = (text) => Math.round(Buffer.byteLength(text) / 1024) + ' ko';
console.log('public/demo.html          ' + kb(document) + '  (document complet)');
console.log(path.join(fragDir, 'demo-frag.html') + '  ' + kb(fragment) + '  (fragment)');
