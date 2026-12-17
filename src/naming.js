import fs from 'node:fs';
import path from 'node:path';

const WINDOWS_RESERVED_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/;
const DANGEROUS_EXTENSIONS = new Set(['.exe', '.bat', '.cmd', '.ps1', '.vbs', '.msi', '.scr', '.com']);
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

/**
 * Extrai código e nome da disciplina a partir de cabeçalhos do AVA ou Disciplina On-line.
 */
export function parseDisciplineHeader(rawText) {
  let cleaned = String(rawText ?? '')
    .replace(/^\s*você\s+está\s+em\s*:\s*/i, '')
    .replace(/\s*[-–—]?\s*on-line\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  const avaMatch = cleaned.match(/^([A-Z0-9]{3,8})(?:_[A-Z0-9_]+)?\s*:\s*(.+)$/i);
  if (avaMatch) {
    const codigo = sanitizeSegment(avaMatch[1]);
    const disciplina = sanitizeSegment(avaMatch[2]);
    const key = buildDisciplineKey(disciplina || 'DISCIPLINA', codigo);
    return { codigo, disciplina, key };
  }

  const onlineMatch = cleaned.match(/^([A-Z0-9]{3,8})\s*[-–—]\s*(.+)$/i);
  if (onlineMatch) {
    const codigo = sanitizeSegment(onlineMatch[1]);
    const disciplina = sanitizeSegment(onlineMatch[2]);
    const key = buildDisciplineKey(disciplina || 'DISCIPLINA', codigo);
    return { codigo, disciplina, key };
  }

  const fallback = sanitizeSegment(cleaned) || 'DISCIPLINA';
  return { codigo: '', disciplina: fallback, key: fallback };
}

/**
 * Sanitiza um nome de arquivo preservando extensão segura em minúsculas e bloqueando path traversal.
 */
export function sanitizeFileName(rawName, fallbackExt = '') {
  let text = String(rawName ?? '')
    .split(/[?#]/)[0]
    .replace(/\\/g, '/');
  try {
    text = decodeURIComponent(text);
  } catch {
    // Mantém texto original se percentual estiver malformado
  }

  const base = path.posix.basename(text).trim();
  const extMatch = base.match(/^(.*?)(\.[a-zA-Z0-9]{1,8})$/);

  let rawStem = base;
  let ext = '';
  if (extMatch) {
    rawStem = extMatch[1];
    ext = extMatch[2].toLowerCase();
  } else if (fallbackExt) {
    const normExt = String(fallbackExt).trim().toLowerCase();
    ext = normExt.startsWith('.') ? normExt : `.${normExt}`;
  }

  if (DANGEROUS_EXTENSIONS.has(ext)) {
    ext = '.bin';
  }

  const safeStem = sanitizeSegment(rawStem) || 'ARQUIVO';
  return `${safeStem}${ext}`;
}

/**
 * Valida se o arquivo em disco existe e é íntegro (%PDF- para PDF; tamanho > 0 para demais formatos).
 */
export function isExistingValidFile(filePath) {
  if (String(filePath || '').toLowerCase().endsWith('.pdf')) {
    return isExistingValidPdf(filePath);
  }
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/**
 * Resolve nome e caminho único dentro de uma pasta para evitar sobrescrita em colisões.
 */
export function resolveUniqueFilePath(dirPath, rawFileName, usedPathsSet = new Set(), fallbackExt = '') {
  const safeName = sanitizeFileName(rawFileName, fallbackExt);
  const parsed = path.posix.parse(safeName);
  const stem = parsed.name;
  const ext = parsed.ext;

  let candidateName = safeName;
  let candidatePath = path.join(dirPath, candidateName);
  let counter = 2;
  while (usedPathsSet.has(candidatePath.toLowerCase())) {
    candidateName = `${stem}_${counter}${ext}`;
    candidatePath = path.join(dirPath, candidateName);
    counter += 1;
  }

  usedPathsSet.add(candidatePath.toLowerCase());
  return {
    fileName: candidateName,
    filePath: candidatePath,
    alreadyExists: isExistingValidFile(candidatePath),
  };
}

/**
 * Formata uma data no padrão AAAA-MM-DD.
 */
function formatDateStamp(date = new Date()) {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Resolve caminho de PDF versionado por data (AAAA-MM-DD) e partes opcionais, sem sobrescrever existentes.
 */
export function resolveVersionedPdfPath(
  dirPath,
  parts,
  { date = new Date(), existsFn = (p) => fs.existsSync(p) } = {},
) {
  const dateStamp = formatDateStamp(date);

  const cleanParts = (Array.isArray(parts) ? parts : [parts])
    .map((p) => sanitizeSegment(p))
    .filter(Boolean);

  const baseStem = [...cleanParts, dateStamp].filter(Boolean).join('_') || `DOCUMENTO_${dateStamp}`;

  let fileName = `${baseStem}.pdf`;
  let filePath = path.join(dirPath, fileName);
  let counter = 2;

  while (existsFn(filePath)) {
    fileName = `${baseStem}_${counter}.pdf`;
    filePath = path.join(dirPath, fileName);
    counter += 1;
  }

  return { fileName, filePath };
}

/**
 * Resolve caminho de PDF datado (NOME_AAAA-MM-DD.pdf) com checagem idempotente e desduplicação na execução.
 */
export function resolveDatedPdfTarget(
  dirPath,
  parts,
  { date = new Date(), usedPathsSet = new Set(), existsCheck = isExistingValidPdf } = {},
) {
  const dateStamp = formatDateStamp(date);

  const cleanParts = (Array.isArray(parts) ? parts : [parts])
    .map((p) => sanitizeSegment(p))
    .filter(Boolean);

  const baseStem = [...cleanParts, dateStamp].filter(Boolean).join('_') || `DOCUMENTO_${dateStamp}`;

  let fileName = `${baseStem}.pdf`;
  let filePath = path.join(dirPath, fileName);
  let counter = 2;

  while (usedPathsSet.has(filePath.toLowerCase())) {
    fileName = `${baseStem}_${counter}.pdf`;
    filePath = path.join(dirPath, fileName);
    counter += 1;
  }

  usedPathsSet.add(filePath.toLowerCase());
  return {
    fileName,
    filePath,
    alreadyExists: Boolean(existsCheck(filePath)),
  };
}
