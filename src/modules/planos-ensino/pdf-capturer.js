import fs from 'node:fs';
import {
  writeFileAtomically,
  downloadAuthenticatedUrl,
  installPrintBlocker,
  createHtmlPdfRenderer,
} from '../../core/downloader.js';
import { isValidPdfBuffer } from '../../naming.js';

export { installPrintBlocker, createHtmlPdfRenderer };

function writePdfAtomically(destPath, buffer) {
  writeFileAtomically(destPath, buffer, { requirePdf: true });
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

async function fetchPdfTolerant(context, url, userAgent) {
  try {
    const result = await downloadAuthenticatedUrl(context, url, { userAgent, expectPdf: true });
    return result.buffer;
  } catch {
    return null;
  }
}

async function readDownloadPdf(download, context, userAgent) {
  const buffer = await readDownloadBuffer(download).catch(() => null);
  if (isValidPdfBuffer(buffer)) {
    return buffer;
  }
  const refetched = await fetchPdfTolerant(context, download.url(), userAgent);
  if (refetched) {
    return refetched;
  }
  throw new Error('O navegador cancelou o download do plano de ensino e não foi possível baixá-lo novamente.');
}

async function handleSweetAlert(page) {
  const popup = page.locator('.swal2-popup').first();
  if ((await popup.count()) === 0 || !(await popup.isVisible())) {
    return null;
  }

  const reason = await popup.evaluate((el) => {
    const selectors = ['.swal2-html-container', '#swal2-content', '.swal2-content', '.swal2-title'];
    for (const sel of selectors) {
      const node = el.querySelector(sel);
      const text = node?.textContent?.trim();
      if (text) return text;
    }
    return 'Plano de ensino indisponível';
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
    const result = await handleSweetAlert(page).catch(() => null);
    if (page.isClosed()) {
      return null;
    }
    if (result) {
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  return null;
}

async function hasRenderableContent(popup) {
  return popup
    .evaluate(() => {
      const text = (document.body?.innerText || '').trim();
      if (text.length > 0) return true;
      return Boolean(document.querySelector('img, svg, canvas, table, iframe, embed, object'));
    })
    .catch(() => false);
}

async function waitForPopupReady(popup, state, timeoutMs) {
  const waitLimit = Math.min(Math.max(150, timeoutMs - 250), 12000);
  const deadline = Date.now() + waitLimit;

  while (Date.now() < deadline) {
    if (
      state.capturedDownload ||
      state.capturedPdfBuffer ||
      (state.mainStatus !== null && state.mainStatus >= 400) ||
      popup.isClosed()
    ) {
      break;
    }

    const ready = await popup
      .evaluate(() => {
        if (document.readyState !== 'complete') return false;
        if (window.location.href !== 'about:blank') return true;
        const text = (document.body?.innerText || '').trim();
        return text.length > 0 || Boolean(document.querySelector('embed, iframe, object, table, img, svg, canvas'));
      })
      .catch(() => false);

    if (ready) {
      break;
    }

    await new Promise((resolve) => setTimeout(resolve, 60));
  }

  // Se a popup fechou por causa de um download iniciado, aguarda brevemente o evento download chegar
  if (popup.isClosed() && !state.capturedDownload && !state.capturedPdfBuffer) {
    const dlDeadline = Date.now() + 1500;
    while (Date.now() < dlDeadline && !state.capturedDownload && !state.capturedPdfBuffer) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

async function capturePopupPdf(popup, state, context, destPath, renderHtmlToPdf, timeoutMs) {
  try {
    await waitForPopupReady(popup, state, timeoutMs);
    if (state.pendingResponsePromises.length > 0) {
      await Promise.allSettled(state.pendingResponsePromises);
    }
    await new Promise((resolve) => setTimeout(resolve, 80));

    if (state.capturedDownload) {
      const buf = await readDownloadPdf(state.capturedDownload, context, state.userAgent);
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

    if (embedSrc) {
      let resolvedUrl = null;
      try {
        const parsed = new URL(embedSrc, popup.url() || 'http://127.0.0.1');
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          resolvedUrl = parsed.href;
        }
      } catch {
        resolvedUrl = null;
      }

      if (resolvedUrl) {
        const res = await context.request.get(resolvedUrl).catch(() => null);
        if (res && res.ok()) {
          const buf = await res.body().catch(() => null);
          if (isValidPdfBuffer(buf)) {
            writePdfAtomically(destPath, buf);
            return { status: 'downloaded', mode: 'embed' };
          }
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

    if (!(await hasRenderableContent(popup))) {
      throw new Error('Janela de impressão abriu vazia (about:blank) sem conteúdo PDF ou HTML.');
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
    pendingResponsePromises: [],
    cleanupListeners: null,
    userAgent: await page.evaluate(() => navigator.userAgent).catch(() => undefined),
  };

  let resolveDownloadRace;
  const downloadPromise = new Promise((resolve) => {
    resolveDownloadRace = resolve;
  });

  const onAnyDownload = (dl) => {
    if (!popupState.capturedDownload) {
      popupState.capturedDownload = dl;
      resolveDownloadRace({ kind: 'download', value: dl });
    }
  };
  page.on('download', onAnyDownload);

  let resolvePdfBufferRace;
  const pdfBufferPromise = new Promise((resolve) => {
    resolvePdfBufferRace = resolve;
  });

  const onContextRoute = async (route) => {
    const req = route.request();
    const reqUrl = req.url();
    // GET da popup não passa por route.fetch: no portal real ele termina em "aborted" (resposta
    // chunked sem bloco final). PDFs inline viram download pela preferência
    // always_open_pdf_externally (browser.js) e são lidos por readDownloadPdf.
    if (req.method() !== 'POST' || (!reqUrl.startsWith('http://') && !reqUrl.startsWith('https://'))) {
      await route.continue().catch(() => {});
      return;
    }
    try {
      const response = await route.fetch();
      const headers = response.headers();
      const ct = (headers['content-type'] || '').toLowerCase();
      const body = await response.body();

      if (openedPopup && route.request().isNavigationRequest() && route.request().frame() === openedPopup.mainFrame()) {
        popupState.mainStatus = response.status();
      }

      if (response.ok() && (ct.includes('application/pdf') || isValidPdfBuffer(body))) {
        if (!popupState.capturedPdfBuffer && isValidPdfBuffer(body)) {
          popupState.capturedPdfBuffer = body;
          resolvePdfBufferRace({ kind: 'pdf-buffer', value: body });
        }
        await route.abort('aborted').catch(() => {});
        return;
      }

      await route.fulfill({ response, body }).catch(() => {});
    } catch {
      await route.continue().catch(() => {});
    }
  };

  await context.route('**/*', onContextRoute).catch(() => {});

  const attachPopupListeners = (popup) => {
    const onPopupResponse = (res) => {
      const task = (async () => {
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
      })();
      popupState.pendingResponsePromises.push(task);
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

  const swalPromise = waitForSweetAlert(page, timeoutMs, controller.signal).then((s) =>
    s ? { kind: 'swal', value: s } : null,
  );

  let timeoutId;
  try {
    await triggerClick();

    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error(`Tempo esgotado (${timeoutMs} ms) aguardando resposta da janela de impressão ou download.`));
      }, timeoutMs);
    });

    const winner = await Promise.race([
      pdfBufferPromise,
      popupPromise,
      downloadPromise,
      swalPromise.then((res) => res || new Promise(() => {})),
      timeoutPromise,
    ]);

    clearTimeout(timeoutId);
    controller.abort();

    if (winner.kind === 'pdf-buffer') {
      writePdfAtomically(destPath, winner.value);
      return { status: 'downloaded', mode: 'pdf-response' };
    }

    if (winner.kind === 'swal') {
      return winner.value;
    }

    if (winner.kind === 'download') {
      if (popupState.capturedPdfBuffer) {
        writePdfAtomically(destPath, popupState.capturedPdfBuffer);
        return { status: 'downloaded', mode: 'pdf-response' };
      }
      const buf = await readDownloadPdf(winner.value, context, popupState.userAgent);
      writePdfAtomically(destPath, buf);
      return { status: 'downloaded', mode: 'download' };
    }

    if (winner.kind === 'popup') {
      return await capturePopupPdf(winner.value, popupState, context, destPath, renderHtmlToPdf, timeoutMs);
    }

    throw new Error('Nenhum resultado capturado após clicar na linha.');
  } finally {
    clearTimeout(timeoutId);
    controller.abort();
    await context.unroute('**/*', onContextRoute).catch(() => {});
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
