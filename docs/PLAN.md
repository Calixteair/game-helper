# POC — Extension navigateur « Kahoot Helper »

## Context

L'utilisateur veut une extension de navigateur **fonctionnelle (POC complet)** qui, pendant une
partie Kahoot, **indique** et/ou **répond automatiquement** à la bonne réponse.

Recherche faite : il existe déjà plusieurs projets open source (kAIhoot, Kahoot-Companion,
Kitty-Tools, idiidk/kahoot-api…). Deux familles : (A) récupérer les vraies réponses via l'API du
quiz publié à partir de son **ID**, (B) extension live qui lit la partie et laisse un LLM deviner.
Décision prise : **on code un POC neuf propre** (MV3, standards CLAUDE.md), pas de fork, pas de
dépendance douteuse. Il doit couvrir les deux modes de jeu Kahoot (classic projeté / self-paced
« tout sur mon écran ») et combiner les deux familles en cascade.

Point clé établi avec l'utilisateur : l'**ID du quiz** (≠ PIN de partie) est **capturable en auto**
en self-paced/challenge (présent dans l'URL / le trafic), mais **pas fiable en classic pur** (pas
d'endpoint public PIN→quizId). D'où la cascade à 3 sources.

Cadre : outil technique légitime (étude du reverse d'API, entraînement self-paced). L'usage en
partie notée peut violer un règlement — assumé, documenté dans le README.

## Décisions actées
- **Base** : POC neuf, Manifest V3, JS vanilla, zéro dépendance npm.
- **3 sources de réponse en cascade** : ID auto → ID manuel → fallback IA.
- **Fallback IA avec toggle Claude / Ollama** (l'utilisateur choisit dans le popup).
- **Comportement : toggle Indication / Auto-clic** (+ mode mixte).
- **Livraison par incréments** : **v1 = noyau** (voie API-quiz exacte + indication/surlignage +
  popup minimal, chargeable et testable tout de suite). **v2** : auto-clic + fallback IA Claude/Ollama.

## Architecture cible (complète, v1+v2)

```
~/github/kahoot-helper/
├── manifest.json          # MV3, permissions minimales (host kahoot.it + storage)
├── src/
│   ├── background.js       # service worker : fetch API quiz + appels LLM (hors CORS page, clé isolée)
│   ├── content.js          # injecté sur kahoot.it : lit DOM, surligne, auto-clic, UI in-page
│   ├── interceptor.js      # contexte PAGE : hook window.WebSocket + fetch pour capter quizId/questions
│   ├── popup.html / popup.js / popup.css   # réglages & statut
│   └── lib/
│       ├── kahoot-api.js   # quizId -> bonnes réponses (REST rest/kahoots/{id})
│       ├── solver.js       # orchestration cascade, renvoie {answer, confidence, source}
│       └── llm.js          # Claude (api.anthropic.com) OU Ollama (/api/chat) selon toggle
└── README.md
```

### Flux des 3 sources (solver.js)
1. **ID auto** : `interceptor.js` (contexte page) hooke `WebSocket`/`fetch`, capte un `quizId` dès
   qu'il apparaît → postMessage au `content.js` → `background.js` interroge
   `https://kahoot.it/rest/kahoots/{id}` → mapping question→bonne(s) réponse(s) exacte(s).
2. **ID manuel** : si rien capté, l'utilisateur colle l'ID dans le popup → même chemin API.
3. **Fallback IA** : si aucun ID, `content.js` lit question + options dans le DOM → `llm.js`
   (Claude **ou** Ollama selon toggle) → réponse devinée + score de confiance.

Le solver renvoie toujours `{answer, confidence, source}` → l'UI affiche la provenance
(« API exacte » vs « IA ~82% »).

### Comportement (toggle)
- **Indication** : surlignage de la tuile correcte dans le DOM (bordure + badge provenance).
- **Auto-clic** : clique la tuile, **délai aléatoire réglable** (ex. 800–2500 ms) anti-timing-robot.
- Mode mixte + raccourci clavier pour basculer.

### Popup — réglages
- Toggle Indication / Auto-clic (+ slider délai)
- Toggle LLM Claude / Ollama
- Clé API Claude → `chrome.storage.local` uniquement (jamais en clair dans le code — règle secrets)
- URL Ollama (défaut `http://localhost:11434`) + modèle
- Champ ID quiz manuel
- Statut live : mode détecté, source active, dernière réponse + confiance

## Périmètre v1 (ce que je code maintenant)
- `manifest.json` MV3 minimal.
- `interceptor.js` + `content.js` : capture `quizId` auto (URL + hooks réseau) et repérage des
  tuiles de réponse dans le DOM.
- `lib/kahoot-api.js` : quizId → réponses exactes.
- `lib/solver.js` : sources 1 et 2 (ID auto, ID manuel). Source 3 (IA) stubbée avec interface prête.
- `background.js` : fetch de l'API quiz.
- **Indication / surlignage** uniquement (pas encore d'auto-clic).
- `popup` minimal : champ ID manuel + statut + toggle (auto-clic grisé « v2 »).
- `README.md` : install dev-mode, usage par mode, limites.

## Périmètre v2 (passe suivante)
- `lib/llm.js` : Claude + Ollama, prompts forçant une sortie lettre unique, parsing robuste.
- Source 3 branchée dans le solver.
- Auto-clic + délai aléatoire + toggle pleinement actif.
- Popup complet (clés, URL Ollama, slider délai).

## Points techniques anticipés
- Appels réseau (API quiz + LLM) **dans le service worker**, pas le content script → évite CORS,
  isole la clé Claude du contexte page.
- `interceptor.js` doit tourner en **contexte page** (injecté via balise `<script>` par le content
  script) : un content script MV3 ne voit pas le `WebSocket` natif de la page.
- Sélecteurs DOM basés sur `data-functional-selector` (attributs stables Kahoot) + fallback ;
  documenté comme point de fragilité.
- Ollama : endpoint `/api/chat`, prompt court (pas de souci `num_ctx`), sortie contrainte à une lettre.
- Aucune dépendance externe → rien à auditer côté supply-chain.

## Fichiers à créer
Tous neufs sous `~/github/kahoot-helper/` (voir arborescence). Rien d'existant à modifier.

## Vérification
- **Testable par moi, seul, en headless (règle CLAUDE.md)** :
  - parsing `kahoot-api.js` sur un quiz public connu (fetch d'un `rest/kahoots/{id}` réel) ;
  - logique `solver.js` en isolation (cascade, format de retour) ;
  - (v2) format des prompts + parsing LLM, Ollama en local si dispo.
- **Test en partie réelle = par l'utilisateur** : charger l'extension non-packagée
  (`chrome://extensions` → activer dev mode → « Load unpacked » → dossier `kahoot-helper`),
  rejoindre une partie, vérifier surlignage. Je fournis la marche à suivre dans le README.
- Avant livraison du gros bloc : `/simplify`, puis `snyk_code_scan` sur le JS (règle sécu),
  correction jusqu'à zéro nouveau problème.

## Limites assumées (documentées README)
- Classic pur sans ID : dépend de la qualité du LLM (culture générale OK, cours précis aléatoire).
- Kahoot peut changer DOM/API → maintenance possible.
- Auto-clic à timing humain = réduit mais ne supprime pas la détectabilité.

---

## Révision du 2026-12-02 (avant code)

Modifications appliquées après relecture et vérification de l'API en live :

1. **Interceptor en `world: "MAIN"` déclaratif** (`document_start`) au lieu d'une balise `<script>` injectée : pas de course, pas de CSP.
2. **Logique dans le service worker** (module ES) : les content scripts MV3 ne chargent pas de modules.
3. **Matching par texte** prioritaire : l'hôte peut mélanger les réponses. L'index n'est qu'un repli, avec confiance réduite.
4. **Ollama** : il faut `OLLAMA_ORIGINS=chrome-extension://*`.
5. **Claude depuis le navigateur** : en-tête `anthropic-dangerous-direct-browser-access: true`.
6. **Nouvelle source « recherche publique »** entre l'ID manuel et l'IA. Constat en live : l'index de recherche porte sur
   le titre et la description, pas sur le texte des questions → on cherche d'abord par titre du quiz, et un garde-fou exige
   que les choix affichés existent dans la question trouvée.
7. **Tests** : `node --test` (unitaires), smoke contre la vraie API, E2E Playwright headless.
8. **Fallback IA à trois fournisseurs** : Claude / **OpenRouter** / Ollama (demande utilisateur).

Repo GitHub public, licence MIT. La roadmap à jour est dans [ROADMAP.md](ROADMAP.md).
