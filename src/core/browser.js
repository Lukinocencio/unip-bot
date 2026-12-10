import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

/**
 * Localiza o executável do Brave Browser nos diretórios padrão do Windows.
 */
export function findBraveExecutable({ env = process.env, existsFn = fs.existsSync } = {}) {
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
  for (const root of roots) {
    const candidate = path.join(root, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe');
    if (existsFn(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Resolve a lista ordenada de navegadores compatíveis (priorizando Brave quando instalado).
 */
export function resolveBrowserCandidates({ preferredBrowser, env = process.env, existsFn = fs.existsSync } = {}) {
  const bravePath = findBraveExecutable({ env, existsFn });
  const pool = [];

  if (bravePath) {
    pool.push({ id: 'brave', label: 'Brave', launchOptions: { executablePath: bravePath } });
  }
  pool.push({ id: 'chrome', label: 'Google Chrome', launchOptions: { channel: 'chrome' } });
  pool.push({ id: 'msedge', label: 'Microsoft Edge', launchOptions: { channel: 'msedge' } });

  const normalized = String(preferredBrowser || '').trim().toLowerCase();
  const targetId = normalized === 'edge' ? 'msedge' : normalized;

  if (targetId) {
    const idx = pool.findIndex((item) => item.id === targetId);
    if (idx > 0) {
      const [chosen] = pool.splice(idx, 1);
      pool.unshift(chosen);
    }
  }

  return pool.map(({ label, launchOptions }) => ({ label, launchOptions }));
}

/**
 * Inicializa uma instância headless do navegador prioritário disponível.
 */
export async function launchHeadlessBrowser(options = {}) {
  const preferredBrowser = options.browser || options.channel;
  const candidates = resolveBrowserCandidates({
    preferredBrowser,
    env: options.env,
    existsFn: options.existsFn,
  });

  let lastError;
  for (const candidate of candidates) {
    try {
      const browser = await chromium.launch({ ...candidate.launchOptions, headless: true });
      return { browser, browserLabel: candidate.label };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Nenhum navegador compatível (Brave, Chrome ou Edge) encontrado.');
}

/**
 * Inicializa contexto persistente usando Brave (prioritário), Chrome ou Edge.
 */
export async function launchPersistentBrowser(
  userDataDir,
  { headless = false, preferredBrowser, env, existsFn } = {},
) {
  const candidates = resolveBrowserCandidates({ preferredBrowser, env, existsFn });

  let lastError;
  for (const candidate of candidates) {
    try {
      const context = await chromium.launchPersistentContext(userDataDir, {
        ...candidate.launchOptions,
        headless,
        acceptDownloads: true,
        viewport: headless ? { width: 1280, height: 800 } : null,
      });
      return { context, browserLabel: candidate.label };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Nenhum navegador compatível (Brave, Chrome ou Edge) encontrado.');
}
