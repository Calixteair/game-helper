# Kahoot Helper (POC)

Extension Chrome/Chromium (Manifest V3) qui **surligne la bonne réponse** pendant une partie Kahoot.
Projet d'étude : reverse d'une API web, interception WebSocket dans une extension MV3, matching robuste.

> ⚠️ Utiliser ça dans une partie notée ou une compétition enfreint très probablement son règlement
> et les conditions d'utilisation de Kahoot. C'est un POC technique : à utiliser pour apprendre,
> s'entraîner en solo ou tester ses propres quiz.

**Statut : v0.1 — jalon 2 (indication).** Auto-clic et fallback IA arrivent en v2 ([roadmap](docs/ROADMAP.md)).

## Comment ça trouve la réponse

Kahoot expose publiquement le contenu des quiz **publics**, bonnes réponses comprises :
`GET https://create.kahoot.it/rest/kahoots/{uuid}` → `questions[].choices[].correct`.
Tout le travail consiste à retrouver **quel quiz** est joué, puis **quelle question** est à l'écran.

```
              ┌─────────── sources, dans l'ordre ───────────┐
question ──▶  │ 1. ID auto     (WebSocket, REST, URL, challenge) │──▶ quiz ──▶ question ──▶ tuiles
 affichée     │ 2. ID manuel   (collé dans le popup)            │     (API)   (texte >     (texte >
              │ 3. recherche   (titre du quiz, puis question)   │              index)       ordre)
              │ 4. IA          (v2 : Claude / OpenRouter / Ollama)│
              └─────────────────────────────────────────────────┘
```

Le badge en bas à droite indique toujours **la source** et une **confiance** :

| Confiance | Signification |
|---|---|
| 100 % | question retrouvée par son texte, tuile identifiée par son texte |
| 80 % | question retrouvée par son numéro, tuile identifiée par son texte |
| 70 % | question retrouvée par son texte, tuiles sans texte (images/formes) |
| 50 % | tout repose sur l'ordre : faux si l'hôte a activé le mélange des réponses |

Garde-fou : un quiz trouvé par **recherche** n'est accepté que si les choix affichés existent tous
dans la question trouvée. Une question générique (« En quelle année… ? ») ne peut donc pas
emprunter les réponses d'un autre quiz.

## Installation (mode développeur)

1. `git clone` ce dépôt.
2. Chrome/Chromium → `chrome://extensions` → activer **Mode développeur**.
3. **Charger l'extension non empaquetée** → choisir le dossier du dépôt (celui qui contient `manifest.json`).
4. Rejoindre une partie sur `https://kahoot.it`.

Après une mise à jour du code : bouton ↻ sur la carte de l'extension, **puis recharger l'onglet Kahoot**.

## Usage selon le mode de jeu

| Mode | Ce qui se passe |
|---|---|
| **Solo** (`kahoot.it/solo?quizId=…` ou `create.kahoot.it/solo?…`) | ID dans l'URL → réponses exactes. **Testé en partie réelle : 8/8.** |
| **Challenge / devoir** (`kahoot.it/challenge/…`) | Le challenge est lu via `rest/challenges/…` → ID du quiz automatique → réponses exactes. |
| **Questions affichées sur ton appareil** | Texte question + choix lus dans le DOM → match exact, même si les réponses sont mélangées. |
| **Classic** (questions projetées, tuiles colorées seules) | Si l'ID ou le titre du quiz passe dans le WebSocket → réponse par numéro de question (≤ 80 %). Sinon, colle l'ID dans le popup (lien `create.kahoot.it/details/…` accepté). |

Un quiz **privé** n'est pas lisible par l'API : seule l'IA (v2) pourra aider.

## Architecture

| Fichier | Rôle |
|---|---|
| `src/interceptor.js` | Monde **MAIN**, `document_start` : écoute WebSocket / fetch / XHR de la page, remonte quizId, titre, index de question. N'altère rien. |
| `src/content.js` | Monde isolé : relaie au service worker (file d'envoi ordonnée), lit les tuiles, surligne, affiche le badge. Sélecteurs DOM regroupés dans `SELECTORS`. |
| `src/background.js` | Service worker (module) : seul à faire du réseau, valide les entrées de la page, état par onglet dans `storage.session`. |
| `src/lib/` | Logique pure, testée sous Node : `kahoot-api`, `matcher`, `solver` (cascade), `challenge`, `text`. |
| `src/popup.*` | Statut de l'onglet, activation, ID manuel. |

Zéro dépendance à l'exécution. `playwright` sert uniquement au test E2E.

## Tests

```bash
npm test          # 33 tests unitaires (node --test), hors ligne
npm run smoke     # contre la vraie API Kahoot : source ID + recherche
npm run e2e       # extension réelle dans Chromium headless : 4 scénarios de jeu simulés sous kahoot.it (vraie API) + popup
npm run live [quizId] [host]   # PARTIE SOLO RÉELLE jouée en headless, chaque surlignage vérifié (KH_DEBUG=1 : journal des écrans)
```

`npm run e2e` utilise le Chromium Playwright le plus récent en cache (`CHROMIUM=/chemin/chrome` pour forcer).
Google Chrome « stable » ignore `--load-extension` depuis la v137 : il faut un Chromium.

## Sécurité

- Tout ce qui vient de la page est traité comme **non fiable** : le content script n'accepte que les messages de
  `https://kahoot.it` émis par la fenêtre elle-même ; le service worker revalide et borne chaque champ
  (UUID par regex, références de challenge `[\w-]{1,80}`, textes tronqués) avant de construire une URL.
- Seul le service worker fait du réseau, vers `kahoot.it` / `create.kahoot.it` (host_permissions minimales).
- Le popup n'écrit que via `textContent`.
- Snyk Code : 2 alertes « Insufficient postMessage Validation » (faible) subsistent dans `interceptor.js`.
  Ce sont des **faux positifs** : elles portent sur des événements `message` de **WebSocket** (dont l'origine est
  vérifiée : `wss://kahoot.it` ou `wss://*.kahoot.it`), pas sur des `postMessage` entre fenêtres.

## Limites connues

- **API non officielle** : vérifiée le 2026-12-02, elle peut changer ou se fermer.
- **Front Kahoot** : si les `data-functional-selector` changent, le surlignage casse → corriger `SELECTORS` dans `content.js`.
- **Protocole WebSocket** : les clés lues (`quizId`, `quizTitle`, `questionIndex`, `gameBlockIndex`…) sont cherchées
  en profondeur et de façon défensive ; en classic, Kahoot peut très bien ne jamais envoyer l'ID au joueur.
- **Recherche** : l'index Kahoot porte sur titre + description, pas sur le texte des questions.
  Deux quiz homonymes en mode « numéro seul » restent ambigus (confiance plafonnée à 50 %).
- **Questions sans bonne réponse** (sondage, nuage de mots, « place le pin »…) : signalées, pas devinées.
- **Jumble** (remettre dans l'ordre) : pas encore pris en charge (tuiles `draggable-jumble-card-N`).
- Vrai/Faux : l'API stocke `True/False`, l'écran affiche la langue de l'interface ; les traductions courantes sont reconnues.
- **Testé** : logique en unitaire, API réelle, extension réelle dans Chromium sur une page simulée.
  **Testé en partie solo réelle** (8/8, dont vrai/faux et sélection multiple). Classic multijoueur et challenge : à venir.

## Licence

MIT
