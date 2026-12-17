import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  writeFileAtomically,
  inferExtensionFromContentType,
  extractSuggestedFileName,
  downloadAuthenticatedUrl,
  injectBaseHref,
  resolveHttpUrl,
} from '../src/core/downloader.js';

function createFakeContext(cookiesByHost = {}) {
  return {
    async cookies(url) {
      const host = new URL(url).hostname;
      return cookiesByHost[host] || [];
    },
  };
}

test('writeFileAtomically valida %PDF- para PDFs, rejeita vazios e grava outros formatos atomicamente', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-dl-atomic-'));
  const docxPath = path.join(tmpDir, 'anexo.docx');
  const pdfPath = path.join(tmpDir, 'livro.pdf');

  assert.throws(() => writeFileAtomically(docxPath, Buffer.alloc(0)), /vazio/i);
  assert.throws(() => writeFileAtomically(pdfPath, Buffer.from('<html>erro</html>')), /%PDF-/);

  writeFileAtomically(docxPath, Buffer.from('PK\x03\x04conteudo-docx'));
  assert.equal(fs.existsSync(docxPath), true);

  writeFileAtomically(pdfPath, Buffer.from('%PDF-1.4\n%%EOF\n'));
  assert.equal(fs.existsSync(pdfPath), true);
});

test('inferExtensionFromContentType e extractSuggestedFileName resolvem Content-Disposition UTF-8 e fallback', () => {
  assert.equal(inferExtensionFromContentType('application/pdf; charset=binary'), '.pdf');
  assert.equal(
    inferExtensionFromContentType('application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    '.docx',
  );
  assert.equal(inferExtensionFromContentType('image/jpeg'), '.jpg');
  assert.equal(inferExtensionFromContentType('text/plain; charset=utf-8'), '.txt');

  assert.equal(
    extractSuggestedFileName('https://ava.ead.unip.br/bbcswebdav/arquivo?id=1', {
      'content-disposition': "attachment; filename*=UTF-8''Livro-Texto%20-%20Unidade%20I.pdf",
      'content-type': 'application/pdf',
    }),
    'Livro-Texto - Unidade I.pdf',
  );

  assert.equal(
    extractSuggestedFileName('https://online.unip.br/anexo/42', {
      'content-type': 'image/png',
    }),
    '42.png',
  );
});

test('downloadAuthenticatedUrl baixa .docx, .jpg, .txt, PDF chunked truncado e bloqueia HTML/redirect externo', async () => {
  const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  let hostBReceivedCookie = null;

  const serverA = http.createServer((req, res) => {
    if (req.url === '/anexo.docx') {
      assert.equal(req.headers.cookie, 'session=secretA');
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': 'attachment; filename="Guia_Estudo.docx"',
      });
      res.end(Buffer.from('PK\x03\x04docx-body'));
      return;
    }
    if (req.url === '/imagem') {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      res.end(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
      return;
    }
    if (req.url === '/notas.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Resumo da aula 1');
      return;
    }
    if (req.url === '/iis-chunked.pdf') {
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Transfer-Encoding': 'chunked' });
      res.write(samplePdf, () => res.socket.destroy());
      return;
    }
    if (req.url === '/login-html.pdf') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body>Faça login</body></html>');
      return;
    }
    if (req.url === '/redirect-externo') {
      const { port: portB } = serverB.address();
      res.writeHead(302, { Location: `http://localhost:${portB}/publico.txt` });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const serverB = http.createServer((req, res) => {
    hostBReceivedCookie = req.headers.cookie || null;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ok-externo');
  });

  await new Promise((resolve) => serverA.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => serverB.listen(0, '127.0.0.1', resolve));

  try {
    const { port: portA } = serverA.address();
    const context = createFakeContext({
      '127.0.0.1': [{ name: 'session', value: 'secretA' }],
      localhost: [],
    });

    const docx = await downloadAuthenticatedUrl(context, `http://127.0.0.1:${portA}/anexo.docx`);
    assert.equal(docx.suggestedFileName, 'Guia_Estudo.docx');
    assert.ok(docx.buffer.toString().includes('docx-body'));

    const jpg = await downloadAuthenticatedUrl(context, `http://127.0.0.1:${portA}/imagem`);
    assert.equal(jpg.suggestedFileName, 'imagem.jpg');
    assert.equal(jpg.buffer[0], 0xff);

    const txt = await downloadAuthenticatedUrl(context, `http://127.0.0.1:${portA}/notas.txt`);
    assert.equal(txt.buffer.toString('utf8'), 'Resumo da aula 1');

    const pdf = await downloadAuthenticatedUrl(context, `http://127.0.0.1:${portA}/iis-chunked.pdf`, {
      expectPdf: true,
    });
    assert.ok(pdf.buffer.subarray(0, 5).equals(Buffer.from('%PDF-')));

    await assert.rejects(
      downloadAuthenticatedUrl(context, `http://127.0.0.1:${portA}/login-html.pdf`, { expectPdf: true }),
      /HTML/i,
    );

    const redir = await downloadAuthenticatedUrl(context, `http://127.0.0.1:${portA}/redirect-externo`);
    assert.equal(redir.buffer.toString('utf8'), 'ok-externo');
    assert.equal(hostBReceivedCookie, null);

    await assert.rejects(downloadAuthenticatedUrl(context, 'file:///C:/Windows/win.ini'), /protocolo/i);
  } finally {
    await new Promise((resolve) => serverA.close(resolve));
    await new Promise((resolve) => serverB.close(resolve));
  }
});

test('injectBaseHref aceita apenas http/https e escapa caracteres especiais contra injeção HTML', () => {
  const html = '<html><head><title>Doc</title></head><body>ok</body></html>';

  const safeOut = injectBaseHref(html, 'https://sec2.unip.br/app?a=1&b="><script>');
  assert.ok(!safeOut.includes('<script>'));
  assert.ok(safeOut.includes('<base href="https://sec2.unip.br/app?a=1&amp;b=%22%3E%3Cscript%3E">') ||
    safeOut.includes('&quot;&gt;&lt;script&gt;'));

  assert.equal(injectBaseHref(html, 'javascript:alert(1)'), html);
  assert.equal(injectBaseHref(html, 'file:///C:/Windows/win.ini'), html);
  assert.equal(injectBaseHref(html, 'data:text/html,<script>alert(1)</script>'), html);
});

test('resolveHttpUrl permite apenas http/https e descarta esquemas perigosos ou URLs inválidas', () => {
  const base = 'https://online.unip.br/disciplina/lista';
  assert.equal(resolveHttpUrl('/conteudo/detalhes/1', base), 'https://online.unip.br/conteudo/detalhes/1');
  assert.equal(resolveHttpUrl('http://127.0.0.1:8080/doc.pdf', base), 'http://127.0.0.1:8080/doc.pdf');
  assert.equal(resolveHttpUrl('javascript:void(0)', base), '');
  assert.equal(resolveHttpUrl('data:text/html,hi', base), '');
  assert.equal(resolveHttpUrl('file:///C:/Windows/win.ini', base), '');
  assert.equal(resolveHttpUrl('#', base), '');
  assert.equal(resolveHttpUrl('http://[::invalid', base), '');
});
