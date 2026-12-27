# Pagode — Monitores (Fase 2)

Cadastro e gerenciamento. **Nenhuma requisição de monitoramento é executada**: o motor HTTP é a Fase 3.
O roadmap v2.0 não está no repositório (P-01); o modelo segue `product-scope.md` §9 e `data-model.md` §3.4.

## 1. Campos

| Campo | Regra | Padrão |
|---|---|---|
| `name` | 1–80 caracteres, sem caracteres de controle | — |
| `url` | `http`/`https`, até 2048, sem credenciais, sem espaços; porta 80/443; destino público | — |
| `method` | `GET` | `GET` |
| `intervalSeconds` | 60, 300, 900, 1800 ou 3600 | 300 |
| `timeoutMs` | 1000–30000 | 10000 |
| `expectedStatusMin` / `Max` | 100–599, mín. ≤ máx. (status único: mín. = máx.) | 200 / 299 |
| `followRedirects` | booleano (usado na Fase 3) | `true` |
| `authorizationConfirmed` | entrada obrigatória ao criar e ao mudar a URL (RN-03) | — |

A URL é guardada normalizada (parser WHATWG, sem `#fragmento`). Saída: os campos acima, `id`, `isPaused`,
`status` (`PENDING` = aguardando a 1ª verificação, ou `PAUSED`), `authorizationConfirmedAt`, `createdAt`, `updatedAt`.
O dono não é exposto.

## 2. Endpoints (todos exigem sessão)

| Método e caminho | Resposta | Erros próprios |
|---|---|---|
| `GET /v1/monitors?state=all\|active\|paused` | `200 {items,total,limit}` (mais recentes primeiro) | `422` |
| `POST /v1/monitors` | `201 {monitor}` | `422`, `409 MONITOR_LIMIT_REACHED` |
| `GET /v1/monitors/:id` | `200 {monitor}` | `404` |
| `PATCH /v1/monitors/:id` (parcial) | `200 {monitor}` | `404`, `422` |
| `POST /v1/monitors/:id/pause` | `200 {monitor}` | `404`, `409 MONITOR_ALREADY_PAUSED` |
| `POST /v1/monitors/:id/resume` | `200 {monitor}` | `404`, `409 MONITOR_NOT_PAUSED` |
| `DELETE /v1/monitors/:id` | `204` | `404` |

`total` conta todos os monitores do usuário, mesmo com filtro. Busca e ordenação são feitas no app.

## 3. Autorização

- O dono vem só da sessão. `userId`, `status` e `isPaused` no corpo são recusados (`422`).
- Toda consulta filtra por `user_id`. Monitor de outro usuário responde `404`.
- Excluir a conta remove os monitores (cascata).

## 4. Quotas e limites

| Limite | Padrão | Variável |
|---|---|---|
| Monitores por usuário (ativos + pausados) | 20 (máx. 100) | `MAX_MONITORS_PER_USER` |
| Criações e edições por minuto, cada rota | 20 | `RATE_LIMIT_MONITOR_WRITE_PER_MINUTE` |
| Todas as rotas autenticadas, por minuto | 120 | `RATE_LIMIT_USER_PER_MINUTE` |

A cota é verificada em transação com bloqueio da linha do usuário (criações simultâneas não a burlam).

## 5. SSRF

No cadastro e ao mudar a URL: normalização de IPv4 (decimal, hexadecimal, octal); bloqueio de IPs não públicos
(privados, loopback, link-local, reservados, metadados), de nomes de um só rótulo e dos sufixos `.localhost`,
`.local`, `.internal`, `.home.arpa`; resolução DNS (3 s) reprovando o nome se **qualquer** endereço for bloqueado.
Nome que não resolve é aceito.

**Obrigatório na Fase 3, porque o cadastro não protege contra rebinding:**

1. Chamar `resolveDestination` a cada execução; `UNRESOLVED` é falha de DNS, nunca "permitido".
2. Conectar somente a um dos `addresses` devolvidos (`lookup` fixo no agente HTTP).
3. Não seguir redirecionamentos automaticamente: resolver `Location`, revalidar cada salto, máximo 5.
4. Não ler o corpo; limitar cabeçalhos e tempo total.
5. Restringir a saída de rede na infraestrutura (firewall).

## 6. Banco

Migração `20261226120000_add_monitors`: enum `monitor_method`, tabela `monitors`, índice `(user_id, created_at)`,
FK com `ON DELETE CASCADE` e `CHECK`s de nome, esquema da URL, intervalo, timeout e faixa de status.
As permissões de `pagode_app` vêm dos privilégios padrão de `01-roles.sh`. Nenhuma tabela existente mudou.

## 7. Interface

Figma: <https://www.figma.com/design/zmv2RJJYkflywNQSSGbsNg> (variáveis do tema claro, componentes e 6 telas).

| Rota | Tela |
|---|---|
| `#/monitors` | lista com busca, filtro, ordenação, menu de ações, estados vazio/carregando/erro |
| `#/monitors/new`, `#/monitors/:id/edit` | formulário (erros por campo vindos da validação) |
| `#/monitors/:id` | configuração e estado atual, sem histórico nem métricas |

O tema escuro e o layout para janela estreita existem no código, mas não foram desenhados no Figma.
