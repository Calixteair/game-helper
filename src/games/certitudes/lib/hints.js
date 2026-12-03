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

const describe = (g) => `${g.word} (${g.score.toFixed(1)} °C${g.rank ? `, rang ${g.rank}/1000` : ''})`;

/**
 * Les essais « chauds » qui guident la recherche : les meilleurs, et seulement ceux qui se détachent vraiment
 * (au moins 60 % de la meilleure température, et au-dessus de 10 °C) — les mots froids n'apportent rien.
 */
export function hotGuesses(guesses, max = 5) {
  const top = guesses[0]?.score ?? 0;
  const hot = guesses.filter((g) => g.score >= Math.max(10, top * 0.6)).slice(0, max);
  return hot.length ? hot : guesses.slice(0, 2);
}

/** Prompt Cémantix : centré sur les mots CHAUDS ; les froids sont donnés comme directions à éviter. */
export function cemantixPrompt(guesses, count = 20) {
  const hot = hotGuesses(guesses);
  const cold = guesses.filter((g) => !hot.includes(g)).slice(-6);
  return {
    system: 'Tu aides à Cémantix, un jeu de proximité sémantique en français. Le dictionnaire du jeu ne contient que des '
      + 'formes de base : noms communs au singulier, verbes à l\'infinitif, adjectifs au masculin singulier. Jamais de '
      + 'pluriel, de conjugaison, de nom propre ni de mot étranger. Réponds UNIQUEMENT par une liste de mots séparés par '
      + 'des virgules, sans explication.',
    user: `Il faut trouver un mot cible. Essais les plus proches (température haute = sens proche du mot cible) :\n`
      + `${hot.map(describe).join('\n')}\n`
      + (cold.length ? `Essais éloignés (pistes à abandonner) : ${cold.map((g) => g.word).join(', ')}\n` : '')
      + `Propose ${count} mots qui partagent le sens des essais les plus proches : synonymes, mots du même `
      + `domaine, mots souvent employés avec eux. Varie les pistes. Aucun mot déjà cité.`,
    maxTokens: 200,
  };
}

/**
 * Suggestions utilisables : formes de base connues du dictionnaire français (pluriel ramené au singulier),
 * jamais un mot déjà essayé.
 * @param known Map forme fold -> mot accentué du dictionnaire
 */
export function usableWords(words, known, tried, limit = 8) {
  const out = [];
  const seen = new Set();
  for (const raw of words) {
    const w = baseForm(fold(raw).trim(), known);
    if (!w || !known.has(w) || tried.has(w) || seen.has(w)) continue;
    seen.add(w);
    out.push(known.get(w)); // forme accentuée du dictionnaire
    if (out.length >= limit) break;
  }
  return out;
}

/** Pluriel ramené au singulier quand le singulier existe (chevaux -> cheval, félins -> félin). */
function baseForm(w, known) {
  if (w.length > 4 && w.endsWith('aux') && known.has(`${w.slice(0, -3)}al`)) return `${w.slice(0, -3)}al`;
  if (w.length > 4 && /[sx]$/.test(w) && known.has(w.slice(0, -1))) return w.slice(0, -1);
  return w;
}

// Mots les plus fréquents d'un article Wikipédia français (mots outils et vocabulaire encyclopédique) :
// la liste « fréquence d'usage » générale vient de sous-titres de films (« je », « vous »…), inadaptée ici.
export const WIKI_FREQUENT = (
  'de la le et les des en du un une est dans par pour au sur il qui que a son avec se plus sa ses ou aux ce été sont '
  + 'ont deux entre comme mais elle ne pas lors après fut était avait leur leurs dont cette ces même aussi premier '
  + 'première ville pays nom partie siècle années année guerre France français française monde grand grande nouveau '
  + 'État histoire depuis groupe région type selon plusieurs ainsi notamment également vers sous contre trois temps '
  + 'fait être avoir population nord sud ouest centre origine forme mot terme'
).toLowerCase().split(' ');

/**
 * Squelette Pédantix : mot révélé, ou trou de longueur connue — avec, s'il existe, le mot PROCHE que le jeu a
 * indiqué pour cette case (« [≈volcan 5] » : 5 lettres, proche de « volcan »). C'est l'indice le plus précieux.
 * @param cells [{ length, word?, near?: { word, score } }] dans l'ordre de l'article
 */
export function pedantixSkeleton(cells, maxCells = 200) {
  return cells.slice(0, maxCells).map((c) => {
    if (c.word) return c.word;
    return c.near ? `[≈${c.near.word} ${c.length}]` : '_'.repeat(Math.max(1, c.length));
  }).join(' ');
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

/** Prompt Pédantix : deviner les mots masqués (et le sujet) à partir du squelette enrichi des mots proches. */
export function pedantixPrompt(titleSkeleton, skeleton, count = 12) {
  return {
    system: 'Tu aides à Pédantix : deviner une page Wikipédia française dont les mots sont masqués. Notation : « ___ » '
      + '= mot masqué de 3 lettres ; « [≈volcan 5] » = mot masqué de 5 lettres dont le sens est PROCHE de « volcan ». '
      + 'Réponds UNIQUEMENT par une liste de mots français séparés par des virgules, sans explication : d\'abord le mot '
      + 'le plus probable du titre, puis les mots masqués les plus probables (de la bonne longueur).',
    user: `Titre : ${titleSkeleton}\nArticle :\n${skeleton}\nDonne ${count} mots.`,
    maxTokens: 200,
  };
}
