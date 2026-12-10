import path from 'node:path';
import { openUnipSession, resolveDesktopOutputDir } from './core/session.js';
import { createHtmlPdfRenderer } from './modules/planos-ensino/pdf-capturer.js';
import { runPlanosEnsino } from './modules/planos-ensino/runner.js';

function printHelp() {
  console.log(`Uso: node src/cli.js [comando] [opções]

Comandos:
  planos-ensino          Baixa todos os Planos de Ensino disponíveis (padrão)
  estudos-disciplinares  Reservado para módulo futuro da Fase 2

Opções:
  --out <caminho>              Define pasta de saída personalizada
  --browser <brave|chrome|edge> Escolhe o navegador (padrão: Brave, Chrome ou Edge)
  --headless                   Executa o navegador em modo invisível
  --help, -h                   Exibe esta ajuda`);
}

function parseArgs(argv) {
  let command = 'planos-ensino';
  let outputDir = '';
  let browser = '';
  let headless = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--headless') {
      headless = true;
    } else if (arg === '--out') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Informe um caminho válido após a opção --out.');
      }
      outputDir = path.resolve(next);
      i += 1;
    } else if (arg === '--browser') {
      const next = argv[i + 1];
      if (!next || !['brave', 'chrome', 'edge', 'msedge'].includes(next.toLowerCase())) {
        throw new Error('Informe um navegador válido após --browser: brave, chrome ou edge.');
      }
      browser = next.toLowerCase();
      i += 1;
    } else if (!arg.startsWith('-')) {
      command = arg;
    } else {
      throw new Error(`Opção desconhecida: ${arg}`);
    }
  }

  return { command, outputDir, browser, headless, help };
}

async function main() {
  const { command, outputDir, browser, headless, help } = parseArgs(process.argv.slice(2));

  if (help) {
    printHelp();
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

  const finalOutputDir = outputDir || resolveDesktopOutputDir();
  const userDataDir = path.resolve(process.cwd(), '.auth-profile');

  console.log('Iniciando coleta de Planos de Ensino da UNIP...');
  console.log(`Pasta de destino: ${finalOutputDir}`);

  const renderer = createHtmlPdfRenderer({ browser });
  let session;

  try {
    session = await openUnipSession({
      userDataDir,
      headless,
      browser,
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
