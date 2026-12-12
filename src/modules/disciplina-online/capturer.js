import fs from 'node:fs';
import {
  writeFileAtomically,
  downloadAuthenticatedUrl,
} from '../../core/downloader.js';
import {
  isValidPdfBuffer,
  resolveUniqueFilePath,
  sanitizeFileName,
} from '../../naming.js';
import { detectExerciseState, waitForOnlineContentLoaded } from './reader.js';

export async function assertAuthenticatedHtmlResponse(frameOrPage, response, contextLabel = 'página') {
  if (response && response.status() >= 400) {
    throw new Error(`Erro HTTP ${response.status()} ao carregar ${contextLabel}.`);
  }
  const hasLoginForm = await frameOrPage
    .evaluate(() =>
      Array.from(document.querySelectorAll('input[type="password"]')).some((el) => {
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      }),
    )
    .catch(() => false);
  if (hasLoginForm) {
    throw new Error(`Sessão expirada (tela de login) ao carregar ${contextLabel}.`);
  }
}

/**
 * Serializa um snapshot HTML estático do DOM atual sem scripts nem loaders ocultos/visíveis.
 */
export async function serializeCleanHtmlSnapshot(frameOrPage) {
  return frameOrPage.evaluate(() => {
    const taggedHidden = [];
    const checkedInputs = [];

    document.querySelectorAll('input[type="radio"], input[type="checkbox"]').forEach((inp) => {
      if (inp.checked) {
        inp.setAttribute('data-unip-checked', '1');
        checkedInputs.push(inp);
      }
    });

    if (document.body) {
      document.body.querySelectorAll('*').forEach((el) => {
        const s = window.getComputedStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') {
          el.setAttribute('data-unip-hidden', '1');
          taggedHidden.push(el);
        }
      });
    }

    const clone = document.documentElement.cloneNode(true);

    checkedInputs.forEach((inp) => inp.removeAttribute('data-unip-checked'));
    taggedHidden.forEach((el) => el.removeAttribute('data-unip-hidden'));

    clone.querySelectorAll('script, noscript, [data-unip-hidden="1"]').forEach((n) => n.remove());
    clone
      .querySelectorAll(
        '[id*="carregando" i], [class*="carregando" i], [id*="loading" i], [class*="loading" i], img[src*="loading" i]',
      )
      .forEach((n) => n.remove());

    clone.querySelectorAll('[data-unip-checked="1"]').forEach((inp) => {
      inp.setAttribute('checked', 'checked');
      inp.removeAttribute('data-unip-checked');
    });

    clone.querySelectorAll('div, span, p').forEach((el) => {
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (/^carregando(\s+o\s+conte[uú]do|\s+exerc[ií]cios?)?\.?$/i.test(txt)) {
        el.remove();
      }
    });

    return `<!doctype html>\n${clone.outerHTML}`;
  });
}

async function renderPageHtmlToPdf({ target, page, context, destPath, renderHtmlToPdf, contentTimeoutMs = 20000 }) {
  const activeTarget = target || page;
  await waitForOnlineContentLoaded(activeTarget, { timeoutMs: contentTimeoutMs });
  const html = await serializeCleanHtmlSnapshot(activeTarget);
  const storageState = await context.storageState();
  const pdfBuffer = await renderHtmlToPdf(html, activeTarget.url(), storageState);
  writeFileAtomically(destPath, pdfBuffer, { requirePdf: true });
}

async function tryCapturePopupOrDownload({
  target,
  page,
  context,
  triggerFn,
  destPath,
  renderHtmlToPdf,
  contentTimeoutMs = 20000,
  timeoutMs = 4000,
}) {
  const activeTarget = target || page;
  let openedPopup = null;
  let capturedDownload = null;

  const onDownload = (d) => {
    if (!capturedDownload) capturedDownload = d;
  };
  const onPage = (p) => {
    if (!openedPopup) {
      openedPopup = p;
      p.on('download', onDownload);
    }
  };

  context.on('page', onPage);
  page.on('download', onDownload);

  try {
    await triggerFn();

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !openedPopup && !capturedDownload) {
      await new Promise((resolve) => setTimeout(resolve, 60));
    }

    if (capturedDownload) {
      const userAgent = await activeTarget.evaluate(() => navigator.userAgent).catch(() => undefined);
      const res = await downloadAuthenticatedUrl(context, capturedDownload.url(), { userAgent, expectPdf: true });
      writeFileAtomically(destPath, res.buffer, { requirePdf: true });
      return { status: 'downloaded', mode: 'download' };
    }

    if (openedPopup) {
      await openedPopup.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
      await openedPopup.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      await assertAuthenticatedHtmlResponse(openedPopup, null, 'janela de impressão');
      const popupUrl = openedPopup.url();

      if (popupUrl && popupUrl.startsWith('http')) {
        const res = await context.request.get(popupUrl).catch(() => null);
        if (res) {
          if (res.status() >= 400) {
            throw new Error(`Erro HTTP ${res.status()} ao carregar janela de impressão.`);
          }
          const buf = await res.body().catch(() => null);
          if (isValidPdfBuffer(buf)) {
            writeFileAtomically(destPath, buf, { requirePdf: true });
            return { status: 'downloaded', mode: 'pdf-response' };
          }
        }
      }

      await renderPageHtmlToPdf({
        target: openedPopup,
        page: openedPopup,
        context,
        destPath,
        renderHtmlToPdf,
        contentTimeoutMs,
      });
      return { status: 'downloaded', mode: 'popup-html' };
    }

    return null;
  } finally {
    context.off('page', onPage);
    page.off('download', onDownload);
    if (openedPopup) {
      openedPopup.off('download', onDownload);
      if (!openedPopup.isClosed()) {
        await openedPopup.close().catch(() => {});
      }
    }
  }
}

/**
 * Captura o conteúdo do módulo (/conteudo/detalhes/<id> ou frame) como CONTEUDO.pdf.
 */
export async function captureModuleContentPdf({
  target,
  page,
  context,
  destPath,
  renderHtmlToPdf,
  contentTimeoutMs = 20000,
}) {
  const activeTarget = target || page;
  await waitForOnlineContentLoaded(activeTarget, { timeoutMs: contentTimeoutMs });

  const printerLocator = activeTarget
    .locator('a[onclick*="print"], button[onclick*="print"], a:has(.fa-print), button:has(.fa-print)')
    .first();

  if ((await printerLocator.count()) > 0 && (await printerLocator.isVisible().catch(() => false))) {
    const captured = await tryCapturePopupOrDownload({
      target: activeTarget,
      page,
      context,
      triggerFn: () => printerLocator.click().catch(() => {}),
      destPath,
      renderHtmlToPdf,
      contentTimeoutMs,
      timeoutMs: 1200,
    });
    if (captured) return captured;
  }

  await renderPageHtmlToPdf({ target: activeTarget, page, context, destPath, renderHtmlToPdf, contentTimeoutMs });
  return { status: 'downloaded', mode: 'html-print' };
}

/**
 * Baixa um anexo do módulo via HTTP autenticado (com fallback para download via clique).
 */
export async function captureModuleAttachment({ target, page, context, attachment, moduleDir, usedPaths }) {
  const activeTarget = target || page;
  const userAgent = await activeTarget.evaluate(() => navigator.userAgent).catch(() => undefined);

  // Pré-checagem idempotente quando a URL já traz nome com extensão explícita
  try {
    const parsedUrl = new URL(attachment.url);
    const urlBase = parsedUrl.pathname.split('/').pop() || '';
    if (/\.[a-zA-Z0-9]{1,8}$/.test(urlBase)) {
      const probe = resolveUniqueFilePath(moduleDir, urlBase, new Set(usedPaths));
      if (probe.alreadyExists) {
        usedPaths.add(probe.filePath.toLowerCase());
        return { status: 'skipped_existing', filePath: probe.filePath, fileName: probe.fileName };
      }
    }
  } catch {
    // Segue para download autenticado
  }

  let downloaded;
  try {
    downloaded = await downloadAuthenticatedUrl(context, attachment.url, { userAgent, allowHtml: false });
  } catch (err) {
    // Só tenta clique como fallback quando não é erro HTTP 4xx/5xx, HTML ou timeout
    if (/Erro HTTP [45]\d\d|Tempo esgotado|página HTML/i.test(err.message)) {
      throw err;
    }
    let dlEvent = null;
    const onDl = (d) => {
      if (!dlEvent) dlEvent = d;
    };
    page.on('download', onDl);
    try {
      const link = activeTarget
        .locator(`a[href="${attachment.url}"], a[href$="${new URL(attachment.url).pathname}"]`)
        .first();
      if ((await link.count()) > 0) {
        await link.click().catch(() => {});
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline && !dlEvent) {
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
      }
      if (!dlEvent) throw err;
      let buffer;
      const stream = await dlEvent.createReadStream();
      if (stream) {
        const chunks = [];
        for await (const c of stream) chunks.push(c);
        buffer = Buffer.concat(chunks);
      } else {
        const tempFile = await dlEvent.path();
        buffer = fs.readFileSync(tempFile);
      }
      const head = buffer.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
      if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
        throw new Error('O servidor retornou HTML em vez do anexo esperado.');
      }
      downloaded = {
        buffer,
        suggestedFileName: dlEvent.suggestedFilename() || attachment.label || 'anexo',
      };
    } finally {
      page.off('download', onDl);
    }
  }

  const rawName = downloaded.suggestedFileName || attachment.label || 'anexo';
  const targetFile = resolveUniqueFilePath(moduleDir, rawName, usedPaths);
  if (targetFile.alreadyExists) {
    return { status: 'skipped_existing', filePath: targetFile.filePath, fileName: targetFile.fileName };
  }

  writeFileAtomically(targetFile.filePath, downloaded.buffer, {
    requirePdf: targetFile.filePath.toLowerCase().endsWith('.pdf'),
  });
  return { status: 'downloaded', filePath: targetFile.filePath, fileName: targetFile.fileName };
}

/**
 * Acessa /exercicio/lista/<id>, seleciona "Impressão normal" e salva EXERCICIOS.pdf quando disponível.
 */
export async function captureModuleExercisesPdf({
  page,
  context,
  exerciseUrl,
  destPath,
  renderHtmlToPdf,
  contentTimeoutMs = 20000,
}) {
  if (!exerciseUrl) {
    return { status: 'no_exercises' };
  }

  const response = await page.goto(exerciseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
  await assertAuthenticatedHtmlResponse(page, response, 'exercícios do módulo');
  await waitForOnlineContentLoaded(page, { timeoutMs: contentTimeoutMs });

  const state = await detectExerciseState(page);
  if (!state.available) {
    return { status: 'no_exercises' };
  }

  const normalRadioSelected = await page.evaluate(() => {
    const radios = Array.from(document.querySelectorAll('input[type="radio"]'));
    const match = radios.find((r) => /normal/i.test(`${r.parentElement?.textContent || ''} ${r.value || ''}`));
    if (!match) return false;
    match.checked = true;
    match.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  });

  if (!normalRadioSelected) {
    return { status: 'no_exercises' };
  }

  const printBtn = page.locator('input[value*="Imprimir" i], button:has-text("Imprimir"), a:has-text("Imprimir")').first();
  if ((await printBtn.count()) === 0) {
    return { status: 'no_exercises' };
  }

  const captured = await tryCapturePopupOrDownload({
    target: page,
    page,
    context,
    triggerFn: () => printBtn.click(),
    destPath,
    renderHtmlToPdf,
    contentTimeoutMs,
    timeoutMs: 4000,
  });

  if (captured) {
    return captured;
  }

  await renderPageHtmlToPdf({ target: page, page, context, destPath, renderHtmlToPdf, contentTimeoutMs });
  return { status: 'downloaded', mode: 'html-print' };
}

export { sanitizeFileName };
