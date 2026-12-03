// Boîte à outils commune aux content scripts des jeux (chargée AVANT le script du jeu, même monde isolé :
// les content scripts ne peuvent pas importer de modules ES). Expose globalThis.GameHelper.
globalThis.GameHelper ??= (() => {
  const OWN_PREFIX = 'gh-';

  /**
   * Messagerie vers le service worker. send() est ORDONNÉ (le service worker fait du lire-modifier-écrire
   * sur l'état d'onglet) ; rawSend() part tout de suite (clics, requêtes sans état).
   */
  function createMessenger(game) {
    let alive = true;
    let queue = Promise.resolve();

    async function rawSend(type, payload = {}) {
      if (!alive) return null;
      try {
        const response = await chrome.runtime.sendMessage({ type: `${game}:${type}`, payload });
        if (!response?.ok) console.warn(`[game-helper:${game}]`, type, response?.error);
        return response?.ok ? response.result : null;
      } catch (err) {
        // Seule une extension rechargée/désinstallée est définitive ; un service worker tué en route ne l'est pas.
        if (!chrome.runtime?.id) {
          alive = false;
          console.warn(`[game-helper:${game}] extension rechargée : rechargez la page.`);
        } else {
          console.warn(`[game-helper:${game}] échec transitoire :`, err?.message);
        }
        return null;
      }
    }

    function send(type, payload = {}) {
      const next = queue.then(() => rawSend(type, payload));
      queue = next.catch(() => null);
      return next;
    }

    return { send, rawSend };
  }

  /** Feuille de style idempotente (une par id). */
  function addStyle(id, css) {
    if (document.getElementById(OWN_PREFIX + id)) return;
    const style = document.createElement('style');
    style.id = OWN_PREFIX + id;
    style.textContent = css;
    document.documentElement.append(style);
  }

  const BADGE_CSS = `
    #gh-badge { position: fixed; right: 12px; bottom: 12px; z-index: 2147483647; max-width: 340px;
      padding: 8px 12px; border-radius: 10px; font: 600 13px/1.4 system-ui, sans-serif;
      color: #fff; background: rgba(15, 23, 42, .88); pointer-events: none; }
    #gh-badge[data-level="low"] { background: rgba(180, 83, 9, .92); }
    #gh-badge[data-level="none"] { background: rgba(71, 85, 105, .9); }`;

  /** Badge en bas à droite : texte via textContent uniquement. */
  const badge = {
    show(text, level = 'high') {
      addStyle('badge-style', BADGE_CSS);
      let el = document.getElementById('gh-badge');
      if (!el) {
        el = document.createElement('div');
        el.id = 'gh-badge';
        document.documentElement.append(el);
      }
      el.textContent = text;
      el.dataset.level = level;
    },
    remove: () => document.getElementById('gh-badge')?.remove(),
  };

  /** Nos propres ajouts au DOM (badge, styles) : à ignorer dans les MutationObserver. */
  const isOwnNode = (node) => typeof node?.id === 'string' && node.id.startsWith(OWN_PREFIX);
  const isOwnMutation = (record) => {
    if (isOwnNode(record.target) || record.target.closest?.('[id^="gh-"]')) return true;
    const nodes = [...record.addedNodes, ...record.removedNodes];
    // [].every() vaut true : une mutation d'attribut ou de texte (aucun nœud ajouté) n'est PAS à nous.
    return record.type === 'childList' && nodes.length > 0 && nodes.every(isOwnNode);
  };

  /** Réglages d'un jeu (chrome.storage.local), tenus à jour. Jamais de clé ici. */
  function watchPrefs(defaults, onChange = () => {}) {
    const prefs = { ...defaults };
    chrome.storage.local.get(Object.keys(defaults)).then((stored) => {
      Object.assign(prefs, stored);
      onChange(prefs);
    }).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const [key, { newValue }] of Object.entries(changes)) {
        if (key in defaults) prefs[key] = newValue ?? defaults[key];
      }
      onChange(prefs);
    });
    return prefs;
  }

  const randomBetween = (min, max) => Math.round(min + Math.random() * Math.max(0, max - min));

  return { createMessenger, addStyle, badge, isOwnMutation, watchPrefs, randomBetween };
})();
