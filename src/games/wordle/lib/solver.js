// Solveur Wordle / SUTOM honnête : n'utilise QUE les couleurs affichées (jamais le mot du jour, que les deux sites
// exposent pourtant côté client). Logique pure, testée sous Node.

/**
 * Couleurs d'une proposition pour une réponse donnée : « 2 » bien placée, « 1 » mal placée, « 0 » absente.
 * Doublons (règle standard) : les bien placées comptent d'abord, puis les mal placées de gauche à droite
 * tant que la réponse en contient encore.
 */
export function feedback(guess, answer) {
  const result = new Array(guess.length).fill('0');
  const remaining = new Map();
  for (let i = 0; i < guess.length; i += 1) {
    if (guess[i] === answer[i]) result[i] = '2';
    else remaining.set(answer[i], (remaining.get(answer[i]) ?? 0) + 1);
  }
  for (let i = 0; i < guess.length; i += 1) {
    if (result[i] === '2' || !remaining.get(guess[i])) continue;
    result[i] = '1';
    remaining.set(guess[i], remaining.get(guess[i]) - 1);
  }
  return result.join('');
}

/** Le mot est-il compatible avec tout l'historique [{ guess, pattern }] ? */
export const isConsistent = (word, history) => history.every(({ guess, pattern }) => feedback(guess, word) === pattern);

/**
 * Mot à proposer : celui qui minimise l'espérance du nombre de candidats restants (somme des carrés des groupes
 * de couleurs / effectif). Bornes pour rester rapide : les `maxCandidates` premiers candidats (ordre = probabilité,
 * mots courants d'abord) et un vivier de `maxPool` propositions. À score égal, un candidat (qui peut gagner tout
 * de suite) l'emporte, puis le plus courant.
 * @param candidates mots encore possibles, du plus au moins probable
 * @param pool       propositions autorisées (mêmes contraintes de longueur / première lettre), ordre de préférence
 */
export function bestGuess(candidates, pool = [], { maxCandidates = 1500, maxPool = 400 } = {}) {
  if (candidates.length <= 2) return candidates[0] ?? null;
  const sample = candidates.slice(0, maxCandidates);
  const isCandidate = new Set(sample);
  const options = [...new Set([...candidates.slice(0, maxPool / 2), ...pool.slice(0, maxPool / 2)])];
  let best = null;
  let bestScore = Infinity;
  for (const guess of options) {
    const groups = new Map();
    for (const answer of sample) {
      const key = feedback(guess, answer);
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    let score = 0;
    for (const size of groups.values()) score += size * size;
    score = score / sample.length - (isCandidate.has(guess) ? 1 / sample.length : 0);
    if (score < bestScore - 1e-9) [best, bestScore] = [guess, score];
  }
  return best;
}

/**
 * Coup suivant.
 * @param words   liste ordonnée (mots courants d'abord) déjà restreinte à la bonne longueur / première lettre
 * @param history [{ guess, pattern }]
 * @returns { guess, remaining, top } ; guess = null si aucun mot ne colle (dictionnaire incomplet)
 */
export function nextMove(words, history, options) {
  const candidates = words.filter((w) => isConsistent(w, history));
  const tried = new Set(history.map((h) => h.guess));
  const pool = words.filter((w) => !tried.has(w));
  return { guess: bestGuess(candidates, pool, options), remaining: candidates.length, top: candidates.slice(0, 5) };
}
