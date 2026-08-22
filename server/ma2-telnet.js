'use strict';
/**
 * Session Telnet vers une station grandMA2 (console ou onPC).
 *
 * Protocole : TCP port 30000, ligne de commande complete (30001 = lecture
 * seule / System Monitor). A activer sur la station dans
 * Setup -> Console -> Global Settings -> Telnet -> Login Enabled.
 * Le login est sensible a la casse et la connexion doit rester ouverte.
 *
 * Cette classe garantit trois choses que la surface ne peut pas gerer seule :
 *  - reconnexion automatique avec backoff, re-login transparent ;
 *  - lissage du debit : les mouvements de fader sont fusionnes par executeur
 *    pour ne jamais noyer la console (un fader touche envoie 100+ valeurs/s) ;
 *  - remontee du retour console vers les clients.
 */

const net = require('net');
const EventEmitter = require('events');

const CRLF = '\r\n';

class MA2Telnet extends EventEmitter {
  /**
   * @param {{host: string, port?: number, user: string, password: string,
   *          throttleMs?: number, maxPerFlush?: number}} opts
   */
  constructor(opts) {
    super();
    this.host = opts.host;
    this.port = opts.port || 30000;
    this.user = opts.user;
    this.password = opts.password;
    // Guillemets par defaut : forme employee par les integrations Telnet MA2
    // existantes, et seule qui accepte un identifiant contenant un espace.
    // Basculer sur 'login {user} {password}' si la station refuse le login.
    this.loginTemplate = opts.loginTemplate || 'login "{user}" "{password}"';
    this.throttleMs = opts.throttleMs || 40;   // ~25 rafraichissements/s
    this.maxPerFlush = opts.maxPerFlush || 6;  // garde-fou anti-saturation
    this.burstLimit = opts.burstLimit || 30;   // envois immediats max par seconde
    this.burstStart = 0;
    this.burstCount = 0;

    this.socket = null;
    this.state = 'offline';   // offline | connecting | online
    this.retryDelay = 1000;
    this.retryTimer = null;
    this.rxBuffer = '';

    /** Commandes fusionnees en attente : cle -> commande (la derniere gagne). */
    this.pending = new Map();
    /** Commandes envoyees dans l'ordre (boutons, ligne de commande). */
    this.queue = [];
    this.flushTimer = null;
  }

  connect() {
    if (this.state !== 'offline') return;
    clearTimeout(this.retryTimer);
    this._setState('connecting');

    const socket = net.createConnection({ host: this.host, port: this.port });
    this.socket = socket;
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 10000); // maintien TCP sans polluer la ligne de commande
    socket.setEncoding('utf8');

    socket.on('connect', () => {
      this.retryDelay = 1000;
      this._setState('online');
      // Login immediat : tant qu'il n'est pas passe, la station repond "guest".
      this._write(this.loginTemplate
        .replace('{user}', this.user)
        .replace('{password}', this.password));
      this._startFlush();
    });

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('error', (err) => this.emit('log', 'erreur socket : ' + err.message));
    socket.on('close', () => {
      this._stopFlush();
      this.socket = null;
      if (this.state !== 'offline') this._setState('offline');
      this._scheduleRetry();
    });
  }

  /** Coupe la session et arrete les reconnexions. */
  destroy() {
    clearTimeout(this.retryTimer);
    this._stopFlush();
    this.state = 'offline';
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
  }

  get online() {
    return this.state === 'online';
  }

  /**
   * Envoie une commande. `key` non nul = valeur continue (fader) : seule la
   * derniere valeur recue avant le prochain envoi part sur le reseau.
   */
  send(command, key = null) {
    const cmd = String(command || '').trim();
    if (!cmd) return false;
    if (!this.online) return false;
    if (key) this.pending.set(key, cmd);
    else this.queue.push(cmd);
    return true;
  }

  /**
   * Envoi sans attendre le prochain cycle, pour tout ce qui est sensible a la
   * latence en busking : appui et relachement d'un flash, tap tempo, Go.
   * Attendre 40 ms sur un Flash Off s'entend ; sur un tap tempo, la gigue se
   * traduit directement en erreur de BPM.
   *
   * Un limiteur garde la session : au-dela de burstLimit envois dans la
   * seconde, on repasse par la file d'attente ordonnee.
   */
  sendNow(command) {
    const cmd = String(command || '').trim();
    if (!cmd) return false;
    if (!this.online) return false;

    const now = Date.now();
    if (now - this.burstStart > 1000) {
      this.burstStart = now;
      this.burstCount = 0;
    }
    if (this.burstCount >= this.burstLimit) {
      this.queue.push(cmd);
      return true;
    }
    this.burstCount++;
    this._write(cmd);
    return true;
  }

  _setState(state) {
    this.state = state;
    this.emit('state', state);
  }

  _scheduleRetry() {
    clearTimeout(this.retryTimer);
    const delay = this.retryDelay;
    this.retryDelay = Math.min(this.retryDelay * 2, 15000);
    this.emit('log', 'reconnexion dans ' + Math.round(delay / 1000) + ' s');
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  _write(line) {
    if (!this.socket) return;
    try {
      this.socket.write(line + CRLF);
      this.emit('sent', line);
    } catch (err) {
      this.emit('log', 'echec envoi : ' + err.message);
    }
  }

  _startFlush() {
    this._stopFlush();
    this.flushTimer = setInterval(() => this._flush(), this.throttleMs);
  }

  _stopFlush() {
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flushTimer = null;
    this.pending.clear();
    this.queue.length = 0;
  }

  _flush() {
    if (!this.online) return;
    let budget = this.maxPerFlush;

    // Les appuis boutons passent avant les faders : ils sont ponctuels.
    while (budget > 0 && this.queue.length) {
      this._write(this.queue.shift());
      budget--;
    }
    for (const [key, cmd] of this.pending) {
      if (budget <= 0) break;
      this.pending.delete(key);
      this._write(cmd);
      budget--;
    }
  }

  _onData(chunk) {
    this.rxBuffer += chunk;
    const lines = this.rxBuffer.split(/\r?\n/);
    this.rxBuffer = lines.pop(); // fragment conserve pour le prochain paquet

    for (const raw of lines) {
      const line = stripAnsi(raw).trim();
      if (line) this.emit('output', line);
    }
    // Une invite sans retour a la ligne ne doit pas bloquer le tampon.
    if (this.rxBuffer.length > 4096) this.rxBuffer = '';
  }
}

/** Retire les sequences d'echappement ANSI et les octets de controle Telnet. */
function stripAnsi(text) {
  return text
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\xff]/g, '');
}

module.exports = { MA2Telnet };
