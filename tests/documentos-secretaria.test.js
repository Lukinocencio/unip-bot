import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createHtmlPdfRenderer, installPrintBlocker } from '../src/core/downloader.js';
import { isExistingValidPdf } from '../src/naming.js';
import { runDocumentosSecretaria } from '../src/modules/documentos-secretaria/runner.js';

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

function createSecretariaServer() {
  const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  let contrato1Attempts = 0;

  const menuNavHtml = `
    <nav>
      <div class="top-menu">
        <ul class="nav navbar-nav">
          <li class="dropdown">
            <a id="solicitacaoServicoDp" href="#" class="dropdown-toggle">SOLICITAÇÃO DE SERVIÇOS</a>
            <ul class="dropdown-menu">
              <li><a href="/NovaSecretaria/SolicitacaoServicos/SolicitacaoServicos?opcaoMenu=05-01" onclick="window.__wrongServiceMenuClicked = true; return false;">Atestado de Matrícula - Simples</a></li>
              <li><a href="/NovaSecretaria/SolicitacaoServicos/SolicitacaoServicos?opcaoMenu=15" onclick="window.__wrongServiceMenuClicked = true; return false;">Histórico Escolar Digital (parcial)</a></li>
              <li><a href="/NovaSecretaria/SolicitacaoServicos/ReimpressaoContrato" onclick="window.__wrongServiceMenuClicked = true; return false;">Contratos (2ª via)</a></li>
            </ul>
          </li>
          <li class="dropdown">
            <a id="informacoesAcademicasDp" href="#" class="dropdown-toggle">INFORMAÇÕES ACADÊMICAS</a>
            <ul class="dropdown-menu">
              <li class="dropdown menu-inscrevase sub-menu-drop">
                <a class="dropdown-toggle sub-menu">Documentos Online</a>
                <ul class="dropdown-menu">
                  <li><a id="AtestadoMatricula" onclick="window.open('/ImpressaoAtestadoMatricula.aspx?Param=ABC', '_blank'); return false;">Atestado de Matrícula</a></li>
                  <li><a id="HistoricoEscolar" onclick="window.open('/ImpressaoHistoricoEscolar.aspx?Param=ABC', '_blank'); return false;">Histórico Escolar p/ Simples Conferência</a></li>
                  <li><a href="/NovaSecretaria/ReimpressaoContrato/ReimpressaoContrato">Contratos (2ª via)</a></li>
                </ul>
              </li>
            </ul>
          </li>
        </ul>
      </div>
    </nav>`;

  const homeHtml = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Secretaria On-line</title></head>
<body>${menuNavHtml}<h1>Início</h1></body></html>`;

  const contratosHtml = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Histórico de Contratações</title></head>
<body>
  ${menuNavHtml}
  <h2>Histórico de Contratações de Serviços Via Web</h2>
  <div><span>Serie/Turma:</span><span>08/TURMA01</span></div>
  <table>
    <thead>
      <tr><th>Referência</th><th>Número</th><th>Código</th><th>Inclusão</th><th>Tipo</th></tr>
    </thead>
    <tbody>
      <tr onclick="window.open('/contrato-pdf-1.pdf', '_blank')">
        <td>2023/1</td><td>1000001</td><td>9999-98</td><td>01/02/2023</td><td>CALOURO ON LINE</td>
      </tr>
      <tr onclick="window.open('/contrato-html-2', '_blank')">
        <td>2026/2</td><td>1000002</td><td>9999-109</td><td>01/07/2026</td><td>ON LINE</td>
      </tr>
      <tr onclick="showSwal()">
        <td>2025/1</td><td>1000003</td><td>9999-103</td><td>01/01/2025</td><td>ON LINE</td>
      </tr>
    </tbody>
  </table>
  <div id="swal-host"></div>
  <script>
    function showSwal() {
      document.getElementById('swal-host').innerHTML =
        '<div class="swal2-popup"><div class="swal2-html-container">Contrato indisponível</div>' +
        '<button class="swal2-confirm" onclick="document.getElementById(\\'swal-host\\').innerHTML=\\'\\'">OK</button></div>';
    }
  </script>
</body></html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/NovaSecretaria/Home/Inicio') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(homeHtml);
      return;
    }
    if (req.url === '/NovaSecretaria/ReimpressaoContrato/ReimpressaoContrato') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(contratosHtml);
      return;
    }
    if (req.url.startsWith('/ImpressaoAtestadoMatricula.aspx')) {
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="atestado.pdf"',
        'Transfer-Encoding': 'chunked',
      });
      res.write(samplePdf, () => res.socket.destroy());
      return;
    }
    if (req.url.startsWith('/ImpressaoHistoricoEscolar.aspx')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body onload="window.print()"><h1>Histórico Escolar Simples</h1></body></html>');
      return;
    }
    if (req.url === '/contrato-pdf-1.pdf') {
      contrato1Attempts += 1;
      if (contrato1Attempts === 1) {
        res.writeHead(500);
        res.end('Erro transitório');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': samplePdf.length });
      res.end(samplePdf);
      return;
    }
    if (req.url === '/contrato-html-2') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body onload="window.print()"><h1>Contrato 2026/2</h1></body></html>');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  return { server, getContrato1Attempts: () => contrato1Attempts };
}

test('runDocumentosSecretaria baixa atestado, histórico e contratos versionados sem sobrescrever', async () => {
  const { server, getContrato1Attempts } = createSecretariaServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/NovaSecretaria/Home/Inicio`;
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-sec-docs-'));
  const fixedDate = new Date(2026, 11, 13, 15, 45, 0);

  const browser = await launchBrowser();
  const renderer = createHtmlPdfRenderer();

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await installPrintBlocker(context);
    const page = await context.newPage();
    await page.goto(baseUrl);

    const logs1 = [];
    const summary1 = await runDocumentosSecretaria({
      page,
      context,
      outputDir,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
      date: fixedDate,
      logger: {
        log: (m) => logs1.push(String(m)),
        warn: (m) => logs1.push(String(m)),
        error: (m) => logs1.push(String(m)),
      },
      delayMs: 0,
    });

    // 2 docs (Atestado + Histórico) + 3 contratos (2 baixados + 1 SweetAlert indisponível)
    assert.deepEqual(summary1, {
      total: 5,
      downloaded: 4,
      skippedExisting: 0,
      unavailable: 1,
      failed: 0,
    });
    assert.equal(getContrato1Attempts(), 2);

    assert.equal(
      isExistingValidPdf(path.join(outputDir, 'ATESTADO_DE_MATRICULA_08_2026-12-13.pdf')),
      true,
    );
    assert.equal(
      isExistingValidPdf(path.join(outputDir, 'HISTORICO_ESCOLAR_SIMPLES_08_2026-12-13.pdf')),
      true,
    );
    assert.equal(
      isExistingValidPdf(path.join(outputDir, 'CONTRATOS', 'CONTRATO_2023_1_1000001_2026-12-13.pdf')),
      true,
    );
    assert.equal(
      isExistingValidPdf(path.join(outputDir, 'CONTRATOS', 'CONTRATO_2026_2_1000002_2026-12-13.pdf')),
      true,
    );
    assert.equal(await page.evaluate(() => Boolean(window.__wrongServiceMenuClicked)), false);

    // 2ª execução na mesma data não sobrescreve e cria _2.pdf mantendo os dois
    await page.goto(baseUrl);
    const summary2 = await runDocumentosSecretaria({
      page,
      context,
      outputDir,
      renderHtmlToPdf: renderer.renderHtmlToPdf,
      date: fixedDate,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
      delayMs: 0,
    });

    assert.deepEqual(summary2, {
      total: 5,
      downloaded: 4,
      skippedExisting: 0,
      unavailable: 1,
      failed: 0,
    });
    assert.equal(
      isExistingValidPdf(path.join(outputDir, 'ATESTADO_DE_MATRICULA_08_2026-12-13_2.pdf')),
      true,
    );
    assert.equal(
      isExistingValidPdf(path.join(outputDir, 'CONTRATOS', 'CONTRATO_2023_1_1000001_2026-12-13_2.pdf')),
      true,
    );
  } finally {
    await renderer.close();
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
