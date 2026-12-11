# Design: Coleta de Materiais de Disciplina On-line e AVA (Fase 2)

## 1. Intenção e Motivação
Expandir o **unip-bot** para automatizar o download organizado e idempotente de todos os materiais de estudo disponíveis nas disciplinas matriculadas do aluno em dois portais distintos da UNIP:
1. **Disciplina On-line** (`https://online.unip.br`) → salvo em `<Área de Trabalho>\Disciplinas On-line UNIP\`
2. **UNIP Digital — AVA / Blackboard** (`https://ava.ead.unip.br`) → salvo em `<Área de Trabalho>\AVA UNIP\`

A motivação é manter todos os conteúdos textuais, anexos de aula, exercícios, livros-texto e slides disponíveis offline na Área de Trabalho para estudo contínuo, reaproveitando a infraestrutura de navegador local, perfil persistente (`.auth-profile/`) e renderização PDF A4 construída na Fase 1.

---

## 2. Objetivos, Não-Objetivos e Anti-Objetivos

### Objetivos
- Disponibilizar três comandos na CLI (`src/cli.js`), mantendo `planos-ensino` como comando padrão intacto:
  - `disciplina-online`: coleta apenas o portal `online.unip.br`.
  - `ava`: coleta apenas o portal `ava.ead.unip.br`.
  - `estudos-disciplinares`: executa `disciplina-online` e `ava` em sequência na mesma sessão autenticada e com o mesmo renderizador headless.
- Autenticação assistida com transição SSO automática: após o usuário concluir o login manual na Central do Aluno (`https://unip.br/aluno/central/` → `/aluno/central/sistemas`), o bot segue automaticamente as rotas SSO `/aluno/central/sistemas/acesso/138` (Disciplina On-line) e `/aluno/central/sistemas/acesso/145` (UNIP DIGITAL / AVA), mantendo o atalho `c`/`copiar` no terminal como fallback.
- Em **Disciplina On-line**:
  - Listar todas as disciplinas com link `/disciplina/detalhes/<id>` em `https://online.unip.br/disciplina/lista` (cobrindo `#caixa-online` e `#caixa-presencial`, incluindo disciplinas `DP/AD`, `Auto-Avaliação` e `ED`, ignorando `.disciplina-sem-conteudo` e atalhos `.Ava`).
  - Para cada módulo em `#lista-conteudos > li > a.titulo[href^="/conteudo/detalhes/"]`, inspecionar o endpoint de conteúdo `/conteudo/detalhes/<conteudoId>` para gerar `CONTEUDO.pdf` e baixar todos os arquivos anexados disponíveis (Word `.doc`/`.docx`, `.pdf`, imagens `.jpg`/`.jpeg`/`.png`, `.txt`, `.zip`, planilhas/apresentações).
  - Quando o módulo possuir exercícios (botão `#btn-exercicio` sem texto `Não há exercício`), acessar `/exercicio/lista/<conteudoId>`, selecionar a opção **Impressão normal** e gerar `EXERCICIOS.pdf` (pulando silenciosamente quando não houver exercício).
- No **AVA / Blackboard**:
  - Na aba `tab_tab_group_id=_25_1` (`CONTEÚDOS ACADÊMICOS`), aguardar o carregamento AJAX do portlet **MINHAS DISCIPLINAS** (excluindo **MINHAS COMUNIDADES** / links `type=Organization`).
  - Entrar em cada curso listado, navegar até a área de conteúdo (`listContent.jsp` via `#courseMenuPalette_contents`), percorrer todas as unidades (`UNIDADE I`, `UNIDADE II` e eventuais unidades adicionais, tanto inline quanto em subpastas clicáveis `listContent.jsp`) e baixar **Livro-Texto** e **Slides de Aula** (`/bbcswebdav/.../*.pdf`), ignorando videoaulas, questionários e fóruns.
- Retomada idempotente multi-formato:
  - Arquivos `.pdf` validados por assinatura `%PDF-`.
  - Demais formatos (`.doc`, `.docx`, `.jpg`, `.txt`, etc.) validados por existência + tamanho `> 0` bytes.
  - Escrita atômica via arquivo temporário `.part` e bloqueio contra salvar páginas `text/html` de login/erro como anexo binário.

### Não-Objetivos
- Baixar videoaulas, streams de vídeo ou gravações.
- Responder, enviar ou baixar questionários avaliativos no AVA.
- Preencher ou armazenar matrícula/senha em disco, ou contornar CAPTCHAs.

### Anti-Objetivos
- Alterar o comportamento ou quebrar qualquer dos 20 testes existentes do módulo `planos-ensino`.
- Vazar cookies de sessão para domínios externos fora do escopo da URL requisitada (usar estritamente `context.cookies(url)`).
- Permitir path traversal ou nomes inválidos no Windows vindos do DOM ou do cabeçalho `Content-Disposition`.

---

## 3. Contexto Técnico e Estrutura Real Verificada (Spike de DOM)

A inspeção no portal real confirmou os seguintes fatos arquiteturais:

### Central do Aluno (`https://unip.br/aluno/central/sistemas`)
- O cookie de sessão da Central do Aluno é de sessão efêmera (expira quando o ciclo de sessão encerra, exigindo novo login assistido se necessário).
- Rotas SSO reais encontradas no DOM da Central:
  - **Disciplina On-line:** `a[href="/aluno/central/sistemas/acesso/138"]`
  - **UNIP DIGITAL (AVA / Blackboard):** `a[href="/aluno/central/sistemas/acesso/145"]`

### Portal Disciplina On-line (`https://online.unip.br`)
- **Listagem (`/disciplina/lista`):** contém duas colunas principais:
  - `#caixa-online ul.online-lista` e `#caixa-presencial ul.presencial-lista`.
  - Disciplinas acessíveis usam `<a href="/disciplina/detalhes/<id>">CODIGO - NOME</a>` (ex.: `53A1 - ALGEBRA LINEAR`, `J984 - QUALIDADE DE SOFTWARE`).
  - Itens `.disciplina-sem-conteudo` e atalhos `.Ava` (`window.open('urlblackboard')`) devem ser ignorados neste módulo.
- **Página da Disciplina (`/disciplina/detalhes/<id>`):**
  - Cabeçalho em `#topo-mig-caminho u` (ex.: `53A1 - ALGEBRA LINEAR`).
  - Barra lateral `#lista-conteudos > li`: cada módulo possui `<a class="titulo" href="/conteudo/detalhes/<conteudoId>" rel="<conteudoId>">Módulo X - ...</a>` e `<a class="link-conteudo-index" id="<conteudoId>" href="/conteudo/detalhes/<conteudoId>">Conteúdo N</a>`.
  - Área central usa containers `#container-conteudo` (com `<button id="btn-exercicio" data-content="../../exercicio/lista/<conteudoId>"><span id="qtdExercicio"></span></button>` e `<iframe id="ifrm-conteudo">`) e `#container-exercicio` (com `<iframe>`).
- **Estratégia Híbrida para Conteúdo, Anexos e Exercícios:**
  - Como os containers externos alternam visibilidade via animações CSS (`display: none; left: -555px`), o bot pode inspecionar diretamente os endpoints autenticados `/conteudo/detalhes/<conteudoId>` e `/exercicio/lista/<conteudoId>` (ou o `frame` correspondente) na sessão autenticada:
    1. **Anexos do Módulo:** em `/conteudo/detalhes/<conteudoId>`, extrai todos os links `<a href>` de arquivos/downloads (`.doc`, `.docx`, `.pdf`, `.jpg`, `.jpeg`, `.png`, `.txt`, `.zip`, `.ppt`, `.pptx`, `.xls`, `.xlsx` ou rotas de download/anexo, excluindo links de navegação, `#`, `javascript:` de impressão e ícones decorativos de UI) e baixa via `downloadAuthenticatedUrl` (com fallback para evento `download` do Playwright quando o link dispara download via script).
    2. **`CONTEUDO.pdf`:** tenta acionar o ícone/botão de impressão da tela de conteúdo se houver popup/download; caso o acionamento execute `window.print()` na própria página ou não abra popup, renderiza o HTML autenticado do conteúdo do módulo em PDF A4 via `renderHtmlToPdf`.
    3. **`EXERCICIOS.pdf`:** verifica se há exercício disponível (no `#qtdExercicio` ou em `/exercicio/lista/<conteudoId>`, ignorando quando exibir `Não há exercício`); quando disponível, seleciona o rádio **Impressão normal**, aciona **Imprimir** e captura a popup/download resultante ou renderiza o HTML autenticado da visualização de impressão em PDF A4 via `renderHtmlToPdf`.

### Portal UNIP Digital — AVA / Blackboard (`https://ava.ead.unip.br`)
- O SSO `/aluno/central/sistemas/acesso/145` autentica no Blackboard e pousa inicialmente na aba `tab_tab_group_id=_49_1` (`UNIP_RESPONSIVA`), que contém o link para a aba de cursos `https://ava.ead.unip.br/webapps/portal/execute/tabs/tabAction?tab_tab_group_id=_25_1`.
- Na aba `_25_1`, o portlet **MINHAS DISCIPLINAS** carrega os links dos cursos via AJAX (`a[href*="type=Course"]` ou `course_id=`). O portlet **MINHAS COMUNIDADES** (`type=Organization`) é ignorado.
- Dentro de cada curso (ex.: `53A1_13701_20262: ÁLGEBRA LINEAR PARA COMPUTAÇÃO`):
  - O menu lateral `#courseMenuPalette_contents a` aponta para as áreas de conteúdo (`listContent.jsp`).
  - Em `listContent.jsp`, `#content_listContainer > li` contém as unidades (`UNIDADE I`, `UNIDADE II`, etc.). Os materiais desejados (**LIVRO-TEXTO (LT)** e **SLIDES DE AULA**) podem aparecer diretamente como tiles/links `/bbcswebdav/.../*.pdf` dentro do item da unidade ou dentro de subpastas clicáveis `listContent.jsp` da unidade.
  - Videoaulas (`VIDEOAULA 01..04`) e questionários (`QUESTIONÁRIO UNIDADE ...`) são ignorados.

---

## 4. Abordagens Consideradas

1. **Híbrida: Navegação Playwright + Download HTTP Autenticado + Captura Print/HTML Sob Demanda (Escolhida)**
   - Usa o navegador persistente para SSO, resolução de portlets AJAX do Blackboard, descoberta de módulos/unidades e interação com controles de impressão (*Impressão normal*), enquanto os arquivos binários (`/bbcswebdav/*.pdf` e anexos do `online.unip.br`) são baixados diretamente via Node com cookies escopados por URL.
   - *Prós:* rápida, resiliente contra popups/abas órfãs e reaproveita a tolerância a `chunked` incompleto do IIS.
2. **100% Cliques de UI e Popups em Todos os Arquivos:** descartada por lentidão e instabilidade ao abrir dezenas de downloads/popups em lote no Blackboard.
3. **Crawler HTTP Puro sem Navegador após Login:** descartada por falhar em portlets AJAX do Blackboard e transições dinâmicas de módulos/exercícios no `online.unip.br`.

---

## 5. Arquitetura Modular, Contratos e Organização de Pastas

```mermaid
flowchart TD
    CLI["src/cli.js"] --> Session["src/core/session.js (openUnipSession + ensurePortalPage)"]
    CLI --> OnlineRunner["src/modules/disciplina-online/runner.js"]
    CLI --> AvaRunner["src/modules/ava/runner.js"]
    CLI --> PlanosRunner["src/modules/planos-ensino/runner.js"]
    OnlineRunner --> OnlineReader["disciplina-online/reader.js"]
    OnlineRunner --> OnlineCapturer["disciplina-online/capturer.js"]
    OnlineCapturer --> Downloader["src/core/downloader.js"]
    AvaRunner --> AvaReader["ava/reader.js"]
    AvaRunner --> Downloader
    PlanosRunner --> Downloader
    OnlineRunner --> Naming["src/naming.js"]
    AvaRunner --> Naming
```

### Contratos dos Componentes

1. **`src/core/session.js`**
   - Constantes novas:
     - `UNIP_DISCIPLINA_ONLINE_SSO_URL = 'https://unip.br/aluno/central/sistemas/acesso/138'`
     - `UNIP_AVA_SSO_URL = 'https://unip.br/aluno/central/sistemas/acesso/145'`
     - `UNIP_AVA_COURSES_URL = 'https://ava.ead.unip.br/webapps/portal/execute/tabs/tabAction?tab_tab_group_id=_25_1'`
   - `openUnipSession(options)`: mantém os defaults originais de `planos-ensino` (`isConteudoTableVisible`, `UNIP_CONTEUDO_URL`), aceitando opcionalmente `isPageReady`, `shortcutUrl` e `portalLabel`.
   - `ensurePortalPage(context, { targetUrl, isPageReady, shortcutUrl, portalLabel, timeoutMs, logger })`: navega para `targetUrl` em uma aba do contexto autenticado (tratando abertura em nova aba ou redirecionamento SSO) e aguarda `isPageReady(page)` — permitindo transitar de `online.unip.br` para `ava.ead.unip.br` dentro da mesma sessão no comando `estudos-disciplinares`.

2. **`src/core/downloader.js`**
   - Promove e generaliza utilitários de `src/modules/planos-ensino/pdf-capturer.js` (mantendo reexports em `pdf-capturer.js` para retrocompatibilidade):
     - `writeFileAtomically(destPath, buffer, { requirePdf = false } = {})`: grava em `.part`, valida `%PDF-` quando `requirePdf` ou `.pdf`, e renomeia atomicamente.
     - `downloadAuthenticatedUrl(context, url, { userAgent, expectBinary = true, timeoutMs = 30000 } = {})`: consulta apenas `context.cookies(url)`, suporta respostas `chunked` encerradas abruptamente (reaproveitando validação `%PDF-` ... `%%EOF` para PDFs), extrai nome sugerido de `Content-Disposition` / URL final, infere extensão via `Content-Type` quando ausente e rejeita respostas `text/html` quando `expectBinary` é verdadeiro.
     - `installPrintBlocker(context)` e `createHtmlPdfRenderer(options)`.

3. **`src/naming.js`**
   - `parseDisciplineHeader(rawText)`: normaliza títulos dos dois portais para `{ codigo, disciplina, key }`:
     - `53A1 - ALGEBRA LINEAR - On-line` → `ALGEBRA_LINEAR_53A1`
     - `53A1_13701_20262: ÁLGEBRA LINEAR PARA COMPUTAÇÃO` → `ÁLGEBRA_LINEAR_PARA_COMPUTAÇÃO_53A1`
   - `sanitizeFileName(rawName, fallbackExt = '')`: sanitiza o nome-base via `sanitizeSegment` (bloqueando `..`, caracteres proibidos no Windows e nomes reservados como `CON`/`PRN`) e preserva a extensão em minúsculas (ex.: `Livro-Texto - Unidade I.pdf` → `LIVRO_TEXTO_UNIDADE_I.pdf`).
   - `isExistingValidFile(filePath)`: delega arquivos `.pdf` para `isExistingValidPdf(filePath)` (`%PDF-`) e valida os demais formatos verificando `stat.isFile() && stat.size > 0`.

4. **`src/modules/disciplina-online/` (`reader.js`, `capturer.js`, `runner.js`)**
   - `reader.js`: lê `/disciplina/lista` (`#caixa-online` + `#caixa-presencial`, ignorando `.disciplina-sem-conteudo` e `.Ava`), lê `/disciplina/detalhes/<id>` (título da disciplina e lista de módulos em `#lista-conteudos`), lê `/conteudo/detalhes/<conteudoId>` (links de anexos) e verifica disponibilidade de exercício em `#btn-exercicio` / `/exercicio/lista/<conteudoId>`.
   - `capturer.js`: gera `CONTEUDO.pdf` (popup/download ou HTML→PDF A4), gera `EXERCICIOS.pdf` (selecionando rádio *Impressão normal* e acionando *Imprimir*, com fallback HTML→PDF A4) e baixa todos os anexos via `downloadAuthenticatedUrl` (com fallback para evento `download`).
   - `runner.js`: orquestra todas as disciplinas e módulos com retomada idempotente, resolução de colisões de nome (`_2`, `_3` antes da extensão), `delayMs = 350`, 1 retry automático e resumo final em `pt-BR`.

5. **`src/modules/ava/` (`reader.js`, `runner.js`)**
   - `reader.js`: extrai cursos apenas de **MINHAS DISCIPLINAS** na aba `_25_1`, localiza `listContent.jsp` no menu lateral do curso e coleta todos os materiais de **Livro-Texto** e **Slides de Aula** agrupados por unidade (`UNIDADE I`, `UNIDADE II`, ...), percorrendo tanto itens inline quanto subpastas `listContent.jsp` e ignorando videoaulas e questionários.
   - `runner.js`: baixa cada PDF via `downloadAuthenticatedUrl` com retomada idempotente (`%PDF-`), `delayMs = 350`, 1 retry automático e resumo final em `pt-BR`.

6. **Organização de Pastas na Área de Trabalho e Regra de `--out`**
```text
<Área de Trabalho>\
├── Disciplinas On-line UNIP\
│   └── ALGEBRA_LINEAR_53A1\
│       ├── 01_MODULO_0_APRESENTACAO\
│       │   ├── CONTEUDO.pdf
│       │   └── ANEXO_EXEMPLO.docx
│       └── 02_MODULO_I_ESPACO_VETORIAL\
│           ├── CONTEUDO.pdf
│           └── EXERCICIOS.pdf
└── AVA UNIP\
    └── ÁLGEBRA_LINEAR_PARA_COMPUTAÇÃO_53A1\
        ├── UNIDADE_I\
        │   ├── LIVRO_TEXTO_UNIDADE_I.pdf
        │   └── SLIDE_UNIDADE_I.pdf
        └── UNIDADE_II\
            ├── LIVRO_TEXTO_UNIDADE_II.pdf
            └── SLIDE_UNIDADE_II.pdf
```
   - Com `--out <caminho>`: nos comandos individuais (`planos-ensino`, `disciplina-online`, `ava`), grava diretamente em `<caminho>`; no comando `estudos-disciplinares`, grava em `<caminho>\Disciplinas On-line UNIP` e `<caminho>\AVA UNIP`.

---

## 6. Decisões Técnicas a Cargo da Implementação
- **Acesso direto aos endpoints dos iframes:** inspecionar `/conteudo/detalhes/<conteudoId>` e `/exercicio/lista/<conteudoId>` diretamente evita instabilidades de animação CSS (`left: -555px`) da casca `/disciplina/detalhes/<id>`.
- **Fallback HTML→PDF A4:** quando o botão de impressão do conteúdo ou dos exercícios dispara `window.print()` na própria página sem abrir popup/download, o bot captura o HTML autenticado da visualização de impressão e converte em PDF A4 via `renderHtmlToPdf`.
- **Resiliência e limites:** intervalo `delayMs = 350` entre itens, 1 tentativa extra (retry) em falhas transitórias e seletores CSS/textuais com fallback para variações entre cursos do Blackboard e módulos do `online.unip.br`.
