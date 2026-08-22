# Kontrolgma2

Surface de contrôle tactile pour piloter une console **grandMA2** à distance, depuis
une tablette, un téléphone ou un handheld Android type **AYN Thor Max**.

Aucune installation sur le terminal : c'est une page web. Un petit service Node.js
tourne sur une machine du réseau et traduit les gestes en commandes console.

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
| `console.throttleMs` | Intervalle minimal entre deux envois (40 ms par défaut) |
| `server.accessCode` | Code demandé à l'ouverture. Vide = aucun contrôle |
| `allowRawCommands` | `false` désactive la ligne de commande libre |

### Surface

```json
"surface": {
  "title": "Kontrolgma2",
  "columns": 4,
  "pages": [1, 2, 3, 4],
  "execButtons": [{ "label": "Look 1", "exec": "1.101" }],
  "execFaders":  [{ "label": "Wash",   "exec": "2.101" }],
  "commands":    [{ "label": "Clear", "command": "Clear", "confirm": true }]
}
```

`exec` s'écrit `page.exécuteur` (`1.101`) ou juste le numéro. `confirm: true` ajoute
une demande de confirmation. `columns` force le nombre de colonnes (sinon adapté à
la largeur de l'écran).

### Gabarits de commande

**La surface ne contient aucune syntaxe MA2.** Elle envoie des intentions, le bridge
les traduit avec ces gabarits — modifiables sans toucher au code :

```json
"commandTemplates": {
  "go":     "Go+ Executor {exec}",
  "goBack": "Go- Executor {exec}",
  "off":    "Off Executor {exec}",
  "pause":  "Pause Executor {exec}",
  "fader":  "Executor {exec} At {value}",
  "page":   "Page {page}"
}
```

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

| Geste | Effet |
| --- | --- |
| Appui court sur une touche | `Go+` sur l'exécuteur |
| Appui long (0,5 s) | `Off` sur l'exécuteur — une barre rouge se remplit |
| Glisser dans un fader | Niveau 0-100 %, envoyé en continu |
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

20 vérifications, toutes au vert : login, traduction Go+/Off/Page, bornage des
niveaux, rejet des exécuteurs et pages non conformes, neutralisation d'une injection
de commande, fusion de 61 positions de fader en ≤ 6 commandes avec position finale
correcte, masquage du mot de passe, relais du retour console.

Le rendu de la surface est vérifié dans Chromium en 1024×768 (tablette) et 640×360
(Thor en paysage), sans erreur JavaScript.

**Non validé, et à faire sur place :**

- La syntaxe des gabarits de commande sur une console ou un onPC réel.
- Le comportement du login Telnet avec un vrai compte utilisateur MA2.
- La latence réelle Wi-Fi → console en conditions de scène.
- Le mapping des axes et boutons du Thor Max (numérotation à confirmer manette en main).

Testez d'abord sur **grandMA2 onPC**, jamais directement sur un show.

---

## Structure

```
server/bridge.js       serveur HTTP + WebSocket, validation, traduction
server/ma2-telnet.js   session Telnet : login, reconnexion, lissage du débit
server/ws.js           serveur WebSocket minimal (RFC 6455), sans dépendance
public/                surface : index.html, app.js, style.css, icône, manifeste
test/e2e.js            test de bout en bout avec fausse console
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
