import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { isExistingValidPdf } from '../src/naming.js';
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

  const mainHtml = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Portal Teste</title></head>
<body>
  <button id="btn-pdf" onclick="window.open('/plano.pdf', '_blank')">PDF Direto</button>
  <button id="btn-download" onclick="window.open('/plano-download.pdf', '_blank')">Download</button>
  <button id="btn-embed" onclick="window.open('/plano-embed', '_blank')">Embed</button>
  <button id="btn-html" onclick="window.open('/plano-html', '_blank')">HTML Print</button>
  <button id="btn-err500" onclick="window.open('/erro-500', '_blank')">Erro 500</button>
  <button id="btn-swal" onclick="showSwal()">SweetAlert2</button>
  <div id="swal-host"></div>
  <script>
    function showSwal() {
      document.getElementById('swal-host').innerHTML =
        '<div class="swal2-container swal2-shown">' +
          '<div class="swal2-popup">' +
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
  <h1>Plano Física</h1>
  <p>Ementa da disciplina de Física para Computação.</p>
</body>
</html>`;

  return http.createServer((req, res) => {
    if (req.url === '/plano.pdf') {
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Length': samplePdf.length,
      });
      res.end(samplePdf);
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
}

test('captureRowPdf captura PDF direto, download, embed, HTML de impressão e modal SweetAlert2', async () => {
  const server = createPortalServer();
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
  } finally {
    await renderer.close();
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
