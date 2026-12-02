// Chromium Playwright le plus récent en cache (Google Chrome stable ignore --load-extension depuis la v137).
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const cache = join(homedir(), '.cache/ms-playwright');
  const dirs = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  if (!dirs.length) throw new Error('Aucun Chromium Playwright en cache : npx playwright install chromium');
  return join(cache, dirs[0], 'chrome-linux64/chrome');
}
