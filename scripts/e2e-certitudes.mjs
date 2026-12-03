// E2E Cémantix / Pédantix, 100 % local : les deux pages sont SIMULÉES (historique localStorage « guesses » /
// « p/guesses » au format du site, formulaire #form + #guess, article Pédantix en <span class="w">). L'IA est
// réelle (Ollama local). Le test exige que l'extension ne remplisse ni ne soumette JAMAIS le formulaire.

import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findChromium } from './chromium.mjs';

const EXT = resolve(import.meta.dirname, '..');
const pad = (n) => ' '.repeat(n + 2); // case masquée : longueur du mot + 2 espaces (comme le site)

const FORM = `<form id="form"><input id="guess" type="search"><button id="guess-btn" type="submit">Envoyer</button></form>
<script>
  window.__submitted = 0; window.__typed = false;
  document.getElementById('form').addEventListener('submit', (e) => { e.preventDefault(); window.__submitted++; });
  document.getElementById('guess').addEventListener('input', () => { window.__typed = true; });
</script>`;

const CEMANTIX = `<!doctype html><html><body>${FORM}<script>
  localStorage.setItem('guesses', JSON.stringify({ chat: [1, [21.37, null]], 'félin': [2, [44.1, 950]], voiture: [3, [-3.2, null]] }));
</script></body></html>`;

// Article « Volcan » : titre masqué, quelques mots révélés par les essais (ids = ordre des .w).
const WORDS = ['Volcan', 'Un', 'volcan', 'est', 'un', 'relief', 'terrestre', 'formé', 'par', 'la', 'lave', 'et', 'les', 'cendres'];
const REVEALED = { 3: 'est', 4: 'un', 8: 'par', 9: 'la', 11: 'et', 12: 'les' };
const PEDANTIX = `<!doctype html><html><body>${FORM}
<h2><span class="h w">${pad(WORDS[0].length)}</span></h2><div id="article"><p>${WORDS.slice(1)
  .map((w, i) => `<span class="w">${REVEALED[i + 1] ? w : pad(w.length)}</span>`).join(' ')}</p></div>
<script>
  localStorage.setItem('p/guesses', JSON.stringify({
    est: [1, { 3: 'est' }], un: [2, { 4: 'un' }], par: [3, { 8: 'par' }], la: [4, { 9: 'la' }], et: [5, { 11: 'et' }], les: [6, { 12: 'les' }],
  }));
</script></body></html>`;

async function ollamaUp() {
  const res = await fetch('http://localhost:11434/api/tags', { signal: AbortSignal.timeout(2000) }).catch(() => null);
  return Boolean(res?.ok);
}

const badgeMatching = (p, re) => p.waitForFunction((src) => new RegExp(src).test(document.querySelector('#gh-badge')?.textContent ?? ''), re.source, { timeout: 60_000 });

const SCENARIOS = [
  {
    name: 'Cémantix : meilleur essai repéré, suggestions de l’IA (jamais un mot déjà essayé)',
    url: 'https://cemantix.certitudes.org/', html: CEMANTIX,
    async check(p) {
      await badgeMatching(p, /essaie :/);
      const text = await p.textContent('#gh-badge');
      const suggested = text.split('essaie : ')[1].split(' · ');
      const ok = /Meilleur : félin/.test(text) && suggested.length > 0 && !suggested.some((w) => ['chat', 'félin', 'voiture'].includes(w));
      return { ok, detail: text };
    },
  },
  {
    name: 'Pédantix : mots fréquents aux longueurs des cases masquées + IA sur le squelette',
    url: 'https://pedantix.certitudes.org/', html: PEDANTIX,
    async check(p) {
      await badgeMatching(p, /fréquents :.*IA :|fréquents :.*(fournisseur|pas de réponse)/);
      const text = await p.textContent('#gh-badge');
      const frequent = text.split('fréquents : ')[1].split(' — ')[0].split(' · ');
      const lengths = new Set([1, 2, 5, 6, 7, 8, 9].concat(WORDS.map((w) => w.length)));
      const ok = frequent.length > 0 && frequent.every((w) => lengths.has(w.length) && !['est', 'un', 'par', 'la', 'et', 'les'].includes(w));
      return { ok, detail: text };
    },
  },
];

async function main() {
  if (!(await ollamaUp())) {
    console.log('– Cémantix / Pédantix : ignorés (Ollama local injoignable, l’IA réelle est nécessaire)');
    return;
  }
  const profile = mkdtempSync(join(tmpdir(), 'gh-e2e-ce-'));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(), headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 10_000 }));
    await worker.evaluate(() => chrome.storage.local.set({ ceEnabled: true, aiProvider: 'ollama' }));
    let allOk = true;
    for (const sc of SCENARIOS) {
      await context.route(/certitudes\.org/, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: sc.html }));
      const p = await context.newPage();
      await p.goto(sc.url);
      let { ok, detail } = await sc.check(p).catch((err) => ({ ok: false, detail: err.message }));
      const [submitted, typed] = await p.evaluate(() => [window.__submitted, window.__typed]);
      if (submitted || typed) [ok, detail] = [false, `${detail} · FORMULAIRE TOUCHÉ (soumis ${submitted}, saisi ${typed})`];
      await p.close();
      await context.unroute(/certitudes\.org/);
      allOk &&= ok;
      console.log(`${ok ? '✔' : '✘'} ${sc.name}\n    ${detail}`);
    }
    process.exitCode = allOk ? 0 : 1;
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Échec E2E Cémantix / Pédantix :', err.message);
  process.exitCode = 1;
});
