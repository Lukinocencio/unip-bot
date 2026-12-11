import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { parseArgs, resolveCommandOutputDirs } from '../src/cli.js';

test('parseArgs interpreta os 4 comandos e flags da CLI corretamente', () => {
  assert.deepEqual(parseArgs([]), {
    command: 'planos-ensino',
    outputDir: '',
    browser: '',
    listBrowsers: false,
    headless: false,
    help: false,
  });

  assert.deepEqual(parseArgs(['disciplina-online', '--browser', 'edge', '--headless']), {
    command: 'disciplina-online',
    outputDir: '',
    browser: 'msedge',
    listBrowsers: false,
    headless: true,
    help: false,
  });

  assert.deepEqual(parseArgs(['ava', '--out', 'C:\\Temp\\UNIP']), {
    command: 'ava',
    outputDir: path.resolve('C:\\Temp\\UNIP'),
    browser: '',
    listBrowsers: false,
    headless: false,
    help: false,
  });

  assert.deepEqual(parseArgs(['estudos-disciplinares', '--browser', 'brave']), {
    command: 'estudos-disciplinares',
    outputDir: '',
    browser: 'brave',
    listBrowsers: false,
    headless: false,
    help: false,
  });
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
