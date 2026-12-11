import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import {
  UNIP_DISCIPLINA_ONLINE_SSO_URL,
  UNIP_ONLINE_LISTA_URL,
  UNIP_AVA_SSO_URL,
  UNIP_AVA_COURSES_URL,
  ensurePortalPage,
  openUnipSession,
  startCopyLinkPrompt,
} from '../src/core/session.js';

function createSsoPortalServer() {
  const server = http.createServer((req, res) => {
    if (req.url === '/login') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <input type="password" name="senha">
        <script>setTimeout(function () { window.location.href = '/central'; }, 150);</script>
      </body></html>`);
      return;
    }

    if (req.url === '/central') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <a href="/aluno/central/sistemas/acesso/138">Disciplina On-line</a>
        <a href="/aluno/central/sistemas/acesso/145">UNIP DIGITAL</a>
      </body></html>`);
      return;
    }

    if (req.url === '/sso-online') {
      res.writeHead(302, { Location: '/online-lista' });
      res.end();
      return;
    }

    if (req.url === '/online-lista') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <div id="portal-online"><a href="/disciplina/detalhes/6300">53A1 - ALGEBRA LINEAR</a></div>
      </body></html>`);
      return;
    }

    if (req.url === '/sso-ava') {
      res.writeHead(302, { Location: '/ava-tab49' });
      res.end();
      return;
    }

    if (req.url === '/ava-tab49') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><div id="tab49">UNIP_RESPONSIVA</div></body></html>');
      return;
    }

    if (req.url === '/ava-tab25') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <div id="ava-cursos"><a href="/course?type=Course&id=1">53A1: ÁLGEBRA LINEAR</a></div>
      </body></html>`);
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return server;
}

test('constantes SSO da Fase 2 estão definidas e startCopyLinkPrompt usa shortcutUrl customizada', async () => {
  assert.equal(UNIP_DISCIPLINA_ONLINE_SSO_URL, 'https://unip.br/aluno/central/sistemas/acesso/138');
  assert.equal(UNIP_ONLINE_LISTA_URL, 'https://online.unip.br/disciplina/lista');
  assert.equal(UNIP_AVA_SSO_URL, 'https://unip.br/aluno/central/sistemas/acesso/145');
  assert.equal(
    UNIP_AVA_COURSES_URL,
    'https://ava.ead.unip.br/webapps/portal/execute/tabs/tabAction?tab_tab_group_id=_25_1',
  );

  const input = new PassThrough();
  const output = new PassThrough();
  const copied = [];
  const promptHandle = startCopyLinkPrompt({
    input,
    output,
    isTTY: true,
    shortcutUrl: UNIP_AVA_COURSES_URL,
    portalLabel: 'AVA',
    copyFn: (text) => copied.push(text),
    logger: { log: () => {}, warn: () => {} },
  });

  input.write('c\n');
  await new Promise((resolve) => setTimeout(resolve, 50));
  promptHandle.stop();

  assert.deepEqual(copied, [UNIP_AVA_COURSES_URL]);
});

test('openUnipSession e ensurePortalPage realizam transição SSO automática entre portais', async () => {
  const server = createSsoPortalServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-session-sso-'));
  const logs = [];
  const fakeLogger = {
    log: (m) => logs.push(String(m)),
    warn: (m) => logs.push(String(m)),
    error: (m) => logs.push(String(m)),
  };

  const session = await openUnipSession({
    userDataDir: tmpProfile,
    targetUrl: `${baseUrl}/login`,
    ssoUrl: `${baseUrl}/sso-online`,
    shortcutUrl: `${baseUrl}/online-lista`,
    portalLabel: 'Disciplina On-line',
    headless: true,
    timeoutMs: 12000,
    logger: fakeLogger,
    isPageReady: async (page) =>
      page.evaluate(() => Boolean(document.querySelector('#portal-online'))).catch(() => false),
  });

  try {
    assert.equal(session.page.url(), `${baseUrl}/online-lista`);

    const avaPage = await ensurePortalPage(session.context, {
      targetUrl: `${baseUrl}/sso-ava`,
      postSsoUrl: `${baseUrl}/ava-tab25`,
      shortcutUrl: `${baseUrl}/ava-tab25`,
      portalLabel: 'AVA',
      timeoutMs: 12000,
      logger: fakeLogger,
      isPageReady: async (page) =>
        page.evaluate(() => Boolean(document.querySelector('#ava-cursos'))).catch(() => false),
    });

    assert.equal(avaPage.url(), `${baseUrl}/ava-tab25`);
  } finally {
    await session.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
