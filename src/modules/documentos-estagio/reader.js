import { resolveHttpUrl } from '../../core/downloader.js';

async function isEstagioFrameReady(frame) {
  return frame
    .evaluate(() => {
      if (document.readyState !== 'interactive' && document.readyState !== 'complete') return false;

      const isVisible = (el) => {
        if (!el) return false;
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      };

      const hasPassword = Array.from(document.querySelectorAll('input[type="password"]')).some(isVisible);
      if (hasPassword) return false;

      const norm = (t) =>
        String(t || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();

      const bodyText = norm(document.body?.innerText || '');
      const hasSsoLinks = Boolean(document.querySelector('a[href*="sistemas/acesso"]'));
      if (hasSsoLinks && !bodyText.includes('kit do estudante')) {
        return false;
      }

      const hasEstagioMarker =
        bodyText.includes('kit do estudante') ||
        bodyText.includes('estagio obrigatorio') ||
        bodyText.includes('estagio nao obrigatorio') ||
        bodyText.includes('agente de integracao') ||
        bodyText.includes('orientacao ao aluno') ||
        bodyText.includes('aditivos ao termo');

      if (!hasEstagioMarker) return false;

      return Array.from(document.querySelectorAll('a, button, input[type="button"], input[type="submit"], [onclick]')).some(
        (el) => {
          if (!isVisible(el)) return false;
          const label = norm(el.textContent || el.getAttribute('value') || '');
          const href = (el.getAttribute('href') || '').toLowerCase();
          return label.includes('download') || /\.pdf(\b|[?#])/i.test(href);
        },
      );
    })
    .catch(() => false);
}

/**
 * Localiza o frame (principal ou iframe) que contém a página do Kit do Estudante pronta.
 */
export async function findEstagioFrame(page) {
  const frames = [page.mainFrame(), ...page.frames().filter((f) => f !== page.mainFrame())];
  for (const frame of frames) {
    if (frame.isDetached()) continue;
    if (await isEstagioFrameReady(frame)) {
      return frame;
    }
  }
  return null;
}

/**
 * Verifica se a página de Procedimentos e Orientações de Estágio (Kit do Estudante) está carregada e pronta.
 */
export async function isEstagioReady(page) {
  return Boolean(await findEstagioFrame(page));
}

/**
 * Extrai a lista de documentos PDF (botões azuis) agrupados por seção na página Kit do Estudante.
 */
export async function extractEstagioDocuments(page) {
  const frame = (await findEstagioFrame(page)) || page.mainFrame();
  const baseUrl = frame.url();

  const rawItems = await frame.evaluate(() => {
    for (const oldEl of document.querySelectorAll('[data-unip-estagio-idx]')) {
      oldEl.removeAttribute('data-unip-estagio-idx');
    }

    const norm = (t) =>
      String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const cleanText = (t) => String(t || '').replace(/\s+/g, ' ').trim();

    const isVisible = (el) => {
      if (!el) return false;
      const s = window.getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    };

    const parseRgb = (colorStr) => {
      const m = String(colorStr || '').match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
      if (!m) return null;
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) };
    };

    const isDocControl = (el) => {
      const href = (el.getAttribute('href') || '').toLowerCase();
      const onclick = (el.getAttribute('onclick') || '').toLowerCase();
      const cls = String(el.className || '').toLowerCase();
      if (/\.docx?(\b|[?#])/i.test(href) || /\.docx?(\b|[?#'"])/i.test(onclick)) return true;
      if (/\b(btn-success|bg-success)\b/.test(cls)) return true;
      const bg = parseRgb(window.getComputedStyle(el).backgroundColor);
      if (bg && bg.g > 110 && bg.g > bg.r + 25 && bg.g > bg.b + 20) return true;
      return false;
    };

    const isBlueOrPdfControl = (el) => {
      if (isDocControl(el)) return false;
      const href = (el.getAttribute('href') || '').toLowerCase();
      const onclick = (el.getAttribute('onclick') || '').toLowerCase();
      const cls = String(el.className || '').toLowerCase();
      if (/\.pdf(\b|[?#])/i.test(href) || /\.pdf(\b|[?#'"])/i.test(onclick)) return true;
      if (/\b(btn-primary|btn-info|bg-primary)\b/.test(cls)) return true;
      const bg = parseRgb(window.getComputedStyle(el).backgroundColor);
      if (bg && bg.b > 110 && bg.b > bg.r + 25 && bg.b >= bg.g - 15) return true;
      return false;
    };

    const isDownloadControl = (el) => {
      if (!isVisible(el)) return false;
      const label = norm(el.textContent || el.getAttribute('value') || '');
      const href = (el.getAttribute('href') || '').toLowerCase();
      const onclick = (el.getAttribute('onclick') || '').toLowerCase();
      return label.includes('download') || /\.pdf(\b|[?#])/i.test(href) || onclick.length > 0;
    };

    const findSectionTitleForTable = (table) => {
      const caption = cleanText(table.querySelector('caption')?.textContent);
      if (caption) return caption;

      const theadRows = Array.from(table.querySelectorAll('thead tr'));
      if (theadRows.length > 1) {
        const firstCells = Array.from(theadRows[0].querySelectorAll(':scope > th, :scope > td'));
        if (firstCells.length === 1 && Number(firstCells[0].getAttribute('colspan') || 1) > 1) {
          const hasControls = firstCells[0].querySelector('a, button, input[type="button"], [onclick]');
          const secText = cleanText(firstCells[0].textContent);
          if (!hasControls && secText) return secText;
        }
      }

      const card = table.closest('.card, .panel, section');
      if (card) {
        const header = card.querySelector(':scope > .card-header, :scope > .panel-heading, :scope > h2, :scope > h3, :scope > h4');
        const headerText = cleanText(header?.textContent);
        if (headerText) return headerText;
      }

      const anchors = [table];
      if (table.parentElement?.classList?.contains('table-responsive')) {
        anchors.push(table.parentElement);
      }

      for (const anchor of anchors) {
        let prev = anchor.previousElementSibling;
        let steps = 0;
        while (prev && steps < 3) {
          if (!prev.matches('table, script, style')) {
            const text = cleanText(prev.textContent);
            const n = norm(text);
            if (text && !n.includes('kit do estudante') && !n.includes('os documentos estao disponiveis')) {
              return text;
            }
          }
          prev = prev.previousElementSibling;
          steps += 1;
        }
      }
      return 'DOCUMENTOS_GERAIS';
    };

    const results = [];
    let domIndex = 0;

    const registerItem = (section, name, controlEl) => {
      const cleanName = cleanText(name);
      if (!cleanName || !controlEl) return;
      controlEl.setAttribute('data-unip-estagio-idx', String(domIndex));
      const tag = controlEl.tagName.toUpperCase();
      const rawHref = tag === 'A' ? cleanText(controlEl.getAttribute('href')) : '';
      const hasOnclick = controlEl.hasAttribute('onclick');
      results.push({
        domIndex,
        section: cleanText(section) || 'DOCUMENTOS_GERAIS',
        name: cleanName,
        rawHref,
        hasOnclick,
      });
      domIndex += 1;
    };

    // Estratégia 1: tabelas estruturadas
    const tables = Array.from(document.querySelectorAll('table')).filter(isVisible);
    for (const table of tables) {
      let currentSection = findSectionTitleForTable(table);
      const headerRow = table.querySelector('thead tr:last-child') || table.querySelector('tr:first-child');
      const headers = headerRow
        ? Array.from(headerRow.querySelectorAll('th, td')).map((c) => norm(c.textContent))
        : [];

      const docColIdx = Math.max(
        0,
        headers.findIndex((h) => h.includes('documento')),
      );
      const pdfColIdx = headers.findIndex((h) => h.includes('pdf') && !h.includes('doc'));
      const docFormatColIdx = headers.findIndex(
        (h) => (h === 'doc' || h.includes('doc/docx') || /\bdoc\b/.test(h)) && !h.includes('documento') && !h.includes('pdf'),
      );

      const rows = Array.from(table.querySelectorAll('tbody tr, tr')).filter((tr) => tr !== headerRow);
      for (const tr of rows) {
        const cells = Array.from(tr.querySelectorAll(':scope > td, :scope > th'));
        if (cells.length === 0) continue;

        if (cells.length === 1 && Number(cells[0].getAttribute('colspan') || 1) > 1) {
          const hasControls = cells[0].querySelector('a, button, input[type="button"], [onclick]');
          const secText = cleanText(cells[0].textContent);
          if (!hasControls && secText) {
            currentSection = secText;
            continue;
          }
        }

        const headerCellText = norm(cells[docColIdx]?.textContent || '');
        if (cells.every((c) => c.tagName === 'TH') || headerCellText === 'documento') {
          continue;
        }

        const docName = cleanText(cells[docColIdx]?.textContent || cells[0]?.textContent || '');
        if (!docName) continue;

        let pdfControl = null;
        if (pdfColIdx >= 0 && cells[pdfColIdx]) {
          const candidates = Array.from(
            cells[pdfColIdx].querySelectorAll('a, button, input[type="button"], input[type="submit"], [onclick]'),
          ).filter((el) => isDownloadControl(el) && !isDocControl(el));
          pdfControl = candidates[0] || null;
        } else {
          const allowedCells = cells.filter((_, idx) => idx !== docFormatColIdx);
          const candidates = allowedCells
            .flatMap((c) => Array.from(c.querySelectorAll('a, button, input[type="button"], input[type="submit"], [onclick]')))
            .filter((el) => isDownloadControl(el) && isBlueOrPdfControl(el));
          pdfControl = candidates[0] || null;
        }

        if (pdfControl) {
          registerItem(currentSection, docName, pdfControl);
        }
      }
    }

    // Estratégia 2: fallback para layout em cards/rows sem <table>
    if (results.length === 0) {
      const containers = Array.from(document.querySelectorAll('.card, .panel, section')).filter(isVisible);
      for (const container of containers) {
        const headerEl = container.querySelector(':scope > .card-header, :scope > .panel-heading, :scope > h2, :scope > h3, :scope > h4');
        const sectionTitle = cleanText(headerEl?.textContent);
        if (!sectionTitle) continue;

        const rows = Array.from(container.querySelectorAll('.row, li, .list-group-item')).filter(isVisible);
        for (const row of rows) {
          const controls = Array.from(
            row.querySelectorAll('a, button, input[type="button"], input[type="submit"], [onclick]'),
          ).filter(isDownloadControl);
          if (controls.length === 0) continue;

          const pdfControl = controls.find(isBlueOrPdfControl);
          if (!pdfControl) continue;

          const clone = row.cloneNode(true);
          for (const btn of clone.querySelectorAll('a, button, input[type="button"], input[type="submit"], [onclick]')) {
            btn.remove();
          }
          const docName = cleanText(clone.textContent);
          if (docName) {
            registerItem(sectionTitle, docName, pdfControl);
          }
        }
      }
    }

    return results;
  });

  return rawItems.map((item) => {
    const resolvedUrl = resolveHttpUrl(item.rawHref, baseUrl);
    return {
      domIndex: item.domIndex,
      section: item.section,
      name: item.name,
      url: resolvedUrl,
      frameUrl: baseUrl,
      isDirectLink: Boolean(resolvedUrl) && !item.hasOnclick,
    };
  });
}

/**
 * Aciona o clique no botão de download azul marcado com data-unip-estagio-idx.
 */
export async function triggerEstagioDownloadClick(page, domIndex) {
  const frame = (await findEstagioFrame(page)) || page.mainFrame();
  const clicked = await frame.evaluate((idx) => {
    const el = document.querySelector(`[data-unip-estagio-idx="${idx}"]`);
    if (!el) return false;
    el.click();
    return true;
  }, domIndex);

  if (!clicked) {
    throw new Error(`Botão de download de estágio (${domIndex}) não encontrado na página.`);
  }
}
