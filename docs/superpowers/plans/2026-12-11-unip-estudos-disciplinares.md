# Coleta de Materiais de Disciplina On-line e AVA — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expandir o `unip-bot` com os comandos `disciplina-online`, `ava` e `estudos-disciplinares`, coletando conteúdos, anexos multi-formato, exercícios (*Impressão normal*), livros-texto e slides de aula com escrita atômica e retomada idempotente na Área de Trabalho.

**Architecture:** Núcleo compartilhado em `src/core/session.js` (SSO multi-portal), `src/core/downloader.js` (download HTTP autenticado com cookies escopados por URL, tolerância a `chunked` incompleto e renderizador HTML→PDF A4) e `src/naming.js` (parsers e sanitização multi-formato), alimentando os módulos independentes `src/modules/disciplina-online/` e `src/modules/ava/` roteados por `src/cli.js`.

**Tech Stack:** Node.js `>=24.0.0` (ESM, `node:test`, `node:assert/strict`, `node:http`, `node:https`, `node:fs`, `node:path`), `playwright-core`.

**Spec:** `docs/superpowers/specs/2026-12-11-unip-estudos-disciplinares-design.md`

## Global Constraints

- Diretório raiz do projeto: `C:\www\unip-bot`.
- Única dependência externa permitida em `package.json`: `playwright-core` (filosofia Ponytail / YAGNI).
- No PowerShell 5.1 do Windows, usar sempre `npm.cmd test` e `npm.cmd install`.
- Mensagens, logs (`[BAIXADO]`, `[JÁ EXISTE]`, `[INDISPONÍVEL]`, `[FALHA]`), ajuda da CLI e resumos 100% em `pt-BR`.
- Proibido salvar matrícula/senha em disco ou versionar `.auth-profile/` no Git.
- Sanitizar todos os nomes de pastas e arquivos contra path traversal (`..`) e caracteres/nomes reservados no Windows.
- Cookies sempre escopados estritamente por URL (`context.cookies(url)`), inclusive a cada salto de redirecionamento HTTP.

## Review Focus

1. `QUESTIONÁRIO UNIDADE I` e `VIDEOAULA 01..04` na mesma página `listContent.jsp` de `UNIDADE I` no AVA → nunca tratar questionário como unidade nem baixar videoaulas (`tests/ava.test.js`).
2. Resposta `200 text/html` (tela de login/erro por sessão expirada) numa URL de `.pdf` ou `.docx` → rejeitar com erro explícito em vez de gravar HTML corrompido com extensão binária (`tests/downloader.test.js`).
3. Redirecionamento HTTP `302` para outro domínio (ex.: storage/CDN externo) → recalcular `context.cookies(currentUrl)` a cada salto, nunca vazando cookies da UNIP para hosts externos (`tests/downloader.test.js`).
4. Títulos de disciplinas com múltiplos hífens (`D21F - TÓP ATUAÇÃO PROFISSIONAL - CC - On-line`) e anexos com path traversal / nomes reservados do Windows (`../../CON.docx`, `%C3%81lgebra.pdf`) → sanitizar para `TÓP_ATUAÇÃO_PROFISSIONAL_CC_D21F` e `_CON.docx` sem escapar da pasta do módulo (`tests/naming.test.js`).
5. Módulo com `Não há exercício` (`Módulo 0`) vs. botões de impressão que apenas chamam `window.print()` local sem abrir popup → pular `EXERCICIOS.pdf` sem contar falha no Módulo 0 e converter o HTML local em PDF A4 via `renderHtmlToPdf` (`tests/disciplina-online.test.js`).

---

### Task 1: Extensão de Nomenclatura e Validação Multi-Formato (`src/naming.js`)

**Files:**
- Modify: `src/naming.js`
- Test: `tests/naming.test.js`

**Interfaces:**
- Consumes: `sanitizeSegment`, `buildDisciplineKey`, `isExistingValidPdf` (`src/naming.js`)
- Produces:
  - `parseDisciplineHeader(rawText): { codigo: string, disciplina: string, key: string }`
  - `sanitizeFileName(rawName, fallbackExt?: string): string`
  - `isExistingValidFile(filePath): boolean`
  - `resolveUniqueFilePath(dirPath, rawFileName, usedPathsSet, fallbackExt?: string): { fileName: string, filePath: string, alreadyExists: boolean }`

- [ ] **Step 1: Escrever os testes que falham em `tests/naming.test.js`**
  - Cobrir `parseDisciplineHeader` (AVA com `53A1_13701_20262: ÁLGEBRA LINEAR PARA COMPUTAÇÃO` e On-line com `VOCÊ ESTÁ EM: D21F - TÓP ATUAÇÃO PROFISSIONAL - CC - On-line`), `sanitizeFileName` (`../../CON.docx` -> `_CON.docx`, `%C3%81lgebra.pdf` -> `ÁLGEBRA.pdf`, bloqueio de `.exe` -> `.bin`), `isExistingValidFile` (`.pdf` exige `%PDF-`, `.docx`/`.txt` exige `size > 0`) e `resolveUniqueFilePath` (colisões `_2`, `_3`).
- [ ] **Step 2: Rodar `node --test tests/naming.test.js` para confirmar falha (RED)**
- [ ] **Step 3: Implementar as 4 funções em `src/naming.js`**
- [ ] **Step 4: Rodar `npm.cmd test` e confirmar PASS total (GREEN)**
- [ ] **Step 5: Commit `feat: expande naming para cabeçalhos do AVA/Online e arquivos multi-formato`**

---

### Task 2: Núcleo Compartilhado de Download Autenticado e Escrita Atômica (`src/core/downloader.js`)

**Files:**
- Create: `src/core/downloader.js`
- Modify: `src/modules/planos-ensino/pdf-capturer.js`
- Test: `tests/downloader.test.js`

**Interfaces:**
- Consumes: `launchHeadlessBrowser` (`src/core/browser.js`), `isValidPdfBuffer` (`src/naming.js`)
- Produces:
  - `writeFileAtomically(destPath, buffer, options?: { requirePdf?: boolean }): void`
  - `inferExtensionFromContentType(contentType): string`
  - `extractSuggestedFileName(url, headers?: Record<string, string>): string`
  - `downloadAuthenticatedUrl(context, url, options?: { userAgent?: string, expectPdf?: boolean, allowHtml?: boolean, maxRedirects?: number, timeoutMs?: number }): Promise<{ buffer: Buffer, contentType: string, suggestedFileName: string, finalUrl: string }>`
  - `installPrintBlocker(context): Promise<void>`
  - `createHtmlPdfRenderer(options?): { renderHtmlToPdf, close }`

- [ ] **Step 1: Escrever os testes em `tests/downloader.test.js`**
  - Cobrir download autenticado de `.docx`, `.jpg`, `.txt` e `.pdf` (incluindo `chunked` encerrado abruptamente como IIS e `Content-Disposition` UTF-8), rejeição de `200 text/html` quando `allowHtml = false`, isolamento de cookies entre domínios no redirect `302` (`127.0.0.1` -> `localhost`) e bloqueio de esquemas não-HTTP (`file://`, `javascript:`).
- [ ] **Step 2: Rodar `node --test tests/downloader.test.js` para confirmar falha (RED)**
- [ ] **Step 3: Implementar `src/core/downloader.js` e reexportar `installPrintBlocker`/`createHtmlPdfRenderer` em `src/modules/planos-ensino/pdf-capturer.js`**
- [ ] **Step 4: Rodar `npm.cmd test` e confirmar PASS total (GREEN)**
- [ ] **Step 5: Commit `feat: extrai downloader autenticado multi-formato com escopo seguro de cookies`**

---

### Task 3: Sessão Multi-Portal com Transição SSO Automática (`src/core/session.js`)

**Files:**
- Modify: `src/core/session.js`
- Test: `tests/session.test.js`

**Interfaces:**
- Produces:
  - `UNIP_DISCIPLINA_ONLINE_SSO_URL`, `UNIP_ONLINE_LISTA_URL`, `UNIP_AVA_SSO_URL`, `UNIP_AVA_COURSES_URL`
  - `ensurePortalPage(context, options): Promise<Page>`
  - `openUnipSession(options): Promise<{ context, page, close }>` (retrocompatível)

- [ ] **Step 1: Escrever os testes em `tests/session.test.js`**
  - Cobrir login assistido na Central → transição SSO automática (`ssoUrl` + `postSsoUrl`), transição entre dois portais na mesma sessão via `ensurePortalPage` e atalho `c`/`copiar` com `shortcutUrl` customizada.
- [ ] **Step 2: Rodar `node --test tests/session.test.js` para confirmar falha (RED)**
- [ ] **Step 3: Implementar `ensurePortalPage` e atualizar `openUnipSession` / `startCopyLinkPrompt` em `src/core/session.js`**
- [ ] **Step 4: Rodar `npm.cmd test` e confirmar PASS total (GREEN)**
- [ ] **Step 5: Commit `feat: generaliza sessão UNIP com navegação SSO automática multi-portal`**

---

### Task 4: Módulo `disciplina-online` (`src/modules/disciplina-online/`)

**Files:**
- Create: `src/modules/disciplina-online/reader.js`
- Create: `src/modules/disciplina-online/capturer.js`
- Create: `src/modules/disciplina-online/runner.js`
- Test: `tests/disciplina-online.test.js`

**Interfaces:**
- Consumes: `parseDisciplineHeader`, `sanitizeSegment`, `isExistingValidPdf`, `resolveUniqueFilePath` (`src/naming.js`); `writeFileAtomically`, `downloadAuthenticatedUrl` (`src/core/downloader.js`)
- Produces:
  - `isDisciplinaOnlineReady(page)`, `extractOnlineDisciplines(page)`, `extractDisciplineModules(page)`, `extractModuleAttachments(page)`, `detectExerciseState(page)` (`reader.js`)
  - `captureModuleContentPdf`, `captureModuleAttachment`, `captureModuleExercisesPdf` (`capturer.js`)
  - `runDisciplinaOnline({ page, context, outputDir, renderHtmlToPdf, logger, delayMs }): Promise<Summary>` (`runner.js`)

- [ ] **Step 1: Escrever os testes em `tests/disciplina-online.test.js`**
  - Cobrir `#caixa-online` + `#caixa-presencial` (com `ED`, `.Ava` e `.disciplina-sem-conteudo`), módulo sem exercício (`Não há exercício`), `window.print()` local no conteúdo, anexos `.docx`/`.jpg`/`.txt`/`.pdf` (com retry em erro 500), exercício com `Impressão normal` + `Imprimir` em popup e retomada idempotente na 2ª execução.
- [ ] **Step 2: Rodar `node --test tests/disciplina-online.test.js` para confirmar falha (RED)**
- [ ] **Step 3: Implementar `reader.js`, `capturer.js` e `runner.js`**
- [ ] **Step 4: Rodar `npm.cmd test` e confirmar PASS total (GREEN)**
- [ ] **Step 5: Commit `feat: implementa coleta completa de conteúdos, anexos e exercícios do Disciplina On-line`**

---

### Task 5: Módulo `ava` (`src/modules/ava/`)

**Files:**
- Create: `src/modules/ava/reader.js`
- Create: `src/modules/ava/runner.js`
- Test: `tests/ava.test.js`

**Interfaces:**
- Consumes: `parseDisciplineHeader`, `sanitizeSegment`, `resolveUniqueFilePath` (`src/naming.js`); `writeFileAtomically`, `downloadAuthenticatedUrl` (`src/core/downloader.js`)
- Produces:
  - `isAvaCoursesReady(page)`, `extractAvaCourses(page)`, `findCourseContentUrls(page)`, `classifyAvaMaterialLink(link)`, `extractCourseUnitMaterials(page)` (`reader.js`)
  - `runAva({ page, context, outputDir, logger, delayMs }): Promise<Summary>` (`runner.js`)

- [ ] **Step 1: Escrever os testes em `tests/ava.test.js`**
  - Cobrir carregamento AJAX de `MINHAS DISCIPLINAS` ignorando `MINHAS COMUNIDADES`, `UNIDADE I` inline (`LIVRO-TEXTO (LT)` + `SLIDES DE AULA` ignorando `VIDEOAULA` e `QUESTIONÁRIO UNIDADE I`), `UNIDADE II` em subpasta `listContent.jsp` com URLs percent-encoded e retry em erro 500, curso sem materiais (`[INDISPONÍVEL]`) e retomada idempotente.
- [ ] **Step 2: Rodar `node --test tests/ava.test.js` para confirmar falha (RED)**
- [ ] **Step 3: Implementar `reader.js` e `runner.js`**
- [ ] **Step 4: Rodar `npm.cmd test` e confirmar PASS total (GREEN)**
- [ ] **Step 5: Commit `feat: implementa coleta de livros-texto e slides por unidade no AVA Blackboard`**

---

### Task 6: Roteamento CLI (`src/cli.js`), Documentação, Validação HTML, Segurança e Review Final

**Files:**
- Modify: `src/cli.js`
- Create: `tests/cli.test.js`
- Modify: `AGENTS.md`
- Modify: `README.md`

**Interfaces:**
- Produces: `parseArgs`, `resolveCommandOutputDirs` (`src/cli.js`), suporte aos comandos `planos-ensino`, `disciplina-online`, `ava` e `estudos-disciplinares`.

- [ ] **Step 1: Escrever os testes em `tests/cli.test.js`**
- [ ] **Step 2: Rodar `node --test tests/cli.test.js` para confirmar falha (RED)**
- [ ] **Step 3: Atualizar `src/cli.js`, `AGENTS.md` e `README.md`**
- [ ] **Step 4: Rodar `npm.cmd test`, validação de HTML com `Invoke-WebRequest -UseBasicParsing` e auditoria Claude Security (`npm.cmd audit`, `.gitignore`, zero segredos)**
- [ ] **Step 5: Commit `feat: integra comandos disciplina-online, ava e estudos-disciplinares na CLI` e executar Code Review final da branch**
