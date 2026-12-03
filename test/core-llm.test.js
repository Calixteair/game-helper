import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_DEFAULTS, buildPrompt, parseAnswer, askLlm } from '../src/core/lib/llm.js';
import { fakeFetch } from './helpers.js';

const PROBE = { text: 'Capitale de l’Australie ?', choices: ['Sydney', 'Canberra', 'Melbourne', 'Perth'] };
const reply = { claude: (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] }),
  openrouter: (t) => ({ choices: [{ message: { content: t } }] }), ollama: (t) => ({ message: { content: t } }) };
const URL = { claude: 'api.anthropic.com', openrouter: 'openrouter.ai', ollama: '11434' };
const KEYS = { claude: { claudeKey: 'sk-test' }, openrouter: { openrouterKey: 'or-test' }, ollama: {} };

test('buildPrompt numérote à partir de 1 et ignore les choix vides', () => {
  const prompt = buildPrompt({ text: 'Q ?', choices: ['a', '', 'c'], multi: false });
  assert.match(prompt, /1\. a\n3\. c\nUne seule réponse/);
  assert.match(buildPrompt({ text: 'Q', choices: ['a', 'b'], multi: true }), /Plusieurs réponses/);
});

test('parseAnswer : numéros -> indices, <think> ignoré, hors bornes rejeté', () => {
  assert.deepEqual(parseAnswer('2', PROBE), [1]);
  assert.deepEqual(parseAnswer('<think>peut-être 1 ou 4</think> Réponse : 2.', PROBE), [1]);
  assert.deepEqual(parseAnswer('2, 4, 2', { ...PROBE, multi: true }), [1, 3]);
  assert.deepEqual(parseAnswer('2, 4', PROBE), [1]);
  assert.equal(parseAnswer('9', PROBE), null);
  assert.equal(parseAnswer('Je ne sais pas', PROBE), null);
  assert.equal(parseAnswer('1', { choices: ['', 'b'] }), null);
});

for (const provider of ['claude', 'openrouter', 'ollama']) {
  test(`askLlm ${provider} : requête conforme et réponse lue`, async () => {
    const fetchFn = fakeFetch({ [URL[provider]]: reply[provider]('2') });
    const result = await askLlm({ provider, ...KEYS[provider] }, PROBE, fetchFn);
    assert.deepEqual(result.answers, [1]);
    const { options, body } = fetchFn.requests[0];
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'omit');
    assert.ok(JSON.stringify(body).includes('Canberra'));
  });
}

test('Claude : Haiku 5.5, effort bas, réflexion coupée, pas de temperature, en-têtes navigateur', async () => {
  const fetchFn = fakeFetch({ 'api.anthropic.com': reply.claude('2') });
  await askLlm({ provider: 'claude', claudeKey: 'sk-test' }, PROBE, fetchFn);
  const { options, body } = fetchFn.requests[0];
  assert.equal(body.model, AI_DEFAULTS.claudeModel);
  assert.deepEqual([body.thinking, body.output_config], [{ type: 'disabled' }, { effort: 'low' }]);
  assert.equal('temperature' in body, false);
  assert.equal(options.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(options.headers['x-api-key'], 'sk-test');
});

test('Claude : un refus n’est jamais lu comme une réponse', async () => {
  const fetchFn = fakeFetch({ 'api.anthropic.com': { stop_reason: 'refusal', content: [{ type: 'text', text: '2' }] } });
  await assert.rejects(askLlm({ provider: 'claude', claudeKey: 'k' }, PROBE, fetchFn), /refus/);
});

test('OpenRouter : raisonnement coupé ; si imposé (400), second essai avec raisonnement minimal', async () => {
  let n = 0;
  const fetchFn = async (url, options) => {
    n += 1;
    const body = JSON.parse(options.body);
    if (body.reasoning?.enabled === false) return { ok: false, status: 400, json: async () => ({}) };
    assert.deepEqual([body.reasoning, body.max_tokens], [{ effort: 'minimal' }, 512]);
    return { ok: true, status: 200, json: async () => reply.openrouter('2') };
  };
  const result = await askLlm({ provider: 'openrouter', openrouterKey: 'k' }, PROBE, fetchFn);
  assert.deepEqual([result.answers, n], [[1], 2]);
});

test('erreurs explicites : clé manquante, clé refusée, Ollama sans OLLAMA_ORIGINS, réponse vide', async () => {
  await assert.rejects(askLlm({ provider: 'openrouter' }, PROBE, fakeFetch({})), /clé API manquante/);
  await assert.rejects(askLlm({ provider: 'claude', claudeKey: 'k' }, PROBE, fakeFetch({ anthropic: 401 })), /clé API refusée/);
  await assert.rejects(askLlm({ provider: 'ollama' }, PROBE, fakeFetch({ 11434: 403 })), /OLLAMA_ORIGINS/);
  await assert.rejects(askLlm({ provider: 'ollama' }, PROBE, fakeFetch({ 11434: reply.ollama('') })), /inexploitable/);
  await assert.rejects(askLlm({ provider: 'inconnu' }, PROBE, fakeFetch({})), /fournisseur inconnu/);
});

test('Ollama : keep_alive dans la requête ; warmUp ne concerne que le local', async () => {
  const fetchFn = fakeFetch({ '/api/chat': reply.ollama('2'), '/api/generate': {} });
  await askLlm({ provider: 'ollama' }, PROBE, fetchFn);
  assert.equal(fetchFn.requests[0].body.keep_alive, '30m');
  const { warmUp } = await import('../src/core/lib/llm.js');
  assert.equal(await warmUp({ provider: 'ollama' }, fetchFn), true);
  assert.deepEqual(fetchFn.requests[1].body, { model: AI_DEFAULTS.ollamaModel, keep_alive: '30m' });
  assert.equal(await warmUp({ provider: 'openrouter', openrouterKey: 'k' }, fetchFn), false);
  assert.equal(await warmUp(null, fetchFn), false);
});
