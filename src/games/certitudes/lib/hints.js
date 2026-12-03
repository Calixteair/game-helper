// Cémantix / Pédantix (certitudes.org) — SUGGESTIONS SEULEMENT : les deux jeux piègent toute soumission scriptée
// (faux scores, fausse victoire). L'extension propose des mots ; c'est le joueur qui les tape. Logique pure.

import { fold } from '../../../core/lib/dictionary.js';

/** Historique Cémantix (localStorage « guesses » : { mot: [n°, [score, rang]] }) -> essais triés, meilleurs d'abord. */
export function cemantixGuesses(stored) {
  if (!stored || typeof stored !== 'object') return [];
  return Object.entries(stored)
    .map(([word, entry]) => ({ word: String(word).slice(0, 40), score: Number(entry?.[1]?.[0]), rank: Number(entry?.[1]?.[1]) || null }))
    .filter((g) => Number.isFinite(g.score))
    .sort((a, b) => b.score - a.score);
}

/** Prompt Cémantix : les meilleurs essais avec leur température, on demande des mots plus proches. */
export function cemantixPrompt(guesses, count = 10) {
  const best = guesses.slice(0, 15).map((g) => `${g.word} : ${g.score.toFixed(2)} °C${g.rank ? ` (rang ${g.rank}/1000)` : ''}`);
  return {
    system: 'Tu aides à un jeu de proximité sémantique en français (Cémantix). Réponds UNIQUEMENT par une liste de mots '
      + 'français séparés par des virgules, sans explication.',
    user: `Mot secret inconnu. Plus la température est haute, plus le mot essayé en est proche de sens.\n${best.join('\n')}\n`
      + `Propose ${count} mots français différents de ceux-ci, susceptibles d'être encore plus proches du mot secret.`,
    maxTokens: 120,
  };
}

/**
 * Squelette Pédantix : chaque case de l'article est un mot révélé ou un trou de longueur connue.
 * @param cells [{ id, length, word? }] dans l'ordre de l'article
 */
export function pedantixSkeleton(cells, maxCells = 160) {
  return cells.slice(0, maxCells).map((c) => (c.word ? c.word : '_'.repeat(Math.max(1, c.length)))).join(' ');
}

/** Mots fréquents pas encore essayés, dont la longueur correspond à au moins une case encore masquée. */
export function frequentCandidates(commonWords, cells, tried, limit = 8) {
  const lengths = new Set(cells.filter((c) => !c.word).map((c) => c.length));
  const done = new Set([...tried].map(fold));
  const out = [];
  for (const word of commonWords) {
    const f = fold(word);
    if (done.has(f) || !lengths.has(word.length) || !/^\p{L}+$/u.test(word)) continue;
    out.push(word);
    if (out.length >= limit) break;
  }
  return out;
}

/** Prompt Pédantix : deviner le sujet de la page Wikipédia à partir du squelette. */
export function pedantixPrompt(titleSkeleton, skeleton, count = 8) {
  return {
    system: 'Tu aides à un jeu de devinette de page Wikipédia française masquée (Pédantix). Réponds UNIQUEMENT par une '
      + 'liste de mots français séparés par des virgules : d\'abord ton meilleur titre de page probable, puis des mots '
      + 'probables du texte. Aucune explication.',
    user: `Titre (cases « _ » = lettres masquées) : ${titleSkeleton}\nDébut de l'article :\n${skeleton}\n`
      + `Donne ${count} mots.`,
    maxTokens: 120,
  };
}
