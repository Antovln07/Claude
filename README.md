# Kontrolgma2

Surface de contrôle tactile pour piloter une console **grandMA2** à distance, depuis
une tablette, un téléphone ou un handheld Android type **AYN Thor Max**.

Aucune installation sur le terminal : c'est une page web. Un petit service Node.js
tourne sur une machine du réseau et traduit les gestes en commandes console.

**Conçu pour le busking** : pas de conduite pré-programmée, tout se joue en direct.
Touches momentanées, tap tempo sur les Speed Masters, et un chemin d'envoi qui ne
fait pas attendre un appui.

```
tablette / AYN Thor Max          machine du réseau              console grandMA2
   navigateur          HTTP+WS      bridge Node.js     Telnet        station MA2
   (surface)          ─────────►    (ce dépôt)       ─────────►    port TCP 30000
```

---

## Quel protocole, et pourquoi

La grandMA2 expose quatre canaux de télécommande, et un seul permet d'envoyer
**n'importe quelle commande** : le Telnet.

| Canal | Ce qu'il permet | Verdict pour ce projet |
| --- | --- | --- |
| **Telnet** (TCP 30000) | Toute commande exécutable dans la ligne de commande locale [[1]](https://help.malighting.com/grandMA2/en/help/key_remote_control_telnet.html) | **Retenu** — seul canal générique |
| **Web Remote** (navigateur) | Ligne de commande, exécuteurs virtuels, encodeurs, pools, feuilles fixtures [[2]](https://help.malighting.com/grandMA2/en/help/key_remote_control_web_remote.html) | À essayer d'abord (voir ci-dessous) |
| **Remote Input** (DMX, contact sec, notes MIDI) | Déclenche des actions simples [[3]](https://help.malighting.com/grandMA2/en/help/key_remote_control.html) | Demande du matériel, pas d'écran |
| **MIDI Show Control** | Cues, macros, faders, extinction d'exécuteurs [[3]](https://help.malighting.com/grandMA2/en/help/key_remote_control.html) | Demande une interface MIDI |

**L'OSC n'est pas une option ici.** La grandMA2 ne parle pas OSC nativement — c'est
la grandMA3 qui l'a intégré [[4]](https://help.malighting.com/grandMA3/2.3/HTML/remote_inputs_osc.html).
Sur MA2, l'OSC passe par un plugin tiers (OSC_Mate [[5]](https://vldurnov.gumroad.com/l/oscmate)),
donc une dépendance externe payante pour un résultat que le Telnet donne déjà.

Le port **30001** existe aussi, mais en lecture seule (System Monitor) : inutilisable
pour commander.

### Avant d'écrire une ligne de code : essayez le Web Remote natif

La MA2 embarque déjà une télécommande navigateur, à activer dans
`Setup → Console → Global Settings → Remotes → Login Enabled`, puis à ouvrir en
tapant simplement l'IP de la station dans le navigateur de la tablette. Elle bascule
automatiquement entre un rendu téléphone et un rendu tablette [[2]](https://help.malighting.com/grandMA2/en/help/key_remote_control_web_remote.html).

Ses limites, et ce que Kontrolgma2 apporte en plus :

| | Web Remote natif | Kontrolgma2 |
| --- | --- | --- |
| Mise en page | imposée | la vôtre, décrite en JSON |
| Boutons physiques (sticks, gâchettes) | non | oui, via l'API Gamepad |
| Sessions simultanées | 3 maximum | autant que de navigateurs |
| Compte Administrator | interdit à distance | idem (créez un compte dédié) |
| Édition de macros | impossible | via la ligne de commande |
| Développement | aucun | ce dépôt |

Si le Web Remote suffit, ne déployez rien. L'intérêt de Kontrolgma2 commence quand
vous voulez **vos** touches, gros doigts, sous les yeux, et les **commandes physiques
du Thor** mappées sur des exécuteurs.

---

## Pourquoi un bridge, et pas la tablette en direct

Un navigateur ne peut pas ouvrir de socket TCP brut : il ne peut donc pas parler
Telnet à la console. Le bridge tient la session Telnet ouverte (obligatoire : la
connexion doit rester active [[1]](https://help.malighting.com/grandMA2/en/help/key_remote_control_telnet.html))
et expose la surface en HTTP + WebSocket.

Il fait trois choses que la tablette ne peut pas faire seule :

1. **Lissage du débit.** Un doigt sur un fader génère plus de 100 valeurs par
   seconde. Le bridge ne garde que la dernière position de chaque exécuteur et
   n'envoie qu'un paquet toutes les 40 ms (~25/s), avec un plafond par cycle. La
   console n'est jamais noyée, et la position finale arrive toujours.
2. **Reconnexion.** Coupure Wi-Fi, console redémarrée : reconnexion automatique
   avec backoff et re-login transparent.
3. **Validation.** Tout ce qui vient du réseau est vérifié avant d'atteindre la
   ligne de commande (voir *Sécurité*).

---

## Mise en service

### 1. Sur la console

1. Créez un **utilisateur dédié** à la télécommande — le compte `Administrator` est
   refusé à distance, et un compte séparé évite de bloquer un pupitreur.
2. `Setup → Console → Global Settings → Telnet → Login Enabled`.
3. Notez l'IP de la station.

> Attention : ouvrir le setup fixtures ou le scheduler depuis le Telnet **verrouille
> l'accès aux autres utilisateurs sans avertissement** [[1]](https://help.malighting.com/grandMA2/en/help/key_remote_control_telnet.html).
> N'envoyez pas ce genre de commande depuis la surface.

### 2. Sur la machine du réseau

Node.js 18 ou plus, rien d'autre — **aucune dépendance npm** (serveur WebSocket
inclus dans le dépôt). Un Raspberry Pi, un portable de régie ou le PC qui fait
tourner onPC conviennent.

```bash
git clone <ce-dépôt> && cd Kontrolgma2
cp config.example.json config.json
# renseigner l'IP de la console et les identifiants Telnet
npm start
```

### Essayer sans console : le mode démo

Avant de brancher quoi que ce soit, la surface tourne seule :

```bash
npm run demo          # génère public/demo.html
```

Ouvrez `public/demo.html` dans un navigateur, ou `http://<ip>:8080/demo.html`
si le bridge tourne. Aucune console, aucun réseau : le journal affiche la
commande Telnet exacte que chaque geste **aurait** envoyée.

C'est le bon moment pour vérifier ce qui ne dépend pas de la console : taille des
touches sous le pouce, tenue d'un flash, précision du tap tempo, réponse des
sticks du Thor. Et pour relire la syntaxe des gabarits avant de les envoyer pour
de vrai.

La démo est **construite depuis les vraies sources** : elle assemble
`index.html`, `style.css` et `app.js`, et n'insère qu'un faux WebSocket qui
rejoue le protocole du bridge. Elle ne peut donc pas dériver de l'application
réelle. `config.example.json` fournit sa mise en page.

### 3. Sur la tablette ou le Thor

Ouvrez `http://<ip-de-la-machine>:8080`.

- **iPad / iPhone** : Safari → Partager → « Sur l'écran d'accueil ».
- **Android / AYN Thor** : Chrome → menu → « Installer l'application ».

L'app se lance alors en plein écran, sans barre de navigateur.

---

## Configuration (`config.json`)

```json
{
  "console": { "host": "192.168.0.10", "port": 30000,
               "user": "remote", "password": "remote", "throttleMs": 40 },
  "server":  { "port": 8080, "accessCode": "" },
  "allowRawCommands": true
}
```

| Clé | Rôle |
| --- | --- |
| `console.throttleMs` | Intervalle minimal entre deux envois de fader (40 ms) |
| `console.burstLimit` | Envois immédiats max par seconde (30 par défaut) |
| `console.loginTemplate` | Forme de la ligne de login. Défaut : `login "{user}" "{password}"`. Si la station refuse, essayer `login {user} {password}` |
| `server.accessCode` | Code demandé à l'ouverture. Vide = aucun contrôle |
| `allowRawCommands` | `false` désactive la ligne de commande libre |

### Surface

```json
"surface": {
  "title": "Kontrolgma2",
  "columns": 4,
  "pages": [1, 2, 3, 4],
  "execButtons": [{ "label": "Look 1", "exec": "1.101", "mode": "go" },
                  { "label": "Strobe", "exec": "1.107", "mode": "flash" }],
  "execFaders":  [{ "label": "Wash",   "exec": "2.101" }],
  "commands":    [{ "label": "Clear", "command": "Clear", "confirm": true }]
}
```

`exec` s'écrit `page.exécuteur` (`1.101`) ou juste le numéro. `mode` vaut `go`
(défaut), `flash` ou `toggle`. `confirm: true` ajoute une demande de confirmation.
`columns` force le nombre de colonnes (sinon adapté à la largeur de l'écran).

### Masters spéciaux

```json
"masters": [
  { "label": "Speed 1", "master": "3.1", "type": "bpm",   "min": 40, "max": 240 },
  { "label": "Rate 1",  "master": "4.1", "type": "level", "min": 0,  "max": 100 }
]
```

`type: "bpm"` ajoute le bouton `TAP`, `÷2` et `×2`, et affiche la valeur en BPM.
`type: "level"` reste en pourcentage.

> **Relevez vos numéros sur la console** : `Setup → Show → Special Masters`. La
> numérotation dépend de votre show, et ce dépôt n'en présume rien — `3.1` dans
> l'exemple vient d'une intégration existante [[10]](https://blt-guide.deepsymmetry.org/beat-link-trigger/8.0.0/Integration_GrandMA2.html),
> ce n'est pas une garantie pour votre configuration.

### Gabarits de commande

**La surface ne contient aucune syntaxe MA2.** Elle envoie des intentions, le bridge
les traduit avec ces gabarits — modifiables sans toucher au code :

```json
"commandTemplates": {
  "go":       "Go+ Executor {exec}",
  "goBack":   "Go- Executor {exec}",
  "off":      "Off Executor {exec}",
  "pause":    "Pause Executor {exec}",
  "fader":    "Executor {exec} At {value}",
  "page":     "Page {page}",
  "flashOn":  "Flash On Executor {exec}",
  "flashOff": "Flash Off Executor {exec}",
  "toggle":   "Toggle Executor {exec}",
  "master":   "SpecialMaster {master} At {value}",
  "learn":    "Learn SpecialMaster {master}"
}
```

Les formes `Flash On` / `Flash Off` [[8]](https://help.malighting.com/grandMA2/en/help/key_keyword_flash.html),
`Toggle` [[9]](https://help2.malighting.com/grandMA2/en/help/key_keyword_toggle.html),
`SpecialMaster … At …` et `Learn SpecialMaster …` [[10]](https://blt-guide.deepsymmetry.org/beat-link-trigger/8.0.0/Integration_GrandMA2.html)
sont celles documentées par MA ou employées par des intégrations Telnet existantes.

> **À vérifier sur votre version.** Ces gabarits suivent la syntaxe usuelle de la
> ligne de commande MA2, mais ils n'ont pas été testés sur une console réelle (voir
> *État de validation*). Testez-les d'abord sur **grandMA2 onPC**, onglet
> « Commande » ouvert : la surface affiche chaque ligne envoyée et le retour de la
> console. Corrigez le gabarit si la console renvoie une erreur de syntaxe.

### Manettes et boutons physiques

```json
"gamepad": {
  "enabled": true, "deadzone": 0.06,
  "axisFaders": [{ "axis": 1, "invert": true, "exec": "2.101" }],
  "buttons": [{ "button": 0, "action": "go", "exec": "1.101" },
              { "button": 5, "action": "pageUp" }]
}
```

`axis` et `button` suivent la numérotation standard de l'API Gamepad : axes 0/1 =
stick gauche X/Y, 2/3 = stick droit ; boutons 0-3 = A/B/X/Y, 4/5 = gâchettes hautes,
12-15 = croix directionnelle. Actions possibles : `go`, `off`, `goback`, `pause`,
`pageUp`, `pageDown`, `cmd` (avec `command`).

Les **sticks Hall effect** de l'AYN Thor Max donnent une course analogique précise et
sans dérive : c'est ce qui rend le pilotage de fader à la manette réellement jouable,
là où une croix directionnelle ne fait que des sauts.

---

## Utilisation

| Geste | Mode `go` (défaut) | Mode `toggle` | Mode `flash` |
| --- | --- | --- | --- |
| Appui court | `Go+` | `Toggle` | — |
| Appui long (0,5 s) | `Off` | `Off` | — |
| Appui maintenu | — | — | `Flash On` puis `Flash Off` au relâchement |

Le mode se choisit **par touche** dans `config.json` (`"mode": "flash"`). Une touche
momentanée porte un liseré ambre, une bascule un liseré vert : on distingue au premier
coup d'œil ce qui reste allumé de ce qui ne dure que l'appui.

| Autre geste | Effet |
| --- | --- |
| Glisser dans un fader | Niveau 0-100 %, envoyé en continu, **multi-touch** |
| `TAP` (onglet Tempo) | `Learn SpecialMaster` + BPM mesuré affiché |
| `−` `+` `÷2` `×2` | Réglage direct du master |
| `P1`…`P4` | Changement de page |
| Cadenas | **Verrou global** |

**La surface démarre toujours verrouillée.** Tant que le cadenas est rouge, aucun
message ne part : on peut la sortir de sa poche sans risque pendant un show. Le
verrou est côté surface, il n'affecte pas les autres clients.

L'onglet « Commande » donne la ligne de commande MA2 complète et le journal : en
ambre ce qui part vers la console, en gris ce qu'elle répond. C'est l'outil pour
vérifier un gabarit ou comprendre un refus.

### Sur l'AYN Thor Max (double écran)

L'appareil a un écran principal 6" et un second de 3,92". La surface détecte les
hauteurs réduites (≤ 460 px CSS) et resserre automatiquement les cibles. Pour
exploiter les deux dalles, ouvrez **deux fenêtres** du navigateur : les exécuteurs
sur la grande, les faders ou le journal sur la petite. Chaque fenêtre est un client
indépendant, avec son propre verrou.

---

## Busking

Trois choix de conception découlent directement du busking.

### 1. Les touches momentanées sont de vraies touches momentanées

Un strobe ou un banc de blinders ne se déclenche pas, il se **tient**. En mode
`flash`, l'appui envoie `Flash On Executor …` et le relâchement `Flash Off …` —
c'est exactement le comportement d'un bouton d'exécuteur physique [[8]](https://help.malighting.com/grandMA2/en/help/key_keyword_flash.html).

La touche **capture le pointeur** : le `Flash Off` part même si le doigt glisse
hors de la touche pendant l'appui. Un filet supplémentaire déclenche le relâchement
si l'onglet passe en arrière-plan ou perd le focus — sans quoi un banc resterait
allumé sur scène après un glissement de doigt.

Les gâchettes d'une manette fonctionnent pareil (`"action": "flash"`) : les deux
fronts, appui et relâchement, sont suivis.

### 2. Le tempo se tape

L'onglet **Tempo** pilote les Speed Masters en BPM et les Rate Masters en pourcent.
Le bouton `TAP` envoie `Learn SpecialMaster …` : c'est la console qui mesure l'écart
entre deux taps. En parallèle, la surface calcule le BPM localement et l'affiche
(« mesuré ici : 124 BPM ») — pur retour visuel, mais c'est le seul repère disponible
(voir la limite ci-dessous). `÷2` et `×2` servent les changements de feel à la volée.

Un bouton de manette peut porter le tap (`"action": "tap"`), ce qui laisse les deux
mains libres.

### 3. Un appui ne fait pas la queue

Les mouvements de fader sont fusionnés et lissés à 40 ms — c'est nécessaire, un doigt
génère 100+ valeurs par seconde. Mais appliquer ce lissage à un appui serait une
faute : 40 ms de retard sur un `Flash Off` s'entendent, et sur un tap tempo la gigue
se convertit directement en erreur de BPM.

Les appuis, changements de page, taps et la ligne de commande passent donc par un
**chemin d'envoi immédiat**, sans attendre le cycle. Mesuré en test : **1 ms** entre
la réception du message et l'écriture sur le fil Telnet, contre 40 ms si l'appui
était mis en file. Un limiteur (30 envois immédiats par seconde, réglable via
`console.burstLimit`) protège la session ; au-delà, les commandes repassent par la
file ordonnée sans jamais être perdues — vérifié sur une rafale de 60 appuis.

### La limite à connaître : aucun retour d'état

Le Telnet exécute des commandes, il ne diffuse pas l'état des exécuteurs. **La
surface ne sait pas ce qui tourne sur la console** : elle est en aveugle, les touches
n'affichent que votre propre action, pas l'état réel.

En busking c'est la contrainte majeure. Deux parades :

- Le **Web Remote natif** affiche, lui, le retour des séquences et des fixtures [[2]](https://help.malighting.com/grandMA2/en/help/key_remote_control_web_remote.html).
  Ouvert sur un second onglet ou une seconde dalle, il sert de retour d'état pendant
  que Kontrolgma2 sert de surface de jeu.
- L'onglet **Commande** affiche la réponse de la console à chaque commande : c'est
  le retour brut, utile pour vérifier qu'un `Flash On` a bien été accepté.

---

## Sécurité

Le mot de passe Telnet donne le contrôle complet de la console. Ce dépôt part du
principe que le réseau lumière est un réseau de confiance, et ajoute quelques
garde-fous :

- `config.json` est **exclu de Git** (le mot de passe y est en clair).
- Le mot de passe est **masqué dans le journal** de la surface.
- `server.accessCode` demande un code avant d'accepter la moindre commande.
- **Validation systématique** : un numéro d'exécuteur doit correspondre à
  `n` ou `n.n`, un niveau est borné à 0-100, une page doit être un entier.
- Les **retours chariot sont neutralisés** dans les commandes libres : impossible de
  glisser une seconde commande non validée dans la session Telnet.

Ce qui n'est **pas** fait : ni HTTPS, ni chiffrement, ni comptes multiples. N'exposez
jamais ce service sur Internet. Réseau local ou VPN, et un compte console dédié aux
droits limités.

---

## État de validation

Ce que les tests couvrent réellement, contre une **fausse station MA2** (aucune
console n'a été branchée) :

```bash
npm test
```

30 vérifications, toutes au vert :

- **Session** : login envoyé avec les identifiants de config, retour console relayé,
  mot de passe masqué dans le journal.
- **Traduction** : `Go+`, `Off`, `Page`, `Flash On`, `Flash Off`, `Toggle`,
  `SpecialMaster … At …`, `Learn SpecialMaster …`.
- **Busking** : le `Flash On` arrive avant le relâchement (pas de mise en file) ;
  latence du chemin immédiat mesurée à **1 ms** ; rafale de 60 appuis → 60 commandes
  reçues, aucune perdue.
- **Fusion** : 61 positions de fader → 4 commandes, position finale exacte.
- **Validation** : niveaux bornés à 100, BPM borné au maximum déclaré, exécuteurs,
  pages et numéros de master non conformes rejetés, injection d'une seconde commande
  par retour chariot neutralisée, aucune commande acceptée sans le code d'accès.

Le rendu de la surface est vérifié dans Chromium en 1024×768 (tablette) et 640×360
(Thor en paysage) sur les quatre vues, sans erreur JavaScript. Le tap tempo mesuré
localement rend 124 BPM sur des taps à 480 ms (attendu 125).

**Non validé, et à faire sur place :**

- La syntaxe des gabarits de commande sur une console ou un onPC réel.
- La forme exacte du login (avec ou sans guillemets) sur votre station.
- Vos numéros de Special Masters.
- La latence réelle Wi-Fi → console en conditions de scène.
- Le mapping des axes et boutons du Thor Max (numérotation à confirmer manette en main).
- Le comportement de `Toggle` et `Flash` sur des exécuteurs réellement assignés.

Testez d'abord sur **grandMA2 onPC**, jamais directement sur un show.

---

## Structure

```
server/bridge.js       serveur HTTP + WebSocket, validation, traduction
server/ma2-telnet.js   session Telnet : login, reconnexion, lissage du débit
server/ws.js           serveur WebSocket minimal (RFC 6455), sans dépendance
public/                surface : index.html, app.js, style.css, icône, manifeste
test/e2e.js            test de bout en bout avec fausse console
tools/build-demo.js    génère la démo autonome depuis les vraies sources
config.example.json    modèle de configuration
```

---

## Références

[1] [MA Lighting — Telnet Remote, grandMA2](https://help.malighting.com/grandMA2/en/help/key_remote_control_telnet.html)
[2] [MA Lighting — Web Remote, grandMA2](https://help.malighting.com/grandMA2/en/help/key_remote_control_web_remote.html)
[3] [MA Lighting — Remote Controlling the System, grandMA2](https://help.malighting.com/grandMA2/en/help/key_remote_control.html)
[4] [MA Lighting — OSC (Open Sound Control), grandMA3 2.3](https://help.malighting.com/grandMA3/2.3/HTML/remote_inputs_osc.html)
[5] [OSC_Mate — plugin OSC tiers pour grandMA2](https://vldurnov.gumroad.com/l/oscmate)
[6] [MDN — Writing WebSocket servers (handshake RFC 6455)](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API/Writing_WebSocket_servers)
[7] [AYN — Thor (caractéristiques : double AMOLED, Snapdragon 8 Gen 2, contrôles Hall effect)](https://www.ayntec.com/products/ayn-thor)
[8] [MA Lighting — Flash Keyword, grandMA2](https://help.malighting.com/grandMA2/en/help/key_keyword_flash.html)
[9] [MA Lighting — Toggle Keyword, grandMA2](https://help2.malighting.com/grandMA2/en/help/key_keyword_toggle.html)
[10] [Beat Link Trigger — intégration grandMA2 (Telnet 30000, SpecialMaster, Learn)](https://blt-guide.deepsymmetry.org/beat-link-trigger/8.0.0/Integration_GrandMA2.html)
