import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { isValidPdfBuffer } from '../../naming.js';

async function launchHeadlessBrowser(preferredChannel) {
  const channels = preferredChannel ? [preferredChannel] : ['chrome', 'msedge'];
  let lastError;
  for (const channel of channels) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Nenhum navegador compatível (Chrome ou Edge) encontrado.');
}

function injectBaseHref(html, baseUrl) {
  if (!baseUrl || /<base\b/i.test(html)) {
    return html;
  }
  const safeBase = String(baseUrl).replace(/"/g, '&quot;');
  const baseTag = `<base href="${safeBase}">`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (match) => `${match}${baseTag}`);
  }
  return `${baseTag}${html}`;
}

function writePdfAtomically(destPath, buffer) {
  const pdfBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (!isValidPdfBuffer(pdfBuffer)) {
    throw new Error('Conteúdo capturado não possui cabeçalho %PDF- válido.');
  }
  const dir = path.dirname(destPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${destPath}.${process.pid}.${Date.now()}.part`;
  try {
    fs.writeFileSync(tempPath, pdfBuffer);
    fs.renameSync(tempPath, destPath);
  } catch (err) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // Ignora erro ao remover arquivo temporário
    }
    throw err;
  }
}

async function readDownloadBuffer(download) {
  const stream = await download.createReadStream();
  if (stream) {
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  const tempFile = await download.path();
  return fs.readFileSync(tempFile);
}

/**
 * Neutraliza window.print() nas páginas e popups do contexto para evitar diálogo nativo.
 */
export async function installPrintBlocker(context) {
  await context.addInitScript(() => {
    window.print = () => {};
  });
}

/**
 * Cria renderizador headless sob demanda para converter HTML autenticado em PDF A4.
 */
export function createHtmlPdfRenderer(options = {}) {
  let browserPromise = null;

  async function getBrowser() {
    if (!browserPromise) {
      browserPromise = launchHeadlessBrowser(options.channel).catch((err) => {
        browserPromise = null;
        throw err;
      });
    }
    return browserPromise;
  }

  return {
    async renderHtmlToPdf(html, baseUrl, storageState) {
      const browser = await getBrowser();
      const context = await browser.newContext(storageState ? { storageState } : {});
      try {
        const page = await context.newPage();
        const htmlWithBase = injectBaseHref(html, baseUrl);
        try {
          await page.setContent(htmlWithBase, { waitUntil: 'networkidle', timeout: 8000 });
        } catch {
          await page.setContent(htmlWithBase, { waitUntil: 'load', timeout: 8000 });
        }
        return await page.pdf({ format: 'A4', printBackground: true });
      } finally {
        await context.close();
      }
    },
    async close() {
      if (!browserPromise) return;
      const browser = await browserPromise;
      browserPromise = null;
      await browser.close();
    },
  };
}

async function handleSweetAlert(page) {
  const popup = page.locator('.swal2-popup').first();
  if ((await popup.count()) === 0 || !(await popup.isVisible())) {
    return null;
  }

  const reason = await popup.evaluate((el) => {
    const bodyEl = el.querySelector('.swal2-html-container, #swal2-content, .swal2-content, .swal2-title');
    return (bodyEl?.textContent || el.textContent || 'Plano de ensino indisponível').trim();
  });

  const confirmBtn = page.locator('.swal2-confirm, .swal2-close').first();
  if ((await confirmBtn.count()) > 0 && (await confirmBtn.isVisible())) {
    await confirmBtn.click().catch(() => {});
  }
  await popup.waitFor({ state: 'hidden', timeout: 2000 }).catch(() => {});

  return {
    status: 'unavailable',
    reason: reason || 'Plano de ensino indisponível',
  };
}

async function waitForSweetAlert(page, timeoutMs, signal) {
  const deadline = Date.now() + timeoutMs;
  while (!signal.aborted && Date.now() < deadline) {
    const result = await handleSweetAlert(page);
    if (result) {
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  return null;
}

async function capturePopupPdf(popup, state, context, destPath, renderHtmlToPdf, timeoutMs) {
  try {
    await popup.waitForLoadState('domcontentloaded', { timeout: Math.min(timeoutMs, 6000) }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 200));

    if (state.capturedDownload) {
      const buf = await readDownloadBuffer(state.capturedDownload);
      writePdfAtomically(destPath, buf);
      return { status: 'downloaded', mode: 'download' };
    }

    if (state.capturedPdfBuffer) {
      writePdfAtomically(destPath, state.capturedPdfBuffer);
      return { status: 'downloaded', mode: 'pdf-response' };
    }

    if (state.mainStatus !== null && state.mainStatus >= 400) {
      throw new Error(`Erro HTTP ${state.mainStatus} ao carregar o plano de ensino.`);
    }

    if (popup.isClosed()) {
      throw new Error('Janela de impressão fechou antes da captura do conteúdo.');
    }

    const embedSrc = await popup
      .evaluate(() => {
        const el = document.querySelector('embed[src], iframe[src], object[data]');
        if (!el) return null;
        return el.getAttribute('original-url') || el.getAttribute('src') || el.getAttribute('data');
      })
      .catch(() => null);

    if (embedSrc && !embedSrc.startsWith('about:') && !embedSrc.startsWith('chrome-extension:')) {
      const resolvedUrl = new URL(embedSrc, popup.url() || 'http://127.0.0.1').href;
      const res = await context.request.get(resolvedUrl);
      if (res.ok()) {
        const buf = await res.body();
        if (isValidPdfBuffer(buf)) {
          writePdfAtomically(destPath, buf);
          return { status: 'downloaded', mode: 'embed' };
        }
      }
    }

    const popupUrl = popup.url();
    if (popupUrl && popupUrl.startsWith('http')) {
      const res = await context.request.get(popupUrl).catch(() => null);
      if (res) {
        if (res.status() >= 400) {
          throw new Error(`Erro HTTP ${res.status()} ao carregar o plano de ensino.`);
        }
        const buf = await res.body().catch(() => null);
        if (isValidPdfBuffer(buf)) {
          writePdfAtomically(destPath, buf);
          return { status: 'downloaded', mode: 'pdf-response' };
        }
      }
    }

    await popup.evaluate(() => { window.print = () => {}; }).catch(() => {});
    const html = await popup.content();
    const storageState = await context.storageState();
    const renderedBuffer = await renderHtmlToPdf(html, popupUrl, storageState);
    writePdfAtomically(destPath, renderedBuffer);
    return { status: 'downloaded', mode: 'html-print' };
  } finally {
    if (state.cleanupListeners) {
      state.cleanupListeners();
    }
  }
}

/**
 * Dispara o clique na linha e captura o PDF resultante (popup, download, embed, HTML ou SweetAlert2).
 */
export async function captureRowPdf({
  page,
  context,
  triggerClick,
  destPath,
  renderHtmlToPdf,
  timeoutMs = 15000,
}) {
  const controller = new AbortController();
  let openedPopup = null;
  const popupState = {
    capturedDownload: null,
    capturedPdfBuffer: null,
    mainStatus: null,
    cleanupListeners: null,
  };

  const onAnyDownload = (dl) => {
    if (!popupState.capturedDownload) popupState.capturedDownload = dl;
  };
  page.on('download', onAnyDownload);

  const attachPopupListeners = (popup) => {
    const onPopupResponse = async (res) => {
      try {
        if (res.frame() === popup.mainFrame()) {
          popupState.mainStatus = res.status();
        }
        if (popupState.capturedPdfBuffer) return;
        const headers = res.headers();
        const ct = (headers['content-type'] || '').toLowerCase();
        if (ct.includes('application/pdf') && res.ok()) {
          const buf = await res.body();
          if (isValidPdfBuffer(buf)) {
            popupState.capturedPdfBuffer = buf;
          }
        }
      } catch {
        // Resposta abortada por download/redirecionamento
      }
    };
    popup.on('download', onAnyDownload);
    popup.on('response', onPopupResponse);
    popupState.cleanupListeners = () => {
      popup.off('download', onAnyDownload);
      popup.off('response', onPopupResponse);
    };
  };

  let resolvePopupRace;
  const popupPromise = new Promise((resolve) => {
    resolvePopupRace = resolve;
  });

  const onContextPage = (p) => {
    if (!openedPopup) {
      openedPopup = p;
      attachPopupListeners(p);
      resolvePopupRace({ kind: 'popup', value: p });
    }
  };
  context.on('page', onContextPage);

  const downloadPromise = page
    .waitForEvent('download', { timeout: timeoutMs })
    .then((d) => ({ kind: 'download', value: d }));

  const swalPromise = waitForSweetAlert(page, timeoutMs, controller.signal).then((s) =>
    s ? { kind: 'swal', value: s } : null,
  );

  downloadPromise.catch(() => {});

  try {
    await triggerClick();

    const winner = await Promise.race([
      popupPromise,
      downloadPromise,
      swalPromise.then((res) => res || new Promise(() => {})),
    ]);

    controller.abort();

    if (winner.kind === 'swal') {
      return winner.value;
    }

    if (winner.kind === 'download') {
      const buf = await readDownloadBuffer(winner.value);
      writePdfAtomically(destPath, buf);
      return { status: 'downloaded', mode: 'download' };
    }

    if (winner.kind === 'popup') {
      return await capturePopupPdf(winner.value, popupState, context, destPath, renderHtmlToPdf, timeoutMs);
    }

    throw new Error('Nenhum resultado capturado após clicar na linha.');
  } finally {
    controller.abort();
    page.off('download', onAnyDownload);
    context.off('page', onContextPage);
    if (popupState.cleanupListeners) {
      popupState.cleanupListeners();
    }
    if (openedPopup && !openedPopup.isClosed()) {
      await openedPopup.close().catch(() => {});
    }
  }
}
