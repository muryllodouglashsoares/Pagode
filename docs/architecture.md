# Pagode — Arquitetura

> Status: rascunho para aprovação (Fase 0). Decisões e alternativas em `technical-decisions.md` (DT-xx). Segurança em `security.md`.

## 1. Visão geral

O Pagode tem três executáveis e um banco:

- **Desktop** (Electron + React): interface do usuário. Não fala com a internet nem com o banco; fala apenas com a API do Pagode, e somente através do processo principal.
- **API** (Node.js + Fastify): autenticação, dados dos monitores e registro dos pedidos de verificação. Nunca faz a requisição ao endpoint monitorado.
- **Worker** (Node.js): executa as verificações e grava os resultados ([`worker.md`](worker.md)). O scheduler é da Fase 4.
- **PostgreSQL**: única fonte de verdade, acessada pela API e pelo worker via Prisma, e a interface entre os dois.

```mermaid
flowchart LR
  subgraph Desktop["Desktop (máquina do usuário)"]
    R["Renderer<br/>React + TS"]
    P["Preload<br/>contextBridge"]
    M["Main Process<br/>Electron"]
    S[("safeStorage<br/>refresh token")]
    R <-->|"window.pagode.*"| P
    P <-->|"IPC validado"| M
    M --- S
  end

  subgraph Backend["Backend (servidor)"]
    A["Fastify API<br/>/v1/*"]
    W["Worker<br/>(processo próprio)"]
  end

  DB[("PostgreSQL")]
  T(["Endpoints monitorados<br/>(internet pública)"])

  M <-->|"HTTPS + JSON"| A
  A <-->|"Prisma"| DB
  W <-->|"Prisma / SQL"| DB
  W -->|"GET (com política anti-SSRF)"| T
```

## 2. Estrutura do repositório (monorepo pnpm)

```
pagode/
├─ apps/
│  ├─ desktop/            # Electron: main, preload, renderer
│  ├─ api/                # Fastify + Prisma
│  └─ worker/             # motor de verificação HTTP
├─ packages/
│  ├─ contracts/          # schemas zod e tipos compartilhados
│  └─ net-policy/         # política de destino anti-SSRF (API e worker)
├─ docker/                # compose, init do banco
├─ docs/
└─ docker-compose.yml
```

O pacote `contracts` é o ponto central: os schemas de entrada e saída da API são escritos uma vez e usados pela API (validação), pelo main process (tipagem e validação de resposta) e pelo renderer (tipos). Isso evita divergência entre as partes (DT-02).

## 3. Desktop

### 3.1 Main Process (confiável)

Responsabilidades:

- Ciclo de vida do app, criação da janela e barra de título própria.
- Servir o renderer por protocolo próprio `app://` (DT-04), nunca `file://`.
- Aplicar CSP, bloquear navegação externa e abertura de janelas (`security.md` §2).
- Registrar os handlers IPC e **validar** cada chamada (formato e origem).
- **Único** componente que fala com a API: cliente HTTP com URL base fixa, timeouts, retentativa limitada e renovação de token (single-flight).
- Guardar o refresh token cifrado (`safeStorage`) e o access token apenas em memória.
- Publicar o estado de conexão ao renderer.
- Abrir links externos no navegador do sistema, apenas `https:` e de uma lista explícita.

Não faz: renderização de UI, regra de negócio dos monitores (fica na API).

### 3.2 Preload (ponte mínima)

- Roda com `contextIsolation` e `sandbox` ativos.
- Expõe via `contextBridge` um objeto `window.pagode` com **métodos nomeados e tipados**. Nunca expõe `ipcRenderer`, `send`/`invoke` genéricos nem canais arbitrários.
- Cada método chama um canal fixo; não monta nomes de canal a partir de entrada.
- Sem lógica de negócio, sem acesso a Node.

### 3.3 Renderer (não confiável)

- React + TypeScript + Vite. Trata-se o renderer como superfície exposta a XSS: ele não tem tokens, não tem Node e não tem rede.
- Estado de servidor com TanStack Query chamando `window.pagode.*` (proposta, P-06). Estado de UI local com o próprio React.
- Roteamento por hash ou memória, sem navegação real do navegador.
- Todas as telas implementam os estados carregando / vazio / erro / sucesso.

### 3.4 Comunicação IPC

Padrão `ipcRenderer.invoke` ⇄ `ipcMain.handle` (requisição/resposta). Eventos main → renderer só para `connection:changed`.

| Método exposto (`window.pagode`) | Canal | Entrada | Saída |
|---|---|---|---|
| `auth.register(input)` | `auth:register` | nome, e-mail, senha | `Result<UserSession>` |
| `auth.login(input)` | `auth:login` | e-mail, senha | `Result<UserSession>` |
| `auth.logout()` | `auth:logout` | — | `Result<void>` |
| `auth.getSession()` | `auth:get-session` | — | `Result<UserSession \| null>` |
| `auth.forgotPassword(input)` | `auth:forgot-password` | e-mail | `Result<void>` |
| `auth.resetPassword(input)` | `auth:reset-password` | e-mail, código, nova senha | `Result<void>` |
| `monitors.*` | `monitors:*` | _(Fase 1)_ | _(Fase 1)_ |
| `app.getInfo()` | `app:get-info` | — | versão, plataforma |
| `app.openExternal(key)` | `app:open-external` | chave de uma lista fixa | `Result<void>` |
| `connection.onChange(cb)` | evento `connection:changed` | — | `online \| reconnecting \| offline` |

Regras:

1. Toda entrada passa por schema zod (de `contracts`) no main; falhou, retorna erro de validação sem executar nada.
2. O handler verifica `event.senderFrame.url` contra a origem `app://`. Origem diferente, rejeita.
3. A resposta é sempre `Result<T>`: `{ ok: true, data }` ou `{ ok: false, error: { code, message } }`. Erros internos não vazam pilha, tokens nem URLs internas.
4. Senhas atravessam o IPC uma vez, no pedido de login/cadastro/reset, e não são mantidas em nenhum estado.

## 4. Comunicação desktop ⇄ API

- HTTPS obrigatório fora do desenvolvimento. Em desenvolvimento, `http://localhost`.
- A URL base vem de configuração do build, não da interface.
- Cliente do main: timeout de 10 s; até 2 retentativas com espera crescente apenas para `GET` e falhas de rede/`503`; nunca para operações que alteram estado.
- `401` → uma tentativa de renovação do token (single-flight) → repete a requisição uma vez → se falhar, encerra a sessão local e leva ao login.
- Erros da API seguem RFC 9457 (`application/problem+json`) com `code` estável; o main traduz para `Result`.
- Versionamento por prefixo `/v1`. O app envia `X-Pagode-Client: <versão>`; a API pode recusar versões antigas com `426` (P-07).

### 4.1 Contratos de endpoint (nível de especificação)

| Método e caminho | Descrição | Autenticado | Fase |
|---|---|---|---|
| `POST /v1/auth/register` | Cria conta e sessão | não | 1 |
| `POST /v1/auth/login` | Cria sessão | não | 1 |
| `POST /v1/auth/refresh` | Rotaciona refresh token | refresh token | 1 |
| `POST /v1/auth/logout` | Revoga sessão | sim | 1 |
| `POST /v1/auth/password/forgot` | Envia código | não | 1 |
| `POST /v1/auth/password/reset` | Define nova senha | não (código) | 1 |
| `GET /v1/me` | Dados do usuário | sim | 1 |
| `GET/POST /v1/monitors` | Lista / cria | sim | 1 |
| `GET/PATCH/DELETE /v1/monitors/:id` | Lê / altera / exclui | sim | 1 |
| `POST /v1/monitors/:id/pause`, `/resume` | Pausa / retoma | sim | 1 |
| `GET /v1/monitors/:id/results` | Resultados paginados | sim | 1 |
| `GET /v1/monitors/:id/summary` | Disponibilidade e latência | sim | 1 |
| `POST /v1/monitors/:id/checks` | Pede uma verificação | sim | 3 |
| `GET /v1/monitors/:id/checks/:checkId` | Estado e resultado do pedido | sim | 3 |
| `GET /health`, `GET /ready` | Liveness / readiness | não | 1 |

## 5. Backend (Fastify)

### 5.1 Estrutura modular

```
apps/api/src/
├─ server.ts                 # sobe o processo
├─ app.ts                    # monta a instância Fastify e registra plugins/módulos
├─ config/                   # leitura e validação (zod) das variáveis de ambiente
├─ plugins/                  # prisma, auth-guard, rate-limit, security-headers, errors, request-id
├─ modules/
│  ├─ auth/                  # rotas, schemas, service, repository
│  ├─ users/
│  ├─ monitors/
│  ├─ results/
│  ├─ scheduler/             # lease, loop de agendamento
│  ├─ checker/               # execução da verificação, classificação
│  ├─ mail/                  # envio do código de recuperação (porta + adaptador SMTP)
│  └─ health/
└─ shared/
   ├─ ssrf/                  # política de destino, resolvedor seguro
   ├─ crypto/                # hash de senha, tokens, comparação em tempo constante
   └─ time/
```

Camadas por módulo: **rota** (HTTP, valida entrada/saída) → **service** (regra de negócio, autorização) → **repository** (Prisma). Rotas não acessam o Prisma diretamente.

### 5.2 Ciclo de uma requisição

1. `request-id` e log de entrada (sem corpo).
2. Rate limit.
3. Auth guard (verifica JWT; carrega `userId`).
4. Validação do schema (entrada) e serialização do schema (saída), com campos extras rejeitados.
5. Service verifica autorização (recurso do usuário) e executa a regra.
6. Handler de erro central converte para `problem+json`.

### 5.3 Worker (Fase 3) e scheduler (Fase 4)

Hoje o worker atende pedidos sob demanda; o fluxo e os módulos estão em [`worker.md`](worker.md). O diagrama e os pontos abaixo descrevem o **alvo da Fase 4**, ainda não implementado (o lease e o agendamento não existem).

```mermaid
sequenceDiagram
  autonumber
  participant L as Loop do scheduler
  participant DB as PostgreSQL
  participant C as Checker
  participant G as Guarda SSRF
  participant T as Endpoint alvo

  loop a cada 5 s
    L->>DB: reserva até N monitores vencidos (lease com SKIP LOCKED)
    DB-->>L: monitores reservados
    par para cada monitor (máx. 10 simultâneos)
      L->>C: executar(monitor)
      C->>G: validar URL e resolver DNS
      G-->>C: IP público validado (ou TARGET_NOT_ALLOWED)
      C->>T: GET (conexão ao IP validado, User-Agent fixo)
      T-->>C: status + cabeçalhos (corpo descartado)
      C->>G: revalidar a cada redirecionamento
      C-->>L: outcome, failureKind, latência
      L->>DB: grava resultado, atualiza status e próxima execução, libera lease (1 transação)
    end
  end
```

Pontos-chave:

- **Lease no próprio PostgreSQL** (`FOR UPDATE SKIP LOCKED` + `lease_until`): sem fila externa, seguro se houver mais de uma instância, e uma verificação interrompida volta a ser elegível quando o lease expira (RNF-04, RN-12). Ver DT-07.
- O checker já é um processo separado da API (`apps/worker`).
- `nextRunAt = início da execução + intervalo`, com pequeno jitter para evitar rajadas sincronizadas.
- Se o loop ficar mais de um intervalo atrasado, a execução perdida **não** é recuperada em série; registra-se um `UNKNOWN` e segue-se o ciclo normal.

## 6. Persistência (PostgreSQL + Prisma)

- Esquema e índices em `data-model.md`.
- Migrações versionadas com Prisma Migrate. Constraints que o Prisma não expressa (CHECK, índice parcial) entram como SQL na migração.
- O scheduler usa `$queryRaw` apenas para a reserva com `SKIP LOCKED`; todo o resto usa o cliente Prisma.
- Dois papéis no banco: `pagode_migrator` (DDL, usado só em migração) e `pagode_app` (DML, usado pela API). Sem superusuário em runtime.
- Transações curtas; gravação do resultado e atualização do monitor na mesma transação.

## 7. Autenticação e sessões (visão arquitetural)

```mermaid
sequenceDiagram
  autonumber
  participant R as Renderer
  participant M as Main
  participant A as API
  participant DB as PostgreSQL

  R->>M: auth.login(email, senha) [IPC]
  M->>A: POST /v1/auth/login
  A->>DB: busca usuário, confere hash argon2id
  A->>DB: cria sessão (hash do refresh token, família)
  A-->>M: accessToken (15 min), refreshToken (30 dias), usuário
  M->>M: refresh cifrado em safeStorage, access só em memória
  M-->>R: { ok, user } (sem tokens)

  Note over R,M: Uso normal
  R->>M: monitors.list()
  M->>A: GET /v1/monitors (Bearer accessToken)
  A-->>M: 401 (token expirado)
  M->>A: POST /v1/auth/refresh (refreshToken)
  A->>DB: valida, rotaciona (marca antigo, cria novo)
  A-->>M: novos tokens
  M->>A: repete GET /v1/monitors
  A-->>M: 200
  M-->>R: dados
```

Detalhes de algoritmos, expirações e detecção de reuso em `security.md` §5.

## 8. Recuperação de senha

```mermaid
sequenceDiagram
  autonumber
  participant U as Usuário
  participant R as Renderer
  participant M as Main
  participant A as API
  participant E as Servidor SMTP

  U->>R: informa o e-mail
  R->>M: auth.forgotPassword
  M->>A: POST /v1/auth/password/forgot
  A-->>M: 202 (sempre a mesma resposta)
  A--)E: envia código de 8 caracteres, se a conta existir
  U->>R: informa e-mail, código e nova senha
  R->>M: auth.resetPassword
  M->>A: POST /v1/auth/password/reset
  A->>A: valida código (hash, validade, tentativas)
  A->>A: grava nova senha, revoga todas as sessões
  A-->>M: 204
  M-->>R: sucesso, volta ao login
```

## 9. Fronteiras de confiança e fluxo de dados

```mermaid
flowchart TB
  subgraph Z1["Zona 1: renderer (não confiável)"]
    R["Renderer (UI)"]
  end
  subgraph Z2["Zona 2: processo do usuário (confiável)"]
    P["Preload"]
    M["Main"]
    S[("Cofre do SO")]
  end
  subgraph Z3["Zona 3: backend (confiável, privado)"]
    A["API"]
    W["Checker"]
    DB[("PostgreSQL")]
  end
  subgraph Z4["Zona 4: internet (hostil)"]
    T(["Endpoints monitorados"])
    ATK(["Atacante de rede"])
  end

  R -- "B1: IPC validado, só métodos nomeados" --> P --> M
  M --- S
  M -- "B2: TLS, tokens, entrada não confiável" --> A
  A --> DB
  W --> DB
  W -- "B3: saída controlada (SSRF), nada da resposta volta ao usuário" --> T
  ATK -. "ataca a API pública" .-> A
```

| Fronteira | O que cruza | Controle principal |
|---|---|---|
| B1 renderer → main | Intenções do usuário (dados de formulário) | Preload com métodos nomeados, schema zod, checagem de origem, CSP |
| B2 desktop → API | Credenciais, JWT, dados de monitor | TLS, validação total na API, autorização por usuário, rate limit |
| B3 checker → internet | URLs fornecidas por usuários | Guarda SSRF, sem leitura de corpo, rede de saída restrita |
| API → banco | Consultas | Prisma parametrizado, papel de menor privilégio, rede privada |

Fluxo de dados sensíveis:

| Dado | Origem | Onde vive | Nunca |
|---|---|---|---|
| Senha | Renderer (digitada) | Main (trânsito) → API → hash argon2id | Disco, log, renderer após envio |
| Access token | API | Memória do main | Renderer, disco |
| Refresh token | API | `safeStorage` (disco cifrado) e hash no banco | Renderer, log, banco em texto puro |
| Código de recuperação | E-mail | Hash no banco, curta validade | Log, resposta da API |
| URL do monitor | Usuário | Banco | Log completo (registrar apenas host) |

## 10. Ambiente local (Docker Compose)

| Serviço | Imagem (proposta) | Porta (somente 127.0.0.1) | Uso |
|---|---|---|---|
| `postgres` | `postgres:16-alpine` | 5432 | Banco; volume nomeado; `healthcheck` com `pg_isready` |
| `mailpit` | `axllent/mailpit` | 1025 (SMTP), 8025 (interface) | Captura os e-mails de recuperação sem enviar de verdade |

A API e o desktop rodam fora do Docker em desenvolvimento (recarga rápida). Variáveis em `.env` (fora do Git); `.env.example` documenta todas, sem valores secretos. O compose cria os papéis `pagode_migrator` e `pagode_app` na inicialização.

## 11. Observabilidade e erros

- Logs JSON (pino) com `requestId`, `userId` quando houver, e **mascaramento** de `authorization`, `password`, `code`, `refreshToken`.
- Eventos de autenticação registrados: login ok/falho, logout, pedido e uso de código de recuperação, reuso de refresh token.
- Para URLs de monitores, o log guarda só o host.
- `/health` não toca o banco; `/ready` faz `SELECT 1`.
