import path from 'node:path';
import { isExistingValidPdf } from '../../naming.js';
import {
  countSkippedWithoutContent,
  extractOnlineDisciplines,
  extractDisciplineModules,
  extractModuleAttachments,
  hasSubstantialModuleContent,
  waitForOnlineContentLoaded,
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

async function resolveModuleFrameOrNavigate(page, mod, contentTimeoutMs) {
  const hasIframe = (await page.locator('#ifrm-conteudo').count().catch(() => 0)) > 0;
  if (hasIframe && mod.conteudoId) {
    const link = page
      .locator(`#lista-conteudos a[href*="/conteudo/detalhes/${mod.conteudoId}"]`)
      .first();
    if ((await link.count().catch(() => 0)) > 0) {
      await link.click().catch(() => {});
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const iframeHandle = await page.locator('#ifrm-conteudo').elementHandle().catch(() => null);
        const frame = iframeHandle ? await iframeHandle.contentFrame().catch(() => null) : null;
        if (frame && frame.url().includes(`/conteudo/detalhes/${mod.conteudoId}`)) {
          await frame.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
          await assertAuthenticatedHtmlResponse(frame, null, 'conteúdo do módulo');
          await waitForOnlineContentLoaded(frame, { timeoutMs: contentTimeoutMs });
          return { target: frame, viaIframe: true };
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }

  const response = await page.goto(mod.contentUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
  await assertAuthenticatedHtmlResponse(page, response, 'conteúdo do módulo');
  await waitForOnlineContentLoaded(page, { timeoutMs: contentTimeoutMs });
  return { target: page, viaIframe: false };
}

/**
 * Orquestra a coleta de todas as disciplinas, módulos, anexos e exercícios do Disciplina On-line.
 */
export async function runDisciplinaOnline({
  page,
  context,
  outputDir,
  renderHtmlToPdf,
  contentTimeoutMs = 20000,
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

  const fallbackCourseUrl = page.url().includes('/disciplina/detalhes/') ? page.url() : '';

  if (!page.url().includes('/disciplina/lista')) {
    const listaHref = await page
      .evaluate(() => {
        const a = document.querySelector('a[href*="/disciplina/lista"]');
        return a ? a.getAttribute('href') : null;
      })
      .catch(() => null);

    const targetListUrl = listaHref
      ? new URL(listaHref, page.url()).href
      : new URL('/disciplina/lista', page.url()).href;

    const listRes = await page.goto(targetListUrl, { waitUntil: 'domcontentloaded' }).catch(() => null);
    if (listRes && listRes.status() < 400) {
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      await waitForOnlineContentLoaded(page, { timeoutMs: contentTimeoutMs }).catch(() => {});
    }
  } else {
    await waitForOnlineContentLoaded(page, { timeoutMs: contentTimeoutMs }).catch(() => {});
  }

  let disciplines = await extractOnlineDisciplines(page);
  const skippedSemConteudo = await countSkippedWithoutContent(page);

  if (disciplines.length === 0 && fallbackCourseUrl) {
    await page.goto(fallbackCourseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
    const current = await extractDisciplineModules(page);
    disciplines = [{ url: fallbackCourseUrl, categoria: 'On-line', ...current.discipline }];
  }

  const onlineCount = disciplines.filter((d) => d.categoria !== 'Presencial (Auto-Avaliação)').length;
  const presencialCount = disciplines.filter((d) => d.categoria === 'Presencial (Auto-Avaliação)').length;
  logger.log(
    `Disciplinas encontradas: ${disciplines.length} (${onlineCount} On-line, ${presencialCount} Presencial (Auto-Avaliação); ${skippedSemConteudo} ignorada(s) sem conteúdo).`,
  );

  for (const disc of disciplines) {
    await page.goto(disc.url, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
    await page
      .waitForSelector('#lista-conteudos a[href*="/conteudo/detalhes/"], .conteudo-vazio-msg', { timeout: 5000 })
      .catch(() => {});

    const { discipline, modules } = await extractDisciplineModules(page);
    const discKey = disc.key || discipline.key;

    if (modules.length === 0) {
      summary.total += 1;
      summary.unavailable += 1;
      logger.warn(`[INDISPONÍVEL] ${discKey}: nenhum módulo disponível.`);
      continue;
    }

    for (const mod of modules) {
      const moduleDir = path.join(outputDir, discKey, mod.folderName);
      const usedPaths = new Set();

      const contentPdfPath = path.join(moduleDir, 'CONTEUDO.pdf');
      usedPaths.add(contentPdfPath.toLowerCase());

      let activeTarget = null;
      let viaIframe = false;
      let attachments = [];
      let loadError = null;

      try {
        const resolved = await withRetry(() => resolveModuleFrameOrNavigate(page, mod, contentTimeoutMs));
        activeTarget = resolved.target;
        viaIframe = resolved.viaIframe;
        attachments = await extractModuleAttachments(activeTarget);
      } catch (err) {
        loadError = err;
      }

      // 1. CONTEUDO.pdf (pula se o módulo contiver apenas links para anexos)
      if (loadError) {
        summary.total += 1;
        summary.failed += 1;
        logger.error(`[FALHA] ${discKey}/${mod.folderName}/CONTEUDO.pdf: ${loadError.message}`);
      } else {
        const shouldSaveContentPdf =
          attachments.length === 0 || (await hasSubstantialModuleContent(activeTarget, attachments));

        if (!shouldSaveContentPdf) {
          logger.log(`[IGNORADO] ${discKey}/${mod.folderName}: módulo contém apenas anexos; pulando CONTEUDO.pdf.`);
        } else {
          summary.total += 1;
          if (isExistingValidPdf(contentPdfPath)) {
            summary.skippedExisting += 1;
            logger.log(`[JÁ EXISTE] ${discKey}/${mod.folderName}/CONTEUDO.pdf`);
          } else {
            try {
              await withRetry(async () => {
                if (!activeTarget) {
                  const resolved = await resolveModuleFrameOrNavigate(page, mod, contentTimeoutMs);
                  activeTarget = resolved.target;
                  viaIframe = resolved.viaIframe;
                }
                await captureModuleContentPdf({
                  target: activeTarget,
                  page,
                  context,
                  destPath: contentPdfPath,
                  renderHtmlToPdf,
                  contentTimeoutMs,
                });
              });
              summary.downloaded += 1;
              logger.log(`[BAIXADO] ${discKey}/${mod.folderName}/CONTEUDO.pdf -> ${contentPdfPath}`);
            } catch (err) {
              summary.failed += 1;
              logger.error(`[FALHA] ${discKey}/${mod.folderName}/CONTEUDO.pdf: ${err.message}`);
            }
          }
        }
      }

      // 2. Anexos do módulo
      for (const attachment of attachments) {
        summary.total += 1;
        try {
          const res = await withRetry(() =>
            captureModuleAttachment({
              target: activeTarget,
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
          let exPage = page;
          const openedTempTab = viaIframe;
          try {
            if (openedTempTab) {
              exPage = await context.newPage();
            }
            const exResult = await withRetry(() =>
              captureModuleExercisesPdf({
                page: exPage,
                context,
                exerciseUrl: mod.exerciseUrl,
                destPath: exercisesPdfPath,
                renderHtmlToPdf,
                contentTimeoutMs,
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
          } finally {
            if (openedTempTab && exPage !== page && !exPage.isClosed()) {
              await exPage.close().catch(() => {});
            }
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
