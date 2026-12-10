import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  findBraveExecutable,
  resolveBrowserCandidates,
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
