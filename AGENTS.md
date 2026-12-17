# Diretrizes do Projeto — unip-bot

## Arquitetura e Escopo
- Aplicação ESM em Node.js (`>=24.0.0`) com arquitetura modular:
  - `src/core/session.js`: núcleo reutilizável de sessão autenticada persistente (`.auth-profile/`) e transição SSO multi-portal.
  - `src/core/downloader.js`: escrita atômica (`.part`), download HTTP autenticado multi-formato com cookies escopados por URL e renderizador HTML→PDF A4.
  - `src/naming.js`: resolução determinística de nomes, parsers de cabeçalho e validação de arquivos (`%PDF-` / tamanho > 0).
  - `src/modules/planos-ensino/`: leitor de tabela (`table-reader.js`), capturador de PDF (`pdf-capturer.js`) e orquestrador (`runner.js`).
  - `src/modules/disciplina-online/`: leitor (`reader.js`), capturador de conteúdos/anexos/exercícios (`capturer.js`) e orquestrador (`runner.js`).
  - `src/modules/ava/`: leitor de cursos/unidades Blackboard (`reader.js`) e orquestrador (`runner.js`).
  - `src/modules/documentos-secretaria/`: leitor (`reader.js`) e orquestrador de Atestado de Matrícula, Histórico Escolar Simples e Contratos (`runner.js`).
  - `src/modules/documentos-estagio/`: leitor (`reader.js`) e orquestrador de Procedimentos e Orientações de Estágio — PDFs do Kit do Estudante (`runner.js`).
  - `src/cli.js`: roteador de comandos CLI (`planos-ensino`, `disciplina-online`, `ava`, `estudos-disciplinares`, `documentos-secretaria`, `documentos-estagio`).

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
