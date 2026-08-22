'use strict';
/**
 * Test de bout en bout, sans console reelle.
 *
 * Une fausse station grandMA2 ecoute en TCP et enregistre chaque ligne recue ;
 * le bridge est lance devant elle, puis un client WebSocket joue la surface.
 * On verifie ce qui arrive vraiment sur le fil Telnet.
 *
 *   node test/e2e.js
 */

const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TELNET_PORT = 34000;
const HTTP_PORT = 38080;
const ACCESS_CODE = '2468';

const received = [];
const stamps = [];
let failures = 0;

function check(label, condition, detail) {
  if (condition) {
    console.log('  ok   ' + label);
  } else {
    failures++;
    console.log('  FAIL ' + label + (detail ? '\n         ' + detail : ''));
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- fausse station

function startFakeConsole() {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      socket.setEncoding('utf8');
      let buffer = '';
      socket.write('grandMA2 (fake) - guest\r\n');
      socket.on('data', (chunk) => {
        buffer += chunk;
        const lines = buffer.split('\r\n');
        buffer = lines.pop();
        for (const line of lines) {
          if (line.trim()) { received.push(line.trim()); stamps.push(Date.now()); }
          socket.write('ok\r\n');
        }
      });
      socket.on('error', () => {});
    });
    server.listen(TELNET_PORT, '127.0.0.1', () => resolve(server));
  });
}

// ---------------------------------------------------------------- bridge

function writeConfig() {
  const config = {
    console: {
      host: '127.0.0.1',
      port: TELNET_PORT,
      user: 'remote',
      password: 'secret',
      throttleMs: 30,
    },
    server: { port: HTTP_PORT, accessCode: ACCESS_CODE },
    allowRawCommands: true,
    surface: {
      title: 'Test',
      pages: [1, 2],
      execButtons: [{ label: 'A', exec: '1.101' }],
      execFaders: [{ label: 'F', exec: '2.101' }],
      masters: [{ label: 'Speed 1', master: '3.1', type: 'bpm', min: 40, max: 240 }],
      commands: [],
    },
    gamepad: { enabled: false },
  };
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kg2-')), 'config.json');
  fs.writeFileSync(file, JSON.stringify(config));
  return file;
}

function startBridge(configPath) {
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'bridge.js')], {
    env: Object.assign({}, process.env, { KONTROLGMA2_CONFIG: configPath }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => process.env.VERBOSE && process.stdout.write('[bridge] ' + d));
  child.stderr.on('data', (d) => process.stdout.write('[bridge:err] ' + d));
  return child;
}

// ---------------------------------------------------------------- client surface

function openSurface() {
  const ws = new WebSocket('ws://127.0.0.1:' + HTTP_PORT);
  const inbox = [];
  ws.addEventListener('message', (event) => {
    try { inbox.push(JSON.parse(event.data)); } catch (e) { /* ignore */ }
  });
  return new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve({ ws, inbox }));
    ws.addEventListener('error', reject);
  });
}

// ---------------------------------------------------------------- scenario

async function main() {
  const fakeConsole = await startFakeConsole();
  const configPath = writeConfig();
  const bridge = startBridge(configPath);

  const cleanup = () => {
    bridge.kill('SIGKILL');
    fakeConsole.close();
  };
  process.on('exit', cleanup);

  await wait(700); // demarrage du bridge + session Telnet

  console.log('\nSession Telnet');
  check('login envoye avec les identifiants de config.json',
    received.some((l) => l === 'login "remote" "secret"'),
    'recu : ' + JSON.stringify(received));

  const { ws, inbox } = await openSurface();
  await wait(150);

  const welcome = inbox.find((m) => m.t === 'welcome');
  console.log('\nPoignee de main');
  check('welcome recu avec la config de surface', !!welcome && welcome.surface.title === 'Test');
  check('code d\'acces exige', !!welcome && welcome.needCode === true);
  check('etat Telnet remonte comme online', !!welcome && welcome.telnet === 'online',
    'etat : ' + (welcome && welcome.telnet));

  // --- refus avant authentification -------------------------------------
  received.length = 0;
  ws.send(JSON.stringify({ t: 'exec', action: 'go', exec: '1.101' }));
  await wait(150);
  console.log('\nCode d\'acces');
  check('aucune commande passee sans authentification', received.length === 0,
    'recu : ' + JSON.stringify(received));

  ws.send(JSON.stringify({ t: 'hello', code: 'mauvais' }));
  await wait(120);
  check('mauvais code refuse', inbox.some((m) => m.t === 'auth' && m.ok === false));

  ws.send(JSON.stringify({ t: 'hello', code: ACCESS_CODE }));
  await wait(120);
  check('bon code accepte', inbox.some((m) => m.t === 'auth' && m.ok === true));

  // --- executeurs -------------------------------------------------------
  received.length = 0;
  ws.send(JSON.stringify({ t: 'exec', action: 'go', exec: '1.101' }));
  ws.send(JSON.stringify({ t: 'exec', action: 'off', exec: '1.101' }));
  ws.send(JSON.stringify({ t: 'page', page: 2 }));
  await wait(400);
  console.log('\nExecuteurs et pages');
  check('Go+ traduit', received.includes('Go+ Executor 1.101'), JSON.stringify(received));
  check('Off traduit', received.includes('Off Executor 1.101'), JSON.stringify(received));
  check('Page traduite', received.includes('Page 2'), JSON.stringify(received));

  // --- validation des entrees ------------------------------------------
  received.length = 0;
  ws.send(JSON.stringify({ t: 'exec', action: 'go', exec: 'Off Executor 1.1 Thru 1.99' }));
  ws.send(JSON.stringify({ t: 'exec', action: 'inconnu', exec: '1.101' }));
  ws.send(JSON.stringify({ t: 'page', page: 'Delete Sequence 1' }));
  ws.send(JSON.stringify({ t: 'fader', exec: '2.101', value: 5000 }));
  await wait(400);
  console.log('\nValidation des entrees');
  check('executeur non conforme rejete',
    !received.some((l) => l.includes('Thru')), JSON.stringify(received));
  check('action inconnue rejetee',
    !received.some((l) => l.includes('inconnu')), JSON.stringify(received));
  check('page non numerique rejetee',
    !received.some((l) => l.includes('Delete')), JSON.stringify(received));
  check('niveau borne a 100', received.includes('Executor 2.101 At 100'),
    JSON.stringify(received));

  // --- injection de commande -------------------------------------------
  received.length = 0;
  ws.send(JSON.stringify({ t: 'cmd', command: 'Clear\r\nDelete Sequence 1' }));
  await wait(300);
  console.log('\nInjection de seconde commande');
  check('retour chariot neutralise, une seule ligne envoyee', received.length === 1,
    JSON.stringify(received));
  check('la ligne reste sur une seule commande',
    received.length === 1 && received[0] === 'Clear Delete Sequence 1',
    JSON.stringify(received));

  // --- fusion des mouvements de fader ----------------------------------
  received.length = 0;
  for (let i = 0; i <= 60; i++) {
    ws.send(JSON.stringify({ t: 'fader', exec: '2.101', value: i }));
  }
  await wait(500);
  const faderLines = received.filter((l) => l.startsWith('Executor 2.101 At'));
  console.log('\nFusion des mouvements de fader');
  check('61 positions envoyees ne saturent pas la console',
    faderLines.length > 0 && faderLines.length <= 6,
    faderLines.length + ' commandes : ' + JSON.stringify(faderLines));
  check('la derniere position atteint bien la console',
    faderLines[faderLines.length - 1] === 'Executor 2.101 At 60',
    JSON.stringify(faderLines));


  // --- busking : touches momentanees ------------------------------------
  received.length = 0;
  ws.send(JSON.stringify({ t: 'exec', action: 'flashon', exec: '1.107' }));
  await wait(120);
  const afterFlashOn = received.slice();
  ws.send(JSON.stringify({ t: 'exec', action: 'flashoff', exec: '1.107' }));
  ws.send(JSON.stringify({ t: 'exec', action: 'toggle', exec: '1.105' }));
  await wait(250);
  console.log('\nBusking : flash et toggle');
  check('Flash On traduit', received.includes('Flash On Executor 1.107'),
    JSON.stringify(received));
  check('Flash Off traduit', received.includes('Flash Off Executor 1.107'),
    JSON.stringify(received));
  check('Toggle traduit', received.includes('Toggle Executor 1.105'),
    JSON.stringify(received));
  check('le Flash On ne traine pas dans une file (arrive avant le relachement)',
    afterFlashOn.includes('Flash On Executor 1.107'),
    'apres 120 ms : ' + JSON.stringify(afterFlashOn));

  // --- latence des envois immediats -------------------------------------
  received.length = 0;
  stamps.length = 0;
  const sentAt = Date.now();
  ws.send(JSON.stringify({ t: 'exec', action: 'go', exec: '1.101' }));
  await wait(200);
  const latency = stamps.length ? stamps[0] - sentAt : Infinity;
  console.log('\nLatence du chemin immediat');
  check('un Go part sans attendre le cycle de 30 ms (mesure : ' + latency + ' ms)',
    latency < 30, 'latence ' + latency + ' ms');

  // --- masters de vitesse et tap tempo ----------------------------------
  received.length = 0;
  ws.send(JSON.stringify({ t: 'master', master: '3.1', value: 128, min: 40, max: 240 }));
  await wait(200);
  ws.send(JSON.stringify({ t: 'tap', master: '3.1' }));
  await wait(200);
  console.log('\nMasters et tap tempo');
  check('BPM hors plage 0-100 accepte pour un Speed Master',
    received.includes('SpecialMaster 3.1 At 128'), JSON.stringify(received));
  check('tap tempo traduit en Learn',
    received.includes('Learn SpecialMaster 3.1'), JSON.stringify(received));

  received.length = 0;
  ws.send(JSON.stringify({ t: 'master', master: '3.1', value: 9999, min: 40, max: 240 }));
  ws.send(JSON.stringify({ t: 'master', master: 'Delete Sequence 1', value: 100 }));
  await wait(250);
  check('BPM borne au maximum declare',
    received.includes('SpecialMaster 3.1 At 240'), JSON.stringify(received));
  check('numero de master non conforme rejete',
    !received.some((l) => l.includes('Delete')), JSON.stringify(received));

  // --- rafale : le limiteur ne perd aucune commande ---------------------
  received.length = 0;
  for (let i = 0; i < 60; i++) {
    ws.send(JSON.stringify({ t: 'exec', action: 'go', exec: '1.101' }));
  }
  await wait(1200);
  console.log('\nRafale de 60 appuis');
  check('aucun appui perdu malgre le limiteur (recu ' + received.length + '/60)',
    received.length === 60, received.length + ' commandes recues');

  // --- le mot de passe ne fuit pas dans le journal ----------------------
  console.log('\nJournal');
  const logs = inbox.filter((m) => m.t === 'log').map((m) => m.line).join(' | ');
  check('mot de passe masque dans le journal de la surface',
    !logs.includes('secret'), logs.slice(0, 200));
  check('retour console relaye a la surface',
    inbox.some((m) => m.t === 'log' && m.dir === 'rx'));

  ws.close();
  await wait(100);

  console.log('\n' + (failures === 0
    ? 'Tous les tests passent.'
    : failures + ' test(s) en echec.'));
  cleanup();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Test interrompu : ' + err.stack);
  process.exit(1);
});
