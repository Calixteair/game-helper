# Roadmap — Game Helper

## Multi-jeux (v0.4, 2026-12-03)

### ✅ Phase A — Structure multi-jeux
- Dépôt renommé `kahoot-helper` → `game-helper` (historique conservé, ancienne URL redirigée).
- Noyau `src/core` : routeur « jeu:type » avec vérification de la frame émettrice par jeu, réglages IA, clics réels,
  kit commun des content scripts ; Kahoot devenu `src/games/kahoot` sans changement fonctionnel (tests, E2E, partie réelle).
- Popup à onglets (un par jeu + IA), réglages génériques `data-pref`.

### ✅ Phase B — Module BombParty (jklm.fun)
- ✅ Protocole relevé dans le code du jeu (socket.io : nextTurn / correctWord / failWord ; pas de contrôle isTrusted).
- ✅ Dictionnaires FR/EN (listes MIT) classés par fréquence (FrequencyWords, CC BY-SA 4.0) : mots courants d'abord.
- ✅ Indication + frappe auto humaine (vitesse, réaction, fautes corrigées), autre mot si refus, lettres bonus.
- ✅ E2E local (page jeu simulée, piège parentWindow du vrai game.js inclus) 8/8.
- ✅ Relecture critique : 1 critique (canal postMessage du jeu détourné), 3 importants, 10 mineurs — corrigés.
- ✅ **Partie réelle** : validé par l'utilisateur (2026-12-03). `npm run live:bombparty` journalise désormais chaque événement et prend des captures.

### ✅ Module skribbl.io (v0.5)
- Motif de l'indice → candidats (appris > Pictionary FR > courants > rares), expressions, mode mot caché.
- Apprentissage fiable des mots (fin de manche validée par le motif, mot dessiné), propositions auto plafonnées.
- E2E local 6/6. 🔜 partie réelle (sur ton accord, comme BombParty).

### ✅ Module Wordle / SUTOM (v0.6)
- Solveur (espérance de mots restants), honnête (jamais le mot du jour), SUTOM dans le dictionnaire du jeu.
- E2E 5/5 : parties simulées gagnées (SUTOM 3 coups, NYT 5), rien tapé sous modale ni par-dessus le joueur.

### 🔜 Modules suivants (ordre validé) — recherches faites
- ✅ **Sudoku** (v0.7) : grille de départ seulement (API / sauvegarde / bundle), solveur maison, prochain coup expliqué,
  erreurs signalées, jeu auto ; E2E 4/4 (solution du site jamais transmise, vérifié).
- ✅ **Démineur** (v0.8) : **indication seule** (choix de l'utilisateur : clics simulés détectés et remontés au serveur) ;
  déductions itérées + probabilités exactes, vérifiées sur 200 plateaux ; E2E 3/3 sans aucun événement envoyé.
- ✅ **2048** (v0.9) : état obfusqué décodé, expectimax (≥ 1024 sur chaque partie simulée), auto via `e.code` ; E2E 2/2.
- ✅ **Cémantix / Pédantix** (v1.0) : suggestions seulement (anti-automatisation des sites) ; IA via `complete()`
  générique (llm.js factorisé), mots fréquents par longueur pour Pédantix ; E2E 2/2, formulaire jamais touché.

### ⏳ Phase C — Suite
- PopSauce (jklm.fun, blind test en images) : candidat naturel pour l'IA multimodale.
- Kahoot : image de la question pour l'IA, jumble.

### ✅ Relecture critique v1.0 (2026-12-03)
- 1 critique (kit : une mutation d'attribut passait pour « la nôtre » → repères du Démineur périmés entre parties,
  Wordle NYT figé), 4 importants (skribbl : mots appris empoisonnables, proposition après fin de manche ; Sudoku :
  solveur sans budget, 3 min de blocage ; Démineur : suggestions absentes dans la plupart des positions expert),
  6 mineurs — corrigés, avec des tests qui les verrouillent (mutations d'attributs seules, parties expert, Norvig).
- Restant (documenté) : l'extension est détectable par la page (badge, repères).

---

# Historique — module Kahoot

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

## ✅ Jalon 3 — IA en dernier recours (v0.2, 2026-12-03)
- `lib/llm.js` : Claude (Haiku 5.5, effort low, réflexion coupée) / OpenRouter (raisonnement coupé, repli si imposé) /
  Ollama (préchauffage + `keep_alive`, délai 20 s pour le démarrage à froid). Appels `fetch` directs depuis le service worker.
- Branchée **après** toutes les sources exactes ; confiance fixe 40 % (« devinée »), réponse mémorisée par question,
  échec oublié en 3 s pour que les relances réessaient.
- Popup : fournisseur, clés (jamais réaffichées), modèles, bouton « Tester l'IA ».
- Banc `scripts/ai-bench.mjs` : défaut OpenRouter = `deepseek/deepseek-v4.1-flash` (13/15, 435 ms médian).
- E2E : IA réelle via Ollama local, y compris à froid.

## ✅ Jalon 4 — Auto-clic (v0.3, 2026-12-03)
- Délai aléatoire, seuil de confiance (80 % : jamais une réponse IA), attente de l'activation des tuiles, une seule tentative
  par question, revérification de la question, « Envoyer » en sélection multiple, raccourci Alt+Maj+K.
- Kahoot n'accepte que les événements `isTrusted` (vérifié dans son code + 4 méthodes de clic synthétique rejetées) :
  clics réels via `chrome.debugger` (`Input.dispatchMouseEvent`), décision de l'utilisateur en connaissance de cause
  (contournement anti-triche, bandeau Chrome, permission `debugger`). « Annuler » sur le bandeau est respecté.
- Parties réelles : solo 8/8, classic 14/14 — chaque clic jugé correct par Kahoot. E2E exigeant `isTrusted`.

## ⏳ Pistes
- Envoyer l'**image** de la question aux modèles multimodaux (questions « Name the country »).
- Jumble (`draggable-jumble-card-N`) : afficher l'ordre attendu dans le badge.

## ⏳ Jalon 5 — Finition
- README final, dépannage « le front Kahoot a changé ».
- Types de questions avancés (jumble : ordre ; multi-sélection) si l'API les expose.
- `/simplify` + `snyk_code_scan` à chaque jalon.
