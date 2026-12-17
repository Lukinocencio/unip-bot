import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  sanitizeSegment,
  buildDisciplineKey,
  parseDisciplineHeader,
  sanitizeFileName,
  isValidPdfBuffer,
  isExistingValidPdf,
  isExistingValidFile,
  resolveUniqueFilePath,
  resolveVersionedPdfPath,
  resolveDatedPdfTarget,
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

test('parseDisciplineHeader extrai código e disciplina do AVA e Disciplina On-line', () => {
  assert.deepEqual(parseDisciplineHeader('53A1_13701_20262: ÁLGEBRA LINEAR PARA COMPUTAÇÃO'), {
    codigo: '53A1',
    disciplina: 'ÁLGEBRA_LINEAR_PARA_COMPUTAÇÃO',
    key: 'ÁLGEBRA_LINEAR_PARA_COMPUTAÇÃO_53A1',
  });

  assert.deepEqual(parseDisciplineHeader('VOCÊ ESTÁ EM: D21F - TÓP ATUAÇÃO PROFISSIONAL - CC - On-line'), {
    codigo: 'D21F',
    disciplina: 'TÓP_ATUAÇÃO_PROFISSIONAL_CC',
    key: 'TÓP_ATUAÇÃO_PROFISSIONAL_CC_D21F',
  });

  assert.deepEqual(parseDisciplineHeader('  53A1 – ALGEBRA LINEAR  '), {
    codigo: '53A1',
    disciplina: 'ALGEBRA_LINEAR',
    key: 'ALGEBRA_LINEAR_53A1',
  });

  assert.deepEqual(parseDisciplineHeader('Introdução Geral'), {
    codigo: '',
    disciplina: 'INTRODUÇÃO_GERAL',
    key: 'INTRODUÇÃO_GERAL',
  });
});

test('sanitizeFileName bloqueia path traversal, nomes reservados e extensões executáveis', () => {
  assert.equal(sanitizeFileName('Livro-Texto - Unidade I.pdf'), 'LIVRO_TEXTO_UNIDADE_I.pdf');
  assert.equal(sanitizeFileName('../../CON.docx'), '_CON.docx');
  assert.equal(sanitizeFileName('folder\\%C3%81lgebra%20Linear.pdf?download=1#top'), 'ÁLGEBRA_LINEAR.pdf');
  assert.equal(sanitizeFileName('apostila', '.pdf'), 'APOSTILA.pdf');
  assert.equal(sanitizeFileName('script.exe'), 'SCRIPT.bin');
  assert.equal(sanitizeFileName('run.ps1'), 'RUN.bin');
  assert.equal(sanitizeFileName('...'), 'ARQUIVO');
});

test('isExistingValidFile valida %PDF- para PDFs e tamanho > 0 para outros formatos', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-file-valid-'));
  const validPdf = path.join(tmpDir, 'doc.PDF');
  const badPdf = path.join(tmpDir, 'bad.pdf');
  const validDocx = path.join(tmpDir, 'lista.docx');
  const emptyTxt = path.join(tmpDir, 'vazio.txt');

  fs.writeFileSync(validPdf, Buffer.from('%PDF-1.4\nok'));
  fs.writeFileSync(badPdf, Buffer.from('<html>erro</html>'));
  fs.writeFileSync(validDocx, Buffer.from('PK\x03\x04conteudo'));
  fs.writeFileSync(emptyTxt, Buffer.alloc(0));

  assert.equal(isExistingValidFile(validPdf), true);
  assert.equal(isExistingValidFile(badPdf), false);
  assert.equal(isExistingValidFile(validDocx), true);
  assert.equal(isExistingValidFile(emptyTxt), false);
  assert.equal(isExistingValidFile(tmpDir), false);
  assert.equal(isExistingValidFile(path.join(tmpDir, 'nao-existe.txt')), false);
});

test('resolveUniqueFilePath gera nomes únicos e detecta arquivo válido existente', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-unique-'));
  const existing = path.join(tmpDir, 'LISTA_01.docx');
  fs.writeFileSync(existing, Buffer.from('PK\x03\x04ok'));

  const used = new Set();
  const r1 = resolveUniqueFilePath(tmpDir, 'lista 01.docx', used);
  assert.equal(r1.fileName, 'LISTA_01.docx');
  assert.equal(r1.filePath, existing);
  assert.equal(r1.alreadyExists, true);

  const r2 = resolveUniqueFilePath(tmpDir, 'Lista-01.DOCX', used);
  assert.equal(r2.fileName, 'LISTA_01_2.docx');
  assert.equal(r2.alreadyExists, false);

  const r3 = resolveUniqueFilePath(tmpDir, 'lista 01.docx', used);
  assert.equal(r3.fileName, 'LISTA_01_3.docx');
  assert.equal(r3.alreadyExists, false);
});

test('resolveVersionedPdfPath versiona por data e semestre sem sobrescrever existentes', () => {
  const dir = 'C:\\Desktop\\Documentos Secretaria UNIP';
  const fixedDate = new Date(2026, 11, 13, 15, 30, 0);
  const existing = new Set([
    path.join(dir, 'ATESTADO_DE_MATRICULA_08_2026-12-13.pdf'),
    path.join(dir, 'ATESTADO_DE_MATRICULA_08_2026-12-13_2.pdf'),
  ]);

  const p1 = resolveVersionedPdfPath(dir, ['ATESTADO DE MATRICULA', '08'], {
    date: fixedDate,
    existsFn: () => false,
  });
  assert.equal(p1.fileName, 'ATESTADO_DE_MATRICULA_08_2026-12-13.pdf');
  assert.equal(p1.filePath, path.join(dir, 'ATESTADO_DE_MATRICULA_08_2026-12-13.pdf'));

  const pNoSem = resolveVersionedPdfPath(dir, ['ATESTADO DE MATRICULA', ''], {
    date: fixedDate,
    existsFn: () => false,
  });
  assert.equal(pNoSem.fileName, 'ATESTADO_DE_MATRICULA_2026-12-13.pdf');

  const pContrato = resolveVersionedPdfPath(dir, ['CONTRATO', '2023/1', '1000001'], {
    date: fixedDate,
    existsFn: () => false,
  });
  assert.equal(pContrato.fileName, 'CONTRATO_2023_1_1000001_2026-12-13.pdf');

  const pVersionado = resolveVersionedPdfPath(dir, ['ATESTADO DE MATRICULA', '08'], {
    date: fixedDate,
    existsFn: (p) => existing.has(p),
  });
  assert.equal(pVersionado.fileName, 'ATESTADO_DE_MATRICULA_08_2026-12-13_3.pdf');
});

test('resolveDatedPdfTarget gera NOME_AAAA-MM-DD.pdf, detecta PDF válido existente e evita colisões na execução', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-dated-'));
  const fixedDate = new Date(2026, 11, 14, 15, 10, 0);

  const validExisting = path.join(tmpDir, 'RELATÓRIO_DE_ATIVIDADES_EMPRESA_2026-12-14.pdf');
  fs.writeFileSync(validExisting, Buffer.from('%PDF-1.4\nok'));

  const corruptedExisting = path.join(tmpDir, 'MANUAL_DE_ORIENTAÇÃO_2026-12-14.pdf');
  fs.writeFileSync(corruptedExisting, Buffer.from('<html>erro</html>'));

  const used = new Set();

  const t1 = resolveDatedPdfTarget(tmpDir, ['Relatório de Atividades - Empresa'], {
    date: fixedDate,
    usedPathsSet: used,
  });
  assert.equal(t1.fileName, 'RELATÓRIO_DE_ATIVIDADES_EMPRESA_2026-12-14.pdf');
  assert.equal(t1.filePath, validExisting);
  assert.equal(t1.alreadyExists, true);

  const t2 = resolveDatedPdfTarget(tmpDir, ['Relatório de Atividades - Empresa'], {
    date: fixedDate,
    usedPathsSet: used,
  });
  assert.equal(t2.fileName, 'RELATÓRIO_DE_ATIVIDADES_EMPRESA_2026-12-14_2.pdf');
  assert.equal(t2.alreadyExists, false);

  const t3 = resolveDatedPdfTarget(tmpDir, ['Manual de Orientação'], {
    date: fixedDate,
    usedPathsSet: used,
  });
  assert.equal(t3.fileName, 'MANUAL_DE_ORIENTAÇÃO_2026-12-14.pdf');
  assert.equal(t3.alreadyExists, false);

  const tTraversal = resolveDatedPdfTarget(tmpDir, ['../../CON: Teste?'], {
    date: fixedDate,
    usedPathsSet: used,
  });
  assert.equal(tTraversal.fileName, 'CON_TESTE_2026-12-14.pdf');
  assert.equal(path.dirname(tTraversal.filePath), tmpDir);
});
