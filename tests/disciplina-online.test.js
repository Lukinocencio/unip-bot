import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { installPrintBlocker, createHtmlPdfRenderer } from '../src/core/downloader.js';
import { isExistingValidFile, isExistingValidPdf } from '../src/naming.js';
import { runDisciplinaOnline } from '../src/modules/disciplina-online/runner.js';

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

function createOnlineServer() {
  const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  let pdfAnexoAttempts = 0;

  const listaHtml = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Lista de Disciplinas</title></head>
<body>
  <div id="caixa-online">
    <ul class="online-lista">
      <li><a href="/disciplina/detalhes/6300">53A1 - ALGEBRA LINEAR</a> <span class="legenda">DP/AD</span></li>
      <li><span class="disciplina-ava-text">D11F - EMPREENDEDORISMO</span> <a class="Ava" href="#" onclick="window.open('urlblackboard');">AVA</a></li>
    </ul>
  </div>
  <div id="caixa-presencial">
    <ul class="presencial-lista">
      <li><a href="/disciplina/detalhes/6322">J984 - QUALIDADE DE SOFTWARE</a> <span class="disciplina-ed-grade">ED</span></li>
      <li><span class="disciplina-sem-conteudo">77B6 - ESTAGIO (SEM CONTEÚDO)</span></li>
    </ul>
  </div>
</body></html>`;

  const detalhes6300Html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Álgebra Linear</title></head>
<body>
  <div id="topo-mig-caminho">VOCÊ ESTÁ EM: <u>53A1 - ALGEBRA LINEAR</u> - On-line</div>
  <a href="/disciplina/lista" class="btn-voltar-para-disciplinas">Minhas disciplinas</a>
  <ul id="lista-conteudos">
    <li class="selecionado"><a class="titulo" href="/conteudo/detalhes/91581" rel="91581">Módulo 0 - Apresentação</a></li>
    <li><a class="titulo" href="/conteudo/detalhes/91582" rel="91582">Módulo I - Espaço Vetorial</a></li>
  </ul>
  <div id="container-conteudo">
    <button id="btn-exercicio" data-content="../../exercicio/lista/91581"><span id="qtdExercicio">Não há exercício</span></button>
    <iframe id="ifrm-conteudo" src="/conteudo/detalhes/91581"></iframe>
  </div>
</body></html>`;

  const detalhes6322Html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Qualidade de Software</title></head>
<body>
  <div id="topo-mig-caminho">VOCÊ ESTÁ EM: <u>J984 - QUALIDADE DE SOFTWARE</u> - On-line</div>
  <a href="/disciplina/lista" class="btn-voltar-para-disciplinas">Minhas disciplinas</a>
  <ul id="lista-conteudos">
    <li><a class="titulo" href="/conteudo/detalhes/99001" rel="99001">Módulo 0 - Conceitos</a></li>
  </ul>
</body></html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/disciplina/lista') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(listaHtml);
      return;
    }
    if (req.url === '/disciplina/detalhes/6300') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(detalhes6300Html);
      return;
    }
    if (req.url === '/disciplina/detalhes/6322') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(detalhes6322Html);
      return;
    }
    if (req.url === '/conteudo/detalhes/91581') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <h4>Módulo 0 - Apresentação</h4>
        <a href="#" onclick="window.print(); return false;" title="Imprimir"><i class="fa fa-print"></i></a>
        <p>Texto de apresentação</p>
        <a href="/arquivos/planos/disciplina.pdf">Guia da Disciplina</a>
        <a href="/arquivos/plano_estudo.docx">Plano de Estudo (Word)</a>
        <a href="/arquivos/diagrama.jpg">Diagrama</a>
        <a href="/arquivos/leia_me.txt">Notas TXT</a>
      </body></html>`);
      return;
    }
    if (req.url === '/conteudo/detalhes/91582') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <h4>Módulo I - Espaço Vetorial</h4>
        <a href="#" onclick="window.print(); return false;" title="Imprimir"><i class="fa fa-print"></i></a>
        <p>Definição de espaço vetorial.</p>
        <a href="/arquivos/material_complementar.pdf">Material Complementar</a>
      </body></html>`);
      return;
    }
    if (req.url === '/conteudo/detalhes/99001') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <h4>Módulo 0 - Conceitos</h4>
        <p>Conteúdo ED Qualidade de Software</p>
      </body></html>`);
      return;
    }
    if (req.url === '/exercicio/lista/91581' || req.url === '/exercicio/lista/99001') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><div>Não há exercício</div></body></html>');
      return;
    }
    if (req.url === '/exercicio/lista/91582') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <form>
          <label><input type="radio" name="tipo" value="normal">Impressão normal</label>
          <label><input type="radio" name="tipo" value="entrega">Impressão para entrega</label>
          <label><input type="radio" name="tipo" value="escolha">Escolha os Exercícios</label>
          <button type="button" onclick="window.open('/exercicio/imprimir/91582', '_blank')">Imprimir</button>
        </form>
      </body></html>`);
      return;
    }
    if (req.url === '/exercicio/imprimir/91582') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body onload="window.print()"><h1>Exercícios Módulo I</h1><p>Questão 1...</p></body></html>');
      return;
    }
    if (req.url === '/arquivos/planos/disciplina.pdf') {
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': samplePdf.length });
      res.end(samplePdf);
      return;
    }
    if (req.url === '/arquivos/plano_estudo.docx') {
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      res.end(Buffer.from('PK\x03\x04word'));
      return;
    }
    if (req.url === '/arquivos/diagrama.jpg') {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      res.end(Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
      return;
    }
    if (req.url === '/arquivos/leia_me.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Conteúdo em texto puro');
      return;
    }
    if (req.url === '/arquivos/material_complementar.pdf') {
      pdfAnexoAttempts += 1;
      if (pdfAnexoAttempts === 1) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Erro transitório');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': samplePdf.length });
      res.end(samplePdf);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  return { server, getPdfAnexoAttempts: () => pdfAnexoAttempts };
}

test('runDisciplinaOnline baixa conteúdos, anexos multi-formato e exercícios com retry e idempotência', async () => {
  const { server, getPdfAnexoAttempts } = createOnlineServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/disciplina/lista`;
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-online-out-'));

  const browser = await launchBrowser();
  const renderer = createHtmlPdfRenderer();

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await installPrintBlocker(context);
    const page = await context.newPage();
    await page.goto(baseUrl);

    const logs1 = [];
    const summary1 = await runDisciplinaOnline({
      page,
      context,
      outputDir,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
      logger: {
        log: (m) => logs1.push(String(m)),
        warn: (m) => logs1.push(String(m)),
        error: (m) => logs1.push(String(m)),
      },
      delayMs: 0,
    });

    // 2 disciplinas:
    // 6300 -> Mod 0 (CONTEUDO.pdf + 4 anexos = 5) + Mod I (CONTEUDO.pdf + 1 anexo + EXERCICIOS.pdf = 3) = 8
    // 6322 (ED) -> Mod 0 (CONTEUDO.pdf = 1)
    assert.deepEqual(summary1, {
      total: 9,
      downloaded: 9,
      skippedExisting: 0,
      unavailable: 0,
      failed: 0,
    });
    assert.equal(getPdfAnexoAttempts(), 2);

    const mod0Dir = path.join(outputDir, 'ALGEBRA_LINEAR_53A1', '01_MÓDULO_0_APRESENTAÇÃO');
    const mod1Dir = path.join(outputDir, 'ALGEBRA_LINEAR_53A1', '02_MÓDULO_I_ESPAÇO_VETORIAL');
    const edDir = path.join(outputDir, 'QUALIDADE_DE_SOFTWARE_J984', '01_MÓDULO_0_CONCEITOS');

    assert.equal(isExistingValidPdf(path.join(mod0Dir, 'CONTEUDO.pdf')), true);
    assert.equal(isExistingValidPdf(path.join(mod0Dir, 'DISCIPLINA.pdf')), true);
    assert.equal(isExistingValidFile(path.join(mod0Dir, 'PLANO_ESTUDO.docx')), true);
    assert.equal(isExistingValidFile(path.join(mod0Dir, 'DIAGRAMA.jpg')), true);
    assert.equal(isExistingValidFile(path.join(mod0Dir, 'LEIA_ME.txt')), true);
    assert.equal(fs.existsSync(path.join(mod0Dir, 'EXERCICIOS.pdf')), false);

    assert.equal(isExistingValidPdf(path.join(mod1Dir, 'CONTEUDO.pdf')), true);
    assert.equal(isExistingValidPdf(path.join(mod1Dir, 'MATERIAL_COMPLEMENTAR.pdf')), true);
    assert.equal(isExistingValidPdf(path.join(mod1Dir, 'EXERCICIOS.pdf')), true);
    assert.equal(isExistingValidPdf(path.join(edDir, 'CONTEUDO.pdf')), true);

    await page.goto(baseUrl);
    const logs2 = [];
    const summary2 = await runDisciplinaOnline({
      page,
      context,
      outputDir,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
      logger: {
        log: (m) => logs2.push(String(m)),
        warn: (m) => logs2.push(String(m)),
        error: (m) => logs2.push(String(m)),
      },
      delayMs: 0,
    });

    assert.deepEqual(summary2, {
      total: 9,
      downloaded: 0,
      skippedExisting: 9,
      unavailable: 0,
      failed: 0,
    });
    assert.match(logs1.join('\n'), /\[BAIXADO\]/);
    assert.match(logs2.join('\n'), /\[JÁ EXISTE\]/);
  } finally {
    await renderer.close();
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('runDisciplinaOnline falha em HTTP 500 de conteúdo/exercício e não grava HTML em anexo .docx', async () => {
  const errServer = http.createServer((req, res) => {
    if (req.url === '/disciplina/lista') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<div id="caixa-online"><a href="/disciplina/detalhes/1">53A1 - TESTE</a></div>');
      return;
    }
    if (req.url === '/disciplina/detalhes/1') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<div id="topo-mig-caminho"><u>53A1 - TESTE</u></div><ul id="lista-conteudos"><li><a class="titulo" href="/conteudo/detalhes/10">Módulo 0</a></li><li><a class="titulo" href="/conteudo/detalhes/11">Módulo 1</a></li></ul>');
      return;
    }
    if (req.url === '/conteudo/detalhes/10') {
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body>Erro interno 500</body></html>');
      return;
    }
    if (req.url === '/conteudo/detalhes/11') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><h4>Módulo 1</h4><p>Texto real de aula sobre estruturas e algoritmos para validar geração de PDF.</p><a href="/arquivos/login-fake.docx">Doc</a></body></html>');
      return;
    }
    if (req.url === '/arquivos/login-fake.docx') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body>Login expirado</body></html>');
      return;
    }
    if (req.url === '/exercicio/lista/10' || req.url === '/exercicio/lista/11') {
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body>Erro 500 exercício</body></html>');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => errServer.listen(0, '127.0.0.1', resolve));
  const { port } = errServer.address();
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-online-err-'));
  const browser = await launchBrowser();
  const renderer = createHtmlPdfRenderer();

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await installPrintBlocker(context);
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/disciplina/lista`);

    const summary = await runDisciplinaOnline({
      page,
      context,
      outputDir,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
      delayMs: 0,
    });

    // Mod 0: CONTEUDO.pdf (falha 500) + EXERCICIOS.pdf (falha 500)
    // Mod 1: CONTEUDO.pdf (ok) + login-fake.docx (falha HTML) + EXERCICIOS.pdf (falha 500)
    assert.equal(summary.downloaded, 1);
    assert.equal(summary.failed, 4);
    assert.equal(fs.existsSync(path.join(outputDir, 'TESTE_53A1', '01_MÓDULO_0', 'CONTEUDO.pdf')), false);
    assert.equal(fs.existsSync(path.join(outputDir, 'TESTE_53A1', '02_MÓDULO_1', 'LOGIN_FAKE.docx')), false);
  } finally {
    await renderer.close();
    await browser.close();
    await new Promise((resolve) => errServer.close(resolve));
  }
});

test('runDisciplinaOnline aguarda desaparecimento de CARREGANDO O CONTEÚDO., congela HTML sem <script> e baixa anexos AJAX', async () => {
  const ajaxServer = http.createServer((req, res) => {
    if (req.url === '/disciplina/lista') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<div id="caixa-online"><a href="/disciplina/detalhes/6300">53A1 - ALGEBRA LINEAR</a></div>');
      return;
    }
    if (req.url === '/disciplina/detalhes/6300') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <div id="topo-mig-caminho"><u>53A1 - ALGEBRA LINEAR</u></div>
        <ul id="lista-conteudos">
          <li><a class="titulo" href="/conteudo/detalhes/500">Módulo 0 - AJAX</a></li>
          <li><a class="titulo" href="/conteudo/detalhes/501">Módulo I - Travado</a></li>
        </ul>
      </body></html>`);
      return;
    }
    if (req.url === '/conteudo/detalhes/500') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <div id="loader">CARREGANDO O CONTEÚDO.<img src="/content/img/loading-0.9s.svg"></div>
        <div id="miolo" style="display:none"></div>
        <script>
          setTimeout(function () {
            document.getElementById('loader').style.display = 'none';
            var miolo = document.getElementById('miolo');
            miolo.style.display = 'block';
            miolo.innerHTML = '<h4>Módulo 0</h4><p>Texto real de Álgebra Linear</p><a href="/arquivos/anexo_ajax.docx">Word AJAX</a>';
          }, 400);
        </script>
      </body></html>`);
      return;
    }
    if (req.url === '/conteudo/detalhes/501') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><div id="loader">CARREGANDO O CONTEÚDO.</div></body></html>');
      return;
    }
    if (req.url === '/exercicio/lista/500' || req.url === '/exercicio/lista/501') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body>Não há exercício</body></html>');
      return;
    }
    if (req.url === '/arquivos/anexo_ajax.docx') {
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      res.end(Buffer.from('PK\x03\x04ajax-docx'));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => ajaxServer.listen(0, '127.0.0.1', resolve));
  const { port } = ajaxServer.address();
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-online-ajax-'));
  const browser = await launchBrowser();
  const renderer = createHtmlPdfRenderer();
  const capturedHtmlSnapshots = [];

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await installPrintBlocker(context);
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/disciplina/lista`);

    const summary = await runDisciplinaOnline({
      page,
      context,
      outputDir,
      contentTimeoutMs: 700,
      renderHtmlToPdf: async (html, url, storageState) => {
        capturedHtmlSnapshots.push(html);
        return renderer.renderHtmlToPdf(html, url, storageState);
      },
      logger: { log: () => {}, warn: () => {}, error: () => {} },
      delayMs: 0,
    });

    assert.equal(capturedHtmlSnapshots.length, 1);
    assert.match(capturedHtmlSnapshots[0], /Texto real de Álgebra Linear/);
    assert.doesNotMatch(capturedHtmlSnapshots[0], /<script\b/i);
    assert.doesNotMatch(capturedHtmlSnapshots[0], /CARREGANDO O CONTEÚDO\./i);

    const mod0Dir = path.join(outputDir, 'ALGEBRA_LINEAR_53A1', '01_MÓDULO_0_AJAX');
    const mod1Dir = path.join(outputDir, 'ALGEBRA_LINEAR_53A1', '02_MÓDULO_I_TRAVADO');
    assert.equal(isExistingValidPdf(path.join(mod0Dir, 'CONTEUDO.pdf')), true);
    assert.equal(isExistingValidFile(path.join(mod0Dir, 'ANEXO_AJAX.docx')), true);
    assert.equal(fs.existsSync(path.join(mod1Dir, 'CONTEUDO.pdf')), false);
    assert.equal(summary.downloaded, 2);
    assert.equal(summary.failed, 1);
  } finally {
    await renderer.close();
    await browser.close();
    await new Promise((resolve) => ajaxServer.close(resolve));
  }
});

test('runDisciplinaOnline sai de /disciplina/detalhes/6300 para /disciplina/lista, lê via #ifrm-conteudo e ignora (SEM CONTEÚDO)', async () => {
  const iframeServer = http.createServer((req, res) => {
    if (req.url === '/disciplina/lista') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <div id="caixa-online">
          <ul class="online-lista">
            <li><a href="/disciplina/detalhes/6300">53A1 - ALGEBRA LINEAR</a></li>
          </ul>
        </div>
        <div id="caixa-presencial">
          <ul class="presencial-lista">
            <li><a href="/disciplina/detalhes/5301">76B6 - DES DE SISTEMAS DISTRIBUIDOS</a></li>
            <li><span class="disciplina-sem-conteudo">77B7 - ATIVIDADES COMPLEMENTARES (SEM CONTEÚDO)</span></li>
            <li><a href="/disciplina/detalhes/9999">77B6 - ESTAGIO (SEM CONTEÚDO)</a></li>
          </ul>
        </div>
      </body></html>`);
      return;
    }
    if (req.url === '/disciplina/detalhes/6300') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <div id="topo-mig-caminho"><u>53A1 - ALGEBRA LINEAR</u></div>
        <ul id="lista-conteudos">
          <li><a class="titulo" href="/conteudo/detalhes/101" onclick="document.getElementById('ifrm-conteudo').src='/conteudo/detalhes/101'; return false;">Módulo 0 - Iframe</a></li>
        </ul>
        <iframe id="ifrm-conteudo" src="/conteudo/detalhes/101"></iframe>
      </body></html>`);
      return;
    }
    if (req.url === '/disciplina/detalhes/5301') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <div id="topo-mig-caminho"><u>76B6 - DES DE SISTEMAS DISTRIBUIDOS</u></div>
        <ul id="lista-conteudos">
          <li><a class="titulo" href="/conteudo/detalhes/201">Módulo 0 - Presencial</a></li>
        </ul>
      </body></html>`);
      return;
    }
    if (req.url === '/conteudo/detalhes/101') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <div id="loader">CARREGANDO O CONTEÚDO.</div>
        <div id="body-content"></div>
        <script>
          window.parent && setTimeout(function () {
            document.getElementById('loader').style.display = 'none';
            document.getElementById('body-content').innerHTML = '<p>Conteúdo via iframe</p><a href="/arquivos/guia_iframe.txt">Guia</a>';
          }, 200);
        </script>
      </body></html>`);
      return;
    }
    if (req.url === '/conteudo/detalhes/201') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><h4>Módulo 0 - Presencial</h4><p>Sistemas Distribuídos</p></body></html>');
      return;
    }
    if (req.url === '/exercicio/lista/101' || req.url === '/exercicio/lista/201') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body>Não há exercício</body></html>');
      return;
    }
    if (req.url === '/arquivos/guia_iframe.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('ok iframe');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => iframeServer.listen(0, '127.0.0.1', resolve));
  const { port } = iframeServer.address();
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-online-iframe-'));
  const browser = await launchBrowser();
  const renderer = createHtmlPdfRenderer();
  const logs = [];

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await installPrintBlocker(context);
    const page = await context.newPage();
    // Simula pouso direto do /sistemas/acesso/138 em /disciplina/detalhes/6300 sem botão "Minhas disciplinas"
    await page.goto(`http://127.0.0.1:${port}/disciplina/detalhes/6300`);

    const summary = await runDisciplinaOnline({
      page,
      context,
      outputDir,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
      logger: {
        log: (m) => logs.push(String(m)),
        warn: (m) => logs.push(String(m)),
        error: (m) => logs.push(String(m)),
      },
      delayMs: 0,
    });

    assert.deepEqual(summary, {
      total: 3,
      downloaded: 3,
      skippedExisting: 0,
      unavailable: 0,
      failed: 0,
    });
    assert.equal(
      isExistingValidPdf(path.join(outputDir, 'ALGEBRA_LINEAR_53A1', '01_MÓDULO_0_IFRAME', 'CONTEUDO.pdf')),
      true,
    );
    assert.equal(
      isExistingValidFile(path.join(outputDir, 'ALGEBRA_LINEAR_53A1', '01_MÓDULO_0_IFRAME', 'GUIA_IFRAME.txt')),
      true,
    );
    assert.equal(
      isExistingValidPdf(
        path.join(outputDir, 'DES_DE_SISTEMAS_DISTRIBUIDOS_76B6', '01_MÓDULO_0_PRESENCIAL', 'CONTEUDO.pdf'),
      ),
      true,
    );
    assert.equal(fs.existsSync(path.join(outputDir, 'ESTAGIO_SEM_CONTEÚDO_77B6')), false);
    assert.match(logs.join('\n'), /Presencial \(Auto-Avaliação\)|ignorado.*sem conteúdo/i);
  } finally {
    await renderer.close();
    await browser.close();
    await new Promise((resolve) => iframeServer.close(resolve));
  }
});

test('runDisciplinaOnline pula CONTEUDO.pdf quando módulo só tem links de anexos, aplica margens A4 sem impressora e bloqueia tela de login', async () => {
  const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  const capturedPdfCalls = [];

  const server = http.createServer((req, res) => {
    if (req.url === '/disciplina/lista') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<div id="caixa-online"><a href="/disciplina/detalhes/6300">J01B - PESQUISA OPERACIONAL</a></div>');
      return;
    }
    if (req.url === '/disciplina/detalhes/6300') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <div id="topo-mig-caminho"><u>J01B - PESQUISA OPERACIONAL</u></div>
        <ul id="lista-conteudos">
          <li><a class="titulo" href="/conteudo/detalhes/700">Módulo 0 - Só Anexos</a></li>
          <li><a class="titulo" href="/conteudo/detalhes/701">Módulo I - Texto Longo</a></li>
          <li><a class="titulo" href="/conteudo/detalhes/702">Módulo II - Login Expirado</a></li>
        </ul>
      </body></html>`);
      return;
    }
    if (req.url === '/conteudo/detalhes/700') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <a href="#" onclick="window.print(); return false;" title="Imprimir"><i class="fa fa-print"></i></a>
        <p><a href="/img_ead_dp/87105.pdf"><img src="/pdf.png" alt="PDF"></a></p>
        <p><a href="/img_ead_dp/87106.pdf"><img src="/pdf.png" alt="PDF"></a></p>
      </body></html>`);
      return;
    }
    if (req.url === '/conteudo/detalhes/701') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"></head><body>
        <a href="#" onclick="window.print(); return false;" title="Imprimir"><i class="fa fa-print"></i></a>
        <div class="texto-aula">
          <h4>I - EMENTA</h4>
          <p>Apresentar ao aluno uma visão geral sobre os principais conceitos da pesquisa operacional com enfoque científico para tomada de decisões e modelagem matemática.</p>
        </div>
      </body></html>`);
      return;
    }
    if (req.url === '/conteudo/detalhes/702') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body>
        <h2>Acesso ao sistema do aluno</h2>
        <label>Instituto:</label><select><option>UNIP</option></select>
        <label>Matrícula:</label><input type="text" name="matricula">
        <label>Senha:</label><input type="password" name="senha" style="width:0;height:0;border:0;padding:0">
        <button type="submit">Entrar</button>
      </body></html>`);
      return;
    }
    if (req.url === '/exercicio/lista/700' || req.url === '/exercicio/lista/701' || req.url === '/exercicio/lista/702') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body>Não há exercício</body></html>');
      return;
    }
    if (req.url === '/img_ead_dp/87105.pdf' || req.url === '/img_ead_dp/87106.pdf') {
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': samplePdf.length });
      res.end(samplePdf);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-online-3bugs-'));
  const browser = await launchBrowser();
  const renderer = createHtmlPdfRenderer();
  const logs = [];

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await installPrintBlocker(context);
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/disciplina/lista`);

    const summary = await runDisciplinaOnline({
      page,
      context,
      outputDir,
      renderHtmlToPdf: async (html, url, storageState, pdfOptions) => {
        capturedPdfCalls.push({ html, url, pdfOptions });
        return renderer.renderHtmlToPdf(html, url, storageState, pdfOptions);
      },
      logger: {
        log: (m) => logs.push(String(m)),
        warn: (m) => logs.push(String(m)),
        error: (m) => logs.push(String(m)),
      },
      delayMs: 0,
    });

    const mod0Dir = path.join(outputDir, 'PESQUISA_OPERACIONAL_J01B', '01_MÓDULO_0_SÓ_ANEXOS');
    const mod1Dir = path.join(outputDir, 'PESQUISA_OPERACIONAL_J01B', '02_MÓDULO_I_TEXTO_LONGO');
    const mod2Dir = path.join(outputDir, 'PESQUISA_OPERACIONAL_J01B', '03_MÓDULO_II_LOGIN_EXPIRADO');

    // Bug 1: módulo só de anexos não gera CONTEUDO.pdf, baixa os 2 PDFs
    assert.equal(fs.existsSync(path.join(mod0Dir, 'CONTEUDO.pdf')), false);
    assert.equal(isExistingValidPdf(path.join(mod0Dir, '87105.pdf')), true);
    assert.equal(isExistingValidPdf(path.join(mod0Dir, '87106.pdf')), true);

    // Bug 2: margens A4 15mm, CSS anti-corte e sem ícone de impressora
    assert.equal(isExistingValidPdf(path.join(mod1Dir, 'CONTEUDO.pdf')), true);
    assert.equal(capturedPdfCalls.length, 1);
    assert.deepEqual(capturedPdfCalls[0].pdfOptions?.margin, {
      top: '15mm',
      right: '15mm',
      bottom: '15mm',
      left: '15mm',
    });
    assert.match(capturedPdfCalls[0].html, /@page\s*\{[^}]*15mm/);
    assert.match(capturedPdfCalls[0].html, /overflow-wrap:\s*break-word/);
    assert.match(capturedPdfCalls[0].html, /break-inside:\s*avoid/);
    assert.match(capturedPdfCalls[0].html, /a\[href\]::after\s*\{\s*content:\s*none/i);
    assert.doesNotMatch(capturedPdfCalls[0].html, /fa-print|window\.print/i);

    // Bug 3: tela de login nunca gera CONTEUDO.pdf e conta em failed
    assert.equal(fs.existsSync(path.join(mod2Dir, 'CONTEUDO.pdf')), false);
    assert.equal(summary.downloaded, 3);
    assert.equal(summary.failed, 1);
  } finally {
    await renderer.close();
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
