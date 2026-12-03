# Game Helper (POC)

Extension Chrome/Chromium (Manifest V3) **multi-jeux** : un module par site, un noyau commun.

> ⚠️ Ces modules aident à gagner des parties en ligne, contre d'autres joueurs. C'est contraire au règlement de la
> plupart des cours, compétitions et plateformes (risque de bannissement). Projet d'étude : reverse d'applications web,
> extensions MV3, tests sur parties réelles.

| Jeu | Site | Ce que fait le module | Statut |
|---|---|---|---|
| **Kahoot** | kahoot.it | Surligne la bonne réponse (API quiz publique, challenge, recherche, IA en dernier recours) ; auto-clic optionnel | Testé en parties réelles : solo 8/8, challenge 14/14, classic 14/14 |
| **BombParty** | jklm.fun | Propose un mot contenant la syllabe (FR/EN) ; frappe auto à rythme humain optionnelle | E2E local 9/9 (page simulée fidèle au code du jeu) ; validé en partie réelle |

## Installation

1. `git clone` ce dépôt.
2. Chrome/Chromium → `chrome://extensions` → **Mode développeur** → **Charger l'extension non empaquetée** → dossier du dépôt.
3. Après chaque mise à jour : **↻** sur la carte de l'extension, puis recharger l'onglet du jeu
   (sinon Chromium peut garder l'ancien service worker).

Le popup a un onglet par jeu (ouvert sur le jeu de l'onglet actif) et un onglet **IA** commun.
**Alt+Maj+K** bascule le mode du jeu de l'onglet actif (indication ↔ auto).

## Module BombParty (jklm.fun)

Une syllabe s'affiche ; il faut taper un mot qui la contient avant que la bombe explose.

- **Lecture** : `bridge.js` (monde de la page, iframe `phoenix.jklm.fun`) s'abonne au `socket` du jeu —
  `nextTurn(joueur, syllabe)`, `correctWord`, `failWord`, `setMilestone` — et lit `selfPeerId`, `rules.dictionaryId`
  (langue du salon) et les lettres bonus manquantes. Lecture seule : il n'émet jamais rien.
- **Choix du mot** (`lib/words.js`, testé) : contient la syllabe (accents ignorés), jamais un mot déjà joué ni déjà refusé,
  **mots courants d'abord** (classés par fréquence d'usage), longueur « humaine » réglable, lettres bonus manquantes
  privilégiées (vie en plus), tirage au hasard parmi les meilleurs.
- **Mode indication** (défaut) : le mot s'affiche dans un badge, tu le tapes.
- **Mode frappe auto** : lettre par lettre (vitesse en mots/min, temps de réaction, fautes de frappe corrigées), arrêt net si
  le tour se termine, autre mot si le serveur refuse. BombParty n'exige pas d'événements `isTrusted` : remplir le champ et
  soumettre le formulaire suffit (c'est ce que fait le jeu lui-même) — **pas de débogueur ni de bandeau**.
  Le mot est tapé sous sa forme a-z (sans accents ni ligatures), celle que le jeu retient.
- **Pont page ↔ extension par événement DOM**, jamais `postMessage` : le jeu fait `parentWindow = event.source` sur tout
  message reçu, un `postMessage` détournerait ses messages à la page (focus, chat, déconnexion). Verrouillé par l'E2E.
  ⚠️ Les autres joueurs voient ta frappe **en direct** : un rythme surhumain se remarque.
- **Dictionnaires** : `data/words-fr.txt` (331 775 mots), `data/words-en.txt` (274 932), reconstruits par
  `npm run dictionaries` — voir [data/LICENSES.md](data/LICENSES.md).

## Module Kahoot

Voir [docs/kahoot.md](docs/kahoot.md) (sources de réponse, IA, auto-clic via débogueur, résultats en parties réelles).

## Architecture

```
src/background.js            routeur du service worker : messages « jeu:type », frame émettrice vérifiée par jeu
src/core/                    commun : réglages IA, LLM, clics réels (débogueur), kit des content scripts, popup
src/games/kahoot/            module Kahoot
src/games/bombparty/         module BombParty (bridge, content, background, lib/words.js, defaults.js)
data/                        dictionnaires (CC BY-SA 4.0, voir LICENSES.md)
```

Ajouter un jeu : un dossier `src/games/<jeu>/` qui exporte `create<Jeu>Module()` (`id`, `frameUrl`, `handlers`,
`popupHandlers`, `toggleMode`), ses content scripts dans le manifest (avec `src/core/content/kit.js` en premier),
un onglet dans le popup (`data-pref` pour les réglages).

## Tests

```bash
npm test                 # tests unitaires (node --test), hors ligne
npm run e2e              # extension réelle, Chromium headless : Kahoot (9 scénarios) + BombParty (9, page simulée)
npm run live             # Kahoot : partie solo réelle (voir docs/kahoot.md pour classic / challenge)
npm run live:bombparty   # BombParty : partie réelle en salle PRIVÉE jklm (joueur avec extension + figurant)
npm run dictionaries     # reconstruit data/words-*.txt (sources figées)
```

## Licences

Code : MIT. Dictionnaires `data/words-*.txt` : CC BY-SA 4.0 (adaptation de listes MIT classées par fréquences
CC BY-SA 4.0) — détails dans [data/LICENSES.md](data/LICENSES.md).
