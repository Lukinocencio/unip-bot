import path from 'node:path';
import { isExistingValidPdf } from '../../naming.js';
import {
  extractOnlineDisciplines,
  extractDisciplineModules,
  extractModuleAttachments,
} from './reader.js';
import {
  assertAuthenticatedHtmlResponse,
  captureModuleContentPdf,
  captureModuleAttachment,
  captureModuleExercisesPdf,
} from './capturer.js';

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
 * Orquestra a coleta de todas as disciplinas, módulos, anexos e exercícios do Disciplina On-line.
 */
export async function runDisciplinaOnline({
  page,
  context,
  outputDir,
  renderHtmlToPdf,
  logger = console,
  delayMs = 350,
}) {
  const summary = {
    total: 0,
    downloaded: 0,
    skippedExisting: 0,
    unavailable: 0,
    failed: 0,
  };

  if (page.url().includes('/disciplina/detalhes/')) {
    const listaHref = await page
      .evaluate(() => {
        const a = document.querySelector('a[href*="/disciplina/lista"]');
        return a ? a.getAttribute('href') : null;
      })
      .catch(() => null);
    if (listaHref) {
      await page.goto(new URL(listaHref, page.url()).href, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
    }
  }

  let disciplines = await extractOnlineDisciplines(page);
  if (disciplines.length === 0 && page.url().includes('/disciplina/detalhes/')) {
    const current = await extractDisciplineModules(page);
    disciplines = [{ url: page.url(), ...current.discipline }];
  }

  for (const disc of disciplines) {
    await page.goto(disc.url, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});

    const { discipline, modules } = await extractDisciplineModules(page);
    const discKey = disc.key || discipline.key;

    for (const mod of modules) {
      const moduleDir = path.join(outputDir, discKey, mod.folderName);
      const usedPaths = new Set();

      // 1. CONTEUDO.pdf
      const contentPdfPath = path.join(moduleDir, 'CONTEUDO.pdf');
      usedPaths.add(contentPdfPath.toLowerCase());
      summary.total += 1;

      if (isExistingValidPdf(contentPdfPath)) {
        summary.skippedExisting += 1;
        logger.log(`[JÁ EXISTE] ${discKey}/${mod.folderName}/CONTEUDO.pdf`);
      } else {
        try {
          await withRetry(async () => {
            const response = await page.goto(mod.contentUrl, { waitUntil: 'domcontentloaded' });
            await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
            await assertAuthenticatedHtmlResponse(page, response, 'conteúdo do módulo');
            await captureModuleContentPdf({
              page,
              context,
              destPath: contentPdfPath,
              renderHtmlToPdf,
            });
          });
          summary.downloaded += 1;
          logger.log(`[BAIXADO] ${discKey}/${mod.folderName}/CONTEUDO.pdf -> ${contentPdfPath}`);
        } catch (err) {
          summary.failed += 1;
          logger.error(`[FALHA] ${discKey}/${mod.folderName}/CONTEUDO.pdf: ${err.message}`);
        }
      }

      // 2. Anexos do módulo (sempre lê o conteúdo para descobrir todos os arquivos)
      if (!page.url().includes(new URL(mod.contentUrl).pathname)) {
        await page.goto(mod.contentUrl, { waitUntil: 'domcontentloaded' });
        await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      }

      const attachments = await extractModuleAttachments(page);
      for (const attachment of attachments) {
        summary.total += 1;
        try {
          const res = await withRetry(() =>
            captureModuleAttachment({
              page,
              context,
              attachment,
              moduleDir,
              usedPaths,
            }),
          );
          if (res.status === 'skipped_existing') {
            summary.skippedExisting += 1;
            logger.log(`[JÁ EXISTE] ${discKey}/${mod.folderName}/${res.fileName}`);
          } else {
            summary.downloaded += 1;
            logger.log(`[BAIXADO] ${discKey}/${mod.folderName}/${res.fileName} -> ${res.filePath}`);
          }
        } catch (err) {
          summary.failed += 1;
          logger.error(`[FALHA] ${discKey}/${mod.folderName} (${attachment.url}): ${err.message}`);
        }
      }

      // 3. EXERCICIOS.pdf (Impressão normal)
      if (mod.exerciseUrl) {
        const exercisesPdfPath = path.join(moduleDir, 'EXERCICIOS.pdf');
        if (isExistingValidPdf(exercisesPdfPath)) {
          summary.total += 1;
          summary.skippedExisting += 1;
          logger.log(`[JÁ EXISTE] ${discKey}/${mod.folderName}/EXERCICIOS.pdf`);
        } else {
          try {
            const exResult = await withRetry(() =>
              captureModuleExercisesPdf({
                page,
                context,
                exerciseUrl: mod.exerciseUrl,
                destPath: exercisesPdfPath,
                renderHtmlToPdf,
              }),
            );
            if (exResult.status === 'downloaded') {
              summary.total += 1;
              summary.downloaded += 1;
              logger.log(`[BAIXADO] ${discKey}/${mod.folderName}/EXERCICIOS.pdf -> ${exercisesPdfPath}`);
            }
          } catch (err) {
            summary.total += 1;
            summary.failed += 1;
            logger.error(`[FALHA] ${discKey}/${mod.folderName}/EXERCICIOS.pdf: ${err.message}`);
          }
        }
      }

      if (delayMs > 0) {
        await page.waitForTimeout(delayMs);
      }
    }
  }

  return summary;
}
