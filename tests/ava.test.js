import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { isExistingValidPdf } from '../src/naming.js';
import { runAva } from '../src/modules/ava/runner.js';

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

function createAvaServer() {
  const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  let slide2Attempts = 0;

  const tab25Html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>UNIP AVA</title></head>
<body>
  <div id="module:_1_1" class="portlet">
    <h2 class="portletTitle">MINHAS DISCIPLINAS</h2>
    <div id="courses-ajax">Carregando...</div>
  </div>
  <div id="module:_2_1" class="portlet">
    <h2 class="portletTitle">MINHAS COMUNIDADES</h2>
    <ul>
      <li><a href="/webapps/blackboard/execute/launcher?type=Organization&id=_99_1">Universidade Paulista</a></li>
    </ul>
  </div>
  <script>
    setTimeout(function () {
      document.getElementById('courses-ajax').innerHTML =
        '<ul>' +
          '<li><a href="/webapps/blackboard/execute/launcher?type=Course&id=_478210_1">53A1_13701_20262: ÁLGEBRA LINEAR PARA COMPUTAÇÃO</a></li>' +
          '<li><a href="/webapps/blackboard/execute/launcher?type=Course&id=_478299_1">J984_13701_20262: QUALIDADE DE SOFTWARE</a></li>' +
        '</ul>';
    }, 150);
  </script>
</body></html>`;

  const course1Home = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Álgebra Linear</title></head>
<body>
  <ul id="courseMenuPalette_contents">
    <li><a href="/webapps/blackboard/execute/announcement?course_id=_478210_1">Avisos</a></li>
    <li><a href="/webapps/blackboard/content/listContent.jsp?course_id=_478210_1&content_id=_5354858_1">Conteúdo</a></li>
  </ul>
</body></html>`;

  const course1Content = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Conteúdo</title></head>
<body>
  <ul id="content_listContainer">
    <li id="item_u1">
      <div class="item"><h3>UNIDADE I</h3></div>
      <div class="details">
        <a href="/bbcswebdav/pid-1-dt-content-rid-10_1/institution/Livro-Texto%20-%20Unidade%20I.pdf" target="_blank">LIVRO-TEXTO (LT)</a>
        <a href="/bbcswebdav/pid-1-dt-content-rid-11_1/institution/Slide%20-%20Unidade%20I.pdf" target="_blank">SLIDES DE AULA</a>
        <a href="/bbcswebdav/pid-1-dt-content-rid-12_1/institution/videoaula01.mp4" target="_blank">VIDEOAULA 01</a>
      </div>
    </li>
    <li id="item_q1">
      <div class="item"><h3><a href="/webapps/assessment/take/launch.jsp?id=1">QUESTIONÁRIO UNIDADE I</a></h3></div>
    </li>
    <li id="item_u2">
      <div class="item"><h3><a href="/webapps/blackboard/content/listContent.jsp?course_id=_478210_1&content_id=_5359999_1">UNIDADE II</a></h3></div>
    </li>
  </ul>
</body></html>`;

  const course1Unidade2 = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Unidade II</title></head>
<body>
  <ul id="content_listContainer">
    <li id="item_u2_lt">
      <div class="item"><h3><a href="/bbcswebdav/pid-2-dt-content-rid-20_1/institution/Livro-Texto%20-%20Unidade%20II.pdf">Livro-Texto - Unidade II</a></h3></div>
    </li>
    <li id="item_u2_sl">
      <div class="item"><h3><a href="/bbcswebdav/pid-2-dt-content-rid-21_1/institution/Slide%20-%20Unidade%20II.pdf">Slides de Aula - Unidade II</a></h3></div>
    </li>
    <li id="item_u2_vid">
      <div class="item"><h3><a href="/bbcswebdav/pid-2-dt-content-rid-22_1/institution/video01.mp4">Videoaula 01</a></h3></div>
    </li>
  </ul>
</body></html>`;

  const course2Content = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Qualidade</title></head>
<body>
  <ul id="courseMenuPalette_contents">
    <li><a href="/webapps/blackboard/content/listContent.jsp?course_id=_478299_1&content_id=_111_1">Conteúdo</a></li>
  </ul>
  <ul id="content_listContainer">
    <li id="item_aviso"><div class="item"><h3>Plano de Ensino</h3></div></li>
  </ul>
</body></html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/tab25') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(tab25Html);
      return;
    }
    if (req.url === '/webapps/blackboard/execute/launcher?type=Course&id=_478210_1') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(course1Home);
      return;
    }
    if (req.url === '/webapps/blackboard/execute/launcher?type=Course&id=_478299_1') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(course2Content);
      return;
    }
    if (req.url === '/webapps/blackboard/content/listContent.jsp?course_id=_478210_1&content_id=_5354858_1') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(course1Content);
      return;
    }
    if (req.url === '/webapps/blackboard/content/listContent.jsp?course_id=_478210_1&content_id=_5359999_1') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(course1Unidade2);
      return;
    }
    if (req.url === '/webapps/blackboard/content/listContent.jsp?course_id=_478299_1&content_id=_111_1') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(course2Content);
      return;
    }
    if (req.url.startsWith('/bbcswebdav/') && req.url.endsWith('.pdf')) {
      if (req.url.includes('Slide%20-%20Unidade%20II.pdf')) {
        slide2Attempts += 1;
        if (slide2Attempts === 1) {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('Erro temporário');
          return;
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': samplePdf.length });
      res.end(samplePdf);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  return { server, getSlide2Attempts: () => slide2Attempts };
}

test('runAva baixa Livro-Texto e Slides por Unidade, ignora videoaula/questionário/comunidade e é idempotente', async () => {
  const { server, getSlide2Attempts } = createAvaServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/tab25`;
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-ava-out-'));

  const browser = await launchBrowser();

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(baseUrl);
    await page.waitForSelector('a[href*="type=Course"]');

    const logs1 = [];
    const summary1 = await runAva({
      page,
      context,
      outputDir,
      logger: {
        log: (m) => logs1.push(String(m)),
        warn: (m) => logs1.push(String(m)),
        error: (m) => logs1.push(String(m)),
      },
      delayMs: 0,
    });

    // Curso 1: 4 PDFs (U1: LT + Slide; U2: LT + Slide); Curso 2: 1 indisponível
    assert.deepEqual(summary1, {
      total: 5,
      downloaded: 4,
      skippedExisting: 0,
      unavailable: 1,
      failed: 0,
    });
    assert.equal(getSlide2Attempts(), 2);

    const course1Dir = path.join(outputDir, 'ÁLGEBRA_LINEAR_PARA_COMPUTAÇÃO_53A1');
    assert.equal(isExistingValidPdf(path.join(course1Dir, 'UNIDADE_I', 'LIVRO_TEXTO_UNIDADE_I.pdf')), true);
    assert.equal(isExistingValidPdf(path.join(course1Dir, 'UNIDADE_I', 'SLIDE_UNIDADE_I.pdf')), true);
    assert.equal(isExistingValidPdf(path.join(course1Dir, 'UNIDADE_II', 'LIVRO_TEXTO_UNIDADE_II.pdf')), true);
    assert.equal(isExistingValidPdf(path.join(course1Dir, 'UNIDADE_II', 'SLIDE_UNIDADE_II.pdf')), true);
    assert.equal(fs.existsSync(path.join(outputDir, 'UNIVERSIDADE_PAULISTA')), false);

    await page.goto(baseUrl);
    await page.waitForSelector('a[href*="type=Course"]');
    const logs2 = [];
    const summary2 = await runAva({
      page,
      context,
      outputDir,
      logger: {
        log: (m) => logs2.push(String(m)),
        warn: (m) => logs2.push(String(m)),
        error: (m) => logs2.push(String(m)),
      },
      delayMs: 0,
    });

    assert.deepEqual(summary2, {
      total: 5,
      downloaded: 0,
      skippedExisting: 4,
      unavailable: 1,
      failed: 0,
    });
    assert.match(logs1.join('\n'), /\[INDISPONÍVEL\]/);
    assert.match(logs2.join('\n'), /\[JÁ EXISTE\]/);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
