# unip-bot

Bot CLI modular em Node.js (`playwright-core`) para baixar automaticamente todos os **Planos de Ensino** disponíveis no portal da Secretaria Online da UNIP, organizando os PDFs em pastas individuais na Área de Trabalho do Windows.

---

## Funcionalidades

- **Sessão assistida persistente (`.auth-profile/`):** na 1ª execução, você realiza o login manualmente na janela do navegador aberta pelo bot; os cookies da sessão ficam salvos localmente para as próximas execuções.
- **Paginação completa (`DataTables 1.9.4`):** percorre todas as páginas da tabela de Conteúdo Programático sem repetir ou pular registros.
- **Captura resiliente de PDFs:**
  - Resposta binária direta (`application/pdf`), download (`Content-Disposition: attachment`) ou `<embed>`/`<iframe>`.
  - Página HTML de impressão (`window.print()` neutralizado automaticamente) convertida silenciosamente em PDF A4.
  - Tratamento automático de modais `SweetAlert2` quando alguma disciplina não possui plano cadastrado, sem interromper o lote.
- **Retomada idempotente e sem sobrescrita:**
  - Pula arquivos já existentes e válidos (`%PDF-`).
  - Rebaixa arquivos corrompidos ou truncados (`0` bytes).
  - Resolve colisões de mesmo `<NOME_DISCIPLINA>_<CÓDIGO>` com validades diferentes usando sufixo de validade.

---

## Arquitetura Modular

```text
src/
├── cli.js                                 # Roteador de comandos CLI (suporte futuro a estudos-disciplinares)
├── naming.js                              # Sanitização de nomes Windows/Unicode e validação %PDF-
├── core/
│   └── session.js                         # Sessão persistente Chrome/Edge e descoberta da Área de Trabalho
└── modules/
    └── planos-ensino/
        ├── table-reader.js                # Leitura de linhas e paginação DataTables 1.9.4
        ├── pdf-capturer.js                # Captura de popup/download/embed/HTML->PDF/SweetAlert2
        └── runner.js                      # Orquestração por página com retry e logs em pt-BR
```

> **Fase 2 (reservada):** o comando `estudos-disciplinares` já está reservado na CLI para reutilizar `src/core/session.js`.

---

## Pré-requisitos

- **Windows** com **Node.js `>= 24.0.0`**
- **Google Chrome** ou **Microsoft Edge** instalado localmente (o projeto usa `playwright-core` sem baixar navegadores extras)

---

## Instalação

No PowerShell (use `npm.cmd` para evitar bloqueio de `ExecutionPolicy` em `.ps1`):

```powershell
npm.cmd install
```

---

## Como Usar

### Executar o download dos Planos de Ensino

```powershell
npm.cmd start
```

Ou diretamente via CLI:

```powershell
node src/cli.js planos-ensino
```

### Opções da CLI

```powershell
node src/cli.js --help
```

| Comando / Opção | Descrição |
|---|---|
| `planos-ensino` | Baixa todos os Planos de Ensino disponíveis (padrão) |
| `estudos-disciplinares` | Reservado para módulo futuro da Fase 2 |
| `--out <caminho>` | Define uma pasta de saída personalizada |
| `--headless` | Executa o navegador em modo invisível (útil após sessão já autenticada) |
| `--help`, `-h` | Exibe a ajuda da CLI |

### Fluxo na 1ª execução

1. O bot abre o Google Chrome (ou Edge) na página:
   `https://sec2.unip.br/NovaSecretaria/ConteudoProgramatico/ConteudoProgramatico`
2. Caso peça login, faça a autenticação manualmente no navegador e acesse **Conteúdo Programático**.
3. Assim que a tabela ficar visível, o bot percorre todas as páginas automaticamente e salva os PDFs.

---

## Estrutura de Saída

Por padrão, os arquivos são salvos na Área de Trabalho real do Windows (incluindo OneDrive):

```text
<Área de Trabalho>\Planos de Ensino UNIP\
└── FISICA_PARA_COMPUTACAO_75B4\
    ├── FISICA_PARA_COMPUTACAO_75B4.pdf
    └── FISICA_PARA_COMPUTACAO_75B4_2016_1_2018_2.pdf   (em caso de colisão com outra validade)
```

---

## Testes Automatizados

A suíte utiliza `node:test` nativo + servidores `node:http` locais efêmeros + Chrome/Edge headless:

```powershell
npm.cmd test
```

---

## Segurança e Privacidade

- **Nenhuma credencial é solicitada ou salva em disco.**
- Cookies locais da sessão ficam em `.auth-profile/`, ignorado no `.gitignore` (nunca versionado no Git).
- Nomes de pastas e arquivos são sanitizados contra *path traversal* (`..`) e caracteres inválidos no Windows.
