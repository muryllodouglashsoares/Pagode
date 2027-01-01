# Pagode

Monitor de disponibilidade de APIs: app desktop (Electron + React) + API (Fastify) + worker + PostgreSQL.
**Estado: Fase 3** — autenticação, gerenciamento de monitores ([`docs/monitors.md`](docs/monitors.md)) e motor de
verificação HTTP **sob demanda** ([`docs/worker.md`](docs/worker.md)). A execução automática é a Fase 4. Fundação: [`docs/fase-1-relatorio.md`](docs/fase-1-relatorio.md).

## Requisitos

Node 22.12+, pnpm 10, Docker (para o PostgreSQL).

## Primeiros passos

```bash
pnpm install
pnpm setup:env          # gera .env com segredos aleatórios (não sobrescreve um existente)
docker compose up -d    # PostgreSQL 16 + papéis pagode_migrator / pagode_app
pnpm db:migrate         # prisma migrate deploy (papel de migração)

pnpm dev:api            # terminal 1 — http://127.0.0.1:3333/health
pnpm dev:desktop        # terminal 2 — abre o app Electron
pnpm dev:worker         # terminal 3 — executa as verificações pedidas à API
```

## Scripts

| Comando                                 | O que faz                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm check`                            | format:check + lint + typecheck + build + testes (o que o CI deve rodar)                          |
| `pnpm test`                             | testes unitários e de integração (exige o PostgreSQL de pé)                                       |
| `pnpm build`                            | API, worker (`apps/*/dist`) e desktop (`apps/desktop/out`)                                        |
| `pnpm start:api` / `pnpm start:desktop` | executa os builds                                                                                 |
| `pnpm start:worker`                     | executa o build do worker                                                                         |
| `pnpm smoke:desktop`                    | abre o Electron **real** e confere o hardening (`PAGODE_SMOKE_E2E=1` + API de pé: fluxo completo) |
| `pnpm package:desktop`                  | gera o instalador Windows (exige `MAIN_VITE_API_URL` HTTPS)                                       |
| `pnpm db:migrate:dev`                   | cria nova migração em desenvolvimento                                                             |

## Produção

Neon + Render, atualizações e build do desktop: [`docs/deploy.md`](docs/deploy.md).

## Instalador Windows

No GitHub: **Actions → Release Desktop → Run workflow** (ou publique uma tag `vX.Y.Z` para criar
uma Release). Antes, cadastre a variável `PAGODE_API_URL`. Passo a passo em
[`docs/deploy.md`](docs/deploy.md).

## Estrutura

```
apps/api        Fastify + Prisma (routes → handlers → services → repositories; schemas; plugins; config)
apps/worker     motor de verificação HTTP (processo independente)
apps/desktop    Electron: main (confiável) / preload (ponte mínima) / renderer (React, sem Node e sem rede)
packages/contracts   schemas zod, canais IPC, códigos de erro e textos pt-BR compartilhados
packages/net-policy  política de destino anti-SSRF (API e worker)
docker/         init do PostgreSQL (papéis de menor privilégio)
docs/           especificação da Fase 0 e relatório da Fase 1
```

## Regras que valem para todo o código

- O renderer **nunca** recebe tokens, Node ou rede: só `window.pagode.*` (métodos nomeados, canais fixos).
- Toda entrada IPC e HTTP passa por schema estrito (`z.strictObject`); autorização só no backend.
- Renderer importa de `@pagode/contracts` apenas **tipos** (ou `@pagode/contracts/errors`).
- Sem `style` inline no renderer (CSP `style-src 'self'`).
