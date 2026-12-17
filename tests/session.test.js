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
  UNIP_ESTAGIO_SSO_URL,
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
  assert.equal(UNIP_ESTAGIO_SSO_URL, 'https://unip.br/aluno/central/sistemas/acesso/294');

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

test('ensurePortalPage não dispara postSsoUrl prematuramente quando outra origem intermediária está aberta', async () => {
  const avaServer = http.createServer((req, res) => {
    if (req.url === '/ava-tab25') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><div id="ava-cursos">ok</div></body></html>');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const authIntermediaryServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><body><div>Etapa 2FA sem input password</div></body></html>');
  });

  await new Promise((resolve) => avaServer.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => authIntermediaryServer.listen(0, '127.0.0.1', resolve));

  const { port: avaPort } = avaServer.address();
  const { port: authPort } = authIntermediaryServer.address();
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-session-origin-'));

  const session = await openUnipSession({
    userDataDir: tmpProfile,
    targetUrl: `http://127.0.0.1:${avaPort}/ava-tab25`,
    headless: true,
    timeoutMs: 5000,
    logger: { log: () => {}, warn: () => {}, error: () => {} },
    isPageReady: async (p) => p.evaluate(() => Boolean(document.querySelector('#ava-cursos'))).catch(() => false),
  });

  try {
    // Abre uma página em outra origem (localhost vs 127.0.0.1) simulando etapa intermediária de auth
    const authPage = await session.context.newPage();
    await authPage.goto(`http://localhost:${authPort}/auth-step`, { waitUntil: 'domcontentloaded' });
    // Fecha a aba já pronta para testar ensurePortalPage apenas com a aba de outra origem
    await session.page.close();

    await assert.rejects(
      ensurePortalPage(session.context, {
        targetUrl: `http://localhost:${authPort}/auth-step`,
        postSsoUrl: `http://127.0.0.1:${avaPort}/ava-tab25`,
        portalLabel: 'AVA',
        timeoutMs: 800,
        logger: { log: () => {}, warn: () => {}, error: () => {} },
        isPageReady: async (p) => p.evaluate(() => Boolean(document.querySelector('#ava-cursos'))).catch(() => false),
      }),
      /Tempo esgotado/i,
    );
  } finally {
    await session.close();
    await new Promise((resolve) => avaServer.close(resolve));
    await new Promise((resolve) => authIntermediaryServer.close(resolve));
  }
});

test('ensurePortalPage navega automaticamente via link da Central para acesso com iframe e re-tenta após cooldown', async () => {
  let ssoHits = 0;
  let shouldBounceFirst = true;

  const server = http.createServer((req, res) => {
    if (req.url === '/login') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <input type="password" name="senha">
        <script>setTimeout(function () { window.location.href = '/aluno/central/sistemas'; }, 100);</script>
      </body></html>`);
      return;
    }

    if (req.url === '/aluno/central/sistemas') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <a id="link-estagio" href="/aluno/central/sistemas/acesso/294">Procedimentos e Orientações de Estágio</a>
      </body></html>`);
      return;
    }

    if (req.url === '/aluno/central/sistemas/acesso/294') {
      ssoHits += 1;
      if (shouldBounceFirst) {
        shouldBounceFirst = false;
        res.writeHead(302, { Location: '/aluno/central/sistemas' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <a href="/aluno/central/sistemas/acesso/142">Secretaria</a>
        <iframe src="/kit-iframe"></iframe>
      </body></html>`);
      return;
    }

    if (req.url === '/kit-iframe') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><div id="kit-pronto">Kit do Estudante</div></body></html>');
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-session-retry-'));

  const session = await openUnipSession({
    userDataDir: tmpProfile,
    targetUrl: `${baseUrl}/login`,
    ssoUrl: `${baseUrl}/aluno/central/sistemas/acesso/294`,
    shortcutUrl: `${baseUrl}/aluno/central/sistemas/acesso/294`,
    portalLabel: 'Estágio',
    headless: true,
    timeoutMs: 12000,
    logger: { log: () => {}, warn: () => {}, error: () => {} },
    isPageReady: async (page) => {
      for (const frame of page.frames()) {
        const ok = await frame.evaluate(() => Boolean(document.querySelector('#kit-pronto'))).catch(() => false);
        if (ok) return true;
      }
      return false;
    },
  });

  try {
    assert.equal(session.page.url(), `${baseUrl}/aluno/central/sistemas/acesso/294`);
    assert.equal(session.context.pages().length, 1);
    assert.equal(ssoHits, 2);
  } finally {
    await session.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
