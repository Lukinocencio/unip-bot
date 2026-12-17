import path from 'node:path';
import { resolveVersionedPdfPath } from '../../naming.js';
import { captureRowPdf } from '../planos-ensino/pdf-capturer.js';
import {
  extractContractRows,
  extractCurrentSemester,
  findContratosUrl,
  triggerAcademicDocClick,
  triggerContractRowClick,
} from './reader.js';

async function withRetry(fn) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

/**
 * Orquestra o download de Atestado de Matrícula, Histórico Escolar Simples e Contratos (2ª via).
 */
export async function runDocumentosSecretaria({
  page,
  context,
  outputDir,
  captureFn = captureRowPdf,
  renderHtmlToPdf,
  date = new Date(),
  logger = console,
  delayMs = 100,
}) {
  const summary = {
    total: 0,
    downloaded: 0,
    skippedExisting: 0,
    unavailable: 0,
    failed: 0,
  };

  if (!page.url().includes('ReimpressaoContrato')) {
    const contratosUrl =
      (await findContratosUrl(page)) ||
      (page.url().includes('NovaSecretaria')
        ? new URL('/NovaSecretaria/ReimpressaoContrato/ReimpressaoContrato', page.url()).href
        : null);
    if (contratosUrl) {
      await page.goto(contratosUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('table tbody tr, #AtestadoMatricula', { timeout: 2000 }).catch(() => {});
    }
  }

  const semester = await extractCurrentSemester(page);

  const docs = [
    { kind: 'atestado', label: 'Atestado de Matrícula', baseName: 'ATESTADO DE MATRICULA' },
    { kind: 'historico', label: 'Histórico Escolar Simples', baseName: 'HISTORICO ESCOLAR SIMPLES' },
  ];

  for (const doc of docs) {
    summary.total += 1;
    const target = resolveVersionedPdfPath(outputDir, [doc.baseName, semester], { date });
    try {
      const result = await withRetry(() =>
        captureFn({
          page,
          context,
          triggerClick: () => triggerAcademicDocClick(page, doc.kind),
          destPath: target.filePath,
          renderHtmlToPdf,
        }),
      );

      if (result?.status === 'downloaded') {
        summary.downloaded += 1;
        logger.log(`[BAIXADO] ${doc.label} -> ${target.filePath}`);
      } else if (result?.status === 'unavailable') {
        summary.unavailable += 1;
        logger.warn(`[INDISPONÍVEL] ${doc.label}: ${result.reason || 'Documento indisponível'}`);
      } else {
        summary.failed += 1;
        logger.error(`[FALHA] ${doc.label}: resposta inesperada na captura.`);
      }
    } catch (err) {
      summary.failed += 1;
      logger.error(`[FALHA] ${doc.label}: ${err.message}`);
    }

    if (delayMs > 0) {
      await page.waitForTimeout(delayMs);
    }
  }

  const contracts = await extractContractRows(page);
  const contratosDir = path.join(outputDir, 'CONTRATOS');

  for (const contract of contracts) {
    summary.total += 1;
    const target = resolveVersionedPdfPath(
      contratosDir,
      ['CONTRATO', contract.referencia, contract.numero],
      { date },
    );

    try {
      const result = await withRetry(() =>
        captureFn({
          page,
          context,
          triggerClick: () => triggerContractRowClick(page, contract.rowIndex),
          destPath: target.filePath,
          renderHtmlToPdf,
        }),
      );

      if (result?.status === 'downloaded') {
        summary.downloaded += 1;
        logger.log(`[BAIXADO] Contrato ${contract.referencia} (${contract.numero}) -> ${target.filePath}`);
      } else if (result?.status === 'unavailable') {
        summary.unavailable += 1;
        logger.warn(
          `[INDISPONÍVEL] Contrato ${contract.referencia} (${contract.numero}): ${result.reason || 'Contrato indisponível'}`,
        );
      } else {
        summary.failed += 1;
        logger.error(`[FALHA] Contrato ${contract.referencia} (${contract.numero}): resposta inesperada na captura.`);
      }
    } catch (err) {
      summary.failed += 1;
      logger.error(`[FALHA] Contrato ${contract.referencia} (${contract.numero}): ${err.message}`);
    }

    if (delayMs > 0) {
      await page.waitForTimeout(delayMs);
    }
  }

  return summary;
}
