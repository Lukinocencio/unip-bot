import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { isExistingValidPdf } from '../src/naming.js';
import { launchPersistentBrowser } from '../src/core/browser.js';
import {
  installPrintBlocker,
  createHtmlPdfRenderer,
  captureRowPdf,
} from '../src/modules/planos-ensino/pdf-capturer.js';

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

function createPortalServer() {
  const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  let slowPdfRequests = 0;
  let inlineRequests = 0;

  const mainHtml = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Portal Teste</title></head>
<body>
  <button id="btn-pdf" onclick="window.open('/plano.pdf', '_blank')">PDF Direto</button>
  <button id="btn-slow-pdf" onclick="window.open('/plano-lento.pdf', '_blank')">PDF Lento</button>
  <button id="btn-post-pdf" onclick="document.getElementById('form-post').submit()">PDF POST</button>
  <button id="btn-blank" onclick="window.open('about:blank', '_blank')">Blank</button>
  <button id="btn-ajax-write" onclick="openAjaxWrite()">AJAX Write</button>
  <form id="form-post" action="/plano-post.pdf" method="post" target="_blank"></form>
  <button id="btn-download" onclick="window.open('/plano-download.pdf', '_blank')">Download</button>
  <button id="btn-unip-delayed" onclick="openUnipDelayed()">UNIP Delayed Download</button>
  <button id="btn-unip-inline" onclick="openUnipInline()">UNIP Inline Uso Único</button>
  <input type="image" id="btn-unip-direto" title="Imprimir" onclick="abrirConteudoProgramatico('INLINE')">
  <input type="image" id="btn-unip-direto-lento" title="Imprimir" onclick="abrirConteudoProgramatico('INLINE&lento=1')">
  <input type="image" id="btn-unip-iis" title="Imprimir" onclick="abrirConteudoProgramatico('IIS')">
  <button id="btn-embed" onclick="window.open('/plano-embed', '_blank')">Embed</button>
  <button id="btn-html" onclick="window.open('/plano-html', '_blank')">HTML Print</button>
  <button id="btn-noop" onclick="window.__noopClicked = true">Sem Resposta</button>
  <button id="btn-err500" onclick="window.open('/erro-500', '_blank')">Erro 500</button>
  <button id="btn-swal" onclick="showSwal()">SweetAlert2</button>
  <div id="swal-host"></div>
  <script>
    function openAjaxWrite() {
      var w = window.open('about:blank', '_blank');
      setTimeout(function () {
        w.document.open();
        w.document.write('<html><body><h1>Plano Escrito via AJAX</h1><p>Conteudo real</p></body></html>');
        w.document.close();
      }, 250);
    }
    function openUnipDelayed() {
      var w = window.open('about:blank', '_blank');
      setTimeout(function () {
        w.location.href = '/DocumentoConteudoProgramatico.aspx?param=TESTE';
      }, 350);
    }
    function openUnipInline() {
      var w = window.open('about:blank', '_blank');
      setTimeout(function () {
        w.location.href = '/DocumentoConteudoProgramatico.aspx?param=INLINE';
      }, 300);
    }
    function abrirConteudoProgramatico(param) {
      window.open('/DocumentoConteudoProgramatico.aspx?param=' + param, '_blank');
    }
    function showSwal() {
      document.getElementById('swal-host').innerHTML =
        '<div class="swal2-container swal2-shown">' +
          '<div class="swal2-popup">' +
            '<h2 class="swal2-title" style="display:none"></h2>' +
            '<div class="swal2-html-container">Plano não cadastrado</div>' +
            '<button class="swal2-confirm" onclick="document.getElementById(\\'swal-host\\').innerHTML = \\'\\'">OK</button>' +
          '</div>' +
        '</div>';
    }
  </script>
</body>
</html>`;

  const embedHtml = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Embed PDF</title></head>
<body>
  <embed src="/plano.pdf" type="application/pdf" width="100%" height="600" />
</body>
</html>`;

  const printHtml = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Plano de Ensino</title></head>
<body onload="window.print()">
  <iframe src="javascript:false"></iframe>
  <h1>Plano Física</h1>
  <p>Ementa da disciplina de Física para Computação.</p>
</body>
</html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/plano.pdf') {
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Length': samplePdf.length,
      });
      res.end(samplePdf);
      return;
    }

    if (req.url === '/plano-post.pdf') {
      if (req.method !== 'POST') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Length': samplePdf.length,
      });
      res.end(samplePdf);
      return;
    }

    if (req.url === '/plano-lento.pdf') {
      slowPdfRequests += 1;
      setTimeout(() => {
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': samplePdf.length,
        });
        res.end(samplePdf);
      }, 350);
      return;
    }

    if (req.url === '/plano-download.pdf') {
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="plano.pdf"',
        'Content-Length': samplePdf.length,
      });
      res.end(samplePdf);
      return;
    }

    if (req.url === '/DocumentoConteudoProgramatico.aspx?param=IIS') {
      // Imita o IIS da UNIP: um único bloco chunked e conexão fechada sem o bloco final 0\r\n\r\n.
      if (!/sessao=ok/.test(req.headers.cookie || '')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><head><title>UNIVERSIDADE PAULISTA – UNIP</title></head><body>Sessão expirada</body></html>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Transfer-Encoding': 'chunked' });
      res.write(samplePdf, () => res.socket.destroy());
      return;
    }

    if (req.url.startsWith('/DocumentoConteudoProgramatico.aspx?param=INLINE')) {
      inlineRequests += 1;
      const delayMs = req.url.includes('lento=1') ? 700 : 0;
      if (inlineRequests > 1) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><head><title>UNIVERSIDADE PAULISTA – UNIP</title></head><body>Link expirado</body></html>');
        return;
      }
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': samplePdf.length });
        res.end(samplePdf);
      }, delayMs);
      return;
    }

    if (req.url.startsWith('/DocumentoConteudoProgramatico.aspx')) {
      setTimeout(() => {
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="DocumentoConteudoProgramatico.pdf"',
          'Content-Length': samplePdf.length,
        });
        res.end(samplePdf);
      }, 350);
      return;
    }

    if (req.url === '/plano-embed') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(embedHtml);
      return;
    }

    if (req.url === '/plano-html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(printHtml);
      return;
    }

    if (req.url === '/erro-500') {
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><h1>Erro Interno 500</h1></body></html>');
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(mainHtml);
  });

  return { server, getSlowPdfRequests: () => slowPdfRequests, getInlineRequests: () => inlineRequests };
}

test('captureRowPdf captura PDF direto, download, embed, HTML de impressão e modal SweetAlert2', async () => {
  const { server, getSlowPdfRequests } = createPortalServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-capturer-'));

  const browser = await launchBrowser();
  const renderer = createHtmlPdfRenderer();

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await installPrintBlocker(context);
    const page = await context.newPage();
    await page.goto(baseUrl);

    const directPath = path.join(tmpDir, 'direto', 'direto.pdf');
    const directRes = await captureRowPdf({
      page,
      context,
      triggerClick: () => page.click('#btn-pdf'),
      destPath: directPath,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
    });
    assert.equal(directRes.status, 'downloaded');
    assert.equal(isExistingValidPdf(directPath), true);
    assert.equal(context.pages().length, 1);

    const slowPath = path.join(tmpDir, 'lento', 'lento.pdf');
    const slowRes = await captureRowPdf({
      page,
      context,
      triggerClick: () => page.click('#btn-slow-pdf'),
      destPath: slowPath,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
    });
    assert.equal(slowRes.status, 'downloaded');
    assert.ok(getSlowPdfRequests() >= 1);
    assert.equal(isExistingValidPdf(slowPath), true);

    const postPath = path.join(tmpDir, 'post', 'post.pdf');
    const postRes = await captureRowPdf({
      page,
      context,
      triggerClick: () => page.click('#btn-post-pdf'),
      destPath: postPath,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
    });
    assert.equal(postRes.status, 'downloaded');
    assert.equal(isExistingValidPdf(postPath), true);
    assert.equal(fs.readFileSync(postPath).toString('utf8').includes('1 0 obj'), true);

    const ajaxWritePath = path.join(tmpDir, 'ajax-write', 'ajax.pdf');
    const ajaxWriteRes = await captureRowPdf({
      page,
      context,
      triggerClick: () => page.click('#btn-ajax-write'),
      destPath: ajaxWritePath,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
    });
    assert.equal(ajaxWriteRes.status, 'downloaded');
    assert.equal(ajaxWriteRes.mode, 'html-print');
    assert.equal(isExistingValidPdf(ajaxWritePath), true);
    assert.ok(fs.statSync(ajaxWritePath).size > 2000);

    const blankPath = path.join(tmpDir, 'blank', 'blank.pdf');
    await assert.rejects(
      () =>
        captureRowPdf({
          page,
          context,
          triggerClick: () => page.click('#btn-blank'),
          destPath: blankPath,
          renderHtmlToPdf: renderer.renderHtmlToPdf,
          timeoutMs: 1200,
        }),
      /vazia|about:blank/i,
    );
    assert.equal(fs.existsSync(blankPath), false);

    const downloadPath = path.join(tmpDir, 'download', 'download.pdf');
    const downloadRes = await captureRowPdf({
      page,
      context,
      triggerClick: () => page.click('#btn-download'),
      destPath: downloadPath,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
    });
    assert.equal(downloadRes.status, 'downloaded');
    assert.equal(isExistingValidPdf(downloadPath), true);
    assert.equal(context.pages().length, 1);

    const unipDelayedPath = path.join(tmpDir, 'unip-delayed', 'unip.pdf');
    const unipDelayedRes = await captureRowPdf({
      page,
      context,
      triggerClick: () => page.click('#btn-unip-delayed'),
      destPath: unipDelayedPath,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
    });
    assert.equal(unipDelayedRes.status, 'downloaded');
    assert.equal(isExistingValidPdf(unipDelayedPath), true);
    assert.equal(fs.readFileSync(unipDelayedPath).toString('utf8').includes('1 0 obj'), true);
    assert.equal(context.pages().length, 1);

    const embedPath = path.join(tmpDir, 'embed', 'embed.pdf');
    const embedRes = await captureRowPdf({
      page,
      context,
      triggerClick: () => page.click('#btn-embed'),
      destPath: embedPath,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
    });
    assert.equal(embedRes.status, 'downloaded');
    assert.equal(isExistingValidPdf(embedPath), true);
    assert.equal(context.pages().length, 1);

    const htmlPath = path.join(tmpDir, 'html', 'html.pdf');
    const htmlRes = await captureRowPdf({
      page,
      context,
      triggerClick: () => page.click('#btn-html'),
      destPath: htmlPath,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
    });
    assert.equal(htmlRes.status, 'downloaded');
    assert.equal(htmlRes.mode, 'html-print');
    assert.equal(isExistingValidPdf(htmlPath), true);
    assert.equal(context.pages().length, 1);

    const swalPath = path.join(tmpDir, 'swal', 'swal.pdf');
    const swalRes = await captureRowPdf({
      page,
      context,
      triggerClick: () => page.click('#btn-swal'),
      destPath: swalPath,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
    });
    assert.deepEqual(swalRes, {
      status: 'unavailable',
      reason: 'Plano não cadastrado',
    });
    assert.equal(fs.existsSync(swalPath), false);
    assert.equal(await page.locator('.swal2-popup').count(), 0);

    const errPath = path.join(tmpDir, 'erro', 'erro500.pdf');
    await assert.rejects(
      () =>
        captureRowPdf({
          page,
          context,
          triggerClick: () => page.click('#btn-err500'),
          destPath: errPath,
          renderHtmlToPdf: renderer.renderHtmlToPdf,
        }),
      /HTTP 500/,
    );
    assert.equal(fs.existsSync(errPath), false);

    const noopPath = path.join(tmpDir, 'noop', 'noop.pdf');
    await assert.rejects(
      () =>
        captureRowPdf({
          page,
          context,
          triggerClick: () => page.click('#btn-noop'),
          destPath: noopPath,
          renderHtmlToPdf: renderer.renderHtmlToPdf,
          timeoutMs: 300,
        }),
      /Tempo esgotado/,
    );
  } finally {
    await renderer.close();
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

for (const [buttonId, descricao] of [
  ['#btn-unip-inline', 'popup about:blank redirecionada'],
  ['#btn-unip-direto', 'window.open direto como no portal'],
  ['#btn-unip-direto-lento', 'window.open direto com servidor lento'],
]) test(`captureRowPdf captura PDF inline de uso único no leitor do navegador (${descricao})`, async () => {
  const { server, getInlineRequests } = createPortalServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-inline-'));
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-inline-perfil-'));
  const { context } = await launchPersistentBrowser(profileDir, { headless: true, preferredBrowser: 'chrome' });

  try {
    await installPrintBlocker(context);
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(`http://127.0.0.1:${port}`);

    const destPath = path.join(tmpDir, 'inline', 'inline.pdf');
    const result = await captureRowPdf({
      page,
      context,
      triggerClick: () => page.click(buttonId),
      destPath,
      renderHtmlToPdf: async () => {
        throw new Error('Não deveria converter HTML quando o servidor entregou PDF.');
      },
    });
    assert.equal(result.status, 'downloaded');
    assert.equal(isExistingValidPdf(destPath), true);
    assert.equal(fs.readFileSync(destPath).toString('utf8').includes('1 0 obj'), true);
    assert.equal(getInlineRequests(), 1);
    assert.equal(context.pages().length, 1);
  } finally {
    await context.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('captureRowPdf não derruba o processo quando a janela do portal é fechada', async () => {
  const browser = await launchBrowser();
  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.setContent('<p>portal</p>');
    await assert.rejects(
      () =>
        captureRowPdf({
          page,
          context,
          triggerClick: () => page.close(),
          destPath: path.join(os.tmpdir(), 'unip-fechada', 'x.pdf'),
          renderHtmlToPdf: async () => Buffer.alloc(0),
          timeoutMs: 600,
        }),
      /Tempo esgotado/,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(unhandled.map((e) => e.message), []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    await browser.close();
  }
});

test('captureRowPdf salva PDF do IIS da UNIP que fecha a conexão sem o bloco chunked final', async () => {
  const { server } = createPortalServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-iis-'));
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-iis-perfil-'));
  const { context } = await launchPersistentBrowser(profileDir, { headless: true, preferredBrowser: 'chrome' });

  try {
    await context.addCookies([{ name: 'sessao', value: 'ok', url: baseUrl }]);
    await installPrintBlocker(context);
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(baseUrl);

    const destPath = path.join(tmpDir, 'iis', 'iis.pdf');
    const result = await captureRowPdf({
      page,
      context,
      triggerClick: () => page.click('#btn-unip-iis'),
      destPath,
      renderHtmlToPdf: async () => {
        throw new Error('Não deveria converter HTML quando o servidor entregou PDF.');
      },
    });
    assert.equal(result.status, 'downloaded');
    assert.equal(isExistingValidPdf(destPath), true);
    const salvo = fs.readFileSync(destPath).toString('latin1');
    assert.equal(salvo.includes('1 0 obj'), true);
    assert.equal(salvo.trimEnd().endsWith('%%EOF'), true);
    assert.equal(context.pages().length, 1);
  } finally {
    await context.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
