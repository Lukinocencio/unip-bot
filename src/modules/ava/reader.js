import { resolveHttpUrl } from '../../core/downloader.js';
import { parseDisciplineHeader, sanitizeSegment } from '../../naming.js';

/**
 * Verifica se a página do AVA carregou os cursos de MINHAS DISCIPLINAS ou já está dentro de um curso.
 */
export async function isAvaCoursesReady(page) {
  return page
    .evaluate(() => {
      if (document.readyState !== 'complete') return false;
      const hasPassword = Array.from(document.querySelectorAll('input[type="password"]')).some((el) => {
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      });
      if (hasPassword) return false;

      if (document.querySelector('#courseMenuPalette_contents, #content_listContainer')) {
        return true;
      }

      const modules = Array.from(document.querySelectorAll('.portlet, .module, div[id*="module"]'));
      const discPortlet = modules.find((m) => /minhas\s+disciplinas/i.test(m.textContent || ''));
      const root = discPortlet || document;
      return Boolean(root.querySelector('a[href*="type=Course"], a[href*="Course&id="]'));
    })
    .catch(() => false);
}

/**
 * Extrai a lista de cursos de MINHAS DISCIPLINAS, ignorando MINHAS COMUNIDADES.
 */
export async function extractAvaCourses(page) {
  const baseUrl = page.url();
  const rawCourses = await page.evaluate(() => {
    const modules = Array.from(document.querySelectorAll('.portlet, .module, div[id*="module"]'));
    const discPortlet = modules.find((m) => /minhas\s+disciplinas/i.test(m.textContent || ''));
    const root = discPortlet || document;

    const links = Array.from(root.querySelectorAll('a[href*="type=Course"], a[href*="Course&id="]'));
    return links
      .filter((a) => {
        const href = a.getAttribute('href') || '';
        const portlet = a.closest('.portlet, .module, div[id*="module"]');
        const portletTitle = portlet?.querySelector('h2, .moduleTitle, .portletTitle')?.textContent || '';
        if (/comunidades/i.test(portletTitle) || /type=Organization/i.test(href)) {
          return false;
        }
        return true;
      })
      .map((a) => ({
        title: (a.textContent || '').replace(/\s+/g, ' ').trim(),
        href: a.getAttribute('href') || '',
      }));
  });

  const seenUrls = new Set();
  const courses = [];
  for (const item of rawCourses) {
    const absUrl = resolveHttpUrl(item.href, baseUrl);
    if (!absUrl || seenUrls.has(absUrl)) continue;
    seenUrls.add(absUrl);

    const parsed = parseDisciplineHeader(item.title || absUrl);
    courses.push({
      title: item.title,
      url: absUrl,
      ...parsed,
    });
  }
  return courses;
}

/**
 * Localiza URLs de áreas de conteúdo (listContent.jsp) no menu lateral do curso.
 */
export async function findCourseContentUrls(page) {
  const baseUrl = page.url();
  const rawLinks = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('#courseMenuPalette_contents a, .courseMenu a')).map((a) => ({
      text: (a.textContent || '').replace(/\s+/g, ' ').trim(),
      href: a.getAttribute('href') || '',
    }));
  });

  const seen = new Set();
  const urls = [];
  for (const link of rawLinks) {
    if (!/listContent\.jsp/i.test(link.href)) continue;
    if (/aviso|boletim|f[oó]rum|calend[aá]rio|biblioteca|mural/i.test(link.text)) continue;
    const abs = resolveHttpUrl(link.href, baseUrl);
    if (!abs || seen.has(abs)) continue;
    seen.add(abs);
    urls.push(abs);
  }
  return urls;
}

/**
 * Classifica um link do Blackboard como material desejado (Livro-Texto ou Slide) ou rejeita outros tipos.
 */
export function classifyAvaMaterialLink({ text = '', title = '', imgAlt = '', href = '' }) {
  let decodedHref = href;
  try {
    decodedHref = decodeURIComponent(href);
  } catch {
    decodedHref = href;
  }
  const combined = `${text} ${title} ${imgAlt} ${href} ${decodedHref}`;
  if (/videoaula|teleaula|question[aá]rio|avalia[cç][aã]o|f[oó]rum|\.mp4\b/i.test(combined)) {
    return null;
  }

  const isLivro = /livro[\s_-]*texto|\(lt\)/i.test(combined);
  const isSlide = /slides?\s+de\s+aula|slide[\s_-]*-|\/slide/i.test(combined);
  const isBbPdf = /\/bbcswebdav\//i.test(href) && /\.pdf(\?|#|$)/i.test(href);

  if (!isLivro && !isSlide) {
    return null;
  }

  if (!isBbPdf && !/\.pdf(\?|#|$)/i.test(href) && !/\/bbcswebdav\//i.test(href)) {
    return null;
  }

  return {
    kind: isLivro ? 'livro-texto' : 'slide',
  };
}

function parseUnitFolderName(rawTitle) {
  const match = String(rawTitle || '').match(/\bUNIDADE\s+([IVXLCDM]+|\d+)\b/i);
  if (!match) return null;
  return `UNIDADE_${sanitizeSegment(match[1])}`;
}

/**
 * Extrai materiais inline e subpastas clicáveis (UNIDADE I, UNIDADE II...) de listContent.jsp.
 */
export async function extractCourseUnitMaterials(page, forcedUnitFolder = null) {
  const baseUrl = page.url();
  const rawItems = await page.evaluate(() => {
    const container = document.querySelector('#content_listContainer, ul.contentList') || document.body;
    return Array.from(container.querySelectorAll(':scope > li')).map((li) => {
      const titleEl = li.querySelector('.item h3, h3, .itemTitle');
      const title = (titleEl?.textContent || '').replace(/\s+/g, ' ').trim();
      const links = Array.from(li.querySelectorAll('a')).map((a) => ({
        text: (a.textContent || '').replace(/\s+/g, ' ').trim(),
        href: (a.getAttribute('href') || '').trim(),
        title: (a.getAttribute('title') || '').trim(),
        imgAlt: (a.querySelector('img')?.getAttribute('alt') || '').trim(),
      }));
      return { title, links };
    });
  });

  const materials = [];
  const subFolders = [];
  const seenUrls = new Set();

  for (const item of rawItems) {
    if (/question[aá]rio|avalia[cç][aã]o|f[oó]rum/i.test(item.title)) {
      continue;
    }

    const detectedUnit = forcedUnitFolder || parseUnitFolderName(item.title);
    let foundMaterialInItem = false;

    for (const link of item.links) {
      const absUrl = resolveHttpUrl(link.href, baseUrl);
      if (!absUrl) continue;

      const classified = classifyAvaMaterialLink({
        text: `${item.title} ${link.text}`,
        title: link.title,
        imgAlt: link.imgAlt,
        href: absUrl,
      });

      if (classified) {
        if (!seenUrls.has(absUrl)) {
          seenUrls.add(absUrl);
          foundMaterialInItem = true;
          materials.push({
            unitFolder: detectedUnit || 'GERAL',
            kind: classified.kind,
            url: absUrl,
            label: link.text || item.title,
          });
        }
      }
    }

    if (!foundMaterialInItem && !forcedUnitFolder && detectedUnit) {
      const folderLink = item.links.find((l) => /listContent\.jsp/i.test(l.href));
      const folderUrl = folderLink ? resolveHttpUrl(folderLink.href, baseUrl) : '';
      if (folderUrl) {
        subFolders.push({
          unitFolder: detectedUnit,
          url: folderUrl,
        });
      }
    }
  }

  return { materials, subFolders };
}
