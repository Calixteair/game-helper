# Game Helper (POC)

Extension Chrome/Chromium (Manifest V3) **multi-jeux** : un module par site, un noyau commun — 8 jeux.

> ⚠️ Ces modules aident à gagner des parties en ligne, contre d'autres joueurs. C'est contraire au règlement de la
> plupart des cours, compétitions et plateformes (risque de bannissement). Projet d'étude : reverse d'applications web,
> extensions MV3, tests sur parties réelles.

| Jeu | Site | Ce que fait le module | Statut |
|---|---|---|---|
| **Kahoot** | kahoot.it | Surligne la bonne réponse (API quiz publique, challenge, recherche, IA en dernier recours) ; auto-clic optionnel | Testé en parties réelles : solo 8/8, challenge 14/14, classic 14/14 |
| **BombParty** | jklm.fun | Propose un mot contenant la syllabe (FR/EN) ; frappe auto à rythme humain optionnelle | E2E local 8/8 (page simulée fidèle au code du jeu) ; validé en partie réelle |
| **Wordle / SUTOM** | nytimes.com, sutom.nocle.fr | Solveur honnête (couleurs seulement) : meilleur mot à jouer ; saisie auto optionnelle | E2E local 5/5 (parties simulées gagnées en 3 et 5 coups) |
| **Sudoku** | sudoku.com | Prochain coup « pédagogique » (case, chiffre, technique), erreurs signalées ; jeu auto optionnel | E2E local 4/4 (grille entière jouée) |
| **Démineur** | minesweeper.online | **Indication seule** : cases sûres, mines certaines, sinon case la moins risquée (exacte, ou « ≈ » sur les très grandes frontières) | E2E 4/4, aucun événement envoyé ; solveur vérifié sur 200 plateaux + parties expert |
| **2048** | play2048.co | Meilleur coup (expectimax) ; jeu auto optionnel | E2E 2/2 ; IA ≥ 1024 sur chaque partie simulée |
| **Cémantix / Pédantix** | certitudes.org | **Suggestions seulement** (IA ; mots fréquents pour Pédantix) — tu tapes | E2E 2/2 avec IA locale, formulaire jamais touché |
| **skribbl.io** | skribbl.io | Mots possibles d'après l'indice (`_ a _ _ e`, longueurs, expressions) ; propositions auto plafonnées ; apprend les mots des parties | E2E local 6/6 ; partie réelle à valider |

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

## Module skribbl.io

Un joueur dessine, les autres devinent le mot ; l'indice montre la longueur et révèle des lettres au fil du temps.

- **Lecture** : `#game-word .hints .container` — une case `.hint` par caractère (`_` caché, lettre révélée, espace
  entre deux mots) et `.word-length`. Le code du jeu est fermé (pas de globales) mais le DOM suffit ; pas de contrôle `isTrusted`.
- **Candidats**, par priorité : **mots appris** > liste Pictionary FR (expressions comprises : « tour eiffel ») >
  mots courants > mots rares — toujours conformes au motif (longueur, lettres révélées, espaces).
- **Mots appris** : le mot annoncé en fin de manche (« The word was '…' ») n'est retenu que s'il **colle au motif de la
  manche jouée** (un message de joueur ne peut pas polluer la liste) ; le mot que tu dessines est retenu aussi.
  Popup : compteur et bouton « oublier ».
- **Mode indication** (défaut) : candidats dans le badge. **Mode auto** : propositions dans le chat, espacées
  (3–7 s) et plafonnées (4 par manche par défaut) — le chat est visible de tous.

## Module Wordle / SUTOM

- **Solveur honnête** : uniquement les couleurs affichées. Les deux sites exposent le mot du jour côté client
  (fichier SUTOM, API NYT) : **jamais lu**.
- Coup choisi : celui qui **minimise le nombre attendu de mots restants** (somme des carrés des groupes de couleurs),
  mots courants d'abord ; règle standard des doublons. SUTOM : première lettre imposée, et on joue dans le
  dictionnaire public du jeu (`/js/mots/listeMotsProposables.<L>.<X>.js`). Simulation : ≥ 95 % des parties en 6 coups.
- Lecture : SUTOM `#grille` (classes `bien-place` / `mal-place` / `non-trouve`), NYT tuiles `data-state`.
  Saisie auto : `keypress` (SUTOM) / `keydown` sur `window` (NYT) — jamais pendant une animation, une fenêtre
  modale, ou quand tu es en train de taper.

## Module Sudoku (sudoku.com)

- **Honnête** : le site envoie la solution au navigateur (API, sauvegarde, niveaux embarqués) — `bridge.js` ne lit et
  ne transmet que la **grille de départ** (`mission`) et les **chiffres saisis** ; notre solveur (propagation + retour
  arrière) trouve la solution lui-même. Un test E2E échoue si la solution du site passe par le pont.
- **Prochain coup** expliqué : seul chiffre possible dans une case > seule place pour un chiffre dans une ligne /
  colonne / région > déduction du solveur. Chiffres saisis faux signalés (et jamais joué par-dessus en auto).
- Grille dessinée en **canvas** (chiffres en tracés vectoriels, pas de texte) : la case est surlignée par-dessus ;
  en auto, clic sur la case puis sur le pavé `#numpad` (événements synthétiques acceptés par le jeu).

## Module Démineur (minesweeper.online) — indication seule

- **Aucun clic, aucune modification du jeu** : le site détecte les événements non `isTrusted`, enregistre la pile
  d'appels et les **remonte à son serveur** (anti-triche, sanctions). L'extension pose des repères par-dessus la grille.
- 🟩 sûres / 🟥 mines : règle de base et inclusion de contraintes, **itérées jusqu'à stabilité** ;
  🟨 sinon : **probabilités exactes** — énumération de la frontière par groupes, combinés par convolution et pondérés
  par C(cases isolées, mines restantes − k) (en logarithmes : grilles jusqu'à 100×100).
- Vérifié contre un calcul exhaustif (toutes les dispositions de mines) sur **200 plateaux aléatoires** — ce banc a
  trouvé deux vrais bugs avant livraison (déductions non itérées, pondération par groupe au lieu de globale).
- Lecture du DOM (`#cell_x_y`), classes testées par suffixe (le préfixe dépend du thème : `hd_`, `al_`…).

## Module 2048 (play2048.co)

- État de partie **obfusqué** dans `localStorage` (clé hachée, valeur XOR + base64 au padding transformé — relevé dans
  le code du site) : `bridge.js` décode chaque écriture du jeu (rendu en canvas Pixi, rien dans le DOM).
- **Expectimax** (profondeur 2–3 selon les cases vides, apparitions 2/4 pondérées 90/10), évaluation : cases vides,
  monotonie, régularité, grosse tuile dans un coin. Atteint ≥ 1024 sur chaque partie simulée du banc de test.
- Auto : `keydown` sur `window` avec `code` (`ArrowLeft`…) — le jeu lit `e.code`, pas `e.key`.

## Module Cémantix / Pédantix (certitudes.org) — suggestions seulement

- Les deux jeux **piègent les soumissions scriptées** : si la pile d'appels est trop profonde, faux score aléatoire
  sans erreur ; sans l'en-tête `Origin` du site, l'API renvoie une fausse victoire. L'extension ne saisit ni ne
  soumet donc **rien** : elle lit l'historique de tes essais (`localStorage`) et propose des mots.
- **Cémantix** : l'IA (onglet IA) reçoit tes meilleurs essais avec leur température et propose des mots plus proches.
  Le vrai modèle du site (word2vec frWac, CC-BY, ~2 Go) est trop lourd pour une extension.
- **Pédantix** : mots fréquents dont la longueur correspond à une case encore masquée, puis l'IA sur le squelette
  de l'article (mots révélés + trous de longueur connue).

## Module Kahoot

Voir [docs/kahoot.md](docs/kahoot.md) (sources de réponse, IA, auto-clic via débogueur, résultats en parties réelles).

## Architecture

```
src/background.js            routeur du service worker : messages « jeu:type », frame émettrice vérifiée par jeu
src/core/                    commun : réglages IA, LLM, clics réels (débogueur), kit des content scripts, popup
src/games/kahoot/            module Kahoot
src/games/bombparty/         module BombParty (bridge, content, background, lib/words.js, defaults.js)
src/games/skribbl/           module skribbl.io (content, background, lib/pattern.js, defaults.js)
src/games/wordle/            module Wordle / SUTOM (content à deux adaptateurs, background, lib/solver.js)
src/games/sudoku/            module Sudoku (bridge, content, background, lib/solver.js)
src/games/minesweeper/       module Démineur, indication seule (content, background, lib/solver.js)
src/games/g2048/             module 2048 (bridge, content, background, lib/ai.js)
src/games/certitudes/        module Cémantix / Pédantix, suggestions seulement (content, background, lib/hints.js)
data/                        dictionnaires (CC BY-SA 4.0, voir LICENSES.md)
```

Ajouter un jeu : un dossier `src/games/<jeu>/` qui exporte `create<Jeu>Module()` (`id`, `frameUrl`, `handlers`,
`popupHandlers`, `toggleMode`), ses content scripts dans le manifest (avec `src/core/content/kit.js` en premier),
un onglet dans le popup (`data-pref` pour les réglages).

## Tests

```bash
npm test                 # tests unitaires (node --test), hors ligne
npm run e2e              # extension réelle, Chromium headless, pages simulées : 41 scénarios sur les 8 jeux
npm run live             # Kahoot : partie solo réelle (voir docs/kahoot.md pour classic / challenge)
npm run live:bombparty   # BombParty : partie réelle en salle PRIVÉE jklm (joueur avec extension + figurant)
npm run dictionaries     # reconstruit data/words-*.txt (sources figées)
```

## Limites connues

- **L'extension est visible depuis la page** : badge (`#gh-badge`), repères (`#gh-ms-layer`…) et événements de pont
  (`gh-sudoku`, `gh-2048`…) sont lisibles par les scripts du site. Aucun événement n'est envoyé aux jeux en
  « indication seule », mais un site qui chercherait ces éléments saurait que l'extension est là. (Un shadow DOM
  fermé les masquerait, au prix des tests E2E qui s'appuient dessus.)
- Les E2E tournent sur des **copies locales** fidèles au code relevé des sites ; seuls Kahoot (toutes ses parties),
  BombParty et les tests manuels de l'utilisateur ont été validés en partie réelle. Un site qui change son front
  peut casser un module : les sélecteurs sont regroupés en tête de chaque content script.

## Licences

Code : MIT. Dictionnaires `data/words-*.txt` : CC BY-SA 4.0 (adaptation de listes MIT classées par fréquences
CC BY-SA 4.0) — détails dans [data/LICENSES.md](data/LICENSES.md).
