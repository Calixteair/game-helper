// Réglages communs à tous les jeux : fournisseur IA et clés. Le code de l'extension ne les lit que dans le service
// worker, mais chrome.storage.local reste techniquement lisible par les content scripts (risque si un moteur de
// rendu était compromis) : profil de navigateur de confiance uniquement.

const AI_FIELDS = ['claudeKey', 'claudeModel', 'openrouterKey', 'openrouterModel', 'ollamaUrl', 'ollamaModel'];

/** Réglages IA complets (clés comprises) ou null si aucun fournisseur choisi. */
export async function getAiSettings() {
  const stored = await chrome.storage.local.get(['aiProvider', ...AI_FIELDS]);
  if (!stored.aiProvider) return null;
  return { provider: stored.aiProvider, ...Object.fromEntries(AI_FIELDS.map((k) => [k, stored[k] || undefined])) };
}

/** Ce qu'un popup peut voir : jamais les clés. */
export const publicAi = (ai) => ({ aiProvider: ai?.provider ?? null });
