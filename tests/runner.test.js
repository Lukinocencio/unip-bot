import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { chromium } from 'playwright-core';
import { isExistingValidPdf } from '../src/naming.js';
import { createHtmlPdfRenderer, installPrintBlocker } from '../src/modules/planos-ensino/pdf-capturer.js';
import {
  UNIP_LOGIN_URL,
  UNIP_CONTEUDO_URL,
  resolveDesktopOutputDir,
  openUnipSession,
  startCopyLinkPrompt,
} from '../src/core/session.js';
import { runPlanosEnsino } from '../src/modules/planos-ensino/runner.js';

async function launchBrowser() {
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      // Tenta próximo canal
    }
  }
  throw new Error('Nenhum navegador compatível (Chrome ou Edge) encontrado.');
}

function createRunnerServer() {
  const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  let pdfAttempts = 0;

  const loginHtml = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Login UNIP</title></head>
<body>
  <p>Faça login na Secretaria Online</p>
  <script>
    setTimeout(function () {
      window.location.href = '/conteudo-ajax';
    }, 150);
  </script>
</body>
</html>`;

  const conteudoAjaxHtml = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Conteúdo AJAX</title></head>
<body>
  <div id="grid_processing" class="dataTables_processing">Carregando...</div>
  <table>
    <thead>
      <tr><th></th><th>Série</th><th>Código</th><th>Disciplina</th><th>Validade</th></tr>
    </thead>
    <tbody id="ajax-body"></tbody>
  </table>
  <script>
    setTimeout(function () {
      document.getElementById('ajax-body').innerHTML =
        '<tr><td><a href="#">Print</a></td><td>01</td><td>75B4</td><td>FISICA PARA COMPUTACAO</td><td>2019/1 - 9999/9</td></tr>';
      document.getElementById('grid_processing').style.display = 'none';
    }, 280);
  </script>
</body>
</html>`;

  const conteudoHtml = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Conteúdo Programático</title></head>
<body>
  <div id="grid_wrapper" class="dataTables_wrapper">
    <table>
      <thead>
        <tr>
          <th></th>
          <th>Série</th>
          <th>Código</th>
          <th>Disciplina</th>
          <th>Validade</th>
        </tr>
      </thead>
      <tbody id="tbody-planos">
        <tr>
          <td><a href="#" onclick="window.open('/plano-retry.pdf', '_blank'); return false;">Print</a></td>
          <td>01</td>
          <td>75B4</td>
          <td>FISICA PARA COMPUTACAO</td>
          <td>2019/1 - 9999/9</td>
        </tr>
        <tr>
          <td><a href="#" onclick="showSwal(); return false;">Print</a></td>
          <td>01</td>
          <td>D277</td>
          <td>REDES DE COMPUTADORES</td>
          <td>2019/1 - 9999/9</td>
        </tr>
      </tbody>
    </table>
    <div class="dataTables_paginate">
      <a class="paginate_enabled_next" id="grid_next" onclick="nextPage(); return false;">Próximo</a>
    </div>
  </div>
  <div id="swal-host"></div>
  <script>
    function showSwal() {
      document.getElementById('swal-host').innerHTML =
        '<div class="swal2-container swal2-shown">' +
          '<div class="swal2-popup">' +
            '<div class="swal2-html-container">Plano indisponível</div>' +
            '<button class="swal2-confirm" onclick="document.getElementById(\\'swal-host\\').innerHTML = \\'\\'">OK</button>' +
          '</div>' +
        '</div>';
    }
    function nextPage() {
      var btn = document.getElementById('grid_next');
      if (btn.classList.contains('paginate_disabled_next')) return;
      document.getElementById('tbody-planos').innerHTML =
        '<tr>' +
          '<td><a href="#" onclick="window.open(\\'/plano-html\\', \\'_blank\\'); return false;">Print</a></td>' +
          '<td>02</td>' +
          '<td>J09B</td>' +
          '<td>COMPILADORES</td>' +
          '<td>2020/1 - 9999/9</td>' +
        '</tr>';
      btn.className = 'paginate_disabled_next';
    }
  </script>
</body>
</html>`;

  const printHtml = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Plano Compiladores</title></head>
<body onload="window.print()">
  <h1>Plano de Ensino: Compiladores</h1>
</body>
</html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/login') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(loginHtml);
      return;
    }

    if (req.url === '/conteudo-ajax') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(conteudoAjaxHtml);
      return;
    }

    if (req.url === '/plano-retry.pdf') {
      pdfAttempts += 1;
      if (pdfAttempts === 1) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Erro transitório');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Length': samplePdf.length,
      });
      res.end(samplePdf);
      return;
    }

    if (req.url === '/plano-html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(printHtml);
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(conteudoHtml);
  });

  return { server, getPdfAttempts: () => pdfAttempts };
}

test('resolveDesktopOutputDir resolve Área de Trabalho do Windows e aplica fallback', () => {
  assert.equal(UNIP_LOGIN_URL, 'https://unip.br/aluno/central/');
  assert.equal(
    UNIP_CONTEUDO_URL,
    'https://sec2.unip.br/NovaSecretaria/ConteudoProgramatico/ConteudoProgramatico',
  );

  const resolved = resolveDesktopOutputDir({
    execSyncFn: () => 'C:\\Users\\lukii\\OneDrive\\Área de Trabalho\r\n',
  });
  assert.equal(resolved, path.join('C:\\Users\\lukii\\OneDrive\\Área de Trabalho', 'Planos de Ensino UNIP'));

  const fallback = resolveDesktopOutputDir({
    execSyncFn: () => {
      throw new Error('PowerShell indisponível');
    },
    env: { USERPROFILE: 'C:\\Users\\aluno' },
  });
  assert.equal(fallback, path.join('C:\\Users\\aluno', 'Desktop', 'Planos de Ensino UNIP'));
});

test('openUnipSession aguarda login assistido e detecta tabela pronta', async () => {
  const { server } = createRunnerServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-profile-'));
  const logs = [];
  const fakeLogger = {
    log: (msg) => logs.push(String(msg)),
    warn: (msg) => logs.push(String(msg)),
    error: (msg) => logs.push(String(msg)),
  };

  const session = await openUnipSession({
    userDataDir: tmpProfile,
    targetUrl: `http://127.0.0.1:${port}/login`,
    headless: true,
    timeoutMs: 10000,
    logger: fakeLogger,
  });

  try {
    assert.ok(logs.some((m) => m.includes('Aguardando login manual no portal da UNIP')));
    const rowsCount = await session.page.evaluate(() => document.querySelectorAll('tbody tr').length);
    assert.equal(rowsCount, 1);
    const printType = await session.page.evaluate(() => {
      window.print();
      return typeof window.print;
    });
    assert.equal(printType, 'function');
  } finally {
    await session.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('runPlanosEnsino baixa com retry, lida com SweetAlert2 e é idempotente na 2ª execução', async () => {
  const { server, getPdfAttempts } = createRunnerServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/conteudo`;
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-output-'));

  const browser = await launchBrowser();
  const renderer = createHtmlPdfRenderer();

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await installPrintBlocker(context);
    const page = await context.newPage();
    await page.goto(baseUrl);

    const logsRun1 = [];
    const logger1 = {
      log: (m) => logsRun1.push(String(m)),
      warn: (m) => logsRun1.push(String(m)),
      error: (m) => logsRun1.push(String(m)),
    };

    const summary1 = await runPlanosEnsino({
      page,
      context,
      outputDir,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
      logger: logger1,
      delayMs: 0,
    });

    assert.deepEqual(summary1, {
      total: 3,
      downloaded: 2,
      skippedExisting: 0,
      unavailable: 1,
      failed: 0,
    });
    assert.equal(getPdfAttempts(), 2);

    const pdf1 = path.join(outputDir, '01_FISICA_PARA_COMPUTACAO_75B4', '01_FISICA_PARA_COMPUTACAO_75B4.pdf');
    const pdf2 = path.join(outputDir, '02_COMPILADORES_J09B', '02_COMPILADORES_J09B.pdf');
    assert.equal(isExistingValidPdf(pdf1), true);
    assert.equal(isExistingValidPdf(pdf2), true);

    await page.goto(baseUrl);
    const logsRun2 = [];
    const logger2 = {
      log: (m) => logsRun2.push(String(m)),
      warn: (m) => logsRun2.push(String(m)),
      error: (m) => logsRun2.push(String(m)),
    };

    const summary2 = await runPlanosEnsino({
      page,
      context,
      outputDir,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
      logger: logger2,
      delayMs: 0,
    });

    assert.deepEqual(summary2, {
      total: 3,
      downloaded: 0,
      skippedExisting: 2,
      unavailable: 1,
      failed: 0,
    });

    const allLogs = [...logsRun1, ...logsRun2].join('\n');
    assert.match(allLogs, /\[BAIXADO\]/);
    assert.match(allLogs, /\[JÁ EXISTE\]/);
    assert.match(allLogs, /\[INDISPONÍVEL\]/);
  } finally {
    await renderer.close();
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('startCopyLinkPrompt copia UNIP_CONTEUDO_URL ao digitar Copiar, copiar, c ou C', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const copied = [];
  const logs = [];
  const promptHandle = startCopyLinkPrompt({
    input,
    output,
    isTTY: true,
    copyFn: (text) => copied.push(text),
    logger: { log: (m) => logs.push(String(m)) },
  });

  input.write('x\n');
  input.write('c\n');
  input.write('C\n');
  input.write('copiar\n');
  input.write('Copiar\n');
  await new Promise((resolve) => setTimeout(resolve, 60));
  promptHandle.stop();

  assert.equal(copied.length, 4);
  assert.ok(copied.every((v) => v === UNIP_CONTEUDO_URL));
  assert.ok(logs.some((m) => m.includes('Link copiado')));
});
