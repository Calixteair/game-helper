# Roadmap

Légende : ✅ fait · 🔜 prochain · ⏳ plus tard

## ✅ Jalon 0 — Squelette
Manifest MV3, arborescence, README, injection sur `kahoot.it`.

## ✅ Jalon 1 — Capture & lecture
- `interceptor.js` en **monde MAIN** déclaratif (`document_start`) : hook WebSocket / fetch / XHR.
- Détection URL : `quizId` en paramètre, challenge par PIN ou par ID.
- `lib/kahoot-api.js` : quiz, challenge, recherche. Endpoints vérifiés en live le 2026-12-02.
- **Sortie** : `npm run smoke` récupère les bonnes réponses d'un quiz public réel.

## ✅ Jalon 2 — Indication (v1)
- `lib/solver.js` : cascade **ID auto → ID manuel → quiz déjà trouvé → recherche publique**.
- Matching **par texte** (résiste au mélange des réponses), repli par index avec confiance réduite.
- Garde-fou anti-faux-positif sur les résultats de recherche (les choix affichés doivent correspondre).
- Surlignage + badge (source, confiance), popup (statut, activation, ID manuel).
- Tests : 32 unitaires, smoke live, E2E headless (4 scénarios + popup).
- Relecture critique (14 constats corrigés, dont signes « -8 » vs « 8 », entités HTML, questions au texte répété) :
  mesuré sur 230 questions de vrais quiz publics, 230 tuiles correctes, 0 faux à 100 %.
- `/simplify` : cache négatif (quiz privé non réinterrogé), recherches parallèles, une seule règle « nouvelle partie ».
- **Sortie** : ✅ testé en parties réelles (voir ci-dessous).

## ✅ Jalon 2bis — Parties réelles (2026-12-02)
- Solo 8/8 · challenge 14/14 · classic + ID manuel 14/14 · classic + texte sur l'appareil 13/14 (1 abstention) — **0 réponse fausse**.
- Corrigé en route : hôte `create.kahoot.it` non couvert, « Vrai/Faux » localisés, libellés de forme des tuiles
  (« Triangle rouge ») pris pour du texte, option `randomAnswers` exploitée (50 % → 80 %).
- Constat : en classic pur, le joueur ne reçoit ni ID ni titre du quiz → ID manuel ou IA (jalon 3).
- Scripts `npm run live*` réutilisables pour revalider après un changement du front Kahoot.

## 🔜 Jalon 3 — Fallback IA (v2a)
- `lib/llm.js` avec un **toggle à trois fournisseurs** :
  - **Claude** (`api.anthropic.com`, en-tête `anthropic-dangerous-direct-browser-access: true`, Haiku 5.5 par défaut) ;
  - **OpenRouter** (API compatible OpenAI, modèle libre : fournisseurs rapides type Groq/Cerebras, modèles
    gratuits, ou Claude avec la même clé) ;
  - **Ollama** local (`/api/chat` ; nécessite `OLLAMA_ORIGINS=chrome-extension://*`, sinon refus silencieux).
- Prompt court, sortie contrainte (index de la tuile), parsing strict, timeout.
- Branché en dernière position dans `solver.solve()` (à la place de `noAnswer`), source `ia` + confiance « devinée ».
- Popup : choix du fournisseur, clés dans `chrome.storage.local`, URL / modèle.
- Mesurer la latence réelle par fournisseur et choisir un défaut rapide (en QCM, la vitesse compte plus que la puissance).
- Lecture des questions sans texte DOM : l'IA n'a rien à lire en classic pur → afficher « pas de texte » plutôt que deviner.
- Jumble (`draggable-jumble-card-N`) : afficher l'ordre attendu dans le badge.

## ⏳ Jalon 4 — Auto-clic (v2b)
- Clic programmatique sur la tuile, **délai aléatoire réglable** (ex. 800–2500 ms).
- Toggle Indication / Auto-clic / les deux + raccourci clavier.
- Ne jamais auto-cliquer sous un seuil de confiance (réglable, défaut 80 %).

## ⏳ Jalon 5 — Finition
- README final, dépannage « le front Kahoot a changé ».
- Types de questions avancés (jumble : ordre ; multi-sélection) si l'API les expose.
- `/simplify` + `snyk_code_scan` à chaque jalon.
