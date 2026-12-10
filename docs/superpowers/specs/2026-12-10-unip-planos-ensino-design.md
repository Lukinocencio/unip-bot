# Design: Bot de Download de Planos de Ensino UNIP

## 1. Intenção e Motivação
Construir um bot local automatizado para baixar todos os Planos de Ensino do curso de Ciência da Computação no portal da Secretaria Online da UNIP (`https://sec2.unip.br/NovaSecretaria/ConteudoProgramatico/ConteudoProgramatico`), organizando os PDFs em pastas individuais na Área de Trabalho para consulta e revisão de estudos no futuro. A arquitetura deve nascer modular para permitir acoplar, em etapa futura, um segundo módulo de download dos PDFs de **Estudos Disciplinares**.

## 2. Objetivos, Não-Objetivos e Anti-Objetivos
- **Objetivos:**
  - Autenticação assistida com sessão persistente local (usuário faz login manualmente no navegador aberto na 1ª execução; cookies ficam salvos localmente para execuções seguintes).
  - Varredura completa da tabela de Conteúdo Programático, incluindo paginação do `DataTables 1.9.4`.
  - Captura automática do conteúdo aberto em nova janela ao clicar no ícone de impressora — suportando PDF binário direto (`application/pdf` / `download` / `<embed>`) e página HTML de impressão (convertida silenciosamente em PDF A4).
  - Tratamento resiliente de modais `SweetAlert2` caso alguma linha não possua plano disponível, sem interromper o lote.
  - Salvamento em `<Área de Trabalho>\Planos de Ensino UNIP\<NOME_DISCIPLINA_CÓDIGO>\<NOME_DISCIPLINA_CÓDIGO>.pdf` com retomada idempotente (pula PDFs válidos já baixados).
- **Não-Objetivos (nesta fase):**
  - Baixar apostilas/PDFs de Estudos Disciplinares do AVA/Blackboard (previsto para fase 2 sobre a mesma base `src/core/session.js`).
  - Automação de preenchimento de senha ou contorno de CAPTCHAs.
- **Anti-Objetivos:**
  - Sobrescrever silenciosamente planos de ensino distintos quando o mesmo código aparecer mais de uma vez com faixas de validade diferentes.
  - Armazenar matrícula/senha do aluno em arquivos ou versionar cookies de sessão no Git.

## 3. Restrições e Contexto Técnico Descoberto
- **Diretório do Projeto:** `C:\www\unip-bot`.
- **SO e Ambiente:** Windows, `Node.js v24.22.1`, Google Chrome e Microsoft Edge instalados localmente; Área de Trabalho localizada em `C:\Users\lukii\OneDrive\Área de Trabalho` (descoberta dinamicamente via `[Environment]::GetFolderPath('Desktop')`).
- **Stack do Portal UNIP (via Wappalyzer):**
  - Backend: `Microsoft ASP.NET 4.0.30319` sobre `IIS 10.0` (sessão via cookies `HttpOnly` e anti-forgery tokens).
  - Frontend: `jQuery 3.2.1`, `DataTables 1.9.4`, `SweetAlert2`, `Bootstrap 3.3.7`.
- **Filosofia Ponytail & Segurança:**
  - Única dependência externa: `playwright-core` reutilizando o Google Chrome (`channel: 'chrome'`, fallback `'msedge'`) já instalado na máquina (evita download de ~300 MB de binários).
  - Testes automatizados com `node:test` e `node:assert/strict` nativos do Node.js 24 + `node:http` local.
  - `.gitignore` bloqueando `.auth-profile/` (cookies de sessão).
  - Mensagens e relatórios de interface CLI 100% em `pt-BR`.

## 4. Abordagens Consideradas
1. **Node.js + `playwright-core` com perfil persistente e arquitetura modular (Escolhida):**
   - Reaproveita Node 24 e Chrome locais, preserva sessão ASP.NET `HttpOnly`, lida com DataTables 1.9.4 e SweetAlert2, captura tanto PDF binário quanto janela HTML de impressão (via instância headless auxiliar sob demanda compartilhando cookies), e isola `src/core/session.js` para uso futuro em Estudos Disciplinares.
2. **Python + Playwright:**
   - Descartada por exigir instalação duplicada de pacotes e binários no ambiente Python 3.13.
3. **Userscript / Extensão no Console do Navegador:**
   - Descartada porque janelas popup de impressão HTML bloqueiam salvamento silencioso em PDF (`window.print()` exigiria confirmação manual por disciplina) e restringem escrita em subpastas da Área de Trabalho.

## 5. Arquitetura e Regras Definidas

```mermaid
flowchart TD
    CLI["src/cli.js (planos-ensino)"] --> Session["src/core/session.js (Chrome + .auth-profile)"]
    Session --> Runner["src/modules/planos-ensino/runner.js"]
    Runner --> Reader["table-reader.js (DataTables 1.9.4 + Paginação)"]
    Runner --> Naming["src/naming.js (NOME_DISCIPLINA_CÓDIGO)"]
    Runner --> Capturer["pdf-capturer.js (Popup PDF / Download / HTML->PDF / SweetAlert2)"]
    Capturer --> Disk["Área de Trabalho/Planos de Ensino UNIP/<NOME_DISCIPLINA_CÓDIGO>/"]
```

- **Regra de Nomenclatura (`src/naming.js`):**
  - Chave base: `<NOME_DISCIPLINA>_<CÓDIGO>` em maiúsculas, espaços convertidos em `_`, caracteres inválidos do Windows (`<>:"/\|?*` e controles) e sequências `..` removidos/substituídos por `_`, múltiplos `_` colapsados e bordas limpas (`.` e `_`). Exemplo: `FISICA PARA COMPUTACAO` + `75B4` → `FISICA_PARA_COMPUTACAO_75B4`.
  - Destino padrão: `<Desktop>\Planos de Ensino UNIP\FISICA_PARA_COMPUTACAO_75B4\FISICA_PARA_COMPUTACAO_75B4.pdf`.
  - Colisão de código na mesma tabela (mesmo nome+código com outra `Validade`): a 1ª ocorrência na tabela usa `<CHAVE>.pdf`; ocorrências adicionais na mesma varredura salvam na mesma pasta como `<CHAVE>_<VALIDADE_SANITIZADA>.pdf` (ex.: `FISICA_PARA_COMPUTACAO_75B4_2019-1_2023-2.pdf`).
  - Validação de PDF existente: um arquivo só é considerado já baixado se existir em disco e seus 5 primeiros bytes forem `%PDF-` (arquivos truncados/vazios são rebaixados).
- **Captura da Nova Janela (`pdf-capturer.js`):**
  - `window.print` é neutralizado via `context.addInitScript` para evitar bloqueio por diálogo nativo do Windows.
  - Ao clicar no ícone da impressora da linha, monitora concorrentemente:
    1. Evento `download` direto na página principal;
    2. Evento `page` (nova janela/aba popup): captura bytes `%PDF-` da resposta HTTP principal, de `<embed>`/`<iframe>` interno via `context.request.get`, ou de `download` na popup; se o conteúdo final for `text/html`, injeta `<base href>` e renderiza o HTML autenticado em PDF A4 via browser Chrome headless auxiliar sob demanda;
    3. Modal `.swal2-popup` visível (`SweetAlert2`): extrai o texto do aviso, fecha o modal e marca a linha como indisponível sem abortar a execução.

## 6. Decisões a Cargo da Implementação
- Seletores resilientes de fallback para localizar a tabela de planos (cabeçalhos `Série`, `Código`, `Disciplina`, `Validade`) e o botão clicável da 1ª coluna.
- Pequeno intervalo entre cliques (ex.: 300–500 ms) e 1 tentativa extra (retry) em erro transitório de rede/timeout por disciplina.

## 7. Adendo — PDF do portal entregue com `chunked` incompleto (2026-12-10)

**Sintoma:** as 81 disciplinas falhavam com "Janela de impressão abriu vazia (about:blank)". O mesmo link aberto à mão mostrava o PDF normalmente.

**Causa comprovada no portal real:** o ícone chama `abrirConteudoProgramatico(param)`, que faz `window.open('DocumentoConteudoProgramatico.aspx?param=...')`. O IIS responde `200 application/pdf` com `Transfer-Encoding: chunked` em **um único bloco** e fecha a conexão **sem o bloco final `0\r\n\r\n`**. O PDF chega inteiro (`%PDF-` … `%%EOF`), mas todo cliente HTTP estrito considera a resposta incompleta:

| Caminho | Resultado |
|---|---|
| Leitor de PDF embutido | Mostra o PDF (é tolerante), mas o DOM da popup fica vazio e `response.body()` devolve o invólucro do leitor |
| Download do navegador | `canceled` (no Brave: "Verifique a conexão com a Internet") |
| `route.fetch()` / `context.request.get()` | `aborted` |
| `https.get` do Node | Evento `aborted` **depois** de receber todos os bytes |

O `param` **não** é de uso único: o mesmo link respondeu várias vezes seguidas.

**Correção (duas partes):**

1. `src/core/browser.js`: antes de abrir o perfil persistente, o bot liga a preferência que faz o Chromium **baixar** PDFs em vez de abri-los no leitor. Assim a popup vira um evento `download` na página principal:

```js
export function enablePdfDownloadPreference(userDataDir) {
  const prefsPath = path.join(userDataDir, 'Default', 'Preferences');
  let prefs = {};
  if (fs.existsSync(prefsPath)) {
    try {
      prefs = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
    } catch {
      return;
    }
  }
  prefs.plugins = { ...(prefs.plugins || {}), always_open_pdf_externally: true };
  fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
  fs.writeFileSync(prefsPath, JSON.stringify(prefs));
}
```

2. `src/modules/planos-ensino/pdf-capturer.js`: quando o navegador cancela esse download, o bot baixa de novo a mesma URL (`download.url()`) pelo Node, com os cookies da sessão, e **aproveita os bytes recebidos mesmo com o `aborted`**. Só aceita o arquivo se começar com `%PDF-` e tiver `%%EOF` no final, para nunca salvar PDF cortado:

```js
const buffer = await new Promise((resolve) => {
  const chunks = [];
  const finish = () => resolve(Buffer.concat(chunks));
  const req = client.get(parsed, { headers, timeout: 30000 }, (res) => {
    if (res.statusCode !== 200) {
      res.resume();
      resolve(null);
      return;
    }
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('end', finish);
    res.on('aborted', finish); // IIS fecha sem o bloco chunked final
    res.on('error', finish);
    res.on('close', finish);
  });
  req.on('timeout', () => req.destroy(new Error('Tempo esgotado ao baixar o PDF.')));
  req.on('error', finish);
});
return isCompletePdfBuffer(buffer) ? buffer : null; // %PDF- no início e %%EOF no final
```

**Testes:** `tests/pdf-capturer.test.js` tem um servidor que imita o IIS (`res.write(pdf, () => res.socket.destroy())`, com `Transfer-Encoding: chunked`) e casos de PDF aberto na tela via `window.open` direto. `tests/browser.test.js` cobre a gravação da preferência sem apagar as outras.

**Validação no portal real:** 81 processados, 81 baixados, 0 falhas.
