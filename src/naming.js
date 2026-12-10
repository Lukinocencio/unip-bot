import fs from 'node:fs';
import path from 'node:path';

const WINDOWS_RESERVED_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/;
const PDF_HEADER = Buffer.from('%PDF-');

/**
 * Sanitiza um segmento de nome de arquivo/pasta para Windows, preservando letras Unicode.
 */
export function sanitizeSegment(value) {
  const cleaned = String(value ?? '')
    .normalize('NFC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+|_+$/g, '');

  if (WINDOWS_RESERVED_NAMES.test(cleaned)) {
    return `_${cleaned}`;
  }
  return cleaned;
}

/**
 * Gera a chave canônica [<SEMESTRE>_]<NOME_DISCIPLINA>_<CÓDIGO>.
 */
export function buildDisciplineKey(disciplina, codigo, serie = '') {
  const rawSerie = sanitizeSegment(serie);
  const seriePart = /^\d+$/.test(rawSerie) ? rawSerie.padStart(2, '0') : rawSerie;
  const discPart = sanitizeSegment(disciplina);
  const codePart = sanitizeSegment(codigo);
  const parts = [seriePart, discPart, codePart].filter(Boolean);

  if (parts.length === 0) {
    throw new Error('Disciplina e código inválidos para gerar chave de arquivo.');
  }
  return parts.join('_');
}

/**
 * Verifica se o buffer possui cabeçalho PDF (%PDF-).
 */
export function isValidPdfBuffer(buffer) {
  if (!buffer || buffer.length < PDF_HEADER.length) {
    return false;
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  return buf.subarray(0, PDF_HEADER.length).equals(PDF_HEADER);
}

/**
 * Verifica em disco se o arquivo existe e começa com %PDF-.
 */
export function isExistingValidPdf(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(PDF_HEADER.length);
    const bytesRead = fs.readSync(fd, head, 0, PDF_HEADER.length, 0);
    return bytesRead === PDF_HEADER.length && head.equals(PDF_HEADER);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignora erro de fechamento
      }
    }
  }
}

/**
 * Resolve pasta, caminho de PDF e colisão de validade de forma determinística e idempotente.
 */
export function resolveRowTarget(row, baseOutputDir, seenKeys, existsCheck = isExistingValidPdf) {
  const key = buildDisciplineKey(row.disciplina, row.codigo, row.serie);
  const folderPath = path.join(baseOutputDir, key);

  let fileStem;
  if (!seenKeys.has(key)) {
    fileStem = key;
  } else {
    const valSeg = sanitizeSegment(row.validade ?? '');
    const baseCandidate = valSeg ? `${key}_${valSeg}` : `${key}_2`;
    fileStem = baseCandidate;
    let counter = 2;
    while (seenKeys.has(fileStem)) {
      fileStem = `${baseCandidate}_${counter}`;
      counter += 1;
    }
  }

  seenKeys.add(key);
  seenKeys.add(fileStem);

  const pdfPath = path.join(folderPath, `${fileStem}.pdf`);
  const alreadyExists = Boolean(existsCheck(pdfPath));

  return {
    key,
    folderPath,
    pdfPath,
    alreadyExists,
  };
}
