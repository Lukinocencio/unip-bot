import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { launchPersistentBrowser } from './browser.js';
import { installPrintBlocker } from '../modules/planos-ensino/pdf-capturer.js';

export const UNIP_LOGIN_URL = 'https://unip.br/aluno/central/';
export const UNIP_CONTEUDO_URL =
  'https://sec2.unip.br/NovaSecretaria/ConteudoProgramatico/ConteudoProgramatico';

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

async function findReadyConteudoPage(context) {
  for (const p of context.pages()) {
    if (!p.isClosed() && (await isConteudoTableVisible(p))) {
      return p;
    }
  }
  return null;
}

/**
 * Copia um texto para a área de transferência do Windows via clip.exe.
 */
export function copyToClipboard(text, execSyncFn = execSync) {
  execSyncFn('clip.exe', { input: String(text), encoding: 'utf8', timeout: 5000 });
}

/**
 * Escuta o terminal para permitir que o usuário digite Copiar/copiar/c/C e copie o link de Conteúdo Programático.
 */
export function startCopyLinkPrompt({
  input = process.stdin,
  output = process.stdout,
  isTTY = Boolean(process.stdin.isTTY),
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
        copyFn(UNIP_CONTEUDO_URL);
        logger.log(`Link copiado para a área de transferência: ${UNIP_CONTEUDO_URL}`);
      } catch (err) {
        logger.warn(`Não foi possível copiar automaticamente: ${err.message}`);
      }
    } else if (cmd) {
      logger.log('Digite "c" ou "copiar" e pressione Enter para copiar o link de Conteúdo Programático.');
    }
  });

  return {
    stop: () => {
      rl.close();
    },
  };
}

/**
 * Abre sessão persistente no portal da UNIP e aguarda login manual se necessário.
 */
export async function openUnipSession({
  userDataDir,
  targetUrl = UNIP_LOGIN_URL,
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
  await installPrintBlocker(context);

  const page = context.pages()[0] || (await context.newPage());
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });

  let activePage = await findReadyConteudoPage(context);
  if (!activePage) {
    logger.log(
      'Aguardando login manual no portal da UNIP... Após entrar, navegue (se necessário) até Conteúdo Programático.',
    );
    logger.log(`Link direto do Conteúdo Programático: ${UNIP_CONTEUDO_URL}`);
    logger.log('Dica: digite "c" ou "copiar" e pressione Enter para copiar esse link.');

    const promptHandle = startCopyLinkPrompt({ logger });
    const deadline = Date.now() + timeoutMs;
    try {
      while (Date.now() < deadline) {
        activePage = await findReadyConteudoPage(context);
        if (activePage) break;
        await page.waitForTimeout(250);
      }
    } finally {
      promptHandle.stop();
    }
  }

  if (!activePage) {
    await context.close().catch(() => {});
    throw new Error('Tempo esgotado aguardando a tabela de Conteúdo Programático ficar visível.');
  }

  return {
    context,
    page: activePage,
    close: async () => {
      await context.close();
    },
  };
}
