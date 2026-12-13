# unip-bot

O **unip-bot** é uma ferramenta de linha de comando (CLI) desenvolvida em Node.js com `playwright-core` para automatizar o download de **Planos de Ensino**, materiais do **Disciplina On-line** (conteúdos, anexos e exercícios) e apostilas/slides do **AVA / Blackboard** da UNIP. Os documentos são salvos e organizados automaticamente em pastas na Área de Trabalho do Windows com retomada idempotente.

O projeto foi estruturado de forma modular para permitir que a mesma base de autenticação e sessão seja reutilizada em uma etapa futura (Fase 2) para o download de apostilas de **Estudos Disciplinares**.

---

## Principais Recursos

- **Login manual assistido com sessão persistente:** Na primeira execução, o bot abre o navegador para que você faça o login manualmente no portal da UNIP, sem precisar informar ou armazenar sua matrícula e senha em arquivos. Os cookies de sessão ficam salvos localmente na pasta `.auth-profile/`, evitando novos logins nas execuções seguintes enquanto a sessão permanecer válida.
- **Varredura completa com paginação (`DataTables 1.9.4`):** O leitor de tabela percorre automaticamente todas as páginas do Conteúdo Programático, identificando as colunas dinamicamente e encerrando apenas quando a última página é alcançada.
- **Captura inteligente de diferentes formatos de resposta:** Ao acionar o ícone de impressão de cada disciplina, o bot trata automaticamente os quatro cenários possíveis do portal:
  1. Resposta HTTP direta em PDF (`application/pdf`).
  2. Download automático de arquivo (`Content-Disposition: attachment`).
  3. Documento embutido em página (`<embed>`, `<iframe>` ou `<object>`).
  4. Página HTML de impressão (onde o diálogo nativo `window.print()` é neutralizado e o conteúdo autenticado é convertido silenciosamente para PDF em formato A4).
- **Tratamento de disciplinas sem plano disponível:** Quando o portal exibe um alerta modal (`SweetAlert2`) informando que determinada disciplina não possui plano cadastrado, o bot registra o motivo no terminal, fecha o alerta e segue normalmente para a próxima linha, sem interromper o lote.
- **Retomada idempotente e proteção contra sobrescrita:** Antes de baixar cada arquivo, o bot verifica se o PDF já existe em disco e se possui cabeçalho válido (`%PDF-`). Arquivos já baixados são pulados; arquivos corrompidos ou com `0` bytes são baixados novamente. Caso o mesmo código de disciplina apareça mais de uma vez na tabela com faixas de validade distintas, o bot preserva o primeiro arquivo e salva os demais com o sufixo da validade sanitizada.

---

## Arquitetura do Projeto

```text
unip-bot/
├── src/
│   ├── cli.js                                 # Ponto de entrada e roteador de comandos da CLI
│   ├── naming.js                              # Sanitização de nomes (Windows/Unicode) e validação de PDFs
│   ├── core/
│   │   └── session.js                         # Gerenciamento da sessão persistente e pasta de saída no Windows
│   └── modules/
│       └── planos-ensino/
│           ├── table-reader.js                # Extração de linhas da tabela e controle de paginação
│           ├── pdf-capturer.js                # Captura de popups, downloads, HTML->PDF e modais SweetAlert2
│           └── runner.js                      # Orquestração do lote com tentativa extra (retry) e resumo final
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

Para abrir o menu interativo e escolher o que deseja baixar (Planos de Ensino, Disciplina On-line, AVA ou ambos) com os links exibidos no terminal:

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

# Executar Disciplina On-line, AVA ou ambos na mesma sessão
node src/cli.js disciplina-online --browser brave
node src/cli.js ava --browser brave
node src/cli.js estudos-disciplinares --browser brave
node src/cli.js documentos-secretaria --browser brave
```

### Passo a passo na primeira execução

1. Ao rodar `npm.cmd start` em um terminal interativo sem a flag `--browser`, o bot detecta automaticamente os navegadores instalados e exibe um menu numerado para você escolher qual deseja abrir (por exemplo: `1. Brave`, `2. Google Chrome`, `3. Microsoft Edge`, `4. Vivaldi`). Cada navegador mantém seu próprio perfil isolado em `.auth-profile/<navegador>/`.
2. Após a escolha, o navegador abrirá na página inicial da Central do Aluno da UNIP (`https://unip.br/aluno/central/`).
3. Caso ainda não esteja autenticado, realize o login normalmente na janela aberta. Para ir direto à tela de Conteúdo Programático após o login, você pode digitar `c` ou `copiar` (maiúsculo ou minúsculo) no terminal para copiar o link (`https://sec2.unip.br/NovaSecretaria/ConteudoProgramatico/ConteudoProgramatico`) para a área de transferência e colar no navegador.
4. Assim que a tabela com as colunas **Código** e **Disciplina** ficar visível e carregada, o bot assumirá o controle automaticamente, percorrendo todas as páginas e exibindo o progresso no terminal (`[BAIXADO]`, `[JÁ EXISTE]`, `[INDISPONÍVEL]` ou `[FALHA]`).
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

Para os módulos da Fase 2, as pastas são separadas na Área de Trabalho:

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
└── AVA UNIP\
    └── ÁLGEBRA_LINEAR_PARA_COMPUTAÇÃO_53A1\
        ├── UNIDADE_I\
        │   ├── LIVRO_TEXTO_UNIDADE_I.pdf
        │   └── SLIDE_UNIDADE_I.pdf
        └── UNIDADE_II\
            ├── LIVRO_TEXTO_UNIDADE_II.pdf
            └── SLIDE_UNIDADE_II.pdf
```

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
- **Escrita atômica:** Os arquivos são gravados primeiro em formato temporário (`.part`), validados quanto à assinatura `%PDF-` e só então renomeados para o caminho final, evitando PDFs incompletos em caso de queda de energia ou interrupção.

---

## Solução de Problemas Comuns

- **Erro `npm.ps1 cannot be loaded` no PowerShell:** Sempre utilize `npm.cmd` (por exemplo, `npm.cmd install`, `npm.cmd start` e `npm.cmd test`) ou execute diretamente via `node src/cli.js`.
- **Sessão expirada após algum tempo:** Basta rodar `npm.cmd start` novamente sem `--headless`; se o portal solicitar login, autentique-se na janela aberta para renovar os cookies em `.auth-profile/`.
- **Limpar sessão salva:** Caso deseje trocar de conta ou iniciar uma sessão limpa, basta apagar a pasta `.auth-profile/` na raiz do projeto.
- **Download cancelado ou "Verifique a conexão com a Internet" no navegador do bot:** É esperado. O portal da UNIP encerra o envio do PDF de um jeito que o navegador considera incompleto; o bot detecta isso e baixa o mesmo arquivo de novo por conta própria, salvando só PDFs completos. O motivo técnico está comentado em `src/modules/planos-ensino/pdf-capturer.js`.
- **PDFs não abrem na tela no navegador do bot:** O bot configura apenas o perfil dele (`.auth-profile/`) para baixar PDFs em vez de abri-los no leitor embutido. Seu navegador pessoal não é alterado.
