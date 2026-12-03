# Kahoot Helper (POC)

Extension Chrome/Chromium (Manifest V3) qui **surligne la bonne réponse** pendant une partie Kahoot.
Projet d'étude : reverse d'une API web, interception WebSocket dans une extension MV3, matching robuste.

> ⚠️ Utiliser ça dans une partie notée ou une compétition enfreint très probablement son règlement
> et les conditions d'utilisation de Kahoot. C'est un POC technique : à utiliser pour apprendre,
> s'entraîner en solo ou tester ses propres quiz.

**Statut : v0.3 — indication, IA en dernier recours, auto-clic (via le débogueur de Chrome).** — [roadmap](docs/ROADMAP.md).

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
⚠️ Vécu en test : sans ↻, Chromium peut garder en cache l'**ancien service worker** de l'extension
(les nouveaux messages sont alors ignorés en silence).

## IA en dernier recours (Claude / OpenRouter / Ollama)

Quand aucune source exacte ne trouve le quiz (classic avec « questions sur l'appareil », quiz privé…),
l'extension peut **deviner** avec un LLM, si un fournisseur est choisi dans le popup. Le badge l'affiche
clairement (« IA … (devinée) · 40 % ») : une supposition n'est jamais présentée comme une certitude.

- L'IA reçoit seulement le texte de la question et des choix affichés. En classic pur (rien d'affiché), elle n'a rien à lire.
- Les clés sont stockées dans `chrome.storage.local` et **ne quittent jamais le service worker** : le popup ne les
  réaffiche pas, les pages ne les voient pas. (`storage.local` n'est pas chiffré : profil de navigateur de confiance seulement.)
- **Claude** : `claude-haiku-5-5`, effort `low`, réflexion coupée (latence minimale), appel direct `fetch`.
- **OpenRouter** : raisonnement coupé (`reasoning.enabled=false`) ; si le modèle l'impose, second essai en raisonnement minimal.
- **Ollama** : modèle préchargé dès l'arrivée sur la page de jeu et gardé 30 min (`keep_alive`) ; il faut `OLLAMA_ORIGINS`
  autorisant `chrome-extension://*`.
- Bouton **« Tester l'IA »** dans le popup : vérifie clé, modèle et latence.

Mesures (`scripts/ai-bench.mjs`, 15 vraies questions FR/EN, choix mélangés, 2026-12-03) :

| Modèle | Justes | Médiane | p90 |
|---|---|---|---|
| OpenRouter `deepseek/deepseek-v4.1-flash` (**défaut**) | 13/15 | 435 ms | 614 ms |
| OpenRouter `openai/gpt-4o-mini` | 13/15 | 684 ms | 930 ms |
| OpenRouter `openai/gpt-oss-120b` | 12/15 | 419 ms | 582 ms |
| OpenRouter `google/gemini-2.5-flash-lite` | 11/15 | 330 ms | 429 ms |
| OpenRouter `anthropic/claude-haiku-5.5` | 11/15 | 628 ms | 791 ms |
| Ollama local `qwen2.5:7b` (GPU AMD 780M) | 10/15 | 548 ms | 830 ms |

Les erreurs viennent surtout des questions dont la réponse est dans une **image** (« Name the country ») : l'IA ne la voit pas.

## Auto-clic (via le débogueur de Chrome)

Kahoot n'accepte que les clics « humains » — son code (décembre 2026) :

```js
onClick: e => { (_V() || e.isTrusted || !hV) && p(u) }   // tuiles ; idem cases à cocher et touches 1-4
```

Aucun événement créé par un script (`click()`, `PointerEvent`, soumission du formulaire, appel direct du handler React)
n'est accepté — vérifié une par une. Le seul moyen de produire un clic `isTrusted` depuis une extension est le
**protocole de débogage de Chrome** (`chrome.debugger` + `Input.dispatchMouseEvent`), comme le fait Playwright.

**C'est un contournement explicite de la protection anti-triche de Kahoot**, et il a un prix visible :
- permission `debugger` (annoncée par Chrome) ;
- un **bandeau** « Kahoot Helper a commencé à déboguer ce navigateur » tant que le mode auto-clic est actif sur l'onglet ;
  **« Annuler » sur ce bandeau désactive l'auto-clic pour cet onglet** (respecté jusqu'au prochain passage en mode auto-clic) ;
- 100 % de bonnes réponses en ~1 s est bien plus repérable qu'un humain qui clique la tuile surlignée.

Garde-fous : délai aléatoire (réglable, 0,8–2,5 s par défaut), seuil de confiance (80 % par défaut : **jamais** une réponse
devinée par l'IA), une seule tentative par question, revérification que la question n'a pas changé, attente de l'activation
des tuiles (désactivées pendant l'intro), « Envoyer » en sélection multiple, débogueur détaché dès le retour au mode
indication, clics réservés aux onglets Kahoot avec coordonnées validées.

**Testé en parties réelles : solo 8/8 et classic 14/14, chaque clic jugé « correct » par Kahoot lui-même.**
Raccourci : **Alt+Maj+K** bascule indication ↔ auto-clic.

## Usage selon le mode de jeu — testé en parties réelles (2026-12-02)

| Mode | Ce que voit l'extension | Résultat mesuré |
|---|---|---|
| **Solo** (`kahoot.it/solo?quizId=…`, `create.kahoot.it/solo?…`) | ID dans l'URL | **8/8 justes, 100 %** (dont vrai/faux et sélection multiple ; 2 jumbles ignorés) |
| **Challenge / devoir** (PIN → `kahoot.it/solo/<challenge>`) | ID capté dans la réponse REST du challenge | **14/14 justes, 100 %** |
| **Classic + « questions sur l'appareil »** | Texte question + choix → recherche publique | **13/14 justes, 1 sans réponse, 0 fausse** (1re question trop générique pour retrouver le quiz) |
| **Classic + ID collé dans le popup** | Index de question (WebSocket) + ordre des tuiles | **14/14 justes, 80 %** (ordre garanti car l'hôte n'a pas activé le mélange) |
| **Classic pur, sans ID** | Rien qui identifie le quiz | **Pas de réponse** (honnête, aucune réponse inventée) |

**Classic pur — prouvé sur trames réelles :** le joueur ne reçoit **jamais** l'ID ni le titre du quiz
(seulement un `gameId` de session, l'index, le nombre de questions ; `game-title` affiche « Question N »).
La bonne réponse (`correctChoices`) n'arrive qu'**après** avoir répondu. Il faut donc coller l'ID dans le popup
(lien `create.kahoot.it/details/…` accepté) — ou que l'hôte active « questions sur l'appareil ».
Si l'hôte active le **mélange des réponses** (`gameOptions.randomAnswers`), la confiance retombe à 50 %
avec un ID manuel (l'ordre des tuiles n'est plus celui du quiz) ; sinon elle monte à 80 %.

Un quiz **privé** ou **premium** (AccessPass) n'est pas lisible par l'API : seule l'IA (v2) pourra aider.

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
npm test          # 47 tests unitaires (node --test), hors ligne
npm run smoke     # contre la vraie API Kahoot : source ID + recherche
npm run e2e       # extension réelle dans Chromium headless : 4 scénarios de jeu simulés sous kahoot.it (vraie API) + popup
npm run live [quizId] [host]   # PARTIE SOLO RÉELLE jouée en headless, chaque surlignage vérifié
                               #   KH_AUTOCLICK=1 : l'extension répond seule, Kahoot juge chaque clic
KH_OPENROUTER_KEY_FILE=~/.config/openrouter/api_key node scripts/ai-bench.mjs <modèle…>   # banc IA (latence, justesse)
npm run live:login             # une fois : se connecter à Kahoot (fenêtre visible) pour pouvoir héberger
npm run live:classic [quizId]  # PARTIE CLASSIC RÉELLE : onglet hôte + onglet joueur avec l'extension
                               #   KH_MANUAL=1 (ID dans le popup), KH_DEVICE_TEXT=1 (questions sur l'appareil),
                               #   KH_HEADLESS=1, KH_MAX_Q=n, KH_WS_DUMP=fichier (trames WebSocket du joueur)
npm run live:challenge <pin>   # CHALLENGE RÉEL (créé via « Envoyer » sur la page du quiz)
# KH_DEBUG=1 sur tous les live : journal des écrans, traces de l'extension, captures finales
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
  **Testé en parties réelles** : solo, challenge, classic (avec et sans ID / texte sur l'appareil) — voir le tableau plus haut.
  Au total : 0 réponse fausse affichée.

## Licence

MIT
