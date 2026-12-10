import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright-core';
import {
  extractVisibleRows,
  triggerRowPrintClick,
  goToNextPageIfAvailable,
} from '../src/modules/planos-ensino/table-reader.js';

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

function createMockServer() {
  const htmlMain = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Conteúdo Programático</title></head>
<body>
  <div id="grid_wrapper" class="dataTables_wrapper">
    <table style="display:none">
      <thead><tr><th></th><th>Série</th><th>Código</th><th>Disciplina</th><th>Validade</th></tr></thead>
      <tbody><tr><td></td><td>00</td><td>HIDE</td><td>OCULTA</td><td>2020</td></tr></tbody>
    </table>
    <table id="tabela-planos">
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
          <td><a href="#" class="btn-print" onclick="window.__clickedRow = '75B4'; return false;"><i class="fa fa-print"></i></a></td>
          <td>01</td>
          <td>75B4</td>
          <td>FISICA PARA COMPUTACAO</td>
          <td>2019/1 - 9999/9</td>
        </tr>
      </tbody>
    </table>
    <div class="dataTables_paginate paging_two_button">
      <a class="paginate_disabled_previous" id="grid_previous">Anterior</a>
      <a class="paginate_enabled_next" id="grid_next" onclick="nextPage(); return false;">Próximo</a>
    </div>
  </div>
  <script>
    function nextPage() {
      var btn = document.getElementById('grid_next');
      if (btn.classList.contains('paginate_disabled_next')) return;
      document.getElementById('tbody-planos').innerHTML =
        '<tr>' +
          '<td><a href="#" class="btn-print" onclick="window.__clickedRow = \\'J09B\\'; return false;"><i class="fa fa-print"></i></a></td>' +
          '<td>02</td>' +
          '<td>J09B</td>' +
          '<td>ALGORITMOS E ESTRUTURA DE DADOS</td>' +
          '<td>2020/1 - 9999/9</td>' +
        '</tr>';
      btn.className = 'paginate_disabled_next';
    }
  </script>
</body>
</html>`;

  const htmlEmpty = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>Vazia</title></head>
<body>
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
    <tbody>
      <tr>
        <td colspan="5" class="dataTables_empty">Nenhum registro encontrado</td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;

  return http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(req.url === '/vazia' ? htmlEmpty : htmlMain);
  });
}

test('extractVisibleRows, triggerRowPrintClick e goToNextPageIfAvailable percorrem DataTables 1.9.4', async () => {
  const server = createMockServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await launchBrowser();

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(baseUrl);

    const page1Rows = await extractVisibleRows(page);
    assert.deepEqual(page1Rows, [
      {
        rowIndex: 0,
        serie: '01',
        codigo: '75B4',
        disciplina: 'FISICA PARA COMPUTACAO',
        validade: '2019/1 - 9999/9',
        signature: '01|75B4|FISICA PARA COMPUTACAO|2019/1 - 9999/9',
      },
    ]);

    await triggerRowPrintClick(page, 0);
    assert.equal(await page.evaluate(() => window.__clickedRow), '75B4');

    const moved = await goToNextPageIfAvailable(page);
    assert.equal(moved, true);

    const page2Rows = await extractVisibleRows(page);
    assert.equal(page2Rows.length, 1);
    assert.equal(page2Rows[0].codigo, 'J09B');

    const movedAgain = await goToNextPageIfAvailable(page);
    assert.equal(movedAgain, false);

    await page.goto(`${baseUrl}/vazia`);
    const emptyRows = await extractVisibleRows(page);
    assert.deepEqual(emptyRows, []);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
