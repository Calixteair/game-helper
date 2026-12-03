// Chargement des listes de mots embarquées (service worker) : une seule fois par fichier, rechargées si le
// service worker a été tué. Seuls les noms prévus ici sont acceptés (jamais un chemin construit librement).

import { createDictionary } from './lib/dictionary.js';

export const SUPPORTED_LANGS = new Set(['fr', 'en']);
const FILES = {
  words: (lang) => `data/words-${lang}.txt`,
  pictionary: (lang) => `data/pictionary-${lang}.txt`,
};
const loaded = new Map();

/**
 * @param kind 'words' | 'pictionary'
 * @returns dictionnaire, ou null si la liste n'existe pas pour cette langue
 */
export function loadList(kind, lang) {
  if (!Object.hasOwn(FILES, kind) || !SUPPORTED_LANGS.has(lang)) return Promise.resolve(null);
  const key = `${kind}:${lang}`;
  if (!loaded.has(key)) {
    const pending = fetch(chrome.runtime.getURL(FILES[kind](lang)))
      .then((res) => (res.ok ? res.text().then(createDictionary) : null))
      .catch(() => null)
      .then((dict) => {
        if (!dict) loaded.delete(key); // échec : réessayé au prochain appel
        return dict;
      });
    loaded.set(key, pending);
  }
  return loaded.get(key);
}

/** Langue forcée dans le popup, sinon celle du salon (« French », « fr-FR »… ramenés à « fr »). */
export function pickLang(roomLang, setting) {
  if (SUPPORTED_LANGS.has(setting)) return setting;
  const text = String(roomLang ?? '').toLowerCase();
  if (/^fr|fran[cç]/.test(text)) return 'fr';
  if (/^en|english|anglais/.test(text)) return 'en';
  return null;
}
