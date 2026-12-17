import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { launchPersistentBrowser } from './browser.js';
import { installPrintBlocker } from './downloader.js';

export const UNIP_LOGIN_URL = 'https://unip.br/aluno/central/';
export const UNIP_CONTEUDO_URL =
  'https://sec2.unip.br/NovaSecretaria/ConteudoProgramatico/ConteudoProgramatico';
export const UNIP_DISCIPLINA_ONLINE_SSO_URL = 'https://unip.br/aluno/central/sistemas/acesso/138';
export const UNIP_ONLINE_LISTA_URL = 'https://online.unip.br/disciplina/lista';
export const UNIP_AVA_SSO_URL = 'https://unip.br/aluno/central/sistemas/acesso/145';
export const UNIP_AVA_COURSES_URL =
  'https://ava.ead.unip.br/webapps/portal/execute/tabs/tabAction?tab_tab_group_id=_25_1';
export const UNIP_SECRETARIA_SSO_URL = 'https://unip.br/aluno/central/sistemas/acesso/142';
export const UNIP_SECRETARIA_HOME_URL = 'https://sec2.unip.br/NovaSecretaria/Home/Inicio';
export const UNIP_SECRETARIA_CONTRATOS_URL =
  'https://sec2.unip.br/NovaSecretaria/ReimpressaoContrato/ReimpressaoContrato';
export const UNIP_ESTAGIO_SSO_URL = 'https://unip.br/aluno/central/sistemas/acesso/294';

/**
 * Descobre a Área de Trabalho real do Windows (incluindo OneDrive) e anexa a pasta de destino.
 */
export function resolveDesktopOutputDir({
  folderName = 'Planos de Ensino UNIP',
  execSyncFn = execSync,
  env = process.env,
} = {}) {
  let desktopPath = '';
  try {
    const raw = execSyncFn(
      'powershell.exe -NoProfile -Command "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Environment]::GetFolderPath(\'Desktop\')"',
      { encoding: 'utf8', timeout: 5000 },
    );
    desktopPath = String(raw || '').trim();
  } catch {
    desktopPath = '';
  }

  if (!desktopPath) {
    const baseHome = env.USERPROFILE || os.homedir();
    desktopPath = path.join(baseHome, 'Desktop');
  }

  return path.join(desktopPath, folderName);
}

async function isConteudoTableVisible(page) {
  return page
    .evaluate(() => {
      const norm = (text) =>
        String(text || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .trim()
          .toLowerCase();

      const processing = Array.from(document.querySelectorAll('.dataTables_processing')).some((el) => {
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      });
      if (processing) return false;

      const tables = Array.from(document.querySelectorAll('table'));
      return tables.some((table) => {
        const s = window.getComputedStyle(table);
        const rect = table.getBoundingClientRect();
        if (s.display === 'none' || s.visibility === 'hidden' || rect.width === 0 || rect.height === 0) {
          return false;
        }
        const headers = Array.from(table.querySelectorAll('thead th, tr:first-child th')).map((th) =>
          norm(th.textContent),
        );
        const hasHeaders =
          headers.some((h) => h.includes('codigo')) && headers.some((h) => h.includes('disciplina'));
        if (!hasHeaders) return false;
        return table.querySelectorAll('tbody tr').length > 0;
      });
    })
    .catch(() => false);
}

async function findReadyPortalPage(context, isPageReady) {
  for (const p of context.pages()) {
    if (!p.isClosed() && (await isPageReady(p).catch(() => false))) {
      return p;
    }
  }
  return null;
}

async function isAuthenticatedCentralPage(page) {
  return page
    .evaluate(() => {
      if (document.readyState !== 'interactive' && document.readyState !== 'complete') return false;
      if (/\/sistemas\/acesso\/\d+/i.test(window.location.pathname)) return false;
      const hasPassword = Array.from(document.querySelectorAll('input[type="password"]')).some((el) => {
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      });
      if (hasPassword) return false;
      return Boolean(document.querySelector('a[href*="sistemas/acesso"]'));
    })
    .catch(() => false);
}

/**
 * Copia um texto para a área de transferência do Windows via clip.exe.
 */
export function copyToClipboard(text, execSyncFn = execSync) {
  execSyncFn('clip.exe', { input: String(text), encoding: 'utf8', timeout: 5000 });
}

/**
 * Escuta o terminal para permitir que o usuário digite Copiar/copiar/c/C e copie o link do portal.
 */
export function startCopyLinkPrompt({
  input = process.stdin,
  output = process.stdout,
  isTTY = Boolean(process.stdin.isTTY),
  shortcutUrl = UNIP_CONTEUDO_URL,
  portalLabel = 'Conteúdo Programático',
  copyFn = copyToClipboard,
  logger = console,
} = {}) {
  if (!isTTY) {
    return { stop: () => {} };
  }

  const rl = readline.createInterface({ input, output });
  rl.on('line', (line) => {
    const cmd = String(line ?? '').trim().toLowerCase();
    if (cmd === 'c' || cmd === 'copiar') {
      try {
        copyFn(shortcutUrl);
        logger.log(`Link copiado para a área de transferência: ${shortcutUrl}`);
      } catch (err) {
        logger.warn(`Não foi possível copiar automaticamente: ${err.message}`);
      }
    } else if (cmd) {
      logger.log(`Digite "c" ou "copiar" e pressione Enter para copiar o link de ${portalLabel}.`);
    }
  });

  return {
    stop: () => {
      rl.close();
    },
  };
}

/**
 * Garante que uma aba do contexto esteja pronta no portal alvo, seguindo SSO automático quando possível.
 */
export async function ensurePortalPage(
  context,
  {
    targetUrl,
    ssoUrl,
    postSsoUrl,
    isPageReady = isConteudoTableVisible,
    shortcutUrl = UNIP_CONTEUDO_URL,
    portalLabel = 'Conteúdo Programático',
    timeoutMs = 300000,
    logger = console,
  } = {},
) {
  let activePage = await findReadyPortalPage(context, isPageReady);
  if (activePage) {
    return activePage;
  }

  const page = context.pages().find((p) => !p.isClosed()) || (await context.newPage());
  if (targetUrl) {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
  }

  activePage = await findReadyPortalPage(context, isPageReady);
  if (activePage) {
    return activePage;
  }

  const SSO_RETRY_COOLDOWN_MS = 4000;
  let lastSsoAttemptAt = 0;
  let lastPostSsoAttemptAt = 0;

  const tryAutoTransitions = async () => {
    const now = Date.now();
    if (ssoUrl && now - lastSsoAttemptAt >= SSO_RETRY_COOLDOWN_MS) {
      for (const p of context.pages()) {
        if (!p.isClosed() && (await isAuthenticatedCentralPage(p))) {
          lastSsoAttemptAt = Date.now();
          await p.goto(ssoUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
          break;
        }
      }
    }

    if (postSsoUrl && Date.now() - lastPostSsoAttemptAt >= SSO_RETRY_COOLDOWN_MS) {
      const readyNow = await findReadyPortalPage(context, isPageReady);
      if (!readyNow) {
        let targetOrigin = '';
        try {
          targetOrigin = new URL(postSsoUrl).origin;
        } catch {
          targetOrigin = '';
        }

        for (const p of context.pages()) {
          if (p.isClosed()) continue;
          const pUrl = p.url();
          if (pUrl === postSsoUrl) continue;
          let pOrigin = '';
          try {
            pOrigin = new URL(pUrl).origin;
          } catch {
            continue;
          }
          if (targetOrigin && pOrigin !== targetOrigin) continue;
          if (/\/login\b/i.test(pUrl)) continue;
          const hasPw = await p
            .evaluate(() => Boolean(document.querySelector('input[type="password"]')))
            .catch(() => false);
          if (!hasPw) {
            lastPostSsoAttemptAt = Date.now();
            await p.goto(postSsoUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
            break;
          }
        }
      }
    }
  };

  await tryAutoTransitions();
  activePage = await findReadyPortalPage(context, isPageReady);
  if (activePage) {
    return activePage;
  }

  logger.log(
    `Aguardando login manual no portal da UNIP... Após entrar, navegue (se necessário) até ${portalLabel}.`,
  );
  logger.log(`Link direto de ${portalLabel}: ${shortcutUrl}`);
  logger.log('Dica: digite "c" ou "copiar" e pressione Enter para copiar esse link.');

  const promptHandle = startCopyLinkPrompt({ shortcutUrl, portalLabel, logger });
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      await tryAutoTransitions();
      activePage = await findReadyPortalPage(context, isPageReady);
      if (activePage) {
        return activePage;
      }
      await page.waitForTimeout(120);
    }
  } finally {
    promptHandle.stop();
  }

  throw new Error(`Tempo esgotado aguardando ${portalLabel} ficar pronto.`);
}

/**
 * Abre sessão persistente no portal da UNIP e aguarda login manual se necessário.
 */
export async function openUnipSession({
  userDataDir,
  targetUrl = UNIP_LOGIN_URL,
  ssoUrl,
  postSsoUrl,
  isPageReady = isConteudoTableVisible,
  shortcutUrl = UNIP_CONTEUDO_URL,
  portalLabel = 'Conteúdo Programático',
  headless = false,
  browser,
  timeoutMs = 300000,
  logger = console,
} = {}) {
  fs.mkdirSync(userDataDir, { recursive: true });
  const { context, browserLabel } = await launchPersistentBrowser(userDataDir, {
    headless,
    preferredBrowser: browser,
  });
  logger.log(`Navegador em uso: ${browserLabel}`);
  const existingPages = context.pages().filter((p) => !p.isClosed());
  for (const extraPage of existingPages.slice(1)) {
    await extraPage.close().catch(() => {});
  }
  await installPrintBlocker(context);

  try {
    const activePage = await ensurePortalPage(context, {
      targetUrl,
      ssoUrl,
      postSsoUrl,
      isPageReady,
      shortcutUrl,
      portalLabel,
      timeoutMs,
      logger,
    });

    return {
      context,
      page: activePage,
      close: async () => {
        await context.close();
      },
    };
  } catch (err) {
    await context.close().catch(() => {});
    throw err;
  }
}
