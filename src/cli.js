import path from 'node:path';
import {
  BROWSER_CATALOG,
  detectInstalledBrowsers,
  promptBrowserSelection,
} from './core/browser.js';
import { openUnipSession, resolveDesktopOutputDir } from './core/session.js';
import { createHtmlPdfRenderer } from './modules/planos-ensino/pdf-capturer.js';
import { runPlanosEnsino } from './modules/planos-ensino/runner.js';

const SUPPORTED_BROWSER_IDS = new Set([
  ...BROWSER_CATALOG.map((b) => b.id),
  'edge',
]);

function printHelp() {
  console.log(`Uso: node src/cli.js [comando] [opções]

Comandos:
  planos-ensino                Baixa todos os Planos de Ensino disponíveis (padrão)
  estudos-disciplinares        Reservado para módulo futuro da Fase 2

Opções:
  --out <caminho>              Define pasta de saída personalizada
  --browser <navegador>        Escolhe o navegador (brave, chrome, edge, vivaldi, opera, opera-gx, chromium)
  --list-browsers              Lista os navegadores compatíveis instalados nesta máquina
  --headless                   Executa o navegador em modo invisível
  --help, -h                   Exibe esta ajuda`);
}

function parseArgs(argv) {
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

  if (command === 'estudos-disciplinares') {
    console.log('O módulo de Estudos Disciplinares está reservado para a Fase 2 e ainda não foi implementado.');
    return;
  }

  if (command !== 'planos-ensino') {
    console.error(`Comando desconhecido: "${command}". Use --help para ver os comandos disponíveis.`);
    process.exitCode = 1;
    return;
  }

  const chosenBrowser = await resolveSelectedBrowser(browser);
  const finalOutputDir = outputDir || resolveDesktopOutputDir();
  const userDataDir = path.resolve(process.cwd(), '.auth-profile', chosenBrowser.id);

  console.log('Iniciando coleta de Planos de Ensino da UNIP...');
  console.log(`Pasta de destino: ${finalOutputDir}`);

  const renderer = createHtmlPdfRenderer({ browser: chosenBrowser.id });
  let session;

  try {
    session = await openUnipSession({
      userDataDir,
      headless,
      browser: chosenBrowser.id,
      logger: console,
    });

    const summary = await runPlanosEnsino({
      page: session.page,
      context: session.context,
      outputDir: finalOutputDir,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
      logger: console,
    });

    console.log('\n--- Resumo da Execução ---');
    console.log(`Total processado : ${summary.total}`);
    console.log(`Baixados agora   : ${summary.downloaded}`);
    console.log(`Já existentes    : ${summary.skippedExisting}`);
    console.log(`Indisponíveis    : ${summary.unavailable}`);
    console.log(`Falhas           : ${summary.failed}`);
    console.log(`Pasta de destino : ${finalOutputDir}`);
  } finally {
    await renderer.close().catch(() => {});
    if (session) {
      await session.close().catch(() => {});
    }
  }
}

main().catch((err) => {
  console.error(`Erro na execução: ${err.message}`);
  process.exitCode = 1;
});
