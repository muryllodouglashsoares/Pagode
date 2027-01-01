# Pagode — Modelo de dados

> Status: rascunho para aprovação (Fase 0). Banco: PostgreSQL 16. ORM: Prisma.
> Este documento descreve o modelo; o `schema.prisma` e as migrações serão escritos na Fase 1.

## 1. Diagrama entidade-relacionamento

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : "possui"
  USERS ||--o{ PASSWORD_RESET_REQUESTS : "solicita"
  USERS ||--o{ MONITORS : "é dono de"
  MONITORS ||--o{ CHECK_RESULTS : "gera"
  MONITORS ||--o| CHECK_REQUESTS : "tem pedido"

  USERS {
    uuid id PK
    text email UK
    text password_hash
    varchar display_name
    timestamptz email_verified_at
    timestamptz disabled_at
    timestamptz created_at
    timestamptz updated_at
  }
  SESSIONS {
    uuid id PK
    uuid user_id FK
    uuid family_id
    bytea refresh_token_hash UK
    timestamptz created_at
    timestamptz last_used_at
    timestamptz rotated_at
    timestamptz expires_at
    timestamptz absolute_expires_at
    timestamptz revoked_at
    text revoked_reason
    text app_version
    text os
  }
  PASSWORD_RESET_REQUESTS {
    uuid id PK
    uuid user_id FK
    bytea code_hash
    smallint attempts
    timestamptz expires_at
    timestamptz consumed_at
    timestamptz created_at
  }
  MONITORS {
    uuid id PK
    uuid user_id FK
    varchar name
    varchar url
    monitor_method method
    int interval_seconds
    int timeout_ms
    smallint expected_status_min
    smallint expected_status_max
    boolean follow_redirects
    boolean is_paused
    timestamptz authorization_confirmed_at
    monitor_status status
    timestamptz last_checked_at
    int last_latency_ms
    timestamptz next_run_at
    timestamptz lease_until
    text lease_owner
    timestamptz created_at
    timestamptz updated_at
  }
  CHECK_RESULTS {
    bigint id PK
    uuid monitor_id FK
    timestamptz started_at
    int latency_ms
    check_outcome outcome
    failure_kind failure_kind
    smallint http_status
    smallint redirect_count
    inet remote_ip
    varchar error_detail
  }
```

## 2. Enumerações

| Enum | Valores |
|---|---|
| `monitor_method` | `GET` |
| `monitor_status` | `PENDING`, `UP`, `DEGRADED`, `DOWN`, `UNKNOWN`, `PAUSED` |
| `check_outcome` | `UP`, `DEGRADED`, `DOWN`, `UNKNOWN` |
| `failure_kind` | `DNS_FAILURE`, `CONNECTION_REFUSED`, `CONNECTION_RESET`, `TIMEOUT`, `TLS_ERROR`, `UNEXPECTED_STATUS`, `TOO_MANY_REDIRECTS`, `TARGET_NOT_ALLOWED`, `INTERNAL_ERROR` |
| `check_request_status` | `PENDING`, `RUNNING`, `COMPLETED`, `CANCELLED`, `FAILED` |
| `revoked_reason` (texto controlado) | `logout`, `password_reset`, `refresh_reuse`, `expired`, `admin` |

Semântica em `product-scope.md` §10.

## 3. Tabelas

### 3.1 `users`

| Coluna | Tipo | Regras |
|---|---|---|
| `id` | `uuid` | PK, padrão `gen_random_uuid()` |
| `email` | `text` | único; guardado já normalizado (minúsculas, sem espaços); `CHECK (email = lower(btrim(email)))` |
| `password_hash` | `text` | argon2id no formato PHC, com parâmetros embutidos |
| `display_name` | `varchar(80)` | não vazio |
| `email_verified_at` | `timestamptz` | nulo até a verificação (P-04) |
| `disabled_at` | `timestamptz` | nulo = ativa |
| `created_at`, `updated_at` | `timestamptz` | padrão `now()` |

O e-mail é normalizado na aplicação em vez de usar a extensão `citext`, para não depender de recurso de pré-visualização do Prisma.

### 3.2 `sessions`

Uma linha por token de renovação emitido. Cada rotação cria uma nova linha na mesma `family_id`.

| Coluna | Tipo | Regras |
|---|---|---|
| `id` | `uuid` | PK |
| `user_id` | `uuid` | FK → `users`, `ON DELETE CASCADE` |
| `family_id` | `uuid` | agrupa a cadeia de rotações de um login |
| `refresh_token_hash` | `bytea` | SHA-256 do token (256 bits aleatórios). Único. O token em si nunca é guardado |
| `rotated_at` | `timestamptz` | preenchido quando trocado por um novo; usar de novo um token com `rotated_at` indica reuso |
| `expires_at` | `timestamptz` | emissão + 30 dias |
| `absolute_expires_at` | `timestamptz` | primeiro login da família + 90 dias; herdado nas rotações |
| `revoked_at`, `revoked_reason` | | revogação explícita |
| `last_used_at`, `app_version`, `os` | | diagnóstico, sem IP (menos dado pessoal; revisar em P-11) |

Índices: `UNIQUE(refresh_token_hash)`, `(user_id)`, `(family_id)`, `(expires_at)` para limpeza.

Limpeza: linhas expiradas há mais de 7 dias são removidas por job diário.

### 3.3 `password_reset_requests`

| Coluna | Tipo | Regras |
|---|---|---|
| `id` | `uuid` | PK |
| `user_id` | `uuid` | FK → `users`, `ON DELETE CASCADE` |
| `code_hash` | `bytea` | HMAC-SHA-256 do código com chave do servidor |
| `attempts` | `smallint` | começa em 0; ao chegar a 5 o pedido é invalidado |
| `expires_at` | `timestamptz` | criação + 15 min |
| `consumed_at` | `timestamptz` | uso bem-sucedido |

Um novo pedido invalida os anteriores do mesmo usuário (somente o mais recente é válido). Índice `(user_id, created_at DESC)`.

### 3.4 `monitors`

> **Implementado na Fase 2** (migração `20261226120000_add_monitors`): todas as colunas abaixo, **exceto**
> `status`, `last_checked_at`, `last_latency_ms`, `next_run_at`, `lease_until` e `lease_owner`, e o índice
> parcial do scheduler, que entram com o scheduler (Fase 4). Até lá o status é derivado de
> `is_paused` (`PENDING` ou `PAUSED`). Detalhes em [`monitors.md`](monitors.md).

| Coluna | Tipo | Regras |
|---|---|---|
| `id` | `uuid` | PK |
| `user_id` | `uuid` | FK → `users`, `ON DELETE CASCADE`; todo acesso filtra por ele |
| `name` | `varchar(80)` | `CHECK (char_length(btrim(name)) >= 1)` |
| `url` | `varchar(2048)` | URL normalizada; `CHECK (url ~* '^https?://')` (a validação completa fica na aplicação) |
| `method` | `monitor_method` | padrão `GET` |
| `interval_seconds` | `int` | `CHECK (interval_seconds IN (60,300,900,1800,3600))` |
| `timeout_ms` | `int` | `CHECK (timeout_ms BETWEEN 1000 AND 30000)` |
| `expected_status_min/max` | `smallint` | `CHECK (min BETWEEN 100 AND 599 AND max BETWEEN min AND 599)` |
| `follow_redirects` | `boolean` | padrão `true` |
| `is_paused` | `boolean` | padrão `false` |
| `authorization_confirmed_at` | `timestamptz` | `NOT NULL` |
| `status` | `monitor_status` | cópia do último resultado (ou `PENDING` / `PAUSED`) |
| `last_checked_at`, `last_latency_ms` | | denormalizados para a listagem |
| `next_run_at` | `timestamptz` | próxima execução; consultada pelo scheduler |
| `lease_until`, `lease_owner` | | reserva de execução (RN-12) |
| `created_at`, `updated_at` | `timestamptz` | |

Índices:

- `(user_id, created_at)` para a listagem.
- Parcial `(next_run_at) WHERE is_paused = false` para o scheduler.

O limite de 20 monitores por usuário (RN-13) é verificado no service dentro de transação com bloqueio do usuário (`SELECT ... FOR UPDATE` na linha de `users`), para não ser burlado por requisições simultâneas.

### 3.5 `check_results`

> **Implementada na Fase 3** (migração `20261231120000_add_check_results`), com `CHECK` de latência, status,
> redirecionamentos e coerência entre `outcome` e `failure_kind`. A retenção abaixo ainda não existe (Fase 5).

| Coluna | Tipo | Regras |
|---|---|---|
| `id` | `bigint` | PK, identidade |
| `monitor_id` | `uuid` | FK → `monitors`, `ON DELETE CASCADE` |
| `started_at` | `timestamptz` | início da verificação |
| `latency_ms` | `int` | nulo quando não houve resposta |
| `outcome` | `check_outcome` | |
| `failure_kind` | `failure_kind` | nulo quando `UP` ou `DEGRADED` |
| `http_status` | `smallint` | nulo quando não houve resposta |
| `redirect_count` | `smallint` | 0–5 |
| `remote_ip` | `inet` | IP público validado e usado na conexão (nulo se não conectou) |
| `error_detail` | `varchar(200)` | texto curto e sanitizado; nunca conteúdo da resposta nem IP interno |

Índice: `(monitor_id, started_at DESC)`.

Volume de referência: 20 monitores a 60 s por 30 dias ≈ 864 mil linhas por usuário no pior caso. Com o intervalo padrão (300 s) ≈ 173 mil. Aceitável no MVP. Se crescer, particionar por mês e descartar partições (P-08).

Retenção: job diário apaga `started_at < now() - interval '30 days'` em lotes.

### 3.6 `check_requests`

Fronteira entre API e worker. Uma linha por monitor, reaproveitada a cada pedido.

| Coluna | Tipo | Regras |
|---|---|---|
| `monitor_id` | `uuid` | PK e FK → `monitors`, `ON DELETE CASCADE`; impede execuções simultâneas (RN-12) |
| `id` | `uuid` | único; identifica o pedido atual |
| `status` | `check_request_status` | |
| `requested_at`, `started_at`, `finished_at` | `timestamptz` | |
| `result_id` | `bigint` | FK → `check_results`, `ON DELETE SET NULL` |

Índice `(status, requested_at)`. Reserva com `FOR UPDATE SKIP LOCKED`.

## 4. Consultas críticas

As consultas 4.1 e 4.2 são o alvo da Fase 4. Na Fase 3, o resultado é gravado junto com a conclusão do pedido.

### 4.1 Reserva de monitores pelo scheduler

```sql
-- pseudocódigo da consulta, executada via $queryRaw
UPDATE monitors m
SET lease_until = now() + interval '60 seconds',
    lease_owner = :instance
WHERE m.id IN (
  SELECT id FROM monitors
  WHERE is_paused = false
    AND next_run_at <= now()
    AND (lease_until IS NULL OR lease_until < now())
  ORDER BY next_run_at
  LIMIT :n
  FOR UPDATE SKIP LOCKED
)
RETURNING m.*;
```

### 4.2 Gravação do resultado (uma transação)

1. `INSERT` em `check_results`.
2. `UPDATE monitors SET status, last_checked_at, last_latency_ms, next_run_at = :inicio + interval + jitter, lease_until = NULL, lease_owner = NULL WHERE id = :id AND lease_owner = :instance`.

A condição `lease_owner = :instance` impede que uma execução que perdeu o lease sobrescreva o estado.

### 4.3 Disponibilidade e latência

```sql
SELECT
  count(*) FILTER (WHERE outcome IN ('UP','DEGRADED'))::float
  / NULLIF(count(*) FILTER (WHERE outcome IN ('UP','DEGRADED','DOWN')), 0) AS uptime,
  avg(latency_ms) FILTER (WHERE outcome IN ('UP','DEGRADED')) AS avg_latency_ms
FROM check_results
WHERE monitor_id = :id AND started_at >= now() - :janela;
```

## 5. Autorização no nível de dados

1. Toda consulta da **API** a `monitors`, `check_requests` e `check_results` inclui `user_id` (diretamente ou por junção). O repository não oferece método "buscar por id" sem usuário. O worker é interno e atende pedidos cuja posse a API já conferiu.
2. Recurso de outro usuário responde `404`, nunca `403`, para não confirmar sua existência.
3. A API conecta com `pagode_app` (DML apenas). Migrações usam `pagode_migrator`.
4. Row-Level Security no PostgreSQL como camada extra fica como melhoria avaliada na Fase 1 (DT-13). Não é exigida no MVP porque o isolamento por `user_id` no repository é testado.

## 6. Migrações e dados iniciais

- Prisma Migrate, uma migração por alteração, revisada antes de aplicar.
- Constraints `CHECK` e índice parcial entram como SQL dentro da migração.
- Sem dados iniciais de produção. Dados de exemplo apenas em ambiente de desenvolvimento.
- Toda coluna de data usa `timestamptz` e UTC.
