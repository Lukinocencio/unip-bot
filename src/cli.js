import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import {
  BROWSER_CATALOG,
  detectInstalledBrowsers,
  promptBrowserSelection,
} from './core/browser.js';
import {
  UNIP_CONTEUDO_URL,
  UNIP_DISCIPLINA_ONLINE_SSO_URL,
  UNIP_ONLINE_LISTA_URL,
  UNIP_AVA_SSO_URL,
  UNIP_AVA_COURSES_URL,
  UNIP_SECRETARIA_SSO_URL,
  UNIP_SECRETARIA_HOME_URL,
  UNIP_SECRETARIA_CONTRATOS_URL,
  UNIP_ESTAGIO_SSO_URL,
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
import { isSecretariaReady } from './modules/documentos-secretaria/reader.js';
import { runDocumentosSecretaria } from './modules/documentos-secretaria/runner.js';
import { isEstagioReady } from './modules/documentos-estagio/reader.js';
import { runDocumentosEstagio } from './modules/documentos-estagio/runner.js';

const SUPPORTED_BROWSER_IDS = new Set([
  ...BROWSER_CATALOG.map((b) => b.id),
  'edge',
]);

export const COMMAND_CATALOG = [
  {
    id: 'planos-ensino',
    label: 'Planos de Ensino',
    aliases: ['planos', 'plano'],
  },
  {
    id: 'disciplina-online',
    label: 'Disciplina On-line (On-line + Presenciais Auto-Avaliação)',
    aliases: ['online', 'disciplina', 'disciplinas'],
  },
  {
    id: 'ava',
    label: 'AVA / Blackboard (Livros-Texto e Slides)',
    aliases: ['blackboard', 'unip-digital'],
  },
  {
    id: 'estudos-disciplinares',
    label: 'Disciplina On-line + AVA (ambos na mesma sessão)',
    aliases: ['ambos', 'todos', 'ed'],
  },
  {
    id: 'documentos-secretaria',
    label: 'Documentos da Secretaria (Atestado, Histórico e Contratos)',
    aliases: ['secretaria', 'documentos', 'atestado', 'historico', 'contratos'],
  },
  {
    id: 'documentos-estagio',
    label: 'Procedimentos e Orientações de Estágio (Kit do Estudante - PDF)',
    aliases: ['estagio', 'estágio', 'procedimentos', 'orientacoes', 'kit-estudante'],
  },
];

function printHelp() {
  console.log(`Uso: node src/cli.js [comando] [opções]

Sem comando em terminal interativo, exibe menu para escolher o módulo desejado.

Comandos:
  planos-ensino                Baixa todos os Planos de Ensino disponíveis (padrão)
  disciplina-online            Baixa conteúdos, anexos e exercícios do Disciplina On-line
  ava                          Baixa Livros-Texto e Slides de Aula do AVA (Blackboard)
  estudos-disciplinares        Executa disciplina-online e ava em sequência na mesma sessão
  documentos-secretaria        Baixa Atestado de Matrícula, Histórico Escolar Simples e Contratos (2ª via)
  documentos-estagio           Baixa PDFs de Procedimentos e Orientações de Estágio (Kit do Estudante)

Opções:
  --out <caminho>              Define pasta de saída personalizada
  --browser <navegador>        Escolhe o navegador (brave, chrome, edge, vivaldi, opera, opera-gx, chromium)
  --list-browsers              Lista os navegadores compatíveis instalados nesta máquina
  --headless                   Executa o navegador em modo invisível
  --help, -h                   Exibe esta ajuda`);
}

export function parseArgs(argv) {
  let command = 'planos-ensino';
  let commandExplicit = false;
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
      commandExplicit = true;
    } else {
      throw new Error(`Opção desconhecida: ${arg}`);
    }
  }

  return { command, commandExplicit, outputDir, browser, listBrowsers, headless, help };
}

/**
 * Exibe menu interativo em pt-BR para o usuário escolher qual módulo deseja baixar.
 */
export async function promptCommandSelection({ askFn, logger = console } = {}) {
  let rl = null;
  const ask =
    askFn ||
    (async (question) => {
      if (!rl) {
        rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      }
      return rl.question(question);
    });

  logger.log('O que você deseja baixar?');
  COMMAND_CATALOG.forEach((item, index) => {
    logger.log(`  ${index + 1}. ${item.label}`);
  });

  try {
    while (true) {
      const raw = await ask('Escolha o número da opção [1]: ');
      const answer = String(raw ?? '').trim();

      if (!answer) {
        return COMMAND_CATALOG[0].id;
      }

      if (/^\d+$/.test(answer)) {
        const index = Number(answer) - 1;
        if (index >= 0 && index < COMMAND_CATALOG.length) {
          return COMMAND_CATALOG[index].id;
        }
      }

      const normalized = answer.toLowerCase();
      const byName = COMMAND_CATALOG.find(
        (item) => item.id === normalized || item.aliases.includes(normalized),
      );
      if (byName) {
        return byName.id;
      }

      logger.log(`Opção inválida. Digite um número de 1 a ${COMMAND_CATALOG.length}.`);
    }
  } finally {
    if (rl) {
      rl.close();
    }
  }
}

/**
 * Retorna linhas informativas com os links correspondentes ao comando escolhido.
 */
export function formatCommandLinks(command) {
  if (command === 'planos-ensino') {
    return [
      `Link SSO (Secretaria On-line)          : ${UNIP_SECRETARIA_SSO_URL}`,
      `Link direto (Conteúdo Programático)    : ${UNIP_CONTEUDO_URL}`,
    ];
  }
  if (command === 'disciplina-online') {
    return [
      `Link SSO (Disciplina On-line): ${UNIP_DISCIPLINA_ONLINE_SSO_URL}`,
      `Link direto da lista         : ${UNIP_ONLINE_LISTA_URL}`,
    ];
  }
  if (command === 'ava') {
    return [
      `Link SSO (AVA / UNIP Digital): ${UNIP_AVA_SSO_URL}`,
      `Link direto dos cursos       : ${UNIP_AVA_COURSES_URL}`,
    ];
  }
  if (command === 'estudos-disciplinares') {
    return [
      `Link SSO (Disciplina On-line): ${UNIP_DISCIPLINA_ONLINE_SSO_URL}`,
      `Link SSO (AVA / UNIP Digital): ${UNIP_AVA_SSO_URL}`,
    ];
  }
  if (command === 'documentos-secretaria') {
    return [
      `Link SSO (Secretaria On-line): ${UNIP_SECRETARIA_SSO_URL}`,
      `Link direto (Início)          : ${UNIP_SECRETARIA_HOME_URL}`,
      `Link direto (Contratos 2ª via): ${UNIP_SECRETARIA_CONTRATOS_URL}`,
    ];
  }
  if (command === 'documentos-estagio') {
    return [`Link SSO (Procedimentos e Orientações de Estágio): ${UNIP_ESTAGIO_SSO_URL}`];
  }
  return [];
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
  if (command === 'documentos-secretaria') {
    return { secretariaDir: customOut || resolveDesktopFn({ folderName: 'Documentos Secretaria UNIP' }) };
  }
  if (command === 'documentos-estagio') {
    return { estagioDir: customOut || resolveDesktopFn({ folderName: 'Documentos de Estágio UNIP' }) };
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
  const {
    command: initialCommand,
    commandExplicit,
    outputDir,
    browser,
    listBrowsers,
    headless,
    help,
  } = parseArgs(process.argv.slice(2));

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

  let command = initialCommand;
  if (!commandExplicit && process.stdin.isTTY) {
    command = await promptCommandSelection();
  }

  const normalizedCommand = command.toLowerCase();
  const matchedCommand = COMMAND_CATALOG.find(
    (item) => item.id === normalizedCommand || item.aliases.includes(normalizedCommand),
  );
  if (!matchedCommand) {
    console.error(`Comando desconhecido: "${command}". Use --help para ver os comandos disponíveis.`);
    process.exitCode = 1;
    return;
  }
  command = matchedCommand.id;

  for (const line of formatCommandLinks(command)) {
    console.log(line);
  }

  const chosenBrowser = await resolveSelectedBrowser(browser);
  const dirs = resolveCommandOutputDirs(command, outputDir);
  const userDataDir = path.resolve(process.cwd(), '.auth-profile', chosenBrowser.id);

  const needsRenderer = command !== 'ava' && command !== 'documentos-estagio';
  const renderer = needsRenderer ? createHtmlPdfRenderer({ browser: chosenBrowser.id }) : null;
  let session;

  try {
    if (command === 'planos-ensino') {
      console.log('Iniciando coleta de Planos de Ensino da UNIP...');
      console.log(`Pasta de destino: ${dirs.planosDir}`);

      session = await openUnipSession({
        userDataDir,
        ssoUrl: UNIP_SECRETARIA_SSO_URL,
        postSsoUrl: UNIP_CONTEUDO_URL,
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
        shortcutUrl: UNIP_DISCIPLINA_ONLINE_SSO_URL,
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
        shortcutUrl: UNIP_AVA_SSO_URL,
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
        shortcutUrl: UNIP_DISCIPLINA_ONLINE_SSO_URL,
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
        shortcutUrl: UNIP_AVA_SSO_URL,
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
      return;
    }

    if (command === 'documentos-secretaria') {
      console.log('Iniciando coleta de Documentos da Secretaria On-line da UNIP...');
      console.log(`Pasta de destino: ${dirs.secretariaDir}`);

      session = await openUnipSession({
        userDataDir,
        ssoUrl: UNIP_SECRETARIA_SSO_URL,
        isPageReady: isSecretariaReady,
        shortcutUrl: UNIP_SECRETARIA_SSO_URL,
        portalLabel: 'Secretaria On-line',
        headless,
        browser: chosenBrowser.id,
        logger: console,
      });

      const summary = await runDocumentosSecretaria({
        page: session.page,
        context: session.context,
        outputDir: dirs.secretariaDir,
        renderHtmlToPdf: renderer.renderHtmlToPdf,
        logger: console,
      });
      printSummary('Resumo da Execução (Documentos da Secretaria)', summary, dirs.secretariaDir);
      return;
    }

    if (command === 'documentos-estagio') {
      console.log('Iniciando coleta de Procedimentos e Orientações de Estágio da UNIP...');
      console.log(`Pasta de destino: ${dirs.estagioDir}`);

      session = await openUnipSession({
        userDataDir,
        ssoUrl: UNIP_ESTAGIO_SSO_URL,
        isPageReady: isEstagioReady,
        shortcutUrl: UNIP_ESTAGIO_SSO_URL,
        portalLabel: 'Procedimentos e Orientações de Estágio',
        headless,
        browser: chosenBrowser.id,
        logger: console,
      });

      const summary = await runDocumentosEstagio({
        page: session.page,
        context: session.context,
        outputDir: dirs.estagioDir,
        logger: console,
      });
      printSummary('Resumo da Execução (Documentos de Estágio)', summary, dirs.estagioDir);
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
