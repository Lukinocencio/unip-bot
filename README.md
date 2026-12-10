# unip-bot

O **unip-bot** é uma ferramenta de linha de comando (CLI) desenvolvida em Node.js com `playwright-core` para automatizar o download de todos os **Planos de Ensino** disponíveis no portal da Secretaria Online da UNIP. Os documentos são salvos e organizados automaticamente em pastas individuais na Área de Trabalho do Windows, facilitando a consulta e a revisão dos conteúdos ao longo do curso.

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
- **Navegador instalado:** Brave Browser (prioritário quando detectado), Google Chrome ou Microsoft Edge. O projeto utiliza `playwright-core` reaproveitando o navegador já instalado no sistema, sem necessidade de baixar binários adicionais.

---

## Instalação

No terminal do Windows PowerShell, execute o comando abaixo na raiz do projeto (utilize `npm.cmd` para evitar bloqueios de política de execução do PowerShell sobre scripts `.ps1`):

```powershell
npm.cmd install
```

---

## Como Utilizar

### Execução padrão

Para iniciar a coleta dos Planos de Ensino salvando diretamente na Área de Trabalho:

```powershell
npm.cmd start
```

Também é possível chamar a CLI diretamente pelo Node.js:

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
| `estudos-disciplinares` | Comando reservado para o módulo futuro da Fase 2. |
| `--out <caminho>` | Define uma pasta de destino personalizada em vez da Área de Trabalho. |
| `--browser <brave\|chrome\|edge>` | Escolhe explicitamente o navegador (por padrão, prioriza Brave, depois Chrome e Edge). |
| `--headless` | Executa o navegador em segundo plano (sem janela visível), útil quando a sessão já está autenticada. |
| `--help`, `-h` | Exibe as instruções de uso no terminal. |

**Exemplo com pasta personalizada:**

```powershell
node src/cli.js planos-ensino --out "C:\Estudos\UNIP"
```

### Passo a passo na primeira execução

1. Ao iniciar o comando, o bot abrirá uma janela do Brave Browser (ou Chrome/Edge, caso o Brave não esteja instalado) apontando para a página de Conteúdo Programático da UNIP (`https://sec2.unip.br/NovaSecretaria/ConteudoProgramatico/ConteudoProgramatico`).
2. Caso você ainda não esteja autenticado, realize o login normalmente na janela aberta e, se necessário, navegue até a tela de **Conteúdo Programático**.
3. Assim que a tabela com as colunas **Código** e **Disciplina** ficar visível e carregada, o bot assumirá o controle automaticamente, percorrendo todas as páginas e exibindo o progresso no terminal (`[BAIXADO]`, `[JÁ EXISTE]`, `[INDISPONÍVEL]` ou `[FALHA]`).
4. Ao final, será exibido um resumo completo com os totais processados e a pasta onde os arquivos foram salvos.

---

## Organização dos Arquivos Gerados

Por padrão, os PDFs são salvos na pasta `Planos de Ensino UNIP` dentro da sua Área de Trabalho real do Windows. Cada disciplina recebe uma subpasta no formato `<NOME_DISCIPLINA>_<CÓDIGO>`:

```text
<Área de Trabalho>\Planos de Ensino UNIP\
├── FISICA_PARA_COMPUTACAO_75B4\
│   ├── FISICA_PARA_COMPUTACAO_75B4.pdf
│   └── FISICA_PARA_COMPUTACAO_75B4_2016_1_2018_2.pdf
└── INTERPRETAÇÃO_E_PROD_TEXTOS_D277\
    └── INTERPRETAÇÃO_E_PROD_TEXTOS_D277.pdf
```

Todos os nomes são sanitizados para remover caracteres proibidos no Windows (`< > : " / \ | ? *`), sequências `..` e nomes reservados do sistema, preservando a acentuação em português.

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
