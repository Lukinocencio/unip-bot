import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  sanitizeSegment,
  buildDisciplineKey,
  isValidPdfBuffer,
  isExistingValidPdf,
  resolveRowTarget,
} from '../src/naming.js';

test('buildDisciplineKey formata SEMESTRE_NOME_DISCIPLINA_CÓDIGO e remove caracteres inválidos do Windows', () => {
  assert.equal(buildDisciplineKey('FISICA PARA COMPUTACAO', '75B4', '01'), '01_FISICA_PARA_COMPUTACAO_75B4');
  assert.equal(buildDisciplineKey('INTERPRETAÇÃO E PROD TEXTOS', 'D277', '1'), '01_INTERPRETAÇÃO_E_PROD_TEXTOS_D277');
  assert.equal(buildDisciplineKey(' ../TOPICOS: WEB / API.. ', ' D86B. ', '02'), '02_TOPICOS_WEB_API_D86B');
  assert.equal(buildDisciplineKey('FISICA PARA COMPUTACAO', '75B4'), 'FISICA_PARA_COMPUTACAO_75B4');
  assert.equal(sanitizeSegment('CON'), '_CON');
});

test('isExistingValidPdf aceita apenas arquivos existentes com cabeçalho %PDF-', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-naming-'));
  const validPdf = path.join(tmpDir, 'ok.pdf');
  const emptyPdf = path.join(tmpDir, 'empty.pdf');
  const htmlFake = path.join(tmpDir, 'fake.pdf');

  fs.writeFileSync(validPdf, Buffer.from('%PDF-1.4\nconteudo'));
  fs.writeFileSync(emptyPdf, Buffer.alloc(0));
  fs.writeFileSync(htmlFake, '<html>erro</html>');

  assert.equal(isValidPdfBuffer(Buffer.from('%PDF-1.7')), true);
  assert.equal(isValidPdfBuffer(Buffer.from('<html>')), false);
  assert.equal(isExistingValidPdf(validPdf), true);
  assert.equal(isExistingValidPdf(emptyPdf), false);
  assert.equal(isExistingValidPdf(htmlFake), false);
  assert.equal(isExistingValidPdf(path.join(tmpDir, 'inexistente.pdf')), false);
});

test('resolveRowTarget trata colisão de mesmo código com validades distintas e retomada idempotente', () => {
  const baseDir = 'C:\\Desktop\\Planos de Ensino UNIP';
  const existingFiles = new Set([
    path.join(baseDir, '01_FISICA_PARA_COMPUTACAO_75B4', '01_FISICA_PARA_COMPUTACAO_75B4.pdf'),
  ]);
  const seenKeys = new Set();

  const first = resolveRowTarget(
    { serie: '01', disciplina: 'FISICA PARA COMPUTACAO', codigo: '75B4', validade: '2019/1 - 9999/9' },
    baseDir,
    seenKeys,
    (p) => existingFiles.has(p),
  );
  assert.equal(first.alreadyExists, true);
  assert.equal(
    first.pdfPath,
    path.join(baseDir, '01_FISICA_PARA_COMPUTACAO_75B4', '01_FISICA_PARA_COMPUTACAO_75B4.pdf'),
  );

  const second = resolveRowTarget(
    { serie: '01', disciplina: 'FISICA PARA COMPUTACAO', codigo: '75B4', validade: '2016/1 - 2018/2' },
    baseDir,
    seenKeys,
    (p) => existingFiles.has(p),
  );
  assert.equal(second.alreadyExists, false);
  assert.equal(
    second.pdfPath,
    path.join(baseDir, '01_FISICA_PARA_COMPUTACAO_75B4', '01_FISICA_PARA_COMPUTACAO_75B4_2016_1_2018_2.pdf'),
  );

  const third = resolveRowTarget(
    { serie: '01', disciplina: 'FISICA PARA COMPUTACAO', codigo: '75B4', validade: '2016/1 - 2018/2' },
    baseDir,
    seenKeys,
    (p) => existingFiles.has(p),
  );
  assert.equal(
    third.pdfPath,
    path.join(baseDir, '01_FISICA_PARA_COMPUTACAO_75B4', '01_FISICA_PARA_COMPUTACAO_75B4_2016_1_2018_2_2.pdf'),
  );
});
