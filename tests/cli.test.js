import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  COMMAND_CATALOG,
  formatCommandLinks,
  parseArgs,
  promptCommandSelection,
  resolveCommandOutputDirs,
} from '../src/cli.js';

test('parseArgs interpreta os 4 comandos, commandExplicit e flags da CLI corretamente', () => {
  assert.deepEqual(parseArgs([]), {
    command: 'planos-ensino',
    commandExplicit: false,
    outputDir: '',
    browser: '',
    listBrowsers: false,
    headless: false,
    help: false,
  });

  assert.deepEqual(parseArgs(['disciplina-online', '--browser', 'edge', '--headless']), {
    command: 'disciplina-online',
    commandExplicit: true,
    outputDir: '',
    browser: 'msedge',
    listBrowsers: false,
    headless: true,
    help: false,
  });

  assert.deepEqual(parseArgs(['ava', '--out', 'C:\\Temp\\UNIP']), {
    command: 'ava',
    commandExplicit: true,
    outputDir: path.resolve('C:\\Temp\\UNIP'),
    browser: '',
    listBrowsers: false,
    headless: false,
    help: false,
  });

  assert.deepEqual(parseArgs(['estudos-disciplinares', '--browser', 'brave']), {
    command: 'estudos-disciplinares',
    commandExplicit: true,
    outputDir: '',
    browser: 'brave',
    listBrowsers: false,
    headless: false,
    help: false,
  });

  assert.deepEqual(parseArgs(['documentos-secretaria', '--browser', 'brave']), {
    command: 'documentos-secretaria',
    commandExplicit: true,
    outputDir: '',
    browser: 'brave',
    listBrowsers: false,
    headless: false,
    help: false,
  });

  assert.deepEqual(parseArgs(['documentos-estagio', '--browser', 'brave']), {
    command: 'documentos-estagio',
    commandExplicit: true,
    outputDir: '',
    browser: 'brave',
    listBrowsers: false,
    headless: false,
    help: false,
  });
});

test('promptCommandSelection exibe menu em pt-BR, aceita Enter, número, atalho e repete em inválido', async () => {
  assert.equal(COMMAND_CATALOG.length, 6);

  const logs = [];
  const logger = { log: (m) => logs.push(String(m)) };

  assert.equal(await promptCommandSelection({ askFn: async () => '', logger }), 'planos-ensino');
  assert.equal(await promptCommandSelection({ askFn: async () => '2', logger }), 'disciplina-online');
  assert.equal(await promptCommandSelection({ askFn: async () => '3', logger }), 'ava');
  assert.equal(await promptCommandSelection({ askFn: async () => '4', logger }), 'estudos-disciplinares');
  assert.equal(await promptCommandSelection({ askFn: async () => '5', logger }), 'documentos-secretaria');
  assert.equal(await promptCommandSelection({ askFn: async () => '6', logger }), 'documentos-estagio');
  assert.equal(await promptCommandSelection({ askFn: async () => 'ava', logger }), 'ava');
  assert.equal(await promptCommandSelection({ askFn: async () => 'online', logger }), 'disciplina-online');
  assert.equal(await promptCommandSelection({ askFn: async () => 'todos', logger }), 'estudos-disciplinares');
  assert.equal(await promptCommandSelection({ askFn: async () => 'secretaria', logger }), 'documentos-secretaria');
  assert.equal(await promptCommandSelection({ askFn: async () => 'estagio', logger }), 'documentos-estagio');

  const answers = ['9', 'xyz', '2'];
  const picked = await promptCommandSelection({
    askFn: async () => answers.shift(),
    logger,
  });
  assert.equal(picked, 'disciplina-online');
  assert.ok(logs.some((m) => m.includes('Opção inválida. Digite um número de 1 a 6.')));
});

test('formatCommandLinks retorna os links corretos para cada comando escolhido', () => {
  const planos = formatCommandLinks('planos-ensino').join('\n');
  assert.match(planos, /sistemas\/acesso\/142/);
  assert.match(planos, /ConteudoProgramatico\/ConteudoProgramatico/);

  const online = formatCommandLinks('disciplina-online').join('\n');
  assert.match(online, /sistemas\/acesso\/138/);
  assert.match(online, /online\.unip\.br\/disciplina\/lista/);

  const ava = formatCommandLinks('ava').join('\n');
  assert.match(ava, /sistemas\/acesso\/145/);
  assert.match(ava, /tab_tab_group_id=_25_1/);

  const ambos = formatCommandLinks('estudos-disciplinares').join('\n');
  assert.match(ambos, /sistemas\/acesso\/138/);
  assert.match(ambos, /sistemas\/acesso\/145/);

  const sec = formatCommandLinks('documentos-secretaria').join('\n');
  assert.match(sec, /sistemas\/acesso\/142/);
  assert.match(sec, /ReimpressaoContrato/);

  const estagio = formatCommandLinks('documentos-estagio').join('\n');
  assert.match(estagio, /sistemas\/acesso\/294/);
});

test('resolveCommandOutputDirs resolve pastas padrão na Área de Trabalho e --out personalizado', () => {
  const fakeDesktop = ({ folderName }) => path.join('C:\\Desktop', folderName);

  assert.deepEqual(resolveCommandOutputDirs('planos-ensino', '', fakeDesktop), {
    planosDir: path.join('C:\\Desktop', 'Planos de Ensino UNIP'),
  });

  assert.deepEqual(resolveCommandOutputDirs('disciplina-online', '', fakeDesktop), {
    onlineDir: path.join('C:\\Desktop', 'Disciplinas On-line UNIP'),
  });

  assert.deepEqual(resolveCommandOutputDirs('ava', '', fakeDesktop), {
    avaDir: path.join('C:\\Desktop', 'AVA UNIP'),
  });

  assert.deepEqual(resolveCommandOutputDirs('estudos-disciplinares', '', fakeDesktop), {
    onlineDir: path.join('C:\\Desktop', 'Disciplinas On-line UNIP'),
    avaDir: path.join('C:\\Desktop', 'AVA UNIP'),
  });

  assert.deepEqual(resolveCommandOutputDirs('documentos-secretaria', '', fakeDesktop), {
    secretariaDir: path.join('C:\\Desktop', 'Documentos Secretaria UNIP'),
  });

  assert.deepEqual(resolveCommandOutputDirs('documentos-estagio', '', fakeDesktop), {
    estagioDir: path.join('C:\\Desktop', 'Documentos de Estágio UNIP'),
  });

  assert.deepEqual(resolveCommandOutputDirs('documentos-estagio', 'C:\\Temp\\UNIP', fakeDesktop), {
    estagioDir: 'C:\\Temp\\UNIP',
  });

  assert.deepEqual(resolveCommandOutputDirs('ava', 'C:\\Temp\\UNIP', fakeDesktop), {
    avaDir: 'C:\\Temp\\UNIP',
  });

  assert.deepEqual(resolveCommandOutputDirs('estudos-disciplinares', 'C:\\Temp\\UNIP', fakeDesktop), {
    onlineDir: path.join('C:\\Temp\\UNIP', 'Disciplinas On-line UNIP'),
    avaDir: path.join('C:\\Temp\\UNIP', 'AVA UNIP'),
  });
});

test('CLI exibe ajuda completa em pt-BR com todos os comandos e rejeita comando inválido', () => {
  const helpOut = execFileSync(process.execPath, ['src/cli.js', '--help'], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });

  assert.match(helpOut, /planos-ensino/);
  assert.match(helpOut, /disciplina-online/);
  assert.match(helpOut, /\bava\b/);
  assert.match(helpOut, /estudos-disciplinares/);
  assert.match(helpOut, /documentos-secretaria/);
  assert.match(helpOut, /documentos-estagio/);
  assert.doesNotMatch(helpOut, /skipped_existing|no_exercises/);

  let exitStatus = 0;
  let stderrText = '';
  try {
    execFileSync(process.execPath, ['src/cli.js', 'comando-inexistente'], {
      cwd: process.cwd(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    exitStatus = err.status;
    stderrText = String(err.stderr || '');
  }

  assert.equal(exitStatus, 1);
  assert.match(stderrText, /Comando desconhecido/i);
});
