import { resolveHttpUrl } from '../../core/downloader.js';

/**
 * Verifica se a Secretaria On-line está autenticada e pronta para coleta de documentos.
 */
export async function isSecretariaReady(page) {
  return page
    .evaluate(() => {
      if (document.readyState !== 'complete') return false;
      const hasPassword = Array.from(document.querySelectorAll('input[type="password"]')).some((el) => {
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      });
      if (hasPassword) return false;

      const url = window.location.href;
      if (!url.includes('NovaSecretaria') && !url.includes('sec2.unip.br') && !document.querySelector('a[href*="ReimpressaoContrato"]')) {
        return false;
      }

      const text = (document.body?.innerText || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();

      return (
        text.includes('informacoes academicas') ||
        text.includes('atestado de matricula') ||
        text.includes('historico de contratacoes') ||
        Boolean(document.querySelector('a[href*="ReimpressaoContrato"], a[href*="ImpressaoAtestado"]'))
      );
    })
    .catch(() => false);
}

/**
 * Extrai o semestre atual da tela (ex.: "Serie/Turma: 08/CC8P48" -> "08"), ou "" se ausente.
 */
export async function extractCurrentSemester(page) {
  return page
    .evaluate(() => {
      const text = (document.body?.innerText || '').replace(/\s+/g, ' ');
      const match = text.match(/S[eé]rie\s*\/\s*Turma\s*:\s*0*(\d{1,2})\b/i);
      if (match) {
        return match[1].padStart(2, '0');
      }
      const semMatch = text.match(/Semestre\s*:\s*0*(\d{1,2})\b/i);
      return semMatch ? semMatch[1].padStart(2, '0') : '';
    })
    .catch(() => '');
}

/**
 * Localiza a URL da página de Contratos (2ª via) no menu Informações Acadêmicas.
 */
export async function findContratosUrl(page) {
  const baseUrl = page.url();
  const href = await page
    .evaluate(() => {
      const norm = (t) =>
        String(t || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();

      const getMenuLabel = (container) => {
        const toggle = container.querySelector(':scope > a, :scope > button, :scope > span, :scope > label');
        return norm(toggle ? toggle.textContent : '');
      };

      const isInsideServiceRequest = (el) => {
        let cur = el.parentElement;
        while (cur) {
          if (cur.matches('li, .dropdown')) {
            const label = getMenuLabel(cur);
            if (label.includes('solicitacao de servico') || label.includes('solicitacoes de servico')) {
              return true;
            }
          }
          cur = cur.parentElement;
        }
        return false;
      };

      const academicContainers = Array.from(document.querySelectorAll('li, .dropdown')).filter((container) => {
        if (container.querySelector(':scope > #informacoesAcademicasDp')) return !isInsideServiceRequest(container);
        const label = getMenuLabel(container);
        return (
          (label.includes('informacoes academicas') || label.includes('documentos online')) &&
          !isInsideServiceRequest(container)
        );
      });
      const searchRoots = academicContainers.length > 0 ? academicContainers : [document];
      const links = searchRoots.flatMap((root) => Array.from(root.querySelectorAll('a[href]')));

      const match = links.find((a) => {
        if (isInsideServiceRequest(a)) return false;
        const h = a.getAttribute('href') || '';
        if (/solicitacaoservicos/i.test(h)) return false;
        const t = norm(a.textContent);
        return /ReimpressaoContrato/i.test(h) || (t.includes('contratos') && t.includes('2'));
      });
      return match ? match.getAttribute('href') : null;
    })
    .catch(() => null);

  if (href) {
    return resolveHttpUrl(href, baseUrl) || null;
  }
  return null;
}

/**
 * Extrai as linhas da tabela de contratos em ReimpressaoContrato.
 */
export async function extractContractRows(page) {
  return page.evaluate(() => {
    const norm = (t) =>
      String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

    const tables = Array.from(document.querySelectorAll('table'));
    const table = tables.find((tbl) => {
      const headers = Array.from(tbl.querySelectorAll('thead th, tr:first-child th')).map((th) =>
        norm(th.textContent),
      );
      return headers.some((h) => h.includes('referencia')) && headers.some((h) => h.includes('numero'));
    });

    if (!table) return [];

    const headers = Array.from(table.querySelectorAll('thead th, tr:first-child th')).map((th) =>
      norm(th.textContent),
    );
    const refIdx = headers.findIndex((h) => h.includes('referencia'));
    const numIdx = headers.findIndex((h) => h.includes('numero'));
    const tipoIdx = headers.findIndex((h) => h.includes('tipo'));

    const rows = Array.from(table.querySelectorAll('tbody tr'));
    return rows
      .map((tr, rowIndex) => {
        const cells = Array.from(tr.querySelectorAll('td'));
        if (cells.length === 0) return null;
        return {
          rowIndex,
          referencia: (cells[refIdx >= 0 ? refIdx : 0]?.textContent || '').trim(),
          numero: (cells[numIdx >= 0 ? numIdx : 1]?.textContent || '').trim(),
          tipo: tipoIdx >= 0 ? (cells[tipoIdx]?.textContent || '').trim() : '',
        };
      })
      .filter((r) => r && (r.referencia || r.numero));
  });
}

/**
 * Aciona o clique na linha do contrato (link/botão interno ou própria linha tr).
 */
export async function triggerContractRowClick(page, rowIndex) {
  await page.evaluate((idx) => {
    const norm = (t) =>
      String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

    const table = Array.from(document.querySelectorAll('table')).find((tbl) => {
      const headers = Array.from(tbl.querySelectorAll('thead th, tr:first-child th')).map((th) =>
        norm(th.textContent),
      );
      return headers.some((h) => h.includes('referencia')) && headers.some((h) => h.includes('numero'));
    });
    if (!table) {
      throw new Error('Tabela de contratos não encontrada.');
    }

    const row = table.querySelectorAll('tbody tr')[idx];
    if (!row) {
      throw new Error(`Linha de contrato ${idx} não encontrada.`);
    }

    const clickable = row.querySelector('a, button, input[type="button"], [onclick]') || row;
    clickable.click();
  }, rowIndex);
}

/**
 * Aciona o item de menu Atestado de Matrícula ou Histórico Escolar Simples
 * exclusivamente dentro do menu Informações Acadêmicas.
 */
export async function triggerAcademicDocClick(page, docKind) {
  const found = await page.evaluate((kind) => {
    const norm = (t) =>
      String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const getMenuLabel = (container) => {
      const toggle = container.querySelector(':scope > a, :scope > button, :scope > span, :scope > label');
      return norm(toggle ? toggle.textContent : '');
    };

    const isInsideServiceRequest = (el) => {
      let cur = el.parentElement;
      while (cur) {
        if (cur.matches('li, .dropdown')) {
          const label = getMenuLabel(cur);
          if (label.includes('solicitacao de servico') || label.includes('solicitacoes de servico')) {
            return true;
          }
        }
        cur = cur.parentElement;
      }
      return false;
    };

    const directSelector = kind === 'atestado' ? '#AtestadoMatricula' : kind === 'historico' ? '#HistoricoEscolar' : '';
    const directMatch = directSelector ? document.querySelector(directSelector) : null;
    if (
      directMatch &&
      !isInsideServiceRequest(directMatch) &&
      !/solicitacaoservicos/i.test(directMatch.getAttribute('href') || '')
    ) {
      directMatch.click();
      return true;
    }

    const academicContainers = Array.from(document.querySelectorAll('li, .dropdown')).filter((container) => {
      if (container.querySelector(':scope > #informacoesAcademicasDp')) return !isInsideServiceRequest(container);
      const label = getMenuLabel(container);
      return (
        (label.includes('informacoes academicas') || label.includes('documentos online')) &&
        !isInsideServiceRequest(container)
      );
    });
    const searchRoots = academicContainers.length > 0 ? academicContainers : [document];
    const links = searchRoots
      .flatMap((root) => Array.from(root.querySelectorAll('a, button, [onclick]')))
      .filter((el) => !isInsideServiceRequest(el));

    const match = links.find((el) => {
      const text = norm(el.textContent);
      const href = (el.getAttribute('href') || '').toLowerCase();
      if (href.includes('solicitacaoservicos')) return false;
      const onclick = (el.getAttribute('onclick') || '').toLowerCase();

      if (kind === 'atestado') {
        return (
          href.includes('impressaoatestadomatricula') ||
          onclick.includes('abriratestadomatricula') ||
          text.includes('atestado de matricula') ||
          onclick.includes('atestado')
        );
      }
      if (kind === 'historico') {
        return (
          href.includes('impressaohistoricoescolar') ||
          onclick.includes('abrirhistoricoescolar') ||
          text.includes('simples conferencia') ||
          text.includes('historico escolar') ||
          onclick.includes('historico')
        );
      }
      return false;
    });

    if (!match) return false;
    match.click();
    return true;
  }, docKind);

  if (!found) {
    throw new Error(
      `Item de menu não encontrado em Informações Acadêmicas: ${
        docKind === 'atestado' ? 'Atestado de Matrícula' : 'Histórico Escolar Simples'
      }.`,
    );
  }
}
