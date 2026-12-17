import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { installPrintBlocker } from '../src/core/downloader.js';
import { isExistingValidPdf } from '../src/naming.js';
import { extractEstagioDocuments, isEstagioReady } from '../src/modules/documentos-estagio/reader.js';
import { runDocumentosEstagio } from '../src/modules/documentos-estagio/runner.js';

async function launchBrowser() {
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      // Tenta próximo canal
    }
  }
  throw new Error('Nenhum navegador compatível encontrado.');
}

function createEstagioServer() {
  const makePdf = (label) => Buffer.from(`%PDF-1.4\n% ${label}\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n`);
  let manualAlunoAttempts = 0;
  let docHits = 0;
  let pdfDownloadHits = 0;

  const kitHtml = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>Kit do Estudante - Estágio</title>
  <style>
    .btn-primary { background-color: rgb(13, 110, 253); color: #fff; padding: 6px 12px; display: inline-block; }
    .btn-success { background-color: rgb(25, 135, 84); color: #fff; padding: 6px 12px; display: inline-block; }
    .section-header { background-color: rgb(13, 110, 253); color: #fff; padding: 8px; font-weight: bold; }
  </style>
</head>
<body>
  <h1>Kit do Estudante</h1>
  <p>Os documentos estão disponíveis nos formatos PDF e DOC/DOCX. Escolha o formato de sua preferência.</p>

  <div class="section-header">Documentos do Agente de Integração</div>
  <table>
    <thead><tr><th>Documento</th><th>PDF</th></tr></thead>
    <tbody>
      <tr>
        <td>Manual de Orientação - Agente de Integração</td>
        <td><a class="btn btn-primary" href="/pdf/manual-agente.pdf">Download</a></td>
      </tr>
    </tbody>
  </table>

  <div class="section-header">Documentos de orientação ao aluno</div>
  <table>
    <thead><tr><th>Documento</th><th>PDF</th></tr></thead>
    <tbody>
      <tr>
        <td>Manual de Orientação</td>
        <td><a class="btn btn-primary" href="/pdf/manual-aluno.pdf">Download</a></td>
      </tr>
      <tr>
        <td>Guia de Postagem de Documentos</td>
        <td><a class="btn btn-primary" href="/pdf/guia-postagem.pdf">Download</a></td>
      </tr>
    </tbody>
  </table>

  <div class="section-header">Documentos do Estágio Obrigatório</div>
  <table>
    <thead><tr><th>Documento</th><th>PDF</th><th>DOC</th></tr></thead>
    <tbody>
      <tr>
        <td>Relatório de Atividades - Empresa</td>
        <td><a class="btn btn-primary" href="/pdf/relatorio-atividades-obrig.pdf">Download</a></td>
        <td><a class="btn btn-success" href="/doc/relatorio-atividades-obrig.docx">Download</a></td>
      </tr>
      <tr>
        <td>Termo de Compromisso de Estágio</td>
        <td><button type="button" class="btn btn-primary" onclick="window.open('/popup-tce-obrig', '_blank')">Download</button></td>
        <td><a class="btn btn-success" href="/doc/tce-obrig.docx">Download</a></td>
      </tr>
    </tbody>
  </table>

  <div class="section-header">Documentos do Estágio Não Obrigatório</div>
  <table>
    <thead><tr><th>Documento</th><th>PDF</th><th>DOC</th></tr></thead>
    <tbody>
      <tr>
        <td>Relatório de Atividades - Empresa</td>
        <td><a class="btn btn-primary" href="/pdf/relatorio-atividades-nao-obrig.pdf">Download</a></td>
        <td><a class="btn btn-success" href="/doc/relatorio-atividades-nao-obrig.docx">Download</a></td>
      </tr>
      <tr>
        <td>Termo de Compromisso de Estágio</td>
        <td><a class="btn btn-primary" href="/pdf/tce-nao-obrig.pdf">Download</a></td>
        <td><a class="btn btn-success" href="/doc/tce-nao-obrig.docx">Download</a></td>
      </tr>
    </tbody>
  </table>

  <div class="section-header">Aditivos ao Termo de Compromisso de Estágio (TCE)</div>
  <table>
    <thead><tr><th>Documento</th><th>PDF</th><th>DOC</th></tr></thead>
    <tbody>
      <tr>
        <td>Aditivo ao TCE (Alteração Concedente)</td>
        <td><a class="btn btn-primary" href="/pdf/aditivo-concedente.pdf">Download</a></td>
        <td><a class="btn btn-success" href="/doc/aditivo-concedente.docx">Download</a></td>
      </tr>
      <tr>
        <td>Aditivo ao TCE (Sessão Expirada)</td>
        <td><a class="btn btn-primary" href="/pdf/sessao-expirada.pdf">Download</a></td>
        <td><a class="btn btn-success" href="/doc/sessao-expirada.docx">Download</a></td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;

  const loginHtml = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Login UNIP</title></head>
<body><input type="password" name="senha"><p>Acesso ao sistema do aluno</p></body></html>`;

  const centralHtml = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Central do Aluno</title></head>
<body>
  <a href="/aluno/central/sistemas/acesso/294">Procedimentos e Orientações de Estágio</a>
</body></html>`;

  const cardLayoutHtml = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>Kit do Estudante - Cards</title>
  <style>
    .btn-azul { background-color: rgb(0, 123, 255); color: #fff; }
    .btn-verde { background-color: rgb(40, 167, 69); color: #fff; }
  </style>
</head>
<body>
  <h1>Kit do Estudante</h1>
  <div class="card">
    <div class="card-header">Documentos do Estágio Obrigatório</div>
    <div class="card-body">
      <div class="row">
        <div class="col">Relatório de Supervisão - Aluno</div>
        <div class="col"><a class="btn-azul" href="/pdf/supervisao.pdf">Download</a></div>
        <div class="col"><a class="btn-verde" href="/doc/supervisao.docx">Download</a></div>
      </div>
    </div>
  </div>
</body>
</html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/kit-estudante') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(kitHtml);
      return;
    }
    if (req.url === '/login') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(loginHtml);
      return;
    }
    if (req.url === '/central') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(centralHtml);
      return;
    }
    if (req.url === '/cards') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(cardLayoutHtml);
      return;
    }
    if (req.url.startsWith('/doc/')) {
      docHits += 1;
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      res.end(Buffer.from('PK\x03\x04doc'));
      return;
    }
    if (req.url === '/pdf/manual-aluno.pdf') {
      manualAlunoAttempts += 1;
      if (manualAlunoAttempts === 1) {
        res.writeHead(500);
        res.end('Erro transitório');
        return;
      }
      pdfDownloadHits += 1;
      const buf = makePdf('manual-aluno');
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }
    if (req.url === '/pdf/guia-postagem.pdf') {
      pdfDownloadHits += 1;
      const buf = makePdf('guia-postagem');
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="guia.pdf"',
        'Transfer-Encoding': 'chunked',
      });
      res.write(buf, () => res.socket.destroy());
      return;
    }
    if (req.url === '/pdf/sessao-expirada.pdf') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(loginHtml);
      return;
    }
    if (req.url === '/popup-tce-obrig') {
      pdfDownloadHits += 1;
      const buf = makePdf('tce-obrig-popup');
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="tce-obrig.pdf"',
        'Content-Length': buf.length,
      });
      res.end(buf);
      return;
    }
    if (req.url.startsWith('/pdf/')) {
      pdfDownloadHits += 1;
      const buf = makePdf(req.url);
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return {
    server,
    getDocHits: () => docHits,
    getPdfDownloadHits: () => pdfDownloadHits,
    getManualAlunoAttempts: () => manualAlunoAttempts,
  };
}

test('isEstagioReady identifica página do Kit do Estudante e rejeita login ou Central do Aluno', async () => {
  const { server } = createEstagioServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await launchBrowser();

  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded' });
    assert.equal(await isEstagioReady(page), false);

    await page.goto(`${baseUrl}/central`, { waitUntil: 'domcontentloaded' });
    assert.equal(await isEstagioReady(page), false);

    await page.goto(`${baseUrl}/kit-estudante`, { waitUntil: 'domcontentloaded' });
    assert.equal(await isEstagioReady(page), true);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('runDocumentosEstagio baixa apenas PDFs azuis por seção com data, aplica retry e é idempotente', async () => {
  const { server, getDocHits, getPdfDownloadHits, getManualAlunoAttempts } = createEstagioServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/kit-estudante`;
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-estagio-'));
  const dateDay1 = new Date(2026, 11, 14, 15, 0, 0);
  const dateDay2 = new Date(2026, 11, 15, 9, 0, 0);

  const browser = await launchBrowser();

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await installPrintBlocker(context);
    const page = await context.newPage();
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    const summary1 = await runDocumentosEstagio({
      page,
      context,
      outputDir,
      date: dateDay1,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
      delayMs: 0,
    });

    assert.deepEqual(summary1, {
      total: 9,
      downloaded: 8,
      skippedExisting: 0,
      unavailable: 0,
      failed: 1,
    });
    assert.equal(getDocHits(), 0);
    assert.equal(getManualAlunoAttempts(), 2);

    const expectedDay1Files = [
      path.join(
        outputDir,
        'DOCUMENTOS_DO_AGENTE_DE_INTEGRAÇÃO',
        'MANUAL_DE_ORIENTAÇÃO_AGENTE_DE_INTEGRAÇÃO_2026-12-14.pdf',
      ),
      path.join(outputDir, 'DOCUMENTOS_DE_ORIENTAÇÃO_AO_ALUNO', 'MANUAL_DE_ORIENTAÇÃO_2026-12-14.pdf'),
      path.join(outputDir, 'DOCUMENTOS_DE_ORIENTAÇÃO_AO_ALUNO', 'GUIA_DE_POSTAGEM_DE_DOCUMENTOS_2026-12-14.pdf'),
      path.join(outputDir, 'DOCUMENTOS_DO_ESTÁGIO_OBRIGATÓRIO', 'RELATÓRIO_DE_ATIVIDADES_EMPRESA_2026-12-14.pdf'),
      path.join(outputDir, 'DOCUMENTOS_DO_ESTÁGIO_OBRIGATÓRIO', 'TERMO_DE_COMPROMISSO_DE_ESTÁGIO_2026-12-14.pdf'),
      path.join(
        outputDir,
        'DOCUMENTOS_DO_ESTÁGIO_NÃO_OBRIGATÓRIO',
        'RELATÓRIO_DE_ATIVIDADES_EMPRESA_2026-12-14.pdf',
      ),
      path.join(outputDir, 'DOCUMENTOS_DO_ESTÁGIO_NÃO_OBRIGATÓRIO', 'TERMO_DE_COMPROMISSO_DE_ESTÁGIO_2026-12-14.pdf'),
      path.join(
        outputDir,
        'ADITIVOS_AO_TERMO_DE_COMPROMISSO_DE_ESTÁGIO_TCE',
        'ADITIVO_AO_TCE_ALTERAÇÃO_CONCEDENTE_2026-12-14.pdf',
      ),
    ];

    for (const filePath of expectedDay1Files) {
      assert.equal(isExistingValidPdf(filePath), true, `Esperado PDF válido em ${filePath}`);
    }

    const failedFile = path.join(
      outputDir,
      'ADITIVOS_AO_TERMO_DE_COMPROMISSO_DE_ESTÁGIO_TCE',
      'ADITIVO_AO_TCE_SESSÃO_EXPIRADA_2026-12-14.pdf',
    );
    assert.equal(fs.existsSync(failedFile), false);

    // 2ª execução no mesmo dia: pula os 8 arquivos válidos existentes sem rebaixá-los
    const hitsBeforeSecondRun = getPdfDownloadHits();
    const summary2 = await runDocumentosEstagio({
      page,
      context,
      outputDir,
      date: dateDay1,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
      delayMs: 0,
    });

    assert.deepEqual(summary2, {
      total: 9,
      downloaded: 0,
      skippedExisting: 8,
      unavailable: 0,
      failed: 1,
    });
    assert.equal(getPdfDownloadHits(), hitsBeforeSecondRun);
    assert.equal(getDocHits(), 0);

    // 3ª execução em data seguinte: baixa novos PDFs com a nova data mantendo os antigos
    const summary3 = await runDocumentosEstagio({
      page,
      context,
      outputDir,
      date: dateDay2,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
      delayMs: 0,
    });

    assert.deepEqual(summary3, {
      total: 9,
      downloaded: 8,
      skippedExisting: 0,
      unavailable: 0,
      failed: 1,
    });
    assert.equal(
      isExistingValidPdf(
        path.join(outputDir, 'DOCUMENTOS_DO_ESTÁGIO_OBRIGATÓRIO', 'RELATÓRIO_DE_ATIVIDADES_EMPRESA_2026-12-15.pdf'),
      ),
      true,
    );
    assert.equal(
      isExistingValidPdf(
        path.join(outputDir, 'DOCUMENTOS_DO_ESTÁGIO_OBRIGATÓRIO', 'RELATÓRIO_DE_ATIVIDADES_EMPRESA_2026-12-14.pdf'),
      ),
      true,
    );
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('extractEstagioDocuments extrai documentos de layout alternativo em cards ignorando botões verdes', async () => {
  const { server } = createEstagioServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const browser = await launchBrowser();

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/cards`, { waitUntil: 'domcontentloaded' });

    const docs = await extractEstagioDocuments(page);
    assert.equal(docs.length, 1);
    assert.equal(docs[0].section, 'Documentos do Estágio Obrigatório');
    assert.equal(docs[0].name, 'Relatório de Supervisão - Aluno');
    assert.match(docs[0].url, /\/pdf\/supervisao\.pdf$/);
    assert.equal(docs[0].isDirectLink, true);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('isEstagioReady, extractEstagioDocuments e runDocumentosEstagio funcionam dentro de iframe cross-origin da Central UNIP', async () => {
  const makePdf = (label) => Buffer.from(`%PDF-1.4\n% ${label}\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n`);
  let docHits = 0;

  // Servidor 2 (localhost): conteúdo real do Kit do Estudante dentro do iframe
  const iframeServer = http.createServer((req, res) => {
    if (req.url === '/kit-estudante') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>Kit do Estudante</title>
  <style>
    .btn-primary { background-color: rgb(13, 110, 253); color: #fff; }
    .btn-success { background-color: rgb(25, 135, 84); color: #fff; }
  </style>
</head>
<body>
  <h1>Kit do Estudante</h1>
  <table>
    <thead>
      <tr><th colspan="3">Documentos do Estágio Obrigatório</th></tr>
      <tr><th>Documento</th><th>PDF</th><th>DOC</th></tr>
    </thead>
    <tbody>
      <tr>
        <td>Relatório de Atividades - Empresa</td>
        <td><a class="btn btn-primary" href="/pdf/relatorio-iframe.pdf">Download</a></td>
        <td><a class="btn btn-success" href="/doc/relatorio-iframe.docx">Download</a></td>
      </tr>
      <tr>
        <td>Termo de Compromisso de Estágio</td>
        <td><button type="button" class="btn btn-primary" onclick="window.open('/popup-tce-obrig', '_blank')">Download</button></td>
        <td><a class="btn btn-success" href="/doc/tce-obrig.docx">Download</a></td>
      </tr>
    </tbody>
  </table>
</body>
</html>`);
      return;
    }
    if (req.url.startsWith('/doc/')) {
      docHits += 1;
      res.writeHead(200, { 'Content-Type': 'application/msword' });
      res.end('doc');
      return;
    }
    if (req.url === '/pdf/relatorio-iframe.pdf' || req.url === '/popup-tce-obrig') {
      const buf = makePdf(req.url);
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => iframeServer.listen(0, 'localhost', resolve));
  const { port: iframePort } = iframeServer.address();

  // Servidor 1 (127.0.0.1): shell da Central do Aluno (/aluno/central/sistemas/acesso/294) com sidebar e iframe
  const centralServer = http.createServer((req, res) => {
    if (req.url === '/aluno/central/sistemas/acesso/294') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Área do Aluno - Acesso 294</title></head>
<body>
  <aside class="sidebar">
    <a href="/aluno/central/sistemas/acesso/142">Secretaria On-line</a>
    <a href="/aluno/central/sistemas/acesso/294">Procedimentos e Orientações de Estágio</a>
  </aside>
  <main>
    <iframe class="iframe-sistema" src="http://localhost:${iframePort}/kit-estudante"></iframe>
  </main>
</body>
</html>`);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => centralServer.listen(0, '127.0.0.1', resolve));
  const { port: centralPort } = centralServer.address();

  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-estagio-iframe-'));
  const fixedDate = new Date(2026, 11, 15, 8, 0, 0);
  const browser = await launchBrowser();

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await installPrintBlocker(context);
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${centralPort}/aluno/central/sistemas/acesso/294`, {
      waitUntil: 'load',
    });

    assert.equal(await isEstagioReady(page), true);

    const docs = await extractEstagioDocuments(page);
    assert.equal(docs.length, 2);
    assert.equal(docs[0].section, 'Documentos do Estágio Obrigatório');
    assert.equal(docs[0].url, `http://localhost:${iframePort}/pdf/relatorio-iframe.pdf`);
    assert.equal(docs[1].isDirectLink, false);

    const summary = await runDocumentosEstagio({
      page,
      context,
      outputDir,
      date: fixedDate,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });

    assert.deepEqual(summary, {
      total: 2,
      downloaded: 2,
      skippedExisting: 0,
      unavailable: 0,
      failed: 0,
    });
    assert.equal(docHits, 0);
    assert.equal(
      isExistingValidPdf(
        path.join(outputDir, 'DOCUMENTOS_DO_ESTÁGIO_OBRIGATÓRIO', 'RELATÓRIO_DE_ATIVIDADES_EMPRESA_2026-12-15.pdf'),
      ),
      true,
    );
    assert.equal(
      isExistingValidPdf(
        path.join(outputDir, 'DOCUMENTOS_DO_ESTÁGIO_OBRIGATÓRIO', 'TERMO_DE_COMPROMISSO_DE_ESTÁGIO_2026-12-15.pdf'),
      ),
      true,
    );
  } finally {
    await browser.close();
    await new Promise((resolve) => centralServer.close(resolve));
    await new Promise((resolve) => iframeServer.close(resolve));
  }
});
