import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { launchHeadlessBrowser } from './browser.js';
import { isValidPdfBuffer } from '../naming.js';

const CONTENT_TYPE_EXTENSIONS = new Map([
  ['application/pdf', '.pdf'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
  ['application/msword', '.doc'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', '.pptx'],
  ['application/vnd.ms-powerpoint', '.ppt'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx'],
  ['application/vnd.ms-excel', '.xls'],
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/png', '.png'],
  ['image/gif', '.gif'],
  ['image/webp', '.webp'],
  ['text/plain', '.txt'],
  ['text/csv', '.csv'],
  ['application/rtf', '.rtf'],
  ['text/rtf', '.rtf'],
  ['application/zip', '.zip'],
  ['application/x-zip-compressed', '.zip'],
  ['application/x-rar-compressed', '.rar'],
  ['application/vnd.rar', '.rar'],
]);

function escapeHtmlAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Resolve uma URL garantindo apenas protocolos http/https; retorna '' caso contrário.
 */
export function resolveHttpUrl(rawUrl, baseUrl) {
  const value = String(rawUrl ?? '').trim();
  if (!value || value === '#') {
    return '';
  }
  try {
    const parsed = baseUrl ? new URL(value, baseUrl) : new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.href;
  } catch {
    return '';
  }
}

/**
 * Injeta <base href="..."> sanitizado (apenas http/https) antes de renderizar HTML em PDF.
 */
export function injectBaseHref(html, baseUrl) {
  if (!baseUrl || /<base\b/i.test(html)) {
    return html;
  }
  const safeHref = resolveHttpUrl(baseUrl);
  if (!safeHref) {
    return html;
  }
  const safeBase = escapeHtmlAttr(safeHref);
  const baseTag = `<base href="${safeBase}">`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (match) => `${match}${baseTag}`);
  }
  return `${baseTag}${html}`;
}

export function isCompletePdfBuffer(buffer) {
  return isValidPdfBuffer(buffer) && buffer.subarray(-1024).includes('%%EOF');
}

function looksLikeHtmlBuffer(buffer) {
  if (!buffer || buffer.length === 0) return false;
  const head = buffer.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<head') || head.startsWith('<body');
}

/**
 * Grava um arquivo em disco de forma atômica via temporário `.part`, validando vazio e assinatura %PDF-.
 */
export function writeFileAtomically(destPath, buffer, { requirePdf = false } = {}) {
  const fileBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (fileBuffer.length === 0) {
    throw new Error('Conteúdo capturado está vazio (0 bytes).');
  }

  const mustBePdf = requirePdf || String(destPath || '').toLowerCase().endsWith('.pdf');
  if (mustBePdf && !isValidPdfBuffer(fileBuffer)) {
    throw new Error('Conteúdo capturado não possui cabeçalho %PDF- válido.');
  }

  const dir = path.dirname(destPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${destPath}.${process.pid}.${Date.now()}.part`;
  try {
    fs.writeFileSync(tempPath, fileBuffer);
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

/**
 * Infere extensão segura a partir do cabeçalho Content-Type.
 */
export function inferExtensionFromContentType(contentType) {
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
  return CONTENT_TYPE_EXTENSIONS.get(mime) || '';
}

function parseContentDispositionFileName(disposition) {
  const raw = String(disposition || '');
  if (!raw) return '';

  const starMatch = raw.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/);
  if (starMatch) {
    try {
      return decodeURIComponent(starMatch[1].trim().replace(/^"|"$/g, ''));
    } catch {
      return starMatch[1].trim().replace(/^"|"$/g, '');
    }
  }

  const quotedMatch = raw.match(/filename\s*=\s*"([^"\r\n]+)"/i);
  if (quotedMatch) {
    return quotedMatch[1].trim();
  }

  const plainMatch = raw.match(/filename\s*=\s*([^;\r\n]+)/i);
  return plainMatch ? plainMatch[1].trim() : '';
}

/**
 * Extrai nome sugerido do arquivo via Content-Disposition ou URL, completando a extensão pelo Content-Type.
 */
export function extractSuggestedFileName(url, headers = {}) {
  const fromHeader = parseContentDispositionFileName(headers['content-disposition']);
  let candidate = fromHeader;

  if (!candidate) {
    try {
      const parsed = new URL(url);
      const base = path.posix.basename(parsed.pathname);
      candidate = decodeURIComponent(base);
    } catch {
      candidate = 'arquivo';
    }
  }

  candidate = candidate.trim() || 'arquivo';
  const hasExt = /\.[a-zA-Z0-9]{1,8}$/.test(candidate);
  if (!hasExt) {
    const inferred = inferExtensionFromContentType(headers['content-type']);
    if (inferred) {
      candidate = `${candidate}${inferred}`;
    }
  }
  return candidate;
}

async function fetchUrlOnce(context, targetUrl, userAgent, timeoutMs, referer) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error(`URL inválida para download: ${targetUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Protocolo não permitido para download: ${parsed.protocol}`);
  }

  const client = parsed.protocol === 'https:' ? https : http;
  const cookies = await context.cookies(parsed.href).catch(() => []);
  const headers = { Accept: '*/*' };
  if (userAgent) headers['User-Agent'] = userAgent;
  if (referer) {
    try {
      if (new URL(referer).origin === parsed.origin) {
        headers.Referer = referer;
      }
    } catch {
      // Ignora referer inválido
    }
  }
  if (cookies.length > 0) {
    headers.Cookie = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let settled = false;
    let endedCleanly = false;
    let resRef = null;

    const finish = (abortedOrClosed = false) => {
      if (settled) return;
      settled = true;
      const buffer = Buffer.concat(chunks);
      resolve({
        statusCode: resRef?.statusCode || 0,
        headers: resRef?.headers || {},
        buffer,
        endedCleanly: endedCleanly && !abortedOrClosed,
      });
    };

    const req = client.get(parsed, { headers, timeout: timeoutMs }, (res) => {
      resRef = res;
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (!settled) {
          settled = true;
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            buffer: Buffer.alloc(0),
            endedCleanly: true,
          });
        }
        return;
      }

      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        endedCleanly = true;
        finish(false);
      });
      res.on('aborted', () => finish(true));
      res.on('error', () => finish(true));
      res.on('close', () => finish(!endedCleanly));
    });

    req.on('timeout', () => {
      req.destroy(new Error(`Tempo esgotado (${timeoutMs} ms) ao baixar ${parsed.href}.`));
    });
    req.on('error', (err) => {
      if (settled) return;
      if (chunks.length > 0) {
        finish(true);
      } else {
        settled = true;
        reject(err);
      }
    });
  });
}

/**
 * Baixa recurso autenticado via Node recalculando cookies do contexto a cada salto de redirecionamento.
 */
export async function downloadAuthenticatedUrl(
  context,
  url,
  { userAgent, referer, expectPdf = false, allowHtml = false, maxRedirects = 5, timeoutMs = 30000 } = {},
) {
  let currentUrl = url;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const res = await fetchUrlOnce(context, currentUrl, userAgent, timeoutMs, referer);

    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      currentUrl = new URL(res.headers.location, currentUrl).href;
      continue;
    }

    if (res.statusCode !== 200) {
      throw new Error(`Erro HTTP ${res.statusCode} ao baixar ${currentUrl}.`);
    }

    const contentType = String(res.headers['content-type'] || '').toLowerCase();
    if (!res.endedCleanly && !isCompletePdfBuffer(res.buffer)) {
      throw new Error(`Download interrompido antes da conclusão para ${currentUrl}.`);
    }

    if (!allowHtml && (contentType.includes('text/html') || looksLikeHtmlBuffer(res.buffer))) {
      throw new Error(`O servidor retornou uma página HTML (possível sessão expirada) em vez do arquivo em ${currentUrl}.`);
    }

    if (expectPdf && !isValidPdfBuffer(res.buffer)) {
      throw new Error(`O arquivo baixado de ${currentUrl} não possui assinatura %PDF- válida.`);
    }

    if (res.buffer.length === 0) {
      throw new Error(`Arquivo vazio (0 bytes) retornado por ${currentUrl}.`);
    }

    return {
      buffer: res.buffer,
      contentType,
      suggestedFileName: extractSuggestedFileName(currentUrl, res.headers),
      finalUrl: currentUrl,
    };
  }

  throw new Error(`Limite de redirecionamentos excedido ao baixar ${url}.`);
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
      browserPromise = launchHeadlessBrowser(options)
        .then(({ browser }) => browser)
        .catch((err) => {
          browserPromise = null;
          throw err;
        });
    }
    return browserPromise;
  }

  return {
    async renderHtmlToPdf(html, baseUrl, storageState, pdfOptions = {}) {
      const browser = await getBrowser();
      const context = await browser.newContext(storageState ? { storageState } : {});
      try {
        await installPrintBlocker(context);
        const page = await context.newPage();
        const htmlWithBase = injectBaseHref(html, baseUrl);
        await page.setContent(htmlWithBase, { waitUntil: 'load', timeout: 8000 });
        await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
        return await page.pdf({ format: 'A4', printBackground: true, ...pdfOptions });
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
