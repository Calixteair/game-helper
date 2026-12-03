// Module Wordle / SUTOM (service worker) : coup suivant à partir des SEULES couleurs affichées.

import { nextMove } from './lib/solver.js';
import { fold } from '../../core/lib/dictionary.js';
import { loadList } from '../../core/dictionaries.js';
import { WD_DEFAULTS } from './defaults.js';

const SITES = { sutom: { lang: 'fr' }, nyt: { lang: 'en' } };
const MAX_ROWS = 8;
const MAX_ACCEPTED = 60_000;
// Mots de la bonne longueur (et première lettre pour SUTOM), courants d'abord : calculés une fois par combinaison.
const filtered = new Map();

function wordsFor(dict, key, length, first) {
  if (!filtered.has(key)) {
    const words = [...new Set(dict.words.map(fold))].filter(
      (w) => w.length === length && /^[a-z]+$/.test(w) && (!first || w[0] === first),
    );
    filtered.set(key, words);
  }
  return filtered.get(key);
}

function sanitizeHistory(history, length) {
  if (!Array.isArray(history)) return [];
  return history.slice(0, MAX_ROWS)
    .map((row) => ({ guess: fold(String(row?.guess ?? '')), pattern: String(row?.pattern ?? '') }))
    .filter((row) => row.guess.length === length && /^[a-z]+$/.test(row.guess) && new RegExp(`^[012]{${length}}$`).test(row.pattern));
}

/** SUTOM : on joue dans le dictionnaire du jeu (mots acceptés), en gardant notre ordre de probabilité. */
function withAccepted(words, accepted, length, first) {
  if (!Array.isArray(accepted) || !accepted.length) return words;
  const ok = new Set(accepted.slice(0, MAX_ACCEPTED).map((w) => fold(String(w))).filter((w) => w.length === length && w[0] === first));
  const ours = words.filter((w) => ok.has(w));
  const known = new Set(ours);
  return [...ours, ...[...ok].filter((w) => !known.has(w))]; // mots du jeu absents de notre liste : en dernier
}

async function onSuggest(payload) {
  const prefs = await chrome.storage.local.get(WD_DEFAULTS);
  if (!prefs.wdEnabled) return { disabled: true };
  const site = Object.hasOwn(SITES, payload.site) ? payload.site : null;
  const length = Number(payload.length);
  if (!site || !Number.isInteger(length) || length < 4 || length > 12) return { guess: null, reason: 'grille illisible' };
  const first = site === 'sutom' ? fold(String(payload.first ?? '')).slice(0, 1) : '';
  if (site === 'sutom' && !/^[a-z]$/.test(first)) return { guess: null, reason: 'première lettre illisible' };
  const dict = await loadList('words', SITES[site].lang);
  if (!dict) return { guess: null, reason: 'dictionnaire indisponible' };
  let words = wordsFor(dict, `${site}:${length}:${first}`, length, first);
  if (site === 'sutom') words = withAccepted(words, payload.accepted, length, first);
  const move = nextMove(words, sanitizeHistory(payload.history, length));
  return { ...move, reason: move.guess ? undefined : 'aucun mot connu ne colle aux couleurs' };
}

export function createWordleModule() {
  return {
    id: 'wordle',
    frameUrl: /^https:\/\/(sutom\.nocle\.fr\/|www\.nytimes\.com\/games\/wordle\/)/,
    handlers: { suggest: onSuggest },
    popupHandlers: {},
    toggleMode: async () => {
      const { wdMode = 'hint' } = await chrome.storage.local.get('wdMode');
      await chrome.storage.local.set({ wdMode: wdMode === 'type' ? 'hint' : 'type' });
    },
  };
}
