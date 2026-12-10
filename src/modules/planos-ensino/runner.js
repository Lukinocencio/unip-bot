import { resolveRowTarget } from '../../naming.js';
import {
  extractVisibleRows,
  triggerRowPrintClick,
  goToNextPageIfAvailable,
} from './table-reader.js';
import { captureRowPdf } from './pdf-capturer.js';

/**
 * Percorre todas as páginas da tabela de Conteúdo Programático e baixa cada Plano de Ensino.
 */
export async function runPlanosEnsino({
  page,
  context,
  outputDir,
  captureFn = captureRowPdf,
  renderHtmlToPdf,
  logger = console,
  delayMs = 350,
}) {
  const seenKeys = new Set();
  const visitedSignatures = new Set();
  const summary = {
    total: 0,
    downloaded: 0,
    skippedExisting: 0,
    unavailable: 0,
    failed: 0,
  };

  while (true) {
    const rows = await extractVisibleRows(page);

    for (const row of rows) {
      if (visitedSignatures.has(row.signature)) {
        continue;
      }
      visitedSignatures.add(row.signature);
      summary.total += 1;

      const target = resolveRowTarget(row, outputDir, seenKeys);
      if (target.alreadyExists) {
        summary.skippedExisting += 1;
        logger.log(`[JÁ EXISTE] ${target.key} -> ${target.pdfPath}`);
        continue;
      }

      let lastError = null;
      let result = null;

      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          result = await captureFn({
            page,
            context,
            triggerClick: () => triggerRowPrintClick(page, row.rowIndex),
            destPath: target.pdfPath,
            renderHtmlToPdf,
          });
          lastError = null;
          break;
        } catch (err) {
          lastError = err;
        }
      }

      if (lastError) {
        summary.failed += 1;
        logger.error(`[FALHA] ${target.key}: ${lastError.message}`);
      } else if (result?.status === 'downloaded') {
        summary.downloaded += 1;
        logger.log(`[BAIXADO] ${target.key} -> ${target.pdfPath}`);
      } else if (result?.status === 'unavailable') {
        summary.unavailable += 1;
        logger.warn(`[INDISPONÍVEL] ${target.key}: ${result.reason || 'Plano de ensino indisponível'}`);
      } else {
        summary.failed += 1;
        logger.error(`[FALHA] ${target.key}: resposta inesperada na captura.`);
      }

      if (delayMs > 0) {
        await page.waitForTimeout(delayMs);
      }
    }

    const moved = await goToNextPageIfAvailable(page);
    if (!moved) {
      break;
    }
  }

  return summary;
}
