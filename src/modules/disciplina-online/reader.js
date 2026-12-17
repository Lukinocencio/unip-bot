import { resolveHttpUrl } from '../../core/downloader.js';
import { parseDisciplineHeader, sanitizeSegment } from '../../naming.js';

const FILE_EXTENSIONS_REGEX =
  /\.(pdf|docx?|xlsx?|pptx?|jpe?g|png|gif|webp|txt|csv|rtf|zip|rar|7z|odt|ods|odp)(\?|#|$)/i;

/**
 * Verifica se a aba atual do Disciplina On-line está autenticada e pronta.
 */
export async function isDisciplinaOnlineReady(page) {
  return page
    .evaluate(() => {
      if (document.readyState !== 'complete') return false;
      const hasPassword = Array.from(document.querySelectorAll('input[type="password"]')).some((el) => {
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      });
      if (hasPassword) return false;
      return Boolean(
        document.querySelector('a[href*="/disciplina/detalhes/"], #lista-conteudos a[href*="/conteudo/detalhes/"]'),
      );
    })
    .catch(() => false);
}

/**
 * Aguarda o desaparecimento de indicadores "CARREGANDO O CONTEÚDO." / spinners na página ou frame.
 */
export async function waitForOnlineContentLoaded(frameOrPage, { timeoutMs = 20000 } = {}) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const status = await frameOrPage
      .evaluate(() => {
        if (document.readyState !== 'complete') {
          return { loaded: false, hasLoader: true };
        }

        const isVisible = (el) => {
          if (!el) return false;
          const s = window.getComputedStyle(el);
          if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') {
            return false;
          }
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };

        const loaderSelectors = [
          'img[src*="loading" i]',
          '[id*="carregando" i]',
          '[class*="carregando" i]',
          '.loading',
          '#loading',
          '[class*="spinner" i]',
          '[class*="loader" i]',
          '[id*="loader" i]',
        ];

        const hasVisibleLoaderEl = Array.from(document.querySelectorAll(loaderSelectors.join(','))).some(isVisible);
        if (hasVisibleLoaderEl) {
          return { loaded: false, hasLoader: true };
        }

        const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
        const loadingTextRegex = /carregando(\s+o\s+conte[uú]do|\s+exerc[ií]cios?|\s+suas\s+disciplinas)?\.?/i;
        if (loadingTextRegex.test(bodyText)) {
          const nodes = Array.from(document.querySelectorAll('div, span, p, h1, h2, h3, h4, strong, b'));
          const hasVisibleTextLoader = nodes.some((el) => {
            if (!isVisible(el)) return false;
            const ownText = (el.innerText || '').replace(/\s+/g, ' ').trim();
            return ownText.length > 0 && ownText.length <= 80 && loadingTextRegex.test(ownText);
          });
          if (hasVisibleTextLoader || bodyText.length <= 80) {
            return { loaded: false, hasLoader: true };
          }
        }

        return { loaded: true, hasLoader: false };
      })
      .catch(() => ({ loaded: false, hasLoader: true }));

    if (status.loaded && !status.hasLoader) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 80));
  }

  throw new Error('Tempo esgotado aguardando o conteúdo da página terminar de carregar ("CARREGANDO").');
}

/**
 * Conta quantas disciplinas marcadas como (SEM CONTEÚDO) foram ignoradas na listagem.
 */
export async function countSkippedWithoutContent(page) {
  return page
    .evaluate(() => {
      const items = new Set();
      document.querySelectorAll('.disciplina-sem-conteudo').forEach((el) => items.add(el));
      document.querySelectorAll('a[href*="/disciplina/detalhes/"]').forEach((a) => {
        const text = (a.textContent || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        if (text.includes('sem conteudo')) {
          items.add(a);
        }
      });
      return items.size;
    })
    .catch(() => 0);
}

/**
 * Extrai todas as disciplinas disponíveis em /disciplina/lista (On-line e Presenciais Auto-Avaliação),
 * ignorando itens marcados com (SEM CONTEÚDO) ou atalhos .Ava.
 */
export async function extractOnlineDisciplines(page) {
  const baseUrl = page.url();
  const rawList = await page.evaluate(() => {
    const anchors = Array.from(document.querySelectorAll('a[href*="/disciplina/detalhes/"]'));
    return anchors
      .filter((a) => {
        if (a.closest('.disciplina-sem-conteudo') || a.classList.contains('Ava')) {
          return false;
        }
        const normText = (a.textContent || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        return !normText.includes('sem conteudo');
      })
      .map((a) => {
        const isPresencial = Boolean(a.closest('#caixa-presencial, .presencial-lista, .presencial-cards-model'));
        return {
          title: (a.textContent || '').replace(/\s+/g, ' ').trim(),
          href: a.getAttribute('href') || '',
          categoria: isPresencial ? 'Presencial (Auto-Avaliação)' : 'On-line',
        };
      });
  });

  const seenUrls = new Set();
  const disciplines = [];
  for (const item of rawList) {
    const absUrl = resolveHttpUrl(item.href, baseUrl);
    if (!absUrl || seenUrls.has(absUrl)) continue;
    seenUrls.add(absUrl);

    const parsed = parseDisciplineHeader(item.title || absUrl);
    disciplines.push({
      title: item.title,
      url: absUrl,
      categoria: item.categoria,
      ...parsed,
    });
  }
  return disciplines;
}

/**
 * Extrai o cabeçalho da disciplina e os módulos da barra lateral em /disciplina/detalhes/<id>.
 */
export async function extractDisciplineModules(page) {
  const baseUrl = page.url();
  const data = await page.evaluate(() => {
    const headerEl =
      document.querySelector('#topo-mig-caminho u') || document.querySelector('#topo-mig-caminho');
    const headerText = (headerEl?.textContent || '').replace(/\s+/g, ' ').trim();

    let anchors = Array.from(
      document.querySelectorAll('#lista-conteudos li a.titulo[href*="/conteudo/detalhes/"], a.titulo[href*="/conteudo/detalhes/"]'),
    );
    if (anchors.length === 0) {
      anchors = Array.from(document.querySelectorAll('#lista-conteudos a[href*="/conteudo/detalhes/"], a[href*="/conteudo/detalhes/"]'));
    }

    const items = anchors.map((a) => ({
      title: (a.textContent || '').replace(/\s+/g, ' ').trim(),
      href: a.getAttribute('href') || '',
      rel: a.getAttribute('rel') || '',
    }));

    return { headerText, items };
  });

  const parsedHeader = parseDisciplineHeader(data.headerText);
  const seenUrls = new Set();
  const modules = [];

  data.items.forEach((item) => {
    const contentUrl = resolveHttpUrl(item.href, baseUrl);
    if (!contentUrl || seenUrls.has(contentUrl)) return;
    seenUrls.add(contentUrl);

    const index = modules.length + 1;
    const prefix = String(index).padStart(2, '0');
    const modSeg = sanitizeSegment(item.title) || `MODULO_${index}`;
    const idMatch = contentUrl.match(/\/conteudo\/detalhes\/(\d+)/i);
    const conteudoId = item.rel || (idMatch ? idMatch[1] : '');
    const exerciseUrl = conteudoId ? new URL(`/exercicio/lista/${conteudoId}`, baseUrl).href : '';

    modules.push({
      index,
      conteudoId,
      title: item.title || `Módulo ${index}`,
      folderName: `${prefix}_${modSeg}`,
      contentUrl,
      exerciseUrl,
    });
  });

  return {
    discipline: parsedHeader,
    modules,
  };
}

/**
 * Extrai links de arquivos anexados dentro da página ou frame de conteúdo (/conteudo/detalhes/<id>).
 */
export async function extractModuleAttachments(frameOrPage) {
  const baseUrl = frameOrPage.url();
  const rawLinks = await frameOrPage.evaluate(() => {
    return Array.from(document.querySelectorAll('a[href]')).map((a) => {
      const href = (a.getAttribute('href') || '').trim();
      const text = (a.textContent || '').replace(/\s+/g, ' ').trim();
      const title = (a.getAttribute('title') || '').trim();
      const hasDownloadAttr = a.hasAttribute('download');
      const onclick = (a.getAttribute('onclick') || '').trim();
      const img = a.querySelector('img');
      const imgSrc = (img?.getAttribute('src') || '').trim();
      return { href, text, title, hasDownloadAttr, onclick, imgSrc };
    });
  });

  const seenUrls = new Set();
  const attachments = [];

  rawLinks.forEach((link, idx) => {
    const { href, text, title, hasDownloadAttr, onclick, imgSrc } = link;
    if (!href || href === '#' || href.toLowerCase().startsWith('javascript:')) return;
    const isFileExt = FILE_EXTENSIONS_REGEX.test(href);
    if (!isFileExt && /\/(login|disciplina\/(?:lista|detalhes)|conteudo\/detalhes|exercicio\/lista)\b/i.test(href)) {
      return;
    }
    if (/print|imprim/i.test(`${text} ${title} ${onclick}`)) return;

    const isDownloadRoute = /\/(arquivo|arquivos|anexo|anexos|download|material|midia|upload)\b/i.test(href);
    const hasFileIcon = /(word|doc|pdf|excel|xls|ppt|img|txt|zip|arquivo|anexo|download)/i.test(imgSrc);

    if (!hasDownloadAttr && !isFileExt && !isDownloadRoute && !hasFileIcon) {
      return;
    }

    const absUrl = resolveHttpUrl(href, baseUrl);
    if (!absUrl || seenUrls.has(absUrl)) return;
    seenUrls.add(absUrl);

    attachments.push({
      index: idx,
      url: absUrl,
      label: text || title || '',
    });
  });

  return attachments;
}

/**
 * Verifica se o módulo possui conteúdo substancial próprio além dos links de arquivos anexados.
 */
export async function hasSubstantialModuleContent(frameOrPage, attachments = []) {
  if (!attachments || attachments.length === 0) {
    return true;
  }

  const attachmentUrls = attachments.map((a) => a.url);
  return frameOrPage
    .evaluate((urls) => {
      if (!document.body) return false;
      const clone = document.body.cloneNode(true);
      clone
        .querySelectorAll(
          'script, style, noscript, a[onclick*="print"], button[onclick*="print"], a:has(.fa-print), button:has(.fa-print), img[src*="print" i], img[src*="imprim" i]',
        )
        .forEach((n) => n.remove());

      const extRegex = /\.(pdf|docx?|xlsx?|pptx?|jpe?g|png|gif|webp|txt|csv|rtf|zip|rar|7z|odt|ods|odp)(\?|#|$)/i;
      const urlSet = new Set(urls);
      clone.querySelectorAll('a[href]').forEach((a) => {
        const href = (a.getAttribute('href') || '').trim();
        let absHref = href;
        try {
          absHref = new URL(href, window.location.href).href;
        } catch {
          // Mantém href original
        }
        if (urlSet.has(absHref) || urlSet.has(href) || extRegex.test(href)) {
          a.remove();
        }
      });

      const rawText = (clone.innerText || clone.textContent || '')
        .replace(/https?:\/\/\S+/gi, ' ')
        .replace(/[\s()[\]{}.,;:!?\-–—_/\\|]+/g, ' ')
        .trim();

      if (rawText.length >= 40) {
        return true;
      }

      const hasContentImage = Array.from(clone.querySelectorAll('img')).some((img) => {
        const src = (img.getAttribute('src') || '').toLowerCase();
        if (/(pdf|word|doc|excel|xls|ppt|loading|print|imprim|icon)/i.test(src)) {
          return false;
        }
        const w = Number(img.getAttribute('width') || img.naturalWidth || 0);
        const h = Number(img.getAttribute('height') || img.naturalHeight || 0);
        return w >= 80 || h >= 80;
      });

      return hasContentImage;
    }, attachmentUrls)
    .catch(() => true);
}

/**
 * Verifica se a página ou frame /exercicio/lista/<id> possui exercícios imprimíveis.
 */
export async function detectExerciseState(frameOrPage) {
  return frameOrPage
    .evaluate(() => {
      const text = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
      if (!text || /não\s+há\s+exerc[ií]cio|nenhum\s+exerc[ií]cio/i.test(text)) {
        return { available: false };
      }
      const hasNormalRadio = Array.from(document.querySelectorAll('input[type="radio"]')).some((r) =>
        /normal/i.test(`${r.parentElement?.textContent || ''} ${r.value || ''}`),
      );
      const hasPrintBtn = Array.from(document.querySelectorAll('input[type="button"], input[type="submit"], button, a')).some(
        (el) => /imprimir/i.test(`${el.textContent || ''} ${el.getAttribute('value') || ''}`),
      );
      return { available: hasNormalRadio && hasPrintBtn };
    })
    .catch(() => ({ available: false }));
}
