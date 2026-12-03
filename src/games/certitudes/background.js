// Module Cémantix / Pédantix (service worker) — SUGGESTIONS SEULEMENT (les jeux piègent les soumissions scriptées).

import { complete, parseWordList } from '../../core/lib/llm.js';
import { getAiSettings } from '../../core/settings.js';
import { loadList } from '../../core/dictionaries.js';
import {
  cemantixGuesses, cemantixPrompt, frequentCandidates, pedantixPrompt, pedantixSkeleton, usableWords, WIKI_FREQUENT,
} from './lib/hints.js';
import { fold } from '../../core/lib/dictionary.js';

const MAX_GUESSES = 500;
const MAX_CELLS = 3000;
let knownWords = null; // Map forme fold -> mot français accentué, pour écarter ce que le jeu refuserait

async function frenchWords() {
  if (!knownWords) {
    const dict = await loadList('words', 'fr');
    knownWords = new Map();
    for (const w of dict?.words ?? []) if (!knownWords.has(fold(w))) knownWords.set(fold(w), w);
  }
  return knownWords;
}
const MIN_GAP_MS = 3000;
const memo = new Map(); // prompt -> mots (un appel IA par état de partie)
// Un seul appel IA à la fois, et seulement pour le DERNIER état demandé : si l'historique change pendant un
// appel, les états intermédiaires sont abandonnés (jamais de file d'appels qui s'empile sur Ollama).
let running = false;
let waiting = null; // { prompt, ai, resolve }

async function callNow(ai, prompt) {
  if (!memo.has(prompt.user)) {
    if (memo.size > 50) memo.delete(memo.keys().next().value);
    const words = await complete(ai, prompt).then(({ raw }) => parseWordList(raw));
    memo.set(prompt.user, words);
  }
  return { words: memo.get(prompt.user) };
}

async function pump() {
  if (running || !waiting) return;
  const job = waiting;
  waiting = null;
  running = true;
  try {
    job.resolve(await callNow(job.ai, job.prompt));
  } catch (err) {
    job.resolve({ words: [], reason: err.message });
  } finally {
    setTimeout(() => {
      running = false;
      pump();
    }, MIN_GAP_MS);
  }
}

async function aiWords(prompt) {
  const ai = await getAiSettings();
  if (!ai) return { words: [], reason: 'choisis un fournisseur IA (onglet IA) pour des suggestions' };
  if (memo.has(prompt.user)) return { words: memo.get(prompt.user) };
  return new Promise((resolve) => {
    waiting?.resolve({ words: [], reason: 'remplacé par un état plus récent', stale: true });
    waiting = { prompt, ai, resolve };
    pump();
  });
}

const notTried = (words, tried) => words.filter((w) => !tried.has(fold(w)));

async function onCemantix(payload) {
  const { ceEnabled = true } = await chrome.storage.local.get('ceEnabled');
  if (!ceEnabled) return { disabled: true };
  const stored = payload.guesses && typeof payload.guesses === 'object' ? payload.guesses : {};
  // Les plus RÉCENTS si l'historique dépasse la borne (un mot déjà essayé ne doit pas être resuggéré).
  const guesses = cemantixGuesses(Object.fromEntries(Object.entries(stored).slice(-MAX_GUESSES)));
  if (!guesses.length) return { suggestions: [], reason: 'fais un premier essai' };
  const tried = new Set(guesses.map((g) => fold(g.word)));
  const { words, reason, stale } = await aiWords(cemantixPrompt(guesses)).catch((err) => ({ words: [], reason: err.message }));
  return { best: guesses[0], suggestions: usableWords(words, await frenchWords(), tried), reason, stale };
}

function sanitizeCells(cells) {
  if (!Array.isArray(cells)) return [];
  return cells.slice(0, MAX_CELLS).map((c) => ({
    length: Math.min(40, Math.max(1, Number(c?.length) || 1)),
    word: typeof c?.word === 'string' ? c.word.slice(0, 40) : undefined,
    near: typeof c?.near?.word === 'string' && Number.isFinite(c.near.score) ? { word: c.near.word.slice(0, 40), score: c.near.score } : undefined,
    title: c?.title === true,
  }));
}

async function onPedantix(payload) {
  const { ceEnabled = true } = await chrome.storage.local.get('ceEnabled');
  if (!ceEnabled) return { disabled: true };
  const cells = sanitizeCells(payload.cells);
  if (!cells.length) return { frequent: [], ai: [], reason: 'article illisible' };
  const tried = new Set((Array.isArray(payload.tried) ? payload.tried.slice(-MAX_GUESSES) : []).map((w) => fold(String(w))));
  const frequent = frequentCandidates(WIKI_FREQUENT, cells, tried);
  const prompt = pedantixPrompt(pedantixSkeleton(cells.filter((c) => c.title)), pedantixSkeleton(cells.filter((c) => !c.title)));
  const { words, reason, stale } = await aiWords(prompt).catch((err) => ({ words: [], reason: err.message }));
  // Utile seulement si le mot a la longueur d'une case encore masquée.
  const open = new Set(cells.filter((c) => !c.word).map((c) => c.length));
  const ai = [...new Set(notTried(words, tried).map((w) => w.toLowerCase()))].filter((w) => open.has(w.length));
  return { frequent, ai: ai.slice(0, 10), reason, stale };
}

export function createCertitudesModule() {
  return {
    id: 'certitudes',
    frameUrl: /^https:\/\/(cemantix|pedantix)\.certitudes\.org\//,
    handlers: { cemantix: onCemantix, pedantix: onPedantix },
    popupHandlers: {},
  };
}
