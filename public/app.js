'use strict';
/**
 * Kontrolgma2 - surface de controle grandMA2.
 *
 * La surface ne connait aucune syntaxe MA2 : elle envoie des intentions
 * ({exec, action}, {fader, value}) au bridge, qui les traduit en commandes
 * Telnet a partir des gabarits de config.json. Changer la syntaxe ne demande
 * donc aucune modification ici.
 */

(function () {
  const SEND_INTERVAL_MS = 40;   // debit client aligne sur celui du bridge
  const HOLD_MS = 500;           // appui long sur un executeur = Off
  const STORE_KEY = 'kontrolgma2';

  const el = {
    title: document.getElementById('title'),
    dot: document.getElementById('status-dot'),
    statusText: document.getElementById('status-text'),
    pages: document.getElementById('pages'),
    lock: document.getElementById('lock'),
    execGrid: document.getElementById('exec-grid'),
    cmdButtons: document.getElementById('cmd-buttons'),
    faderRow: document.getElementById('fader-row'),
    masters: document.getElementById('masters'),
    cmdForm: document.getElementById('cmdline-form'),
    cmdInput: document.getElementById('cmdline'),
    log: document.getElementById('log'),
    gamepadState: document.getElementById('gamepad-state'),
    gate: document.getElementById('gate'),
    gateForm: document.getElementById('gate-form'),
    gateCode: document.getElementById('gate-code'),
    gateError: document.getElementById('gate-error'),
  };

  /** Verrouillee au demarrage : on n'envoie rien sur un show par megarde. */
  let locked = true;
  let socket = null;
  let retryDelay = 500;
  let surface = {};
  let gamepadCfg = {};
  let currentPage = null;
  const faders = new Map();   // exec -> {value, fill, handle, readout, node}
  const lastSent = new Map(); // cle -> horodatage du dernier envoi
  const tapHistory = new Map(); // master -> horodatages des derniers taps

  const store = {
    read() {
      try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch (e) { return {}; }
    },
    write(patch) {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(Object.assign(this.read(), patch)));
      } catch (e) { /* mode prive : on continue sans memoire */ }
    },
  };

  // ------------------------------------------------------------ transport

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(proto + '//' + location.host);

    socket.onopen = () => {
      retryDelay = 500;
      const code = store.read().code;
      if (code) socket.send(JSON.stringify({ t: 'hello', code }));
    };

    socket.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch (e) { return; }
      handle(msg);
    };

    socket.onclose = () => {
      setStatus('offline', 'bridge injoignable');
      setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 8000);
    };

    socket.onerror = () => { /* onclose enchaine */ };
  }

  function send(msg) {
    if (locked) { flashLock(); return false; }
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(msg));
    return true;
  }

  function handle(msg) {
    switch (msg.t) {
      case 'welcome':
        surface = msg.surface || {};
        gamepadCfg = msg.gamepad || {};
        if (surface.title) {
          el.title.textContent = surface.title;
          document.title = surface.title;
        }
        buildSurface();
        setStatus(msg.telnet, telnetLabel(msg.telnet));
        if (msg.needCode && !store.read().code) el.gate.hidden = false;
        if (msg.allowRawCommands === false) {
          el.cmdInput.disabled = true;
          el.cmdInput.placeholder = 'Ligne de commande desactivee dans config.json';
        }
        startGamepadLoop();
        break;

      case 'auth':
        if (msg.ok) {
          el.gate.hidden = true;
          el.gateError.hidden = true;
        } else {
          el.gate.hidden = false;
          el.gateError.hidden = false;
          store.write({ code: '' });
        }
        break;

      case 'state':
        setStatus(msg.telnet, telnetLabel(msg.telnet));
        break;

      case 'log':
        appendLog(msg.dir, msg.line);
        break;

      default:
        break;
    }
  }

  function telnetLabel(state) {
    if (state === 'online') return 'console connectée';
    if (state === 'connecting') return 'connexion…';
    return 'console hors ligne';
  }

  function setStatus(state, text) {
    el.dot.dataset.state = state === 'online' ? 'online'
      : state === 'connecting' ? 'connecting' : 'offline';
    el.statusText.textContent = text;
  }

  function appendLog(dir, line) {
    const row = document.createElement('div');
    row.className = dir;
    row.textContent = (dir === 'tx' ? '> ' : dir === 'rx' ? '< ' : '! ') + line;
    el.log.appendChild(row);
    while (el.log.childElementCount > 300) el.log.removeChild(el.log.firstChild);
    el.log.scrollTop = el.log.scrollHeight;
  }

  // ------------------------------------------------------------ construction

  function buildSurface() {
    // Nombre de colonnes impose par la config, sinon celui des points de rupture CSS.
    if (surface.columns) {
      document.documentElement.style.setProperty('--cols', String(surface.columns));
    }
    buildPages(surface.pages || []);
    buildExecButtons(surface.execButtons || []);
    buildCommandButtons(surface.commands || []);
    buildFaders(surface.execFaders || []);
    buildMasters(surface.masters || []);
  }

  function buildPages(pages) {
    el.pages.textContent = '';
    for (const page of pages) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'P' + page;
      btn.addEventListener('click', () => {
        if (!send({ t: 'page', page: Number(page) })) return;
        currentPage = page;
        for (const other of el.pages.children) other.classList.remove('is-active');
        btn.classList.add('is-active');
      });
      el.pages.appendChild(btn);
    }
  }

  function buildExecButtons(items) {
    el.execGrid.textContent = '';
    for (const item of items) {
      if (!item || !item.exec) continue;
      el.execGrid.appendChild(execButton(item));
    }
  }

  /**
   * Trois modes de touche, choisis par exécuteur dans config.json :
   *
   *  - "go" (defaut) : tap = Go+, appui long = Off
   *  - "flash"       : momentane, Flash On a l'appui, Flash Off au relachement
   *  - "toggle"      : tap = Toggle, appui long = Off
   *
   * Le mode flash est celui du busking : la lumiere ne dure que le temps de
   * l'appui. Il capture le pointeur, donc le Flash Off part meme si le doigt
   * glisse hors de la touche - sinon un banc reste allume.
   */
  function execButton(item) {
    const mode = item.mode === 'flash' ? 'flash' : item.mode === 'toggle' ? 'toggle' : 'go';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'exec';
    btn.dataset.mode = mode;
    btn.innerHTML = '<span class="label"></span><span class="ref"></span>';
    btn.querySelector('.label').textContent = item.label || item.exec;
    btn.querySelector('.ref').textContent =
      (mode === 'flash' ? 'Flash ' : mode === 'toggle' ? 'Toggle ' : 'Exec ') + item.exec;

    if (mode === 'flash') {
      let held = false;

      const press = (event) => {
        event.preventDefault();
        if (held) return;
        held = true;
        btn.classList.add('is-hit');
        try { btn.setPointerCapture(event.pointerId); } catch (e) { /* souris */ }
        if (send({ t: 'exec', action: 'flashon', exec: item.exec })) buzz(12);
      };

      const release = (event) => {
        if (event) event.preventDefault();
        if (!held) return;
        held = false;
        btn.classList.remove('is-hit');
        send({ t: 'exec', action: 'flashoff', exec: item.exec });
      };

      btn.addEventListener('pointerdown', press);
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      // Filet de securite : onglet masque ou perte de focus en pleine tenue.
      window.addEventListener('blur', () => release(null));
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) release(null);
      });
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
      return btn;
    }

    // Modes go et toggle : appui long = Off.
    let holdTimer = null;
    let fired = false;

    const start = (event) => {
      event.preventDefault();
      fired = false;
      btn.classList.add('is-holding');
      holdTimer = setTimeout(() => {
        fired = true;
        btn.classList.remove('is-holding');
        if (send({ t: 'exec', action: 'off', exec: item.exec })) buzz(30);
      }, HOLD_MS);
    };

    const end = (event) => {
      event.preventDefault();
      clearTimeout(holdTimer);
      btn.classList.remove('is-holding');
      if (fired) return;
      const action = mode === 'toggle' ? 'toggle' : 'go';
      if (send({ t: 'exec', action, exec: item.exec })) buzz(12);
    };

    const cancel = () => {
      clearTimeout(holdTimer);
      btn.classList.remove('is-holding');
      fired = true;
    };

    btn.addEventListener('pointerdown', start);
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointerleave', cancel);
    btn.addEventListener('pointercancel', cancel);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    return btn;
  }

  function buildCommandButtons(items) {
    el.cmdButtons.textContent = '';
    for (const item of items) {
      if (!item || !item.command) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'exec';
      btn.dataset.kind = 'cmd';
      btn.textContent = item.label || item.command;
      btn.addEventListener('click', () => {
        if (item.confirm && !window.confirm(item.label + ' : confirmer ?')) return;
        if (send({ t: 'cmd', command: item.command })) buzz(12);
      });
      el.cmdButtons.appendChild(btn);
    }
  }

  function buildFaders(items) {
    el.faderRow.textContent = '';
    faders.clear();
    for (const item of items) {
      if (!item || !item.exec) continue;
      el.faderRow.appendChild(faderStrip(item));
    }
  }

  function faderStrip(item) {
    const wrap = document.createElement('div');
    wrap.className = 'fader';
    wrap.innerHTML =
      '<div class="fader-track">' +
        '<div class="fader-fill"></div>' +
        '<div class="fader-handle"></div>' +
        '<div class="fader-value">0</div>' +
      '</div>' +
      '<div class="fader-label"></div>' +
      '<div class="fader-ref"></div>';

    wrap.querySelector('.fader-label').textContent = item.label || item.exec;
    wrap.querySelector('.fader-ref').textContent = item.exec;

    const track = wrap.querySelector('.fader-track');
    const state = {
      value: 0,
      fill: wrap.querySelector('.fader-fill'),
      handle: wrap.querySelector('.fader-handle'),
      readout: wrap.querySelector('.fader-value'),
      node: wrap,
    };
    faders.set(item.exec, state);

    const valueFromEvent = (event) => {
      const rect = track.getBoundingClientRect();
      const ratio = (rect.bottom - event.clientY) / rect.height;
      return Math.max(0, Math.min(100, Math.round(ratio * 100)));
    };

    // Le pointeur actif est identifie : en busking on attrape trois faders a
    // la fois, et un doigt ne doit jamais piloter le fader d'un autre.
    let activePointer = null;

    track.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (activePointer !== null) return;
      activePointer = event.pointerId;
      try { track.setPointerCapture(event.pointerId); } catch (e) { /* souris */ }
      pushFader(item.exec, valueFromEvent(event), true);
    });
    track.addEventListener('pointermove', (event) => {
      if (event.pointerId !== activePointer) return;
      event.preventDefault();
      pushFader(item.exec, valueFromEvent(event), false);
    });
    const stop = (event) => {
      if (event.pointerId !== activePointer) return;
      activePointer = null;
      // Dernier envoi non filtre : la position finale doit toujours arriver.
      pushFader(item.exec, valueFromEvent(event), true);
    };
    track.addEventListener('pointerup', stop);
    track.addEventListener('pointercancel', stop);

    return wrap;
  }

  /**
   * Met a jour l'affichage immediatement et envoie au bridge au maximum
   * toutes les SEND_INTERVAL_MS, sauf `force` (debut et fin de geste).
   */
  function pushFader(exec, value, force) {
    const state = faders.get(exec);
    if (!state) return;

    state.value = value;
    state.fill.style.height = value + '%';
    state.handle.style.bottom = value + '%';
    state.readout.textContent = value;

    const now = performance.now();
    const previous = lastSent.get(exec) || 0;
    if (!force && now - previous < SEND_INTERVAL_MS) return;
    lastSent.set(exec, now);
    send({ t: 'fader', exec, value });
  }

  // ------------------------------------------------------------ masters et tempo

  /**
   * Masters speciaux : Speed Masters (en BPM) et Rate/Grand Masters (en %).
   * En busking c'est le vrai poste de pilotage : la vitesse des chases se
   * regle en direct, au tap, sur la musique.
   */
  function buildMasters(items) {
    el.masters.textContent = '';
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'masters-empty';
      empty.textContent =
        'Aucun master déclaré. Ajouter "masters" dans config.json '
        + '(numéros à relever sur la console, Setup → Show → Special Masters).';
      el.masters.appendChild(empty);
      return;
    }
    for (const item of items) {
      if (!item || !item.master) continue;
      el.masters.appendChild(masterRow(item));
    }
  }

  function masterRow(item) {
    const isBpm = item.type === 'bpm';
    const min = Number.isFinite(item.min) ? item.min : (isBpm ? 40 : 0);
    const max = Number.isFinite(item.max) ? item.max : (isBpm ? 240 : 100);
    const step = Number.isFinite(item.step) ? item.step : 1;
    let value = Number.isFinite(item.value) ? item.value : (isBpm ? 120 : 100);

    const row = document.createElement('div');
    row.className = 'master';
    row.innerHTML =
      '<div class="master-head">' +
        '<span class="master-label"></span>' +
        '<span class="master-ref"></span>' +
        '<span class="master-value"></span>' +
      '</div>' +
      '<div class="master-controls">' +
        (isBpm ? '<button type="button" class="tap">TAP</button>' : '') +
        '<button type="button" class="step" data-delta="-1">−</button>' +
        '<input type="range" class="master-range" />' +
        '<button type="button" class="step" data-delta="1">+</button>' +
        (isBpm ? '<button type="button" class="half">÷2</button>'
               + '<button type="button" class="double">×2</button>' : '') +
      '</div>' +
      (isBpm ? '<div class="master-tapped"></div>' : '');

    row.querySelector('.master-label').textContent = item.label || item.master;
    row.querySelector('.master-ref').textContent = 'SpecialMaster ' + item.master;

    const readout = row.querySelector('.master-value');
    const range = row.querySelector('.master-range');
    const tapped = row.querySelector('.master-tapped');
    range.min = String(min);
    range.max = String(max);
    range.step = String(step);

    const unit = isBpm ? ' BPM' : ' %';
    const render = () => { readout.textContent = value + unit; range.value = String(value); };

    const apply = (next, force) => {
      value = Math.max(min, Math.min(max, Math.round(next)));
      render();
      pushMaster(item.master, value, min, max, force);
    };

    range.addEventListener('input', () => apply(Number(range.value), false));
    range.addEventListener('change', () => apply(Number(range.value), true));
    for (const btn of row.querySelectorAll('.step')) {
      btn.addEventListener('click', () => apply(value + Number(btn.dataset.delta) * step, true));
    }
    const half = row.querySelector('.half');
    if (half) half.addEventListener('click', () => apply(value / 2, true));
    const double = row.querySelector('.double');
    if (double) double.addEventListener('click', () => apply(value * 2, true));

    const tap = row.querySelector('.tap');
    if (tap) {
      tap.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        onTap(item.master, tapped);
      });
      tap.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    render();
    return row;
  }

  /**
   * Le tap part immediatement vers la console (`Learn SpecialMaster`), qui
   * mesure elle-meme l'ecart entre deux taps. On calcule en parallele le BPM
   * localement, uniquement pour l'afficher : sans retour d'etat de la console,
   * c'est le seul repere visuel du busker.
   */
  function onTap(master, readout) {
    if (!send({ t: 'tap', master })) return;
    buzz(18);

    const now = performance.now();
    const history = tapHistory.get(master) || [];
    // Plus de 2 s entre deux taps : nouvelle mesure.
    const taps = (history.length && now - history[history.length - 1] > 2000) ? [now]
      : history.concat(now).slice(-5);
    tapHistory.set(master, taps);

    if (taps.length < 2) {
      if (readout) readout.textContent = 'tap…';
      return;
    }
    const span = taps[taps.length - 1] - taps[0];
    const bpm = Math.round(60000 / (span / (taps.length - 1)));
    if (readout) readout.textContent = 'mesuré ici : ' + bpm + ' BPM (' + taps.length + ' taps)';
  }

  function pushMaster(master, value, min, max, force) {
    const key = 'master:' + master;
    const now = performance.now();
    if (!force && now - (lastSent.get(key) || 0) < SEND_INTERVAL_MS) return;
    lastSent.set(key, now);
    send({ t: 'master', master, value, min, max });
  }

  // ------------------------------------------------------------ verrou et vues

  function setLocked(next) {
    locked = next;
    el.lock.classList.toggle('is-locked', locked);
    el.lock.setAttribute('aria-pressed', String(locked));
    el.lock.querySelector('.lock-icon').textContent = locked ? '🔒' : '🔓';
    el.lock.querySelector('.lock-label').textContent = locked ? 'Verrouillé' : 'Actif';
  }

  function flashLock() {
    el.lock.animate(
      [{ transform: 'translateX(0)' }, { transform: 'translateX(-4px)' },
       { transform: 'translateX(4px)' }, { transform: 'translateX(0)' }],
      { duration: 180 }
    );
    buzz([20, 40, 20]);
  }

  function buzz(pattern) {
    if (navigator.vibrate) navigator.vibrate(pattern);
  }

  el.lock.addEventListener('click', () => setLocked(!locked));

  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => showView(tab.dataset.view));
  }

  function showView(name) {
    for (const tab of document.querySelectorAll('.tab')) {
      tab.classList.toggle('is-active', tab.dataset.view === name);
    }
    for (const view of document.querySelectorAll('.view')) {
      view.hidden = view.id !== 'view-' + name;
    }
    store.write({ view: name });
  }

  el.cmdForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const command = el.cmdInput.value.trim();
    if (!command) return;
    if (send({ t: 'cmd', command })) el.cmdInput.value = '';
  });

  el.gateForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const code = el.gateCode.value.trim();
    store.write({ code });
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ t: 'hello', code }));
    }
  });

  // ------------------------------------------------------------ manettes

  /**
   * Sticks Hall effect et boutons physiques (AYN Thor, manette Bluetooth).
   * Sondage a la frequence d'affichage : l'API Gamepad ne pousse pas d'evenements.
   */
  function startGamepadLoop() {
    if (!gamepadCfg.enabled || !navigator.getGamepads) return;

    const deadzone = typeof gamepadCfg.deadzone === 'number' ? gamepadCfg.deadzone : 0.06;
    const axisFaders = gamepadCfg.axisFaders || [];
    const buttonMap = gamepadCfg.buttons || [];
    const wasPressed = new Map();

    for (const map of axisFaders) {
      const strip = faders.get(map.exec);
      if (strip) strip.node.classList.add('is-gamepad');
    }

    window.addEventListener('gamepadconnected', (event) => {
      el.gamepadState.hidden = false;
      el.gamepadState.textContent = 'Manette : ' + event.gamepad.id;
    });
    window.addEventListener('gamepaddisconnected', () => {
      el.gamepadState.textContent = 'Manette déconnectée';
    });

    function poll() {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const pad = Array.prototype.find.call(pads, (p) => p && p.connected);

      if (pad) {
        for (const map of axisFaders) {
          const raw = pad.axes[map.axis];
          if (typeof raw !== 'number') continue;
          const signed = map.invert ? -raw : raw;
          if (Math.abs(signed) < deadzone && !faders.has(map.exec)) continue;
          // Course -1..1 ramenee sur 0..100 %.
          pushFader(map.exec, Math.round(((signed + 1) / 2) * 100), false);
        }

        for (let i = 0; i < buttonMap.length; i++) {
          const map = buttonMap[i];
          const button = pad.buttons[map.button];
          const pressed = !!(button && (button.pressed || button.value > 0.5));
          if (pressed === wasPressed.get(i)) continue;
          wasPressed.set(i, pressed);
          if (map.action === 'flash') {
            // Gachette tenue = banc tenu : les deux fronts comptent.
            if (map.exec) {
              send({ t: 'exec', action: pressed ? 'flashon' : 'flashoff', exec: map.exec });
            }
            if (pressed) buzz(12);
            continue;
          }
          if (pressed) triggerGamepadAction(map);
        }
      }
      requestAnimationFrame(poll);
    }
    requestAnimationFrame(poll);
  }

  function triggerGamepadAction(map) {
    const pages = surface.pages || [];
    switch (map.action) {
      case 'go':
      case 'off':
      case 'goback':
      case 'pause':
        if (map.exec) send({ t: 'exec', action: map.action, exec: map.exec });
        break;
      case 'pageUp':
      case 'pageDown': {
        if (!pages.length) break;
        const index = Math.max(0, pages.indexOf(currentPage === null ? pages[0] : currentPage));
        const next = map.action === 'pageUp'
          ? Math.min(pages.length - 1, index + 1)
          : Math.max(0, index - 1);
        const page = pages[next];
        if (send({ t: 'page', page: Number(page) })) {
          currentPage = page;
          for (const btn of el.pages.children) {
            btn.classList.toggle('is-active', btn.textContent === 'P' + page);
          }
        }
        break;
      }
      case 'tap':
        if (map.master) onTap(map.master, null);
        return; // onTap gere deja le retour haptique
      case 'cmd':
        if (map.command) send({ t: 'cmd', command: map.command });
        break;
      default:
        break;
    }
    buzz(12);
  }

  // ------------------------------------------------------------ demarrage

  setLocked(true);
  showView(store.read().view || 'execs');
  connect();
})();
