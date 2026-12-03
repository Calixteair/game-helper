// skribbl.io : à partir de l'indice (lettres cachées « _ », lettres révélées, espaces), lister les mots possibles.
// Logique pure, testée sous Node.

import { fold } from '../../../core/lib/dictionary.js';

/**
 * Indice affiché -> motif. hints : texte de chaque case (« _ », une lettre, « » pour une espace).
 * @returns { pattern: string (« _ » = inconnu), known: nombre de lettres révélées } ou null si inexploitable
 */
export function parseHints(hints) {
  if (!Array.isArray(hints) || !hints.length || hints.some((h) => h === '?')) return null; // mode « mot caché »
  const pattern = hints.map((h) => {
    const text = String(h ?? '');
    if (text === '_' || text === '') return '_';
    return text.trim() === '' ? ' ' : fold(text.trim())[0];
  }).join('');
  return { pattern, known: [...pattern].filter((c) => c !== '_' && c !== ' ').length };
}

/** Le mot (forme fold) respecte-t-il le motif ? Longueur, lettres révélées, espaces et tirets à leur place. */
export function matchesPattern(foldedWord, pattern) {
  if (foldedWord.length !== pattern.length) return false;
  for (let i = 0; i < pattern.length; i += 1) {
    const p = pattern[i];
    const c = foldedWord[i];
    if (p === '_') {
      if (c === ' ' || c === '-') return false; // une case cachée est toujours une lettre
    } else if (p !== c) {
      return false;
    }
  }
  return true;
}

/**
 * Candidats par ordre de priorité : chaque source est parcourue dans l'ordre (mots appris > liste Pictionary >
 * mots courants > mots rares), sans doublon, en excluant les propositions déjà faites.
 * @param sources [{ words: string[] }] — chaque liste dans son ordre de préférence
 */
export function candidates(sources, pattern, { exclude = new Set(), limit = 8 } = {}) {
  const seen = new Set(exclude);
  const found = [];
  for (const { words } of sources) {
    for (const word of words) {
      const folded = fold(word);
      if (seen.has(folded) || !matchesPattern(folded, pattern)) continue;
      seen.add(folded);
      found.push(word);
      if (found.length >= limit) return found;
    }
  }
  return found;
}

// Mot plausible : lettres, espaces, tirets, apostrophes (jamais d'URL ni de ponctuation).
export const WORD_SHAPE = /^[\p{L}][\p{L} '’-]{0,38}[\p{L}]$/u;

/**
 * Mot révélé en fin de manche (« The word was 'x' ») : retenu seulement si c'est un message SYSTÈME (le chat
 * préfixe tout message de joueur par « pseudo: »), en forme de mot, et conforme au motif de la manche jouée.
 */
export function revealedWord(chatText, lastPattern) {
  const text = String(chatText ?? '').trim();
  if (!lastPattern || /^[^'‘’«"]*:/.test(text)) return null; // « Bob: … » : message de joueur
  const match = text.match(/['‘’«"]\s*([^'‘’«»"]{2,40}?)\s*['’»"]\s*!?$/);
  if (!match) return null;
  const word = match[1].trim().toLowerCase();
  return WORD_SHAPE.test(word) && matchesPattern(fold(word), lastPattern) ? word : null;
}
