# Diretrizes do Projeto — unip-bot

## Arquitetura e Escopo
- Aplicação ESM em Node.js (`>=24.0.0`) com arquitetura modular:
  - `src/core/session.js`: núcleo reutilizável de sessão autenticada persistente (`.auth-profile/`).
  - `src/naming.js`: resolução determinística de nomes e validação de PDFs (`%PDF-`).
  - `src/modules/planos-ensino/`: leitor de tabela (`table-reader.js`), capturador de PDF (`pdf-capturer.js`) e orquestrador (`runner.js`).
  - `src/cli.js`: roteador de comandos CLI (suporte futuro a `estudos-disciplinares`).

## Filosofia Ponytail (YAGNI)
- Única dependência externa permitida: `playwright-core` (reaproveitando Brave Browser, Google Chrome ou Microsoft Edge locais).
- Usar recursos nativos do Node.js (`node:test`, `node:assert/strict`, `node:http`, `node:fs`, `node:path`).

## TDD Estrito e Testes
- Todo código de produção nasce após um teste que falha (Red-Green-Refactor).
- No PowerShell do Windows, usar sempre `npm.cmd test` e `npm.cmd install` (nunca `npm.ps1`).

## Idioma e Segurança
- Mensagens, logs e ajuda da CLI 100% em `pt-BR` legível (sem exibir enums internos crus).
- Proibido salvar matrícula/senha em disco ou versionar `.auth-profile/` no Git.
- Sanitizar nomes de pastas e arquivos para impedir path traversal e caracteres inválidos no Windows.
