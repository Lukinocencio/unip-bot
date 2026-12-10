import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  findBraveExecutable,
  detectInstalledBrowsers,
  resolveBrowserCandidates,
  promptBrowserSelection,
  launchHeadlessBrowser,
} from '../src/core/browser.js';

test('findBraveExecutable detecta brave.exe quando presente nos diretórios padrão do Windows', () => {
  const expected = path.join('C:\\Program Files', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe');
  const found = findBraveExecutable({
    env: { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' },
    existsFn: (p) => p === expected,
  });
  assert.equal(found, expected);

  const notFound = findBraveExecutable({
    env: { ProgramFiles: 'C:\\Program Files' },
    existsFn: () => false,
  });
  assert.equal(notFound, null);
});

test('resolveBrowserCandidates prioriza Brave quando instalado e respeita preferência explícita', () => {
  const bravePath = path.join('C:\\Program Files', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe');
  const env = { ProgramFiles: 'C:\\Program Files' };
  const existsFn = (p) => p === bravePath;

  const autoList = resolveBrowserCandidates({ env, existsFn });
  assert.deepEqual(autoList, [
    { label: 'Brave', launchOptions: { executablePath: bravePath } },
    { label: 'Google Chrome', launchOptions: { channel: 'chrome' } },
    { label: 'Microsoft Edge', launchOptions: { channel: 'msedge' } },
  ]);

  const noBraveList = resolveBrowserCandidates({ env, existsFn: () => false });
  assert.deepEqual(noBraveList, [
    { label: 'Google Chrome', launchOptions: { channel: 'chrome' } },
    { label: 'Microsoft Edge', launchOptions: { channel: 'msedge' } },
  ]);

  const preferChrome = resolveBrowserCandidates({ preferredBrowser: 'chrome', env, existsFn });
  assert.equal(preferChrome[0].label, 'Google Chrome');

  const preferEdge = resolveBrowserCandidates({ preferredBrowser: 'edge', env, existsFn });
  assert.equal(preferEdge[0].label, 'Microsoft Edge');
});

test('detectInstalledBrowsers lista todos os navegadores Chromium encontrados e resolveBrowserCandidates aceita vivaldi', () => {
  const bravePath = path.join('C:\\Program Files', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe');
  const vivaldiPath = path.join('C:\\Users\\u\\AppData\\Local', 'Vivaldi', 'Application', 'vivaldi.exe');
  const env = {
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
  };
  const existsFn = (p) => p === bravePath || p === vivaldiPath;

  const installed = detectInstalledBrowsers({ env, existsFn });
  assert.deepEqual(
    installed.map((b) => ({ id: b.id, label: b.label, executablePath: b.executablePath })),
    [
      { id: 'brave', label: 'Brave', executablePath: bravePath },
      { id: 'vivaldi', label: 'Vivaldi', executablePath: vivaldiPath },
    ],
  );

  const preferVivaldi = resolveBrowserCandidates({ preferredBrowser: 'vivaldi', env, existsFn });
  assert.equal(preferVivaldi[0].label, 'Vivaldi');
  assert.deepEqual(preferVivaldi[0].launchOptions, { executablePath: vivaldiPath });
});

test('promptBrowserSelection retorna único navegador direto, aceita Enter, número, nome e repete em inválido', async () => {
  const list = [
    { id: 'brave', label: 'Brave' },
    { id: 'chrome', label: 'Google Chrome' },
    { id: 'vivaldi', label: 'Vivaldi' },
  ];

  let calledSingle = false;
  const single = await promptBrowserSelection([list[0]], {
    askFn: async () => {
      calledSingle = true;
      return '1';
    },
  });
  assert.equal(calledSingle, false);
  assert.equal(single.id, 'brave');

  const logs = [];
  const fakeLogger = { log: (m) => logs.push(String(m)) };

  const defaultChoice = await promptBrowserSelection(list, {
    askFn: async () => '',
    logger: fakeLogger,
  });
  assert.equal(defaultChoice.id, 'brave');

  const numericChoice = await promptBrowserSelection(list, {
    askFn: async () => '2',
    logger: fakeLogger,
  });
  assert.equal(numericChoice.id, 'chrome');

  const nameChoice = await promptBrowserSelection(list, {
    askFn: async () => 'vivaldi',
    logger: fakeLogger,
  });
  assert.equal(nameChoice.id, 'vivaldi');

  const answers = ['99', '3'];
  const retryChoice = await promptBrowserSelection(list, {
    askFn: async () => answers.shift(),
    logger: fakeLogger,
  });
  assert.equal(retryChoice.id, 'vivaldi');
  assert.ok(logs.some((m) => m.includes('Opção inválida')));
});

test('launchHeadlessBrowser inicializa Brave local em modo headless sem erro', async () => {
  const { browser, browserLabel } = await launchHeadlessBrowser();
  try {
    assert.equal(browserLabel, 'Brave');
    const context = await browser.newContext();
    const page = await context.newPage();
    assert.equal(await page.evaluate(() => 1 + 1), 2);
    await context.close();
  } finally {
    await browser.close();
  }
});
