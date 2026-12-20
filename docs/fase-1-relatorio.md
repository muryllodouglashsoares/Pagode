# Pagode — Relatório técnico da Fase 1 (Fundação)

> Data: 19/12/2026 · Escopo: Etapas 1–8 do enunciado da Fase 1.

## 1. Resumo

A fundação está implementada e verificada: monorepo, app Electron endurecido, API Fastify, PostgreSQL com Prisma,
cadastro/login/logout com sessões rotativas, integração desktop↔API e testes. **173 testes automatizados passam**
(8 contracts, 61 API, 104 desktop, incluindo 10 de integração com API e PostgreSQL reais) e **34 verificações no
Electron real** (hardening + fluxo cadastro → app → logout → login) passam, além de format, lint, typecheck e build.

Há **pontos que não pude verificar neste ambiente** e **uma dependência que bloqueia um critério de aceite**
(telas do Figma). Estão na seção 5 e precisam de decisão sua antes de declarar a Fase 1 concluída.

## 2. Critérios de aceite

| Critério                                      | Situação          | Evidência |
| --------------------------------------------- | ----------------- | --------- |
| Aplicativo Electron inicia localmente         | ✅ verificado     | `pnpm smoke:desktop`: app real sob xvfb, 34/34 |
| Interface aprovada renderizando               | ⚠️ **não cumprível como escrito** | Figma sem telas/componentes (P-13) e inacessível nesta sessão. Telas feitas a partir de `product-scope.md` §12 e RF-SHL; tokens provisórios |
| API inicia e responde ao health check         | ✅                | `GET /health` → `{"status":"ok"}` (servidor real, `curl`) e testes |
| PostgreSQL conecta                            | ✅ (PostgreSQL 16 local) | `/ready`, testes de integração. **Docker Compose não foi executado** (sem Docker aqui) |
| Migrations reproduzíveis                      | ⚠️ parcial        | SQL versionado aplica do zero a cada execução de testes; **`prisma migrate deploy` não rodou** (ver 5) |
| Cadastro e autenticação funcionam             | ✅                | testes de API, integração e smoke |
| Logout funciona                               | ✅                | revoga a família no servidor e limpa o cofre local |
| Rotas protegidas rejeitam sessões inválidas   | ✅                | sem token, `alg=none`, HS512, chave errada, adulterado, expirado, sessão revogada, `sub/sid` cruzados |
| Usuários não acessam dados uns dos outros     | ✅                | testes de isolamento (token, query/corpo ignorados, sid cruzado, logout/reuso de A não afetam B) |
| IPC sem acesso irrestrito a Node/arquivos     | ✅                | preload com 7 métodos nomeados e canais fixos; origem do remetente + schema estrito; smoke confirma `require/process/ipcRenderer` ausentes |
| Lint, build e testes passam                   | ✅                | `pnpm check` |

## 3. O que foi feito, por etapa

1. **Monorepo** — pnpm workspaces; `tsconfig.base` estrito; ESLint 9 (flat) + Prettier; versões fixas (`save-exact`);
   env validado por zod com falha rápida (API: nomes das variáveis, nunca valores; desktop: URL da API só HTTPS, `http` só em localhost fora do pacote); `setup:env` gera segredos.
2. **Electron** — `contextIsolation`, `nodeIntegration:false` (inclusive workers/subframes), `sandbox:true`, `webSecurity`, sem `webview`, DevTools só em dev, instância única;
   protocolo `app://` com proteção contra *path traversal* e CSP por cabeçalho + `<meta>` (`connect-src 'none'`); navegação/redirecionamento externo e `window.open` bloqueados; permissões negadas.
   IPC: um único registrador valida origem (frame principal em `app://pagode`), args com schema estrito e devolve `Result<T>` sem vazar erros internos.
3. **Interface** — React + Vite + TS; login, cadastro, shell (barra de título própria, navegação, barra superior, indicador de conexão, menu do usuário), Início (boas-vindas), Monitores (vazio), Configurações, abertura e erro de inicialização; tema claro/escuro do sistema; textos centralizados em pt-BR; fontes empacotadas; contraste WCAG AA conferido por cálculo; foco visível, `aria-*`, foco no título ao navegar.
4. **Backend** — rotas → handlers → services → repositories; schemas (de `contracts`); plugins (erros `problem+json`, JWT, auth-guard); helmet; sem CORS; corpo ≤ 64 KB; só `application/json`; logs pino com mascaramento; `/health` (sem banco) e `/ready`.
5. **Banco** — Compose (PostgreSQL 16, só `127.0.0.1`, healthcheck) com papéis `pagode_migrator` (DDL) e `pagode_app` (DML, sem superusuário); Prisma 7; **apenas `users` e `sessions`**; CHECKs/índices de `data-model.md` na migração.
6. **Autenticação** — argon2id (19 MiB, t=2, p=1) com re-hash e hash fictício para e-mail inexistente; JWT HS256 15 min com algoritmo fixado; refresh opaco 256 bits, só o SHA-256 no banco, rotação atômica, detecção de reuso (revoga a família), 30 dias + teto de 90; limite de login (5 falhas/15 min por e-mail+IP, informa o tempo restante), cadastro 5/h por IP, 120 req/min por usuário.
7. **Integração** — cliente HTTP só no main (timeout 10 s; 2 retentativas só para GET; nunca em escrita); 401 → renovação em *single-flight* → repete uma vez → senão encerra; refresh no cofre do SO (`safeStorage`, 0600; sem cofre seguro **não grava** e avisa na tela), access só em memória; erros mapeados por `code` para mensagens locais; indicador Conectado/Reconectando/Sem conexão; revalidação da sessão ao voltar o foco.
8. **Testes** — ver seção 4.

## 4. Testes executados

| Suíte | Testes | Destaques |
| ----- | -----: | --------- |
| `contracts` | 8 | normalização de e-mail, política de senha, sem eco de valores |
| `api` (PostgreSQL real) | 61 | health, cadastro, login/throttle, refresh/reuso/expiração/teto, logout, JWT forjado, isolamento, persistência após reinício, constraints, menor privilégio, logs sem segredos, config |
| `desktop` unit | 94 | IPC (origem/validação/erros), superfície do preload, protocolo, config, cliente HTTP, sessão, cofre, monitor de conexão, `webPreferences`, telas React |
| `desktop` integração | 10 | API real como processo filho: restaurar após reabrir, rotação, logout, reuso, vários computadores, isolamento, API fora do ar e retorno |
| Electron real (`smoke`) | 34 | hardening dentro do app e fluxo ponta a ponta com capturas de tela |

## 5. Limitações, desvios e pendências (leia antes de aprovar)

**Bloqueiam ou condicionam o aceite**

1. **Figma** (P-13): o arquivo não tem componentes nem telas e não foi acessível nesta sessão. A UI segue a direção documentada; os tokens (`tokens.css`) são **provisórios** e devem ser reconciliados com as variáveis do Figma. Se houver telas aprovadas em outro arquivo, envie para eu conferir pixel a pixel.
2. **Roadmap v2.0** (P-01) continua sem ser anexado; escopo derivado só do enunciado e dos docs da Fase 0.
3. **`prisma migrate deploy` não foi executado**: o host dos binários do Prisma (`binaries.prisma.sh`) é bloqueado aqui. A migração foi escrita à mão seguindo as convenções do Prisma e aplicada via SQL (e pelos testes). Na sua máquina rode `pnpm db:migrate` e confirme que não há drift:
   `pnpm --filter @pagode/api exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`.
4. **Docker Compose não foi executado** (sem Docker aqui). O mesmo `01-roles.sh` foi rodado num PostgreSQL 16 local; o YAML foi validado sintaticamente.

**Escopo (decisão minha; discordando, é rápido de ajustar)**

5. `architecture.md` marca CRUD/resultados de monitores como "Fase 1"; o enunciado os exclui. **Prevaleceu o enunciado**: nenhuma tabela/rota de monitores.
6. **Recuperação de senha, verificação de e-mail e Mailpit não foram feitos**: não constam da Etapa 6 e dependem de P-04/P-05. Tabela `password_reset_requests` não criada. As telas "esqueci a senha" também não existem.
7. `app.openExternal` fora: não há URLs aprovadas (P-15).

**Desvios técnicos**

8. Acréscimos aos contratos: `GET /ready`, `GET /v1/me`, `POST /v1/auth/refresh` (exigido por DT-05), canal `connection:get-state`, `AppInfo.secureStorageAvailable`, e `fieldErrors`/`retryAfterSeconds` em `IpcError` (necessários a RF-AUT-01/04).
9. Dependências além do DT-14: `fastify-plugin`, `pg` + `@prisma/adapter-pg` (Prisma 7 exige adaptador), `tsx`/`tsup` (build da API), `jsdom` + `@testing-library/react`, `@fontsource-variable/*`. Usei `electron-vite` (DT-15, ainda "aguardando aprovação"). **Não** adicionei: TanStack Query, nodemailer, undici, playwright, electron-builder.
10. CSP de **desenvolvimento** permite `unsafe-inline` em scripts (Fast Refresh do Vite); a de produção não. Verificada em produção; o modo `dev` não foi exercitado visualmente.
11. Contador de falhas de login fica **em memória** (por instância da API).
12. Logout sem rede limpa o estado local mesmo sem confirmar a revogação remota (a sessão remota expira no prazo normal).
13. ESLint 9 está marcado como *deprecated*; o ESLint 10 ainda não é suportado pelo `eslint-plugin-react-hooks` 5.

**Verificação com ressalvas do ambiente**

14. O smoke rodou **como root com `--no-sandbox`** no Chromium; `sandbox:true` foi validado por teste da configuração, não por evidência do SO. Valide em Windows/macOS. Em Linux headless não há cofre seguro, então o app exibiu (corretamente) o aviso de sessão não persistida; `safeStorage` real não foi exercitado.
15. Não verificado: Windows/macOS, empacotamento/assinatura (`electron-builder`, *fuses*, P-07), ícone do app, CI (RNF-12; sugiro rodar `pnpm check` com PostgreSQL de serviço).

## 6. Como reproduzir

Veja o `README.md`. Em resumo: `pnpm install && pnpm setup:env && docker compose up -d && pnpm db:migrate`, depois `pnpm check`.
Para o app real: `pnpm build && PAGODE_SMOKE_E2E=1 pnpm smoke:desktop` (API de pé).
