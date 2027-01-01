# Pagode — Worker de verificação (Fase 3)

Processo independente (`apps/worker`) que executa verificações **sob demanda**. Não depende do Electron nem
do processo da API. Não há scheduler, intervalo automático nem retry (Fase 4).

## 1. Fluxo

```mermaid
sequenceDiagram
  participant C as Cliente autenticado
  participant A as API
  participant DB as PostgreSQL
  participant W as Worker
  participant T as Endpoint

  C->>A: POST /v1/monitors/:id/checks
  A->>DB: grava o pedido (só monitor próprio e ativo)
  A-->>C: 202 PENDING
  W->>DB: reserva pedidos (SKIP LOCKED) e lê o monitor
  W->>T: GET com a política SSRF
  W->>DB: resultado + pedido COMPLETED (uma transação)
  C->>A: GET /v1/monitors/:id/checks/:checkId
  A-->>C: status e resultado
```

A fronteira entre API e worker é a tabela `check_requests`. O worker não abre porta, não há segredo
compartilhado nem fila externa, e o pedido não se perde se o worker estiver reiniciando.

## 2. Módulos

| Arquivo (`apps/worker/src`) | Responsabilidade |
|---|---|
| `main.ts` | inicialização, sinais, erros não tratados |
| `config.ts` | variáveis de ambiente validadas |
| `runner.ts` | busca pedidos, limita concorrência, isola falhas |
| `check/execute-check.ts` | prazo total, latência, redirecionamentos |
| `check/http-request.ts` | um GET com DNS fixado |
| `check/classify.ts` | `outcome` e `failureKind` |
| `persistence/check-queue.ts` | acesso ao banco |

A validação de destinos está em `packages/net-policy`, a mesma usada pela API no cadastro. O cliente Prisma é o
da API (`@pagode/api/db`).

## 3. Como rodar

Com o PostgreSQL de pé e as migrações aplicadas (`pnpm db:migrate`):

```bash
pnpm dev:api       # terminal 1
pnpm dev:worker    # terminal 2
# produção: pnpm build && pnpm start:worker
```

| Variável | Padrão | Observação |
|---|---|---|
| `DATABASE_URL` | obrigatória | papel `pagode_app`; em produção, remoto exige `sslmode` |
| `DATABASE_POOL_MAX` | 5 | |
| `WORKER_CONCURRENCY` | 10 | 1 a 50 verificações simultâneas |
| `WORKER_POLL_INTERVAL_MS` | 2000 | 200 a 60000 |
| `LOG_LEVEL`, `NODE_ENV` | `info`, `development` | |

## 4. Como solicitar uma verificação

Ainda não há botão no app. Pela API:

```bash
API=http://127.0.0.1:3333
H='X-Pagode-Client: desktop/0.1.0'
TOKEN=...   # accessToken devolvido por POST /v1/auth/login
curl -X POST -H "$H" -H "Authorization: Bearer $TOKEN" $API/v1/monitors/ID_DO_MONITOR/checks
curl -H "$H" -H "Authorization: Bearer $TOKEN" $API/v1/monitors/ID_DO_MONITOR/checks/ID_DO_PEDIDO
```

| Resposta do `POST` | Significado |
|---|---|
| `202` | pedido registrado |
| `404` | monitor inexistente ou de outro usuário |
| `409 MONITOR_PAUSED` | monitor pausado |
| `409 CHECK_IN_PROGRESS` | já há um pedido pendente ou em execução |
| `422` | o corpo tem algum campo (nenhum parâmetro é aceito) |
| `429` | mais de `RATE_LIMIT_MONITOR_CHECK_PER_MINUTE` (10) por minuto |

Estados do pedido: `PENDING` → `RUNNING` → `COMPLETED`; `CANCELLED` (pausado antes de executar);
`FAILED` (sem resultado: vencido, abandonado, erro ao gravar ou encerramento do worker).
Pedido `PENDING` vence em 5 min; `RUNNING` sem desfecho, em 2 min.

Só o **último** pedido de cada monitor é guardado: um novo substitui o anterior, cujo ID passa a responder `404`.
Os resultados em `check_results` permanecem.

## 5. Classificação

| Situação | `outcome` | `failureKind` |
|---|---|---|
| Status dentro da faixa, até 3 s | `UP` | — |
| Status dentro da faixa, acima de 3 s | `DEGRADED` | — |
| Status fora da faixa (inclui 3xx com redirecionamento desligado) | `DOWN` | `UNEXPECTED_STATUS` |
| Prazo total esgotado | `DOWN` | `TIMEOUT` |
| Nome não resolve | `DOWN` | `DNS_FAILURE` |
| Conexão recusada ou host inalcançável | `DOWN` | `CONNECTION_REFUSED` |
| Conexão interrompida, resposta inválida ou cabeçalhos > 16 KB | `DOWN` | `CONNECTION_RESET` |
| Certificado ou handshake | `DOWN` | `TLS_ERROR` |
| Mais de 5 redirecionamentos | `DOWN` | `TOO_MANY_REDIRECTS` |
| Destino ou redirecionamento bloqueado | `DOWN` | `TARGET_NOT_ALLOWED` |
| Falha do próprio worker ou erro não reconhecido | `UNKNOWN` | `INTERNAL_ERROR` |

## 6. Persistência

- `latencyMs` usa relógio monotônico, do início (DNS incluído) até os cabeçalhos da última resposta. É nulo
  quando a falha não veio de uma resposta.
- `httpStatus` fica nulo sem resposta ou se o servidor enviar um código fora de 100–599.
- `remoteIp` é o último IP público em que houve conexão. Não é devolvido pela API, assim como `errorDetail`.
- O resultado pertence ao dono do monitor (`monitor_id` → `monitors.user_id`).
- Resultado e conclusão do pedido são gravados na mesma transação.
- Excluir o monitor apaga pedidos e resultados.

## 7. Testes

```bash
pnpm --filter @pagode/worker test   # exige o PostgreSQL e o openssl no PATH
pnpm check                          # tudo
```

Usam apenas servidores locais. O DNS é simulado e o endereço de conexão é trocado **depois** da validação
(`dial`, injetável só por código); a política SSRF não é alterada.

## 8. Limitações conhecidas

- Firewall de saída e bloqueio de metadados na infraestrutura (S-09, S-10) **não** foram configurados.
- O worker consulta o banco a cada 2 s, o que impede o Neon de suspender.
- `monitors.status` não é atualizado; o app continua mostrando "aguardando primeira verificação".
- Sem retenção de `check_results` (Fase 5).
- A resolução de DNS usa `dns.lookup` (pool de 4 threads do Node); DNS muito lento com alta concorrência pode
  gerar falso `DNS_FAILURE` ou `TIMEOUT`.
- Um destino só IPv6 visto de um worker sem IPv6 resulta em `UNKNOWN`.
- Instalações sem worker aceitam pedidos, que vencem sem executar.
