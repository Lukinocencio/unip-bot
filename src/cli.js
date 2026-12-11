import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BROWSER_CATALOG,
  detectInstalledBrowsers,
  promptBrowserSelection,
} from './core/browser.js';
import {
  UNIP_DISCIPLINA_ONLINE_SSO_URL,
  UNIP_ONLINE_LISTA_URL,
  UNIP_AVA_SSO_URL,
  UNIP_AVA_COURSES_URL,
  ensurePortalPage,
  openUnipSession,
  resolveDesktopOutputDir,
} from './core/session.js';
import { createHtmlPdfRenderer } from './core/downloader.js';
import { runPlanosEnsino } from './modules/planos-ensino/runner.js';
import { isDisciplinaOnlineReady } from './modules/disciplina-online/reader.js';
import { runDisciplinaOnline } from './modules/disciplina-online/runner.js';
import { isAvaCoursesReady } from './modules/ava/reader.js';
import { runAva } from './modules/ava/runner.js';

const SUPPORTED_BROWSER_IDS = new Set([
  ...BROWSER_CATALOG.map((b) => b.id),
  'edge',
]);

function printHelp() {
  console.log(`Uso: node src/cli.js [comando] [opções]

Comandos:
  planos-ensino                Baixa todos os Planos de Ensino disponíveis (padrão)
  disciplina-online            Baixa conteúdos, anexos e exercícios do Disciplina On-line
  ava                          Baixa Livros-Texto e Slides de Aula do AVA (Blackboard)
  estudos-disciplinares        Executa disciplina-online e ava em sequência na mesma sessão

Opções:
  --out <caminho>              Define pasta de saída personalizada
  --browser <navegador>        Escolhe o navegador (brave, chrome, edge, vivaldi, opera, opera-gx, chromium)
  --list-browsers              Lista os navegadores compatíveis instalados nesta máquina
  --headless                   Executa o navegador em modo invisível
  --help, -h                   Exibe esta ajuda`);
}

export function parseArgs(argv) {
  let command = 'planos-ensino';
  let outputDir = '';
  let browser = '';
  let listBrowsers = false;
  let headless = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--headless') {
      headless = true;
    } else if (arg === '--list-browsers') {
      listBrowsers = true;
    } else if (arg === '--out') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Informe um caminho válido após a opção --out.');
      }
      outputDir = path.resolve(next);
      i += 1;
    } else if (arg === '--browser') {
      const next = argv[i + 1];
      if (!next || !SUPPORTED_BROWSER_IDS.has(next.toLowerCase())) {
        throw new Error(
          'Informe um navegador válido após --browser: brave, chrome, edge, vivaldi, opera, opera-gx ou chromium.',
        );
      }
      browser = next.toLowerCase() === 'edge' ? 'msedge' : next.toLowerCase();
      i += 1;
    } else if (!arg.startsWith('-')) {
      command = arg;
    } else {
      throw new Error(`Opção desconhecida: ${arg}`);
    }
  }

  return { command, outputDir, browser, listBrowsers, headless, help };
}

export function resolveCommandOutputDirs(command, customOut, resolveDesktopFn = resolveDesktopOutputDir) {
  if (command === 'planos-ensino') {
    return { planosDir: customOut || resolveDesktopFn({ folderName: 'Planos de Ensino UNIP' }) };
  }
  if (command === 'disciplina-online') {
    return { onlineDir: customOut || resolveDesktopFn({ folderName: 'Disciplinas On-line UNIP' }) };
  }
  if (command === 'ava') {
    return { avaDir: customOut || resolveDesktopFn({ folderName: 'AVA UNIP' }) };
  }
  if (command === 'estudos-disciplinares') {
    return {
      onlineDir: customOut
        ? path.join(customOut, 'Disciplinas On-line UNIP')
        : resolveDesktopFn({ folderName: 'Disciplinas On-line UNIP' }),
      avaDir: customOut
        ? path.join(customOut, 'AVA UNIP')
        : resolveDesktopFn({ folderName: 'AVA UNIP' }),
    };
  }
  return {};
}

async function resolveSelectedBrowser(requestedBrowser) {
  const installed = detectInstalledBrowsers();

  if (requestedBrowser) {
    const match = installed.find((b) => b.id === requestedBrowser);
    if (match) {
      return match;
    }
    if (requestedBrowser === 'chrome' || requestedBrowser === 'msedge') {
      return {
        id: requestedBrowser,
        label: requestedBrowser === 'chrome' ? 'Google Chrome' : 'Microsoft Edge',
      };
    }
    const available = installed.map((b) => b.id).join(', ') || 'nenhum';
    throw new Error(`Navegador "${requestedBrowser}" não encontrado nesta máquina. Instalados: ${available}.`);
  }

  if (installed.length === 0) {
    return { id: 'chrome', label: 'Google Chrome' };
  }

  if (process.stdin.isTTY && installed.length > 1) {
    return promptBrowserSelection(installed);
  }

  return installed[0];
}

function printSummary(title, summary, outputDir) {
  console.log(`\n--- ${title} ---`);
  console.log(`Total processado : ${summary.total}`);
  console.log(`Baixados agora   : ${summary.downloaded}`);
  console.log(`Já existentes    : ${summary.skippedExisting}`);
  console.log(`Indisponíveis    : ${summary.unavailable}`);
  console.log(`Falhas           : ${summary.failed}`);
  console.log(`Pasta de destino : ${outputDir}`);
}

async function main() {
  const { command, outputDir, browser, listBrowsers, headless, help } = parseArgs(process.argv.slice(2));

  if (help) {
    printHelp();
    return;
  }

  if (listBrowsers) {
    const installed = detectInstalledBrowsers();
    if (installed.length === 0) {
      console.log('Nenhum navegador compatível encontrado nesta máquina.');
      return;
    }
    console.log('Navegadores compatíveis instalados nesta máquina:');
    installed.forEach((item, index) => {
      console.log(`  ${index + 1}. ${item.label} (${item.id}) — ${item.executablePath}`);
    });
    return;
  }

  if (!['planos-ensino', 'disciplina-online', 'ava', 'estudos-disciplinares'].includes(command)) {
    console.error(`Comando desconhecido: "${command}". Use --help para ver os comandos disponíveis.`);
    process.exitCode = 1;
    return;
  }

  const chosenBrowser = await resolveSelectedBrowser(browser);
  const dirs = resolveCommandOutputDirs(command, outputDir);
  const userDataDir = path.resolve(process.cwd(), '.auth-profile', chosenBrowser.id);

  const needsRenderer = command !== 'ava';
  const renderer = needsRenderer ? createHtmlPdfRenderer({ browser: chosenBrowser.id }) : null;
  let session;

  try {
    if (command === 'planos-ensino') {
      console.log('Iniciando coleta de Planos de Ensino da UNIP...');
      console.log(`Pasta de destino: ${dirs.planosDir}`);

      session = await openUnipSession({
        userDataDir,
        headless,
        browser: chosenBrowser.id,
        logger: console,
      });

      const summary = await runPlanosEnsino({
        page: session.page,
        context: session.context,
        outputDir: dirs.planosDir,
        renderHtmlToPdf: renderer.renderHtmlToPdf,
        logger: console,
      });
      printSummary('Resumo da Execução (Planos de Ensino)', summary, dirs.planosDir);
      return;
    }

    if (command === 'disciplina-online') {
      console.log('Iniciando coleta do Disciplina On-line da UNIP...');
      console.log(`Pasta de destino: ${dirs.onlineDir}`);

      session = await openUnipSession({
        userDataDir,
        ssoUrl: UNIP_DISCIPLINA_ONLINE_SSO_URL,
        isPageReady: isDisciplinaOnlineReady,
        shortcutUrl: UNIP_ONLINE_LISTA_URL,
        portalLabel: 'Disciplina On-line',
        headless,
        browser: chosenBrowser.id,
        logger: console,
      });

      const summary = await runDisciplinaOnline({
        page: session.page,
        context: session.context,
        outputDir: dirs.onlineDir,
        renderHtmlToPdf: renderer.renderHtmlToPdf,
        logger: console,
      });
      printSummary('Resumo da Execução (Disciplina On-line)', summary, dirs.onlineDir);
      return;
    }

    if (command === 'ava') {
      console.log('Iniciando coleta do AVA / Blackboard da UNIP...');
      console.log(`Pasta de destino: ${dirs.avaDir}`);

      session = await openUnipSession({
        userDataDir,
        ssoUrl: UNIP_AVA_SSO_URL,
        postSsoUrl: UNIP_AVA_COURSES_URL,
        isPageReady: isAvaCoursesReady,
        shortcutUrl: UNIP_AVA_COURSES_URL,
        portalLabel: 'AVA / Blackboard',
        headless,
        browser: chosenBrowser.id,
        logger: console,
      });

      const summary = await runAva({
        page: session.page,
        context: session.context,
        outputDir: dirs.avaDir,
        logger: console,
      });
      printSummary('Resumo da Execução (AVA / Blackboard)', summary, dirs.avaDir);
      return;
    }

    if (command === 'estudos-disciplinares') {
      console.log('Iniciando coleta completa (Disciplina On-line + AVA / Blackboard)...');
      console.log(`Destino Disciplina On-line: ${dirs.onlineDir}`);
      console.log(`Destino AVA / Blackboard  : ${dirs.avaDir}`);

      session = await openUnipSession({
        userDataDir,
        ssoUrl: UNIP_DISCIPLINA_ONLINE_SSO_URL,
        isPageReady: isDisciplinaOnlineReady,
        shortcutUrl: UNIP_ONLINE_LISTA_URL,
        portalLabel: 'Disciplina On-line',
        headless,
        browser: chosenBrowser.id,
        logger: console,
      });

      const onlineSummary = await runDisciplinaOnline({
        page: session.page,
        context: session.context,
        outputDir: dirs.onlineDir,
        renderHtmlToPdf: renderer.renderHtmlToPdf,
        logger: console,
      });
      printSummary('Resumo (Disciplina On-line)', onlineSummary, dirs.onlineDir);

      console.log('\nTransicionando sessão para o AVA / Blackboard...');
      const avaPage = await ensurePortalPage(session.context, {
        targetUrl: UNIP_AVA_SSO_URL,
        ssoUrl: UNIP_AVA_SSO_URL,
        postSsoUrl: UNIP_AVA_COURSES_URL,
        isPageReady: isAvaCoursesReady,
        shortcutUrl: UNIP_AVA_COURSES_URL,
        portalLabel: 'AVA / Blackboard',
        logger: console,
      });

      const avaSummary = await runAva({
        page: avaPage,
        context: session.context,
        outputDir: dirs.avaDir,
        logger: console,
      });
      printSummary('Resumo (AVA / Blackboard)', avaSummary, dirs.avaDir);
    }
  } finally {
    if (renderer) {
      await renderer.close().catch(() => {});
    }
    if (session) {
      await session.close().catch(() => {});
    }
  }
}

const isEntryPoint = path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url);
if (isEntryPoint) {
  main().catch((err) => {
    console.error(`Erro na execução: ${err.message}`);
    process.exitCode = 1;
  });
}
