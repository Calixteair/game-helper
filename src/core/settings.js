// Réglages communs à tous les jeux : fournisseur IA et clés (lus uniquement dans le service worker).

const AI_FIELDS = ['claudeKey', 'claudeModel', 'openrouterKey', 'openrouterModel', 'ollamaUrl', 'ollamaModel'];

/** Réglages IA complets (clés comprises) ou null si aucun fournisseur choisi. */
export async function getAiSettings() {
  const stored = await chrome.storage.local.get(['aiProvider', ...AI_FIELDS]);
  if (!stored.aiProvider) return null;
  return { provider: stored.aiProvider, ...Object.fromEntries(AI_FIELDS.map((k) => [k, stored[k] || undefined])) };
}

/** Ce qu'un popup peut voir : jamais les clés. */
export const publicAi = (ai) => ({ aiProvider: ai?.provider ?? null });
