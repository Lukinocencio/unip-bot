const NEXT_PAGE_SELECTOR = [
  '.dataTables_paginate a.paginate_enabled_next',
  '.paginate_enabled_next',
  '.dataTables_paginate li.next:not(.disabled):not(.paginate_disabled_next) a',
  '.dataTables_paginate a.next:not(.disabled):not(.paginate_disabled_next)',
].join(', ');

/**
 * Extrai as linhas visíveis da tabela de Conteúdo Programático.
 */
export async function extractVisibleRows(page) {
  return page.evaluate(() => {
    const norm = (text) =>
      String(text || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

    const tables = Array.from(document.querySelectorAll('table'));
    let targetTable = null;
    let colMap = null;

    for (const table of tables) {
      const style = window.getComputedStyle(table);
      const rect = table.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) {
        continue;
      }
      if (table.querySelectorAll('tbody tr').length === 0) continue;

      const headers = Array.from(table.querySelectorAll('thead th, tr:first-child th'));
      if (headers.length === 0) continue;

      const normalizedHeaders = headers.map((th) => norm(th.textContent));
      const codigoIdx = normalizedHeaders.findIndex((h) => h.includes('codigo'));
      const disciplinaIdx = normalizedHeaders.findIndex((h) => h.includes('disciplina'));

      if (codigoIdx !== -1 && disciplinaIdx !== -1) {
        targetTable = table;
        colMap = {
          serie: normalizedHeaders.findIndex((h) => h.includes('serie')),
          codigo: codigoIdx,
          disciplina: disciplinaIdx,
          validade: normalizedHeaders.findIndex((h) => h.includes('validade')),
        };
        break;
      }
    }

    if (!targetTable || !colMap) {
      return [];
    }

    const tbodyRows = Array.from(targetTable.querySelectorAll('tbody tr'));
    const rows = [];

    for (const tr of tbodyRows) {
      if (tr.querySelector('.dataTables_empty')) continue;
      const cells = Array.from(tr.querySelectorAll('td'));
      if (cells.length < 4) continue;

      const textAt = (idx) => (idx >= 0 && idx < cells.length ? cells[idx].textContent.trim() : '');
      const serie = textAt(colMap.serie);
      const codigo = textAt(colMap.codigo);
      const disciplina = textAt(colMap.disciplina);
      const validade = textAt(colMap.validade);

      if (!codigo && !disciplina) continue;

      rows.push({
        rowIndex: rows.length,
        serie,
        codigo,
        disciplina,
        validade,
        signature: `${serie}|${codigo}|${disciplina}|${validade}`,
      });
    }

    return rows;
  });
}

/**
 * Clica no ícone/botão de impressão na 1ª célula da linha informada.
 */
export async function triggerRowPrintClick(page, rowIndex) {
  const clicked = await page.evaluate((targetIndex) => {
    const norm = (text) =>
      String(text || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

    const tables = Array.from(document.querySelectorAll('table'));
    let targetTable = null;
    let colMap = null;

    for (const table of tables) {
      const style = window.getComputedStyle(table);
      const rect = table.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) {
        continue;
      }
      if (table.querySelectorAll('tbody tr').length === 0) continue;

      const headers = Array.from(table.querySelectorAll('thead th, tr:first-child th'));
      if (headers.length === 0) continue;
      const normalizedHeaders = headers.map((th) => norm(th.textContent));
      const codigoIdx = normalizedHeaders.findIndex((h) => h.includes('codigo'));
      const disciplinaIdx = normalizedHeaders.findIndex((h) => h.includes('disciplina'));
      if (codigoIdx !== -1 && disciplinaIdx !== -1) {
        targetTable = table;
        colMap = { codigo: codigoIdx, disciplina: disciplinaIdx };
        break;
      }
    }

    if (!targetTable || !colMap) return false;

    const dataRows = Array.from(targetTable.querySelectorAll('tbody tr')).filter((tr) => {
      if (tr.querySelector('.dataTables_empty')) return false;
      const cells = Array.from(tr.querySelectorAll('td'));
      if (cells.length < 4) return false;
      const codigo = cells[colMap.codigo]?.textContent.trim() || '';
      const disciplina = cells[colMap.disciplina]?.textContent.trim() || '';
      return Boolean(codigo || disciplina);
    });

    const row = dataRows[targetIndex];
    if (!row) return false;

    const firstCell = row.querySelector('td');
    if (!firstCell) return false;

    const trigger = firstCell.querySelector('a, button, input, [onclick], img, i') || firstCell;
    trigger.click();
    return true;
  }, rowIndex);

  if (!clicked) {
    throw new Error(`Não foi possível localizar o botão de impressão da linha ${rowIndex}.`);
  }
}

/**
 * Avança para a próxima página da tabela DataTables 1.9.4 se o botão estiver habilitado.
 */
export async function goToNextPageIfAvailable(page, timeoutMs = 4000) {
  const beforeRows = await extractVisibleRows(page);
  const beforeSignature = beforeRows.map((r) => r.signature).join('\n');

  const nextLocator = page.locator(NEXT_PAGE_SELECTOR).first();
  if ((await nextLocator.count()) === 0) {
    return false;
  }

  const isEnabled = await nextLocator.evaluate((el) => {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
    const cls = el.className || '';
    if (cls.includes('paginate_disabled_next') || cls.includes('disabled')) return false;
    const parentLi = el.closest('li');
    if (parentLi && (parentLi.classList.contains('disabled') || parentLi.classList.contains('paginate_disabled_next'))) {
      return false;
    }
    return true;
  });

  if (!isEnabled) {
    return false;
  }

  await nextLocator.click();

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const afterRows = await extractVisibleRows(page);
    const afterSignature = afterRows.map((r) => r.signature).join('\n');
    if (afterSignature && afterSignature !== beforeSignature) {
      return true;
    }
    await page.waitForTimeout(80);
  }

  return false;
}
