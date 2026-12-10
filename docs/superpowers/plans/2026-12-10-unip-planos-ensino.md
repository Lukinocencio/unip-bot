# Bot de Planos de Ensino UNIP — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Construir um bot CLI modular em Node.js + `playwright-core` que autentica de forma assistida no portal da UNIP, percorre todas as páginas da tabela de Conteúdo Programático e salva cada Plano de Ensino válido em `<Área de Trabalho>\Planos de Ensino UNIP\<NOME_DISCIPLINA_CÓDIGO>\<NOME_DISCIPLINA_CÓDIGO>.pdf`.

**Architecture:** Aplicação ESM em Node.js 24 dividida em núcleo reutilizável de sessão (`src/core/session.js` com perfil persistente do Chrome local), utilitário puro e determinístico de nomenclatura/idempotência (`src/naming.js`) e módulo dedicado `src/modules/planos-ensino/` (`table-reader.js`, `pdf-capturer.js`, `runner.js`) acionado por `src/cli.js`. Testes TDD usam `node:test` nativo e servidores `node:http` efêmeros exercitados por `playwright-core` headless.

**Tech Stack:** Node.js `>=24.0.0` (ESM, `node:test`, `node:assert/strict`, `node:http`, `node:fs`), `playwright-core` (usando Google Chrome / Microsoft Edge já instalados no Windows).

**Spec:** `C:/www/unip-bot/docs/superpowers/specs/2026-12-10-unip-planos-ensino-design.md`

## Global Constraints

- Diretório raiz do projeto: `C:\www\unip-bot`.
- Única dependência externa permitida em `package.json`: `playwright-core` (filosofia Ponytail; zero frameworks extras de teste ou CLI).
- No PowerShell 5.1 do Windows, invocar sempre `npm.cmd` (pois `npm.ps1`/`npx.ps1` são bloqueados por ExecutionPolicy).
- Nomenclatura obrigatória de pasta: `<NOME_DISCIPLINA_CÓDIGO>` sanitizado (ex.: `FISICA_PARA_COMPUTACAO_75B4`); arquivo padrão `<NOME_DISCIPLINA_CÓDIGO>.pdf` e, em colisão de mesmo código na tabela, `<NOME_DISCIPLINA_CÓDIGO>_<VALIDADE_SANITIZADA>.pdf`.
- Todas as mensagens visíveis no terminal/CLI devem estar em `pt-BR` legível (nunca exibir enums crus como `skipped_existing` ou `unavailable` diretamente ao usuário).
- Mensagens de commit em português com acentuação correta.
- Proibido armazenar credenciais em disco ou versionar `.auth-profile/` no Git.

## Contexto Consolidado da Sessão de Descoberta (Handoff)

- **Motivação do Usuário:** Salvar todos os Planos de Ensino do curso (Ciência da Computação — Grade `2023/1`) localmente para servir de guia de estudos futuro. Em uma **Fase 2 futura**, o mesmo projeto será expandido com um novo módulo para baixar os PDFs de **Estudos Disciplinares** (por isso `src/core/session.js` e `src/cli.js` já nascem modulares).
- **URL Alvo:** `https://sec2.unip.br/NovaSecretaria/ConteudoProgramatico/ConteudoProgramatico`
- **Estrutura Real da Tabela da UNIP (verificada via captura de tela):**
  - 5 colunas: `[1: sem título, contém ícone clicável de impressora]` | `[2: Série (ex.: 01)]` | `[3: Código (ex.: 75B4, D277, J09B)]` | `[4: Disciplina (ex.: FISICA PARA COMPUTACAO, INTERPRETAÇÃO E PROD TEXTOS)]` | `[5: Validade (ex.: 2019/1 - 9999/9, 2019/1 - 2024/2)]`.
  - Há disciplinas com nomes repetidos em séries distintas mas códigos diferentes (ex.: `ESTUDOS DISCIPLINARES`, `ATIVIDADES PRATICAS SUPERVISIO`) e possíveis códigos repetidos com faixas de validade diferentes.
  - Clicar no ícone da impressora abre o conteúdo em **outra janela** (popup).
- **Stack Real do Portal UNIP (verificada via Wappalyzer):**
  - `Microsoft ASP.NET 4.0.30319` + `IIS 10.0` (`Windows Server`) → sessão autenticada por cookies `HttpOnly` (`ASP.NET_SessionId` / `.ASPXAUTH`) e tokens anti-forgery.
  - `jQuery 3.2.1` + `DataTables 1.9.4` → usa paginação legada (`.paginate_enabled_next` / `.paginate_disabled_next`); exige percorrer todas as páginas.
  - `SweetAlert2` + `Bootstrap 3.3.7` + `Font Awesome` → falhas ou ausência de plano abrem modal `.swal2-popup`.
- **Ambiente Local Verificado na Máquina:**
  - `Node.js v24.22.1` instalado (`node:test` e `node:assert/strict` disponíveis nativamente).
  - PowerShell 5.1 com `ExecutionPolicy` bloqueando scripts `.ps1` (`npm.ps1` / `npx.ps1` falham com `PSSecurityException`; usar sempre `npm.cmd` e `node`).
  - Navegadores instalados: Google Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`) e Microsoft Edge (`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`).
  - Área de Trabalho real do Windows mapeada no OneDrive: `C:\Users\lukii\OneDrive\Área de Trabalho` (obtida via `[Environment]::GetFolderPath('Desktop')`).
- **Status Atual:** Design e Plano concluídos; **nenhum código foi implementado ainda** (iniciar pela **Task 1**).

## Review Focus

1. **Caracteres proibidos pelo Windows, `..` e pontos/espaços finais no nome ou código** (ex.: `"TOPICOS: WEB / API.."`, `"D86B "`) → deve sanitizar para `"TOPICOS_WEB_API_D86B"` sem permitir path traversal nem erro `EINVAL` no Windows/OneDrive (testado na Task 1).
2. **Mesmo `NOME_DISCIPLINA_CÓDIGO` repetido na tabela com outra `Validade` + retomada após queda** (ex.: duas linhas `FISICA PARA COMPUTACAO` / `75B4`, com o 1º PDF já salvo ou corrompido com 0 bytes) → deve pular PDF válido (`%PDF-`), rebaixar arquivo truncado/0 bytes e salvar a 2ª ocorrência com sufixo de validade sem sobrescrever a 1ª (testado na Task 1).
3. **Tabela `DataTables 1.9.4` paginada cujo botão "Próximo" continua no DOM quando desabilitado (`.paginate_disabled_next` / `.disabled`)** → deve avançar todas as páginas e encerrar na última página sem loop infinito (testado na Task 2).
4. **Nova janela retornando página HTML de impressão com `<body onload="window.print()">` em vez de binário PDF** → deve neutralizar `window.print()` sem travar a aba e gerar arquivo `%PDF-` válido via renderizador headless (testado na Task 3).
5. **Clique na impressora disparando alerta `SweetAlert2` (`.swal2-popup`) quando não há plano cadastrado** → deve ler o texto do modal, fechá-lo e retornar `status: 'unavailable'` em poucos milissegundos sem estourar timeout (testado na Task 3).

---

### Task 1: Inicialização do Repositório, `AGENTS.md` e Resolução de Nomes (`src/naming.js`)

**Files:**
- Create: `C:\www\unip-bot\AGENTS.md`
- Create: `C:\www\unip-bot\.gitignore`
- Create: `C:\www\unip-bot\package.json`
- Create: `C:\www\unip-bot\src\naming.js`
- Test: `C:\www\unip-bot\tests\naming.test.js`

**Interfaces:**
- Consumes: `node:fs`, `node:path`
- Produces (`src/naming.js`):
  - `sanitizeSegment(value: string): string`
  - `buildDisciplineKey(disciplina: string, codigo: string): string`
  - `isValidPdfBuffer(buffer: Buffer): boolean`
  - `isExistingValidPdf(filePath: string): boolean`
  - `resolveRowTarget(row: { disciplina: string, codigo: string, validade?: string }, baseOutputDir: string, seenKeys: Set<string>, existsCheck?: (filePath: string) => boolean): { key: string, folderPath: string, pdfPath: string, alreadyExists: boolean }`

- [ ] **Step 1: Inicializar Git, `AGENTS.md`, `.gitignore`, `package.json` e instalar `playwright-core`**

Em `C:\www\unip-bot`, rodar `git init`, criar `.gitignore` (`node_modules/`, `.auth-profile/`, `*.log`, `.env*`), criar `AGENTS.md` com as diretrizes do projeto (`pt-BR` na CLI, TDD com `node --test`, Ponytail, proteção de `.auth-profile`) e `package.json` (`"type": "module"`, `"scripts": { "test": "node --test tests/*.test.js", "start": "node src/cli.js planos-ensino" }`). Instalar `playwright-core` com `npm.cmd install playwright-core`.

- [ ] **Step 2: Escrever os testes que falham em `tests/naming.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  sanitizeSegment,
  buildDisciplineKey,
  isValidPdfBuffer,
  isExistingValidPdf,
  resolveRowTarget,
} from '../src/naming.js';

test('buildDisciplineKey formata NOME_DISCIPLINA_CÓDIGO e remove caracteres inválidos do Windows', () => {
  assert.equal(buildDisciplineKey('FISICA PARA COMPUTACAO', '75B4'), 'FISICA_PARA_COMPUTACAO_75B4');
  assert.equal(buildDisciplineKey('INTERPRETAÇÃO E PROD TEXTOS', 'D277'), 'INTERPRETAÇÃO_E_PROD_TEXTOS_D277');
  assert.equal(buildDisciplineKey(' ../TOPICOS: WEB / API.. ', ' D86B. '), 'TOPICOS_WEB_API_D86B');
});

test('isExistingValidPdf aceita apenas arquivos existentes com cabeçalho %PDF-', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unip-naming-'));
  const validPdf = path.join(tmpDir, 'ok.pdf');
  const emptyPdf = path.join(tmpDir, 'empty.pdf');
  const htmlFake = path.join(tmpDir, 'fake.pdf');

  fs.writeFileSync(validPdf, Buffer.from('%PDF-1.4\nconteudo'));
  fs.writeFileSync(emptyPdf, Buffer.alloc(0));
  fs.writeFileSync(htmlFake, '<html>erro</html>');

  assert.equal(isValidPdfBuffer(Buffer.from('%PDF-1.7')), true);
  assert.equal(isExistingValidPdf(validPdf), true);
  assert.equal(isExistingValidPdf(emptyPdf), false);
  assert.equal(isExistingValidPdf(htmlFake), false);
  assert.equal(isExistingValidPdf(path.join(tmpDir, 'inexistente.pdf')), false);
});

test('resolveRowTarget trata colisão de mesmo código com validades distintas e retomada idempotente', () => {
  const baseDir = 'C:\\Desktop\\Planos de Ensino UNIP';
  const existingFiles = new Set([
    path.join(baseDir, 'FISICA_PARA_COMPUTACAO_75B4', 'FISICA_PARA_COMPUTACAO_75B4.pdf'),
  ]);
  const seenKeys = new Set();

  const first = resolveRowTarget(
    { disciplina: 'FISICA PARA COMPUTACAO', codigo: '75B4', validade: '2019/1 - 9999/9' },
    baseDir,
    seenKeys,
    (p) => existingFiles.has(p),
  );
  assert.equal(first.alreadyExists, true);
  assert.equal(first.pdfPath, path.join(baseDir, 'FISICA_PARA_COMPUTACAO_75B4', 'FISICA_PARA_COMPUTACAO_75B4.pdf'));

  const second = resolveRowTarget(
    { disciplina: 'FISICA PARA COMPUTACAO', codigo: '75B4', validade: '2016/1 - 2018/2' },
    baseDir,
    seenKeys,
    (p) => existingFiles.has(p),
  );
  assert.equal(second.alreadyExists, false);
  assert.equal(
    second.pdfPath,
    path.join(baseDir, 'FISICA_PARA_COMPUTACAO_75B4', 'FISICA_PARA_COMPUTACAO_75B4_2016_1_2018_2.pdf'),
  );
});
```

- [ ] **Step 3: Executar os testes para verificar a falha inicial**

Run: `npm.cmd test` (em `C:\www\unip-bot`)
Expected: FAIL com `ERR_MODULE_NOT_FOUND` para `../src/naming.js`.

- [ ] **Step 4: Implementar `src/naming.js`**

Implementar `sanitizeSegment`, `buildDisciplineKey`, `isValidPdfBuffer`, `isExistingValidPdf` (lendo apenas os primeiros 5 bytes via `fs.openSync`/`fs.readSync`) e `resolveRowTarget` (registrando `key` e `fileKey` em `seenKeys` tanto quando já existe quanto quando é novo, gerando sufixo `_${sanitizeSegment(row.validade)}` quando `seenKeys.has(key)`).

- [ ] **Step 5: Executar os testes e confirmar aprovação**

Run: `npm.cmd test`
Expected: PASS (3 testes aprovados).

- [ ] **Step 6: Commit**

```powershell
git add AGENTS.md .gitignore package.json package-lock.json src/naming.js tests/naming.test.js
git commit -m "feat: adiciona resolução idempotente de nomes e validação de PDFs"
```

---

### Task 2: Leitor da Tabela e Paginação `DataTables 1.9.4` (`src/modules/planos-ensino/table-reader.js`)

**Files:**
- Create: `C:\www\unip-bot\src\modules\planos-ensino\table-reader.js`
- Test: `C:\www\unip-bot\tests\table-reader.test.js`

**Interfaces:**
- Consumes: `Page` do `playwright-core`
- Produces (`src/modules/planos-ensino/table-reader.js`):
  - `extractVisibleRows(page: Page): Promise<Array<{ rowIndex: number, serie: string, codigo: string, disciplina: string, validade: string, signature: string }>>`
  - `triggerRowPrintClick(page: Page, rowIndex: number): Promise<void>`
  - `goToNextPageIfAvailable(page: Page): Promise<boolean>`

- [ ] **Step 1: Escrever os testes que falham em `tests/table-reader.test.js`**

Subir um servidor `node:http` local na porta `0` servindo uma tabela HTML idêntica à estrutura da UNIP (colunas: ícone impressora, `Série`, `Código`, `Disciplina`, `Validade`) com paginação estilo `DataTables 1.9.4` (`.paginate_enabled_next` na página 1 passando para `.paginate_disabled_next` na página 2) e outro endpoint com `.dataTables_empty`. Asserções:
- Página 1 retorna `[{ rowIndex: 0, serie: '01', codigo: '75B4', disciplina: 'FISICA PARA COMPUTACAO', validade: '2019/1 - 9999/9', signature: '01|75B4|FISICA PARA COMPUTACAO|2019/1 - 9999/9' }]`.
- `goToNextPageIfAvailable(page)` retorna `true` da página 1 para a 2, extrai a linha da página 2 (`J09B`), e retorna `false` na página 2 sem repetir página.
- Na tabela com `.dataTables_empty`, `extractVisibleRows(page)` retorna `[]`.

- [ ] **Step 2: Executar os testes para verificar a falha inicial**

Run: `npm.cmd test`
Expected: FAIL com `ERR_MODULE_NOT_FOUND` para `../src/modules/planos-ensino/table-reader.js`.

- [ ] **Step 3: Implementar `src/modules/planos-ensino/table-reader.js`**

Localizar a tabela que contém cabeçalhos `Código` e `Disciplina`, mapear dinamicamente os índices das colunas `Série`, `Código`, `Disciplina` e `Validade`, ignorar linhas `.dataTables_empty` ou com menos de 4 células, acionar o elemento clicável da 1ª célula em `triggerRowPrintClick(page, rowIndex)` (`a, button, input, img, [onclick]` ou a própria `td`) e avançar paginação em `goToNextPageIfAvailable(page)` clicando em `.paginate_enabled_next, .dataTables_paginate .next:not(.disabled):not(.paginate_disabled_next) a, .dataTables_paginate a.next:not(.disabled)` somente se visível/habilitado e confirmando mudança na assinatura das linhas.

- [ ] **Step 4: Executar os testes e confirmar aprovação**

Run: `npm.cmd test`
Expected: PASS em toda a suíte.

- [ ] **Step 5: Commit**

```powershell
git add src/modules/planos-ensino/table-reader.js tests/table-reader.test.js
git commit -m "feat: implementa leitura da tabela e paginação DataTables 1.9"
```

---

### Task 3: Capturador de PDF de Nova Janela, HTML-para-PDF e `SweetAlert2` (`src/modules/planos-ensino/pdf-capturer.js`)

**Files:**
- Create: `C:\www\unip-bot\src\modules\planos-ensino\pdf-capturer.js`
- Test: `C:\www\unip-bot\tests\pdf-capturer.test.js`

**Interfaces:**
- Consumes: `isValidPdfBuffer` de `src/naming.js`, `chromium` de `playwright-core`
- Produces (`src/modules/planos-ensino/pdf-capturer.js`):
  - `installPrintBlocker(context: BrowserContext): Promise<void>`
  - `createHtmlPdfRenderer(options?: { channel?: 'chrome' | 'msedge' }): { renderHtmlToPdf(html: string, baseUrl: string, storageState?: object): Promise<Buffer>, close(): Promise<void> }`
  - `captureRowPdf(params: { page: Page, context: BrowserContext, triggerClick: () => Promise<void>, destPath: string, renderHtmlToPdf: (html: string, baseUrl: string, storageState?: object) => Promise<Buffer>, timeoutMs?: number }): Promise<{ status: 'downloaded' | 'unavailable', mode?: 'pdf-response' | 'download' | 'embed' | 'html-print', reason?: string }>`

- [ ] **Step 1: Escrever os testes E2E locais que falham em `tests/pdf-capturer.test.js`**

Com `node:http` local + `chromium.launch({ channel: 'chrome', headless: true })`, testar os 3 cenários reais do portal:
1. Botão `window.open('/plano.pdf', '_blank')` servindo `Content-Type: application/pdf` com bytes `%PDF-1.4\n...` → grava arquivo em `destPath`, `isExistingValidPdf(destPath) === true`, `result.status === 'downloaded'`.
2. Botão `window.open('/plano-html', '_blank')` servindo HTML com `<body onload="window.print()"><h1>Plano Física</h1></body>` com `installPrintBlocker(context)` ativo → não trava, converte via `createHtmlPdfRenderer`, grava PDF válido (`%PDF-`) em `destPath`, `result.mode === 'html-print'`, e fecha a aba popup.
3. Botão que exibe `<div class="swal2-container swal2-shown"><div class="swal2-popup"><div class="swal2-html-container">Plano não cadastrado</div><button class="swal2-confirm">OK</button></div></div>` → retorna `{ status: 'unavailable', reason: 'Plano não cadastrado' }`, clica em `.swal2-confirm` e não cria arquivo em `destPath`.

- [ ] **Step 2: Executar os testes para verificar a falha inicial**

Run: `npm.cmd test`
Expected: FAIL com `ERR_MODULE_NOT_FOUND` para `../src/modules/planos-ensino/pdf-capturer.js`.

- [ ] **Step 3: Implementar `src/modules/planos-ensino/pdf-capturer.js`**

- `installPrintBlocker(context)`: registra `context.addInitScript(() => { window.print = () => {}; })`.
- `createHtmlPdfRenderer`: instancia browser headless singleton sob demanda (`channel: 'chrome'`, fallback `'msedge'`), cria contexto com `storageState`, injeta `<base href="${baseUrl}">` no `<head>`, faz `setContent(htmlWithBase, { waitUntil: 'networkidle' })` e retorna `await page.pdf({ format: 'A4', printBackground: true })`.
- `captureRowPdf`: faz corrida entre `context.waitForEvent('page')`, `page.waitForEvent('download')` e polling curto por `.swal2-popup` visível; grava sempre em arquivo temporário `.part` no diretório de destino (criando a pasta com `fs.mkdirSync(dir, { recursive: true })`), valida `isValidPdfBuffer` e renomeia atomicamente para `destPath`; fecha a `popup` em bloco `finally`.

- [ ] **Step 4: Executar os testes e confirmar aprovação**

Run: `npm.cmd test`
Expected: PASS em toda a suíte.

- [ ] **Step 5: Commit**

```powershell
git add src/modules/planos-ensino/pdf-capturer.js tests/pdf-capturer.test.js
git commit -m "feat: adiciona captura resiliente de PDF em popup, HTML e SweetAlert2"
```

---

### Task 4: Sessão Assistida UNIP, Orquestrador `runner.js`, CLI e Revisão de Segurança

**Files:**
- Create: `C:\www\unip-bot\src\core\session.js`
- Create: `C:\www\unip-bot\src\modules\planos-ensino\runner.js`
- Create: `C:\www\unip-bot\src\cli.js`
- Test: `C:\www\unip-bot\tests\runner.test.js`

**Interfaces:**
- Consumes: `resolveRowTarget`, `isExistingValidPdf` (`src/naming.js`); `extractVisibleRows`, `triggerRowPrintClick`, `goToNextPageIfAvailable` (`table-reader.js`); `installPrintBlocker`, `createHtmlPdfRenderer`, `captureRowPdf` (`pdf-capturer.js`)
- Produces:
  - `src/core/session.js`:
    - `UNIP_CONTEUDO_URL = 'https://sec2.unip.br/NovaSecretaria/ConteudoProgramatico/ConteudoProgramatico'`
    - `resolveDesktopOutputDir(options?: { folderName?: string, execSyncFn?: Function, env?: NodeJS.ProcessEnv }): string`
    - `openUnipSession(options: { userDataDir: string, targetUrl?: string, headless?: boolean, timeoutMs?: number, logger?: Console }): Promise<{ context: BrowserContext, page: Page, close: () => Promise<void> }>`
  - `src/modules/planos-ensino/runner.js`:
    - `runPlanosEnsino(params: { page: Page, context: BrowserContext, outputDir: string, captureFn?: typeof captureRowPdf, renderHtmlToPdf: Function, logger?: Console, delayMs?: number }): Promise<{ total: number, downloaded: number, skippedExisting: number, unavailable: number, failed: number }>`
  - `src/cli.js`:
    - CLI executável `node src/cli.js [planos-ensino] [--out <caminho>]` com mensagens e resumo final em `pt-BR`.

- [ ] **Step 1: Escrever os testes de integração em `tests/runner.test.js`**

Testar:
1. `resolveDesktopOutputDir` usa a saída de PowerShell `[Environment]::GetFolderPath('Desktop')` (ex.: `C:\Users\lukii\OneDrive\Área de Trabalho`) e anexa `Planos de Ensino UNIP`.
2. `runPlanosEnsino` contra servidor `node:http` local de 2 páginas (3 disciplinas: 1 PDF direto, 1 HTML de impressão, 1 modal SweetAlert2 + 1 falha transitória na 1ª tentativa que passa no retry):
   - Na 1ª execução: `{ total: 3, downloaded: 2, skippedExisting: 0, unavailable: 1, failed: 0 }` e arquivos criados nas pastas `<NOME_DISCIPLINA_CÓDIGO>\<NOME_DISCIPLINA_CÓDIGO>.pdf`.
   - Na 2ª execução sobre o mesmo `outputDir`: `{ total: 3, downloaded: 0, skippedExisting: 2, unavailable: 1, failed: 0 }` (idempotência comprovada) e logs em `pt-BR` contendo `[BAIXADO]`, `[JÁ EXISTE]` e `[INDISPONÍVEL]`.

- [ ] **Step 2: Executar os testes para verificar a falha inicial**

Run: `npm.cmd test`
Expected: FAIL com `ERR_MODULE_NOT_FOUND` para `../src/core/session.js` / `../src/modules/planos-ensino/runner.js`.

- [ ] **Step 3: Implementar `src/core/session.js`, `src/modules/planos-ensino/runner.js` e `src/cli.js`**

- `session.js`: usa `chromium.launchPersistentContext(userDataDir, { channel: 'chrome', headless, acceptDownloads: true, viewport: null })` (fallback `'msedge'`), aplica `installPrintBlocker(context)`, navega para `targetUrl`, detecta se está em tela de login e orienta em `pt-BR`: `"Aguardando login manual no portal da UNIP... Após entrar, navegue (se necessário) até Conteúdo Programático."`, aguardando até a tabela com colunas `Código` e `Disciplina` ficar visível.
- `runner.js`: percorre todas as páginas com `visitedSignatures`, aplica 1 retry em exceção de captura, emite logs em `pt-BR` (`[BAIXADO]`, `[JÁ EXISTE]`, `[INDISPONÍVEL]`, `[FALHA]`) e retorna contadores consolidados.
- `cli.js`: roteia o subcomando `planos-ensino` (padrão) e reserva mensagem clara em `pt-BR` para futuros módulos (ex.: `estudos-disciplinares`), fechando sessão e renderizador no `finally`.

- [ ] **Step 4: Executar toda a suíte de testes e auditoria de segurança (Claude Security)**

Run: `npm.cmd test`
Expected: PASS em 100% dos testes (`naming`, `table-reader`, `pdf-capturer`, `runner`).
Auditar `git status`, `.gitignore` (garantindo exclusão de `.auth-profile/`), ausência de segredos hardcoded, proteção contra path traversal em `naming.js` e `npm.cmd audit`.

- [ ] **Step 5: Commit**

```powershell
git add src/core/session.js src/modules/planos-ensino/runner.js src/cli.js tests/runner.test.js
git commit -m "feat: conclui sessão assistida, orquestrador e CLI de planos de ensino"
```
