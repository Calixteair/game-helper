// Fallback IA : question + choix AFFICHÉS -> index de la (des) tuile(s), via Claude, OpenRouter ou Ollama.
// Appels HTTP directs (fetch) : l'extension n'a ni dépendance ni bundler, le SDK npm n'est pas chargeable
// dans le service worker. Les clés ne quittent jamais le service worker.

const TIMEOUT_MS = 8000;
// Ollama local : le premier appel charge le modèle en mémoire (démarrage à froid de plusieurs secondes).
const OLLAMA_TIMEOUT_MS = 20_000;
const OLLAMA_KEEP_ALIVE = '30m';
const MAX_ANSWER_TOKENS = 16;
// Modèle qui impose son raisonnement (ex. gpt-oss) : il lui faut de la place avant la réponse.
const MAX_TOKENS_WITH_REASONING = 512;

export const AI_DEFAULTS = Object.freeze({
  claudeModel: 'claude-haiku-5-5',
  // Mesuré le 2026-12-03 (scripts/ai-bench.mjs, 15 vraies questions) : 13/15, 435 ms médian, 614 ms p90.
  openrouterModel: 'deepseek/deepseek-v4.1-flash',
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'qwen2.5:7b',
});

const SYSTEM_PROMPT =
  'Tu réponds à une question de quiz à choix multiples. ' +
  'Réponds UNIQUEMENT par le numéro de la bonne réponse (ou les numéros séparés par des virgules ' +
  "si plusieurs réponses sont demandées). Aucun autre texte, aucune explication.";

export class AiError extends Error {
  constructor(provider, message) {
    super(`${provider} : ${message}`);
    this.name = 'AiError';
  }
}

/** Le message utilisateur : question puis choix numérotés à partir de 1 (seuls les choix non vides). */
export function buildPrompt({ text, choices, multi }) {
  const lines = choices.map((choice, i) => (choice ? `${i + 1}. ${choice}` : null)).filter(Boolean);
  const rule = multi ? 'Plusieurs réponses peuvent être justes.' : 'Une seule réponse est juste.';
  return `Question : ${text}\n${lines.join('\n')}\n${rule}`;
}

/**
 * Extrait les numéros annoncés (1-based) -> indices de tuiles (0-based), en ignorant un éventuel
 * bloc <think>…</think> et tout numéro hors des choix non vides. null si rien d'exploitable.
 */
export function parseAnswer(raw, { choices, multi }) {
  const text = String(raw ?? '').replace(/<think>[\s\S]*?<\/think>/gi, ' ');
  const valid = new Set(choices.flatMap((choice, i) => (choice ? [i] : [])));
  const picked = [...text.matchAll(/\d+/g)].map((m) => Number(m[0]) - 1).filter((i) => valid.has(i));
  const unique = [...new Set(picked)];
  if (!unique.length) return null;
  return multi ? unique : unique.slice(0, 1);
}

// --- Fournisseurs : chacun décrit sa requête et où lire la réponse ---

const PROVIDERS = {
  claude: {
    label: 'Claude',
    request: (ai, { system, user, maxTokens }) => ({
      url: 'https://api.anthropic.com/v1/messages',
      headers: {
        'content-type': 'application/json',
        'x-api-key': ai.claudeKey,
        'anthropic-version': '2023-06-01',
        // Appel depuis un contexte navigateur (service worker d'extension).
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: {
        model: ai.claudeModel,
        max_tokens: maxTokens,
        // Latence minimale : effort bas, réflexion coupée (permis à effort ≤ high sur Haiku 5.5).
        thinking: { type: 'disabled' },
        output_config: { effort: 'low' },
        system,
        messages: [{ role: 'user', content: user }],
      },
    }),
    read: (json) => {
      if (json.stop_reason === 'refusal') throw new Error('refus du modèle');
      return json.content?.find((block) => block.type === 'text')?.text;
    },
    needsKey: (ai) => ai.claudeKey,
    model: (ai) => ai.claudeModel,
  },
  openrouter: {
    label: 'OpenRouter',
    request: (ai, { system, user, maxTokens }) => ({
      url: 'https://openrouter.ai/api/v1/chat/completions',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${ai.openrouterKey}`,
        'x-title': 'kahoot-helper',
      },
      body: {
        model: ai.openrouterModel,
        max_tokens: maxTokens,
        temperature: 0,
        // Sans ça, un modèle qui raisonne (Haiku 5.5, deepseek…) épuise les jetons et rend une réponse vide.
        reasoning: { enabled: false },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      },
    }),
    // Raisonnement obligatoire pour ce modèle (400) : second essai, raisonnement minimal.
    retryBody: (body) => ({ ...body, reasoning: { effort: 'minimal' }, max_tokens: Math.max(body.max_tokens, MAX_TOKENS_WITH_REASONING) }),
    read: (json) => json.choices?.[0]?.message?.content,
    needsKey: (ai) => ai.openrouterKey,
    model: (ai) => ai.openrouterModel,
  },
  ollama: {
    label: 'Ollama',
    request: (ai, { system, user, maxTokens }) => ({
      url: `${ai.ollamaUrl.replace(/\/+$/, '')}/api/chat`,
      headers: { 'content-type': 'application/json' },
      body: {
        model: ai.ollamaModel,
        stream: false,
        think: false,
        keep_alive: OLLAMA_KEEP_ALIVE,
        options: { temperature: 0, num_predict: maxTokens },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      },
    }),
    read: (json) => json.message?.content,
    needsKey: () => true,
    model: (ai) => ai.ollamaModel,
    timeoutMs: OLLAMA_TIMEOUT_MS,
  },
};

/**
 * Charge le modèle Ollama en mémoire à l'avance (début de partie), pour que la première question
 * ne paie pas le démarrage à froid. Sans effet pour les fournisseurs distants.
 */
export async function warmUp(ai, fetchFn = fetch) {
  if (ai?.provider !== 'ollama') return false;
  const { ollamaUrl, ollamaModel } = { ...AI_DEFAULTS, ...Object.fromEntries(Object.entries(ai).filter(([, v]) => v)) };
  const res = await fetchFn(`${ollamaUrl.replace(/\/+$/, '')}/api/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: ollamaModel, keep_alive: OLLAMA_KEEP_ALIVE }),
    credentials: 'omit',
    signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS * 2),
  });
  return res.ok;
}

export const providerLabel = (provider) => PROVIDERS[provider]?.label ?? provider;

function httpHint(provider, status) {
  if (status === 401 || status === 403) {
    return provider === 'ollama' ? 'accès refusé (définir OLLAMA_ORIGINS=chrome-extension://*)' : 'clé API refusée';
  }
  if (status === 429) return 'limite de débit atteinte';
  if (status === 404) return 'modèle introuvable';
  return `HTTP ${status}`;
}

/**
 * Appel générique : un message système + un message utilisateur -> texte de réponse.
 * @param ai      réglages : { provider, claudeKey?, claudeModel?, openrouterKey?, openrouterModel?, ollamaUrl?, ollamaModel? }
 * @returns { raw, model, ms }
 */
export async function complete(ai, { system, user, maxTokens }, fetchFn = fetch, now = Date.now) {
  const provider = PROVIDERS[ai?.provider];
  if (!provider) throw new AiError(ai?.provider, 'fournisseur inconnu');
  const settings = { ...AI_DEFAULTS, ...Object.fromEntries(Object.entries(ai).filter(([, v]) => v)) };
  if (!provider.needsKey(settings)) throw new AiError(provider.label, 'clé API manquante (popup)');
  const { url, headers, body } = provider.request(settings, { system, user, maxTokens });
  const started = now();
  const post = (payload) => fetchFn(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    credentials: 'omit',
    signal: AbortSignal.timeout(provider.timeoutMs ?? TIMEOUT_MS),
  }).catch((err) => {
    const seconds = (provider.timeoutMs ?? TIMEOUT_MS) / 1000;
    throw new AiError(provider.label, err?.name === 'TimeoutError' ? `pas de réponse en ${seconds} s` : 'injoignable');
  });
  let res = await post(body);
  if (res.status === 400 && provider.retryBody) res = await post(provider.retryBody(body));
  if (!res.ok) throw new AiError(provider.label, httpHint(ai.provider, res.status));
  const raw = String(provider.read(await res.json()) ?? '').replace(/<think>[\s\S]*?<\/think>/gi, ' ').trim();
  return { raw, model: provider.model(settings), ms: now() - started };
}

/**
 * QCM (Kahoot) : question + choix AFFICHÉS -> index de la (des) tuile(s).
 * @param probe { text, choices: string[], multi?: boolean }
 * @returns { answers: number[], raw: string, model: string, ms: number }
 */
export async function askLlm(ai, probe, fetchFn = fetch, now = Date.now) {
  const { raw, model, ms } = await complete(ai, { system: SYSTEM_PROMPT, user: buildPrompt(probe), maxTokens: MAX_ANSWER_TOKENS }, fetchFn, now);
  const answers = parseAnswer(raw, probe);
  if (!answers) throw new AiError(providerLabel(ai.provider), `réponse inexploitable (« ${raw.slice(0, 40)} »)`);
  return { answers, raw, model, ms };
}

/** Liste de mots dans une réponse libre (« a, b ; c » ou une ligne par mot, numérotée ou non). */
export function parseWordList(raw, max = 12) {
  return [...new Set(String(raw ?? '')
    .split(/[\n,;]+/)
    .map((w) => w.replace(/^[\s\d.)\-*•]+/, '').trim().toLowerCase())
    .filter((w) => /^\p{L}[\p{L}'’-]{1,30}$/u.test(w)))].slice(0, max);
}
