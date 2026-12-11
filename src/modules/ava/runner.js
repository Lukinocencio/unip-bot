import path from 'node:path';
import { downloadAuthenticatedUrl, writeFileAtomically } from '../../core/downloader.js';
import { resolveUniqueFilePath } from '../../naming.js';
import {
  extractAvaCourses,
  findCourseContentUrls,
  extractCourseUnitMaterials,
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
 * Orquestra a coleta de Livros-Texto e Slides de Aula por Unidade no AVA / Blackboard.
 */
export async function runAva({
  page,
  context,
  outputDir,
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

  const courses = await extractAvaCourses(page);
  const userAgent = await page.evaluate(() => navigator.userAgent).catch(() => undefined);

  for (const course of courses) {
    await page.goto(course.url, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});

    let contentUrls = await findCourseContentUrls(page);
    if (contentUrls.length === 0 && page.url().includes('listContent.jsp')) {
      contentUrls = [page.url()];
    }

    const allMaterials = [];
    const visitedSubFolders = new Set();

    for (const contentUrl of contentUrls) {
      if (page.url() !== contentUrl) {
        await page.goto(contentUrl, { waitUntil: 'domcontentloaded' });
        await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      }

      const { materials, subFolders } = await extractCourseUnitMaterials(page);
      allMaterials.push(...materials);

      for (const folder of subFolders) {
        if (visitedSubFolders.has(folder.url)) continue;
        visitedSubFolders.add(folder.url);

        await page.goto(folder.url, { waitUntil: 'domcontentloaded' });
        await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
        const inner = await extractCourseUnitMaterials(page, folder.unitFolder);
        allMaterials.push(...inner.materials);
      }
    }

    if (allMaterials.length === 0) {
      summary.total += 1;
      summary.unavailable += 1;
      logger.warn(`[INDISPONÍVEL] ${course.key}: nenhum Livro-Texto ou Slide encontrado.`);
      continue;
    }

    const usedPathsByUnit = new Map();
    for (const mat of allMaterials) {
      summary.total += 1;
      const unitDir = path.join(outputDir, course.key, mat.unitFolder);
      if (!usedPathsByUnit.has(unitDir)) {
        usedPathsByUnit.set(unitDir, new Set());
      }
      const usedSet = usedPathsByUnit.get(unitDir);

      let initialFileName = '';
      try {
        const parsed = new URL(mat.url);
        initialFileName = decodeURIComponent(path.posix.basename(parsed.pathname));
      } catch {
        initialFileName = `${mat.kind}.pdf`;
      }

      const hasExplicitPdfExt = /\.pdf$/i.test(initialFileName);
      if (hasExplicitPdfExt) {
        const target = resolveUniqueFilePath(unitDir, initialFileName, usedSet, '.pdf');
        if (target.alreadyExists) {
          summary.skippedExisting += 1;
          logger.log(`[JÁ EXISTE] ${course.key}/${mat.unitFolder}/${target.fileName}`);
          continue;
        }

        try {
          await withRetry(async () => {
            const downloaded = await downloadAuthenticatedUrl(context, mat.url, {
              userAgent,
              expectPdf: true,
            });
            writeFileAtomically(target.filePath, downloaded.buffer, { requirePdf: true });
          });
          summary.downloaded += 1;
          logger.log(`[BAIXADO] ${course.key}/${mat.unitFolder}/${target.fileName} -> ${target.filePath}`);
        } catch (err) {
          summary.failed += 1;
          logger.error(`[FALHA] ${course.key}/${mat.unitFolder}/${target.fileName}: ${err.message}`);
        }
      } else {
        let resolvedName = initialFileName || `${mat.kind}.pdf`;
        try {
          const saved = await withRetry(async () => {
            const downloaded = await downloadAuthenticatedUrl(context, mat.url, {
              userAgent,
              expectPdf: true,
            });
            const preferredName = downloaded.suggestedFileName || mat.label || resolvedName;
            const target = resolveUniqueFilePath(unitDir, preferredName, usedSet, '.pdf');
            resolvedName = target.fileName;
            if (target.alreadyExists) {
              return { status: 'skipped_existing', filePath: target.filePath, fileName: target.fileName };
            }
            writeFileAtomically(target.filePath, downloaded.buffer, { requirePdf: true });
            return { status: 'downloaded', filePath: target.filePath, fileName: target.fileName };
          });

          if (saved.status === 'skipped_existing') {
            summary.skippedExisting += 1;
            logger.log(`[JÁ EXISTE] ${course.key}/${mat.unitFolder}/${saved.fileName}`);
          } else {
            summary.downloaded += 1;
            logger.log(`[BAIXADO] ${course.key}/${mat.unitFolder}/${saved.fileName} -> ${saved.filePath}`);
          }
        } catch (err) {
          summary.failed += 1;
          logger.error(`[FALHA] ${course.key}/${mat.unitFolder}/${resolvedName}: ${err.message}`);
        }
      }

      if (delayMs > 0) {
        await page.waitForTimeout(delayMs);
      }
    }
  }

  return summary;
}
