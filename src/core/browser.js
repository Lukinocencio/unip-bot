import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { chromium } from 'playwright-core';

export const BROWSER_CATALOG = [
  {
    id: 'brave',
    label: 'Brave',
    channel: null,
    relativePaths: [['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe']],
  },
  {
    id: 'chrome',
    label: 'Google Chrome',
    channel: 'chrome',
    relativePaths: [['Google', 'Chrome', 'Application', 'chrome.exe']],
  },
  {
    id: 'msedge',
    label: 'Microsoft Edge',
    channel: 'msedge',
    relativePaths: [['Microsoft', 'Edge', 'Application', 'msedge.exe']],
  },
  {
    id: 'vivaldi',
    label: 'Vivaldi',
    channel: null,
    relativePaths: [['Vivaldi', 'Application', 'vivaldi.exe']],
  },
  {
    id: 'opera',
    label: 'Opera',
    channel: null,
    relativePaths: [
      ['Programs', 'Opera', 'opera.exe'],
      ['Opera', 'opera.exe'],
    ],
  },
  {
    id: 'opera-gx',
    label: 'Opera GX',
    channel: null,
    relativePaths: [
      ['Programs', 'Opera GX', 'opera.exe'],
      ['Opera GX', 'opera.exe'],
    ],
  },
  {
    id: 'chromium',
    label: 'Chromium',
    channel: null,
    relativePaths: [['Chromium', 'Application', 'chrome.exe']],
  },
];

function findExecutableForEntry(entry, { env = process.env, existsFn = fs.existsSync } = {}) {
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
  for (const root of roots) {
    for (const segments of entry.relativePaths) {
      const candidate = path.join(root, ...segments);
      if (existsFn(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

/**
 * Localiza o executável do Brave Browser nos diretórios padrão do Windows.
 */
export function findBraveExecutable({ env = process.env, existsFn = fs.existsSync } = {}) {
  return findExecutableForEntry(BROWSER_CATALOG[0], { env, existsFn });
}

/**
 * Detecta todos os navegadores Chromium instalados na máquina.
 */
export function detectInstalledBrowsers({ env = process.env, existsFn = fs.existsSync } = {}) {
  const installed = [];
  for (const entry of BROWSER_CATALOG) {
    const executablePath = findExecutableForEntry(entry, { env, existsFn });
    if (executablePath) {
      installed.push({
        id: entry.id,
        label: entry.label,
        executablePath,
        launchOptions: entry.channel ? { channel: entry.channel } : { executablePath },
      });
    }
  }
  return installed;
}

/**
 * Resolve a lista ordenada de navegadores compatíveis (priorizando Brave quando instalado).
 */
export function resolveBrowserCandidates({ preferredBrowser, env = process.env, existsFn = fs.existsSync } = {}) {
  const installed = detectInstalledBrowsers({ env, existsFn });
  const byId = new Map(installed.map((item) => [item.id, item]));
  const pool = [];

  const brave = byId.get('brave');
  if (brave) {
    pool.push({ id: 'brave', label: brave.label, launchOptions: { executablePath: brave.executablePath } });
  }

  pool.push({ id: 'chrome', label: 'Google Chrome', launchOptions: { channel: 'chrome' } });
  pool.push({ id: 'msedge', label: 'Microsoft Edge', launchOptions: { channel: 'msedge' } });

  for (const item of installed) {
    if (!['brave', 'chrome', 'msedge'].includes(item.id)) {
      pool.push({ id: item.id, label: item.label, launchOptions: item.launchOptions });
    }
  }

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
 * Exibe menu interativo em pt-BR para o usuário escolher qual navegador instalado usar.
 */
export async function promptBrowserSelection(installedBrowsers, { askFn, logger = console } = {}) {
  if (!installedBrowsers || installedBrowsers.length === 0) {
    throw new Error('Nenhum navegador compatível encontrado instalado nesta máquina.');
  }
  if (installedBrowsers.length === 1) {
    return installedBrowsers[0];
  }

  let rl = null;
  const ask =
    askFn ||
    (async (question) => {
      if (!rl) {
        rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      }
      return rl.question(question);
    });

  logger.log('Navegadores instalados detectados:');
  installedBrowsers.forEach((browser, index) => {
    logger.log(`  ${index + 1}. ${browser.label}`);
  });

  try {
    while (true) {
      const raw = await ask('Escolha o número do navegador [1]: ');
      const answer = String(raw ?? '').trim();

      if (!answer) {
        return installedBrowsers[0];
      }

      if (/^\d+$/.test(answer)) {
        const index = Number(answer) - 1;
        if (index >= 0 && index < installedBrowsers.length) {
          return installedBrowsers[index];
        }
      }

      const normalized = answer.toLowerCase() === 'edge' ? 'msedge' : answer.toLowerCase();
      const byName = installedBrowsers.find(
        (b) => b.id.toLowerCase() === normalized || b.label.toLowerCase() === answer.toLowerCase(),
      );
      if (byName) {
        return byName;
      }

      logger.log(`Opção inválida. Digite um número de 1 a ${installedBrowsers.length}.`);
    }
  } finally {
    if (rl) {
      rl.close();
    }
  }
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
 * Faz o perfil baixar PDFs em vez de abri-los no leitor embutido.
 * Mescla a chave no Preferences existente sem apagar as demais preferências.
 *
 * Por quê: o portal abre DocumentoConteudoProgramatico.aspx via window.open e responde
 * application/pdf inline. No leitor embutido o DOM da popup fica vazio e response.body()
 * devolve o invólucro do leitor, não o PDF. Com always_open_pdf_externally a popup vira um
 * evento `download` na página principal, tratado por readDownloadPdf em pdf-capturer.js.
 */
export function enablePdfDownloadPreference(userDataDir) {
  const prefsPath = path.join(userDataDir, 'Default', 'Preferences');
  let prefs = {};
  if (fs.existsSync(prefsPath)) {
    try {
      prefs = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
    } catch {
      return;
    }
  }
  prefs.plugins = { ...(prefs.plugins || {}), always_open_pdf_externally: true };
  prefs.session = { ...(prefs.session || {}), restore_on_startup: 5 };
  fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
  fs.writeFileSync(prefsPath, JSON.stringify(prefs));
}

/**
 * Remove arquivos de abas restauradas (Session_* / Tabs_*) sem apagar cookies ou sessão autenticada.
 */
export function clearSavedSessionTabs(userDataDir) {
  const sessionsDir = path.join(userDataDir, 'Default', 'Sessions');
  if (!fs.existsSync(sessionsDir)) return;
  try {
    for (const name of fs.readdirSync(sessionsDir)) {
      if (name.startsWith('Session_') || name.startsWith('Tabs_')) {
        try {
          fs.rmSync(path.join(sessionsDir, name), { force: true });
        } catch {
          // Ignora arquivo bloqueado
        }
      }
    }
  } catch {
    // Ignora erro ao listar diretório de sessões
  }
}

/**
 * Inicializa contexto persistente usando o navegador escolhido (ou ordem prioritária).
 */
export async function launchPersistentBrowser(
  userDataDir,
  { headless = false, preferredBrowser, env, existsFn } = {},
) {
  const candidates = resolveBrowserCandidates({ preferredBrowser, env, existsFn });
  enablePdfDownloadPreference(userDataDir);
  clearSavedSessionTabs(userDataDir);

  let lastError;
  for (const candidate of candidates) {
    try {
      const context = await chromium.launchPersistentContext(userDataDir, {
        ...candidate.launchOptions,
        headless,
        acceptDownloads: true,
        viewport: headless ? { width: 1280, height: 800 } : null,
        args: ['--no-first-run', '--disable-session-crashed-bubble'],
      });
      return { context, browserLabel: candidate.label };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Nenhum navegador compatível (Brave, Chrome ou Edge) encontrado.');
}
