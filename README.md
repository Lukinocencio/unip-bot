# unip-bot

O **unip-bot** é uma ferramenta de linha de comando (CLI) desenvolvida em Node.js com `playwright-core` para automatizar o download de **Planos de Ensino**, materiais do **Disciplina On-line** (e *Disciplinas Presenciais - Auto-Avaliação*), apostilas/slides do **AVA / Blackboard**, **Documentos da Secretaria** (**Atestado de Matrícula**, **Histórico Escolar Simples** e **Contratos 2ª via**) e **Procedimentos e Orientações de Estágio** (PDFs do **Kit do Estudante**) da UNIP. Os documentos são salvos e organizados automaticamente em pastas na Área de Trabalho do Windows com retomada idempotente e versionamento seguro.

O projeto possui arquitetura modular reaproveitando a mesma base de navegador local, sessão persistente (`.auth-profile/`) e motor de captura/download para todos os portais da UNIP.

---

## Principais Recursos

- **Menu interativo e múltiplos módulos na CLI:** Ao iniciar `npm.cmd start`, você escolhe qual módulo executar (**Planos de Ensino**, **Disciplina On-line**, **AVA / Blackboard**, ambos em sequência, **Documentos da Secretaria** ou **Procedimentos e Orientações de Estágio**) e qual navegador Chromium local utilizar, com atalho `c`/`copiar` para o link direto do módulo escolhido.
- **Login manual assistido com sessão persistente e SSO multi-portal:** Na primeira execução, o bot abre o navegador para que você faça o login manualmente no portal da UNIP, sem precisar informar ou armazenar sua matrícula e senha em arquivos. Os cookies de sessão ficam salvos localmente na pasta `.auth-profile/`, e o bot realiza a transição SSO automática entre a Central do Aluno, Secretaria On-line, Disciplina On-line e AVA/Blackboard.
- **Planos de Ensino (`DataTables 1.9.4`):** O leitor de tabela percorre automaticamente todas as páginas do Conteúdo Programático, tratando respostas PDF diretas, downloads via `Content-Disposition`, visualizadores embutidos, HTML de impressão convertido para PDF A4 e modais `SweetAlert2` de planos indisponíveis.
- **Disciplina On-line e Presenciais (Auto-Avaliação):** Aguarda o carregamento completo do `#ifrm-conteudo` (desaparecimento de *CARREGANDO O CONTEÚDO.*), ignora disciplinas marcadas como `(SEM CONTEÚDO)`, converte o conteúdo textual para PDF A4 com margens preservadas, baixa anexos multi-formato (`.docx`, `.pdf`, `.jpg`, `.txt`, etc.) e captura exercícios em *Impressão normal*, ignorando páginas que contêm apenas links de anexos e bloqueando qualquer tela de login redirecionada.
- **AVA / Blackboard:** Coleta automaticamente **Livros-Texto** e **Slides de Aula** organizados por disciplina e unidade (`UNIDADE I`, `UNIDADE II`, etc.), ignorando videoaulas, questionários e comunidades.
- **Documentos da Secretaria (`INFORMAÇÕES ACADÊMICAS`):** Baixa **Atestado de Matrícula**, **Histórico Escolar p/ Simples Conferência** e todos os **Contratos (2ª via)** em `ReimpressaoContrato`, versionando os nomes por data (`AAAA-MM-DD`) e semestre (quando disponível), sem sobrescrever versões anteriores (`_2.pdf`, `_3.pdf`, …).
- **Procedimentos e Orientações de Estágio (`Kit do Estudante`):** Acessa `/aluno/central/sistemas/acesso/294`, ignora os botões verdes (`DOC`/`DOCX`) e baixa apenas os PDFs dos botões azuis organizados em subpastas por seção, nomeados com `<DOCUMENTO>_<AAAA-MM-DD>.pdf` e retomada idempotente no mesmo dia (`[JÁ EXISTE]`).
- **Retomada idempotente e proteção contra sobrescrita:** Nos módulos acadêmicos, arquivos já existentes e válidos (`%PDF-` para PDFs ou tamanho `> 0` bytes para demais formatos) são pulados automaticamente, enquanto downloads incompletos (`.part`) são descartados e refeitos.

---

## Arquitetura do Projeto

```text
unip-bot/
├── src/
│   ├── cli.js                                 # Menu interativo, roteador de comandos e ajuda em pt-BR
│   ├── naming.js                              # Sanitização de nomes, validação e versionamento por data/semestre
│   ├── core/
│   │   ├── browser.js                         # Detecção de navegadores Chromium locais e preferências de PDF
│   │   ├── downloader.js                      # Escrita atômica (.part), cookies escopados por URL e HTML->PDF A4
│   │   └── session.js                         # Sessão autenticada persistente (.auth-profile/) e transição SSO
│   └── modules/
│       ├── planos-ensino/
│       │   ├── table-reader.js                # Extração de linhas da tabela e paginação DataTables
│       │   ├── pdf-capturer.js                # Captura de popups, downloads, HTML->PDF e modais SweetAlert2
│       │   └── runner.js                      # Orquestração dos Planos de Ensino com retry e resumo
│       ├── disciplina-online/
│       │   ├── reader.js                      # Leitura de disciplinas online/presenciais e módulos no iframe
│       │   ├── capturer.js                    # Captura de conteúdo A4, anexos multi-formato e exercícios
│       │   └── runner.js                      # Orquestração de Disciplina On-line com filtro de (SEM CONTEÚDO)
│       ├── ava/
│       │   ├── reader.js                      # Leitura de cursos e unidades do AVA / Blackboard
│       │   └── runner.js                      # Orquestração de download de Livros-Texto e Slides
│       ├── documentos-secretaria/
│       │   ├── reader.js                      # Leitura do menu Informações Acadêmicas e tabela de contratos
│       │   └── runner.js                      # Orquestração de Atestado, Histórico Escolar e Contratos (2ª via)
│       └── documentos-estagio/
│           ├── reader.js                      # Leitura do Kit do Estudante (seções e botões PDF azuis)
│           └── runner.js                      # Orquestração de download por seção com data e idempotência
└── tests/                                     # Suíte de testes automatizados (node:test + servidores HTTP locais)
```

---

## Pré-requisitos

- **Sistema operacional:** Windows (descoberta automática da Área de Trabalho, inclusive quando mapeada no OneDrive).
- **Node.js:** versão `24.0.0` ou superior.
- **Navegador instalado:** Qualquer navegador baseado em Chromium instalado na máquina — **Brave**, **Google Chrome**, **Microsoft Edge**, **Vivaldi**, **Opera**, **Opera GX** ou **Chromium**. Ao executar o bot no terminal, você pode escolher interativamente qual navegador deseja usar (ou informar diretamente via `--browser`). O projeto utiliza `playwright-core` reaproveitando o navegador já instalado no sistema, sem baixar binários extras.

---

## Instalação

No terminal do Windows PowerShell, execute o comando abaixo na raiz do projeto (utilize `npm.cmd` para evitar bloqueios de política de execução do PowerShell sobre scripts `.ps1`):

```powershell
npm.cmd install
```

---

## Como Utilizar

### Execução padrão

Para abrir o menu interativo e escolher o que deseja baixar (Planos de Ensino, Disciplina On-line, AVA, ambos ou Documentos da Secretaria) com os links exibidos no terminal:

```powershell
npm.cmd start
```

Ou chame um comando diretamente pelo Node.js:

```powershell
node src/cli.js planos-ensino
```

### Opções disponíveis

Para visualizar a ajuda completa da ferramenta no terminal:

```powershell
node src/cli.js --help
```

| Comando ou Opção | Descrição |
|---|---|
| `planos-ensino` | Executa o download de todos os Planos de Ensino disponíveis (comando padrão). |
| `disciplina-online` | Baixa conteúdos (`CONTEUDO.pdf`), anexos (`.docx`, `.pdf`, `.jpg`, `.txt`, etc.) e exercícios (`EXERCICIOS.pdf` em *Impressão normal*) do `online.unip.br`. |
| `ava` | Baixa Livros-Texto e Slides de Aula por unidade no AVA / Blackboard (`ava.ead.unip.br`). |
| `estudos-disciplinares` | Executa `disciplina-online` e `ava` em sequência na mesma sessão autenticada. |
| `documentos-secretaria` | Baixa Atestado de Matrícula, Histórico Escolar Simples e Contratos (2ª via) versionados por data e semestre. |
| `documentos-estagio` | Baixa apenas os PDFs (botões azuis) de Procedimentos e Orientações de Estágio organizados por seção e data. |
| `--out <caminho>` | Define uma pasta de destino personalizada em vez da Área de Trabalho. |
| `--browser <navegador>` | Escolhe diretamente o navegador (`brave`, `chrome`, `edge`, `vivaldi`, `opera`, `opera-gx` ou `chromium`). |
| `--list-browsers` | Lista todos os navegadores compatíveis encontrados instalados na máquina. |
| `--headless` | Executa o navegador em segundo plano (sem janela visível), útil quando a sessão já está autenticada. |
| `--help`, `-h` | Exibe as instruções de uso no terminal. |

**Exemplos de uso:**

```powershell
# Listar os navegadores instalados detectados na máquina
node src/cli.js --list-browsers

# Executar escolhendo diretamente o Brave ou o Vivaldi
node src/cli.js planos-ensino --browser brave
node src/cli.js planos-ensino --browser vivaldi

# Executar salvando em uma pasta personalizada
node src/cli.js planos-ensino --out "C:\Estudos\UNIP"

# Executar Planos de Ensino, Disciplina On-line, AVA, ambos ou Documentos da Secretaria
node src/cli.js disciplina-online --browser brave
node src/cli.js ava --browser brave
node src/cli.js estudos-disciplinares --browser brave
node src/cli.js documentos-secretaria --browser brave
node src/cli.js documentos-estagio --browser brave
```

### Passo a passo na primeira execução

1. Ao rodar `npm.cmd start` em um terminal interativo sem comando ou flag `--browser`, o bot exibe o menu de módulos (opções `1` a `6`) e depois a lista dos navegadores Chromium detectados instalados (por exemplo: `1. Brave`, `2. Google Chrome`, `3. Microsoft Edge`, `4. Vivaldi`). Cada navegador mantém seu próprio perfil isolado em `.auth-profile/<navegador>/`.
2. Após a escolha, o navegador abrirá no portal correspondente ao módulo escolhido (Central do Aluno / SSO da UNIP).
3. Caso ainda não esteja autenticado, realize o login normalmente na janela aberta. Para ir direto ao portal do módulo escolhido após o login, você pode digitar `c` ou `copiar` (maiúsculo ou minúsculo) no terminal para copiar o link direto exibido no console para a área de transferência e colar no navegador.
4. Assim que a página do portal escolhido estiver carregada, o bot assumirá o controle automaticamente, exibindo o progresso no terminal (`[BAIXADO]`, `[JÁ EXISTE]`, `[INDISPONÍVEL]` ou `[FALHA]`).
5. Ao final, será exibido um resumo completo com os totais processados e a pasta onde os arquivos foram salvos.

---

## Organização dos Arquivos Gerados

Por padrão, os PDFs são salvos na pasta `Planos de Ensino UNIP` dentro da sua Área de Trabalho real do Windows. Cada disciplina recebe uma subpasta no formato `<SEMESTRE>_<NOME_DISCIPLINA>_<CÓDIGO>`:

```text
<Área de Trabalho>\Planos de Ensino UNIP\
├── 01_FISICA_PARA_COMPUTACAO_75B4\
│   ├── 01_FISICA_PARA_COMPUTACAO_75B4.pdf
│   └── 01_FISICA_PARA_COMPUTACAO_75B4_2016_1_2018_2.pdf
└── 01_INTERPRETAÇÃO_E_PROD_TEXTOS_D277\
    └── 01_INTERPRETAÇÃO_E_PROD_TEXTOS_D277.pdf
```

Todos os nomes são sanitizados para remover caracteres proibidos no Windows (`< > : " / \ | ? *`), sequências `..` e nomes reservados do sistema, preservando a acentuação em português.

Para **Disciplina On-line**, **AVA / Blackboard** e **Documentos da Secretaria**, os arquivos são organizados em pastas separadas na Área de Trabalho:

```text
<Área de Trabalho>\
├── Disciplinas On-line UNIP\
│   └── ALGEBRA_LINEAR_53A1\
│       ├── 01_MÓDULO_0_APRESENTAÇÃO\
│       │   ├── CONTEUDO.pdf
│       │   └── PLANO_ESTUDO.docx
│       └── 02_MÓDULO_I_ESPAÇO_VETORIAL\
│           ├── CONTEUDO.pdf
│           └── EXERCICIOS.pdf
├── AVA UNIP\
│   └── ÁLGEBRA_LINEAR_PARA_COMPUTAÇÃO_53A1\
│       ├── UNIDADE_I\
│       │   ├── LIVRO_TEXTO_UNIDADE_I.pdf
│       │   └── SLIDE_UNIDADE_I.pdf
│       └── UNIDADE_II\
│           ├── LIVRO_TEXTO_UNIDADE_II.pdf
│           └── SLIDE_UNIDADE_II.pdf
├── Documentos Secretaria UNIP\
│   ├── ATESTADO_DE_MATRICULA_2026-12-13.pdf
│   ├── HISTORICO_ESCOLAR_SIMPLES_2026-12-13.pdf
│   └── CONTRATOS\
│       ├── CONTRATO_2023_1_1000001_2026-12-13.pdf
│       └── CONTRATO_2026_2_1000002_2026-12-13.pdf
└── Documentos de Estágio UNIP\
    ├── DOCUMENTOS_DO_AGENTE_DE_INTEGRAÇÃO\
    │   └── MANUAL_DE_ORIENTAÇÃO_AGENTE_DE_INTEGRAÇÃO_2026-12-14.pdf
    ├── DOCUMENTOS_DO_ESTÁGIO_OBRIGATÓRIO\
    │   └── RELATÓRIO_DE_ATIVIDADES_EMPRESA_2026-12-14.pdf
    └── DOCUMENTOS_DO_ESTÁGIO_NÃO_OBRIGATÓRIO\
        └── RELATÓRIO_DE_ATIVIDADES_EMPRESA_2026-12-14.pdf
```

---

## Notas Técnicas para Futuros Desenvolvimentos

Detalhes críticos dos portais da UNIP descobertos em produção para orientar futuras manutenções:

- **Transição SSO e Central do Aluno:** O cookie da Central (`https://unip.br/aluno/central/sistemas`) é efêmero. As rotas SSO reais são `/aluno/central/sistemas/acesso/138` (`online.unip.br`), `/145` (`ava.ead.unip.br`), `/142` (`sec2.unip.br/NovaSecretaria/Home/Inicio`) e `/294` (*Kit do Estudante* — renderizado dentro de `<iframe class="iframe-sistema">` na própria página `/acesso/294`). Em `ensurePortalPage`, a transição ocorre automaticamente após o login (clicando no link SPA quando disponível ou navegando para `ssoUrl`, com cooldown de retentativa e sem disparar `postSsoUrl` antes de sair da Central).
- **Procedimentos e Orientações de Estágio (`acesso/294`):** Como o *Kit do Estudante* carrega dentro de `<iframe class="iframe-sistema">`, `findEstagioFrame` varre todos os frames da aba, resolve URLs relativas contra a origem do iframe, filtra apenas botões azuis/PDF (ignorando botões verdes DOC/DOCX) e baixa os PDFs diretos em paralelo controlado (`concurrency = 4`).
- **Disciplina On-line (`online.unip.br`):**
  - `/disciplina/lista` separa `#caixa-online ul.online-lista` e `#caixa-presencial ul.presencial-lista` (inclui *Auto-Avaliação*, `DP/AD` e `ED`); itens `.disciplina-sem-conteudo` e atalhos `.Ava` devem ser ignorados.
  - A página `/disciplina/detalhes/<id>` alterna painéis com CSS (`left: -555px`), portanto os módulos e anexos são lidos diretamente nos endpoints/iframe `#ifrm-conteudo` (`/conteudo/detalhes/<id>` e `/exercicio/lista/<id>`), aguardando o desaparecimento de `CARREGANDO O CONTEÚDO.`.
  - Módulos cujos únicos elementos são links para anexos externos (sem texto didático próprio) pulam `CONTEUDO.pdf`, evitando gerar PDFs redundantes só de links; qualquer HTML de tela de login (`<input type="password">` ou *"Acesso ao sistema do aluno"*) é explicitamente rejeitado.
- **AVA / Blackboard (`ava.ead.unip.br`):** O SSO cai inicialmente na aba `tab_tab_group_id=_49_1` (`UNIP_RESPONSIVA`); a listagem de cursos fica em `tab_tab_group_id=_25_1` carregada via AJAX (`MINHAS DISCIPLINAS`, excluindo `MINHAS COMUNIDADES` / `type=Organization`). Dentro de `listContent.jsp`, a coleta lê itens inline e subpastas `listContent.jsp` das unidades, ignorando `VIDEOAULA` e `QUESTIONÁRIO`.
- **Secretaria On-line (`sec2.unip.br/NovaSecretaria/`):**
  - O navbar possui **SOLICITAÇÃO DE SERVIÇOS** (`#solicitacaoServicoDp`) antes de **INFORMAÇÕES ACADÊMICAS** (`#informacoesAcademicasDp`). A busca de `Atestado de Matrícula` (`#AtestadoMatricula`), `Histórico Escolar p/ Simples Conferência` (`#HistoricoEscolar`) e `Contratos (2ª via)` (`ReimpressaoContrato`) deve sempre restringir-se a `#informacoesAcademicasDp` e bloquear qualquer link contendo `SolicitacaoServicos`.
  - Na tela `ReimpressaoContrato`, a tabela `#tableReimpressao` dispara `AbrirSegundaViaContrato(...)` via `onclick` no `<tr>` e o servidor IIS fecha respostas PDF `Transfer-Encoding: chunked` sem o chunk final `0\r\n\r\n` — já tratado em `downloadAuthenticatedUrl` / `captureRowPdf` via validação `%PDF-` … `%%EOF`.
- **Cookies escopados no redirect:** `downloadAuthenticatedUrl` recalcula `context.cookies(url)` a cada salto `3xx`, nunca enviando cookies da UNIP para origens externas.

---

## Testes Automatizados

O projeto conta com uma suíte de testes unitários e de integração escrita com os módulos nativos `node:test` e `node:assert/strict`, utilizando servidores `node:http` efêmeros e navegador headless para simular os fluxos reais do portal sem depender de acesso externo.

Para executar todos os testes:

```powershell
npm.cmd test
```

---

## Segurança e Privacidade

- **Sem credenciais armazenadas:** O bot nunca solicita, lê ou grava matrícula e senha em disco.
- **Proteção da sessão local:** O diretório `.auth-profile/` (que guarda os cookies locais do navegador) está listado no `.gitignore` para impedir que dados de sessão sejam enviados ao repositório Git.
- **Escrita atômica e validação:** Os arquivos são gravados primeiro em formato temporário (`.part`), validados quanto à assinatura `%PDF-` (ou tamanho `> 0` para outros formatos, com rejeição de respostas HTML/telas de login) e só então renomeados para o caminho final, evitando arquivos corrompidos ou inválidos.
- **Cookies escopados por origem:** Downloads HTTP diretos via Node enviam apenas os cookies da origem de destino a cada requisição e redirecionamento, sem vazar cookies de sessão entre domínios distintos.

---

## Solução de Problemas Comuns

- **Erro `npm.ps1 cannot be loaded` no PowerShell:** Sempre utilize `npm.cmd` (por exemplo, `npm.cmd install`, `npm.cmd start` e `npm.cmd test`) ou execute diretamente via `node src/cli.js`.
- **Sessão expirada após algum tempo:** Basta rodar `npm.cmd start` novamente sem `--headless`; se o portal solicitar login, autentique-se na janela aberta para renovar os cookies em `.auth-profile/`.
- **Limpar sessão salva:** Caso deseje trocar de conta ou iniciar uma sessão limpa, basta apagar a pasta `.auth-profile/` na raiz do projeto.
- **Download cancelado ou "Verifique a conexão com a Internet" no navegador do bot:** É esperado. O portal da UNIP encerra o envio do PDF de um jeito que o navegador considera incompleto; o bot detecta isso e baixa o mesmo arquivo de novo por conta própria, salvando só PDFs completos. O motivo técnico está comentado em `src/modules/planos-ensino/pdf-capturer.js`.
- **PDFs não abrem na tela no navegador do bot:** O bot configura apenas o perfil dele (`.auth-profile/`) para baixar PDFs em vez de abri-los no leitor embutido. Seu navegador pessoal não é alterado.
