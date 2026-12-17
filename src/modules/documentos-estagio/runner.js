import path from 'node:path';
import { downloadAuthenticatedUrl, writeFileAtomically } from '../../core/downloader.js';
import { resolveDatedPdfTarget, sanitizeSegment } from '../../naming.js';
import { captureRowPdf } from '../planos-ensino/pdf-capturer.js';
import { extractEstagioDocuments, triggerEstagioDownloadClick } from './reader.js';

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

function rejectHtmlInsteadOfPdf() {
  throw new Error('O servidor retornou uma página HTML em vez de um arquivo PDF válido.');
}

async function runConcurrentPool(items, concurrency, worker) {
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < items.length) {
        const currentIndex = cursor;
        cursor += 1;
        await worker(items[currentIndex]);
      }
    }),
  );
}

/**
 * Orquestra o download dos PDFs (botões azuis) de Procedimentos e Orientações de Estágio.
 */
export async function runDocumentosEstagio({
  page,
  context,
  outputDir,
  captureFn = captureRowPdf,
  date = new Date(),
  logger = console,
  concurrency = 4,
  delayMs = 0,
}) {
  const summary = {
    total: 0,
    downloaded: 0,
    skippedExisting: 0,
    unavailable: 0,
    failed: 0,
  };

  const docs = await extractEstagioDocuments(page);
  if (docs.length === 0) {
    logger.warn('Nenhum documento de estágio (botão PDF azul) encontrado na página.');
    return summary;
  }

  const userAgent = await page.evaluate(() => navigator.userAgent).catch(() => undefined);
  const usedPathsSet = new Set();

  const directItems = [];
  const clickItems = [];

  for (const doc of docs) {
    summary.total += 1;
    const sectionFolder = sanitizeSegment(doc.section);
    const targetDir = sectionFolder ? path.join(outputDir, sectionFolder) : outputDir;
    const target = resolveDatedPdfTarget(targetDir, [doc.name], { date, usedPathsSet });

    if (target.alreadyExists) {
      summary.skippedExisting += 1;
      logger.log(`[JÁ EXISTE] ${doc.section} / ${doc.name} -> ${target.filePath}`);
      continue;
    }

    const entry = { doc, target };
    if (doc.isDirectLink && doc.url) {
      directItems.push(entry);
    } else {
      clickItems.push(entry);
    }
  }

  if (directItems.length > 0) {
    await runConcurrentPool(directItems, concurrency, async ({ doc, target }) => {
      try {
        await withRetry(async () => {
          const downloaded = await downloadAuthenticatedUrl(context, doc.url, {
            userAgent,
            referer: doc.frameUrl,
            expectPdf: true,
          });
          writeFileAtomically(target.filePath, downloaded.buffer, { requirePdf: true });
        });
        summary.downloaded += 1;
        logger.log(`[BAIXADO] ${doc.section} / ${doc.name} -> ${target.filePath}`);
      } catch (err) {
        const msg = String(err?.message || '');
        if (/página HTML/i.test(msg) || /Erro HTTP 5\d\d/i.test(msg)) {
          summary.failed += 1;
          logger.error(`[FALHA] ${doc.section} / ${doc.name}: ${msg}`);
        } else {
          clickItems.push({ doc, target });
        }
      }
    });
  }

  for (const { doc, target } of clickItems) {
    try {
      const result = await withRetry(() =>
        captureFn({
          page,
          context,
          triggerClick: () => triggerEstagioDownloadClick(page, doc.domIndex),
          destPath: target.filePath,
          renderHtmlToPdf: rejectHtmlInsteadOfPdf,
        }),
      );

      if (result?.status === 'downloaded') {
        summary.downloaded += 1;
        logger.log(`[BAIXADO] ${doc.section} / ${doc.name} -> ${target.filePath}`);
      } else if (result?.status === 'unavailable') {
        summary.unavailable += 1;
        logger.warn(`[INDISPONÍVEL] ${doc.section} / ${doc.name}: ${result.reason || 'Documento indisponível'}`);
      } else {
        summary.failed += 1;
        logger.error(`[FALHA] ${doc.section} / ${doc.name}: resposta inesperada na captura.`);
      }
    } catch (err) {
      summary.failed += 1;
      logger.error(`[FALHA] ${doc.section} / ${doc.name}: ${err.message}`);
    }

    if (delayMs > 0) {
      await page.waitForTimeout(delayMs);
    }
  }

  return summary;
}
