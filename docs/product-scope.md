# Pagode — Escopo do produto

> Status: **rascunho para aprovação (Fase 0)**.
> Fonte: especificação da Fase 0. O roadmap Pagode v2.0 **não estava disponível** durante a redação (ver P-01 em `technical-decisions.md`). Itens marcados com 🔶 são premissas a validar contra o roadmap.

## 1. O que é o Pagode

Aplicação desktop que verifica, em intervalos regulares, se endpoints HTTP/HTTPS estão respondendo e mostra o histórico dessas verificações. As verificações rodam no backend, então continuam acontecendo com o app fechado.

O nome vem do pagode como roda de samba: um ritmo constante entre pessoas. Em monitoramento, o ritmo são as verificações. Uma batida que falha é visível. Essa ideia guia o produto e a identidade visual (a "batida": uma faixa de marcas, uma por verificação).

## 2. Problema

Quem mantém uma API costuma descobrir que ela caiu por um usuário ou cliente reclamando. Ferramentas de observabilidade completas exigem instrumentação, agentes e configuração. Serviços de ping simples ficam espalhados em e-mails e páginas web que ninguém abre.

O Pagode resolve o caso mais básico e frequente: **"minha API está respondendo agora, e como esteve nas últimas horas e dias?"**, com cadastro em menos de um minuto e sem instalar nada no servidor monitorado.

## 3. Público-alvo 🔶

| Perfil | Necessidade |
|---|---|
| Principal: desenvolvedores back-end e full-stack, autônomos ou em times pequenos | Saber se APIs próprias (produção e homologação) estão de pé, sem montar infraestrutura |
| Secundário: QA e DevOps de empresas pequenas | Acompanhar a disponibilidade de serviços internos expostos publicamente e de dependências de terceiros que a empresa tem autorização para consultar |

Idioma inicial: português do Brasil.

## 4. Proposta de valor

> Cadastre o endereço da sua API e veja, num app de desktop, se ela está respondendo, quão rápido e como esteve ao longo do tempo.

Diferenciais do MVP:

- Leve de configurar: URL, intervalo e pronto.
- Coleta contínua no servidor, independente de o app estar aberto.
- Classificação clara de falhas (DNS, conexão, tempo esgotado, TLS, status inesperado), sem exigir leitura de logs.
- Segurança por padrão: sem leitura de corpo de resposta e com proteção contra SSRF desde a primeira versão.

## 5. Escopo do MVP (Fase 1)

Dentro do MVP:

1. Cadastro, login, logout e recuperação de senha.
2. Sessões com renovação e expiração.
3. Shell desktop com navegação, tela de boas-vindas e estado vazio.
4. Monitores de **GET em endpoints HTTP/HTTPS autorizados**: criar, listar, ver, editar, pausar/retomar e excluir.
5. Execução periódica das verificações no backend.
6. Histórico de resultados (30 dias), status atual, latência e disponibilidade (24 h e 7 dias).
7. Tratamento de erros de conexão entre desktop e API.

Esta fase (Fase 0) entrega apenas especificação e design. O CRUD de monitores aparece como requisito, mas **não** é projetado nem implementado agora.

## 6. Fora do MVP

Não fazem parte da primeira versão. Não devem ser tratadas como entregues nem usadas para ampliar o escopo da Fase 1. A distribuição entre fases posteriores deve vir do roadmap v2.0.

- Alertas e notificações (e-mail, desktop, webhook).
- Métodos além de GET, cabeçalhos e corpo personalizados, autenticação do endpoint monitorado.
- Validação do conteúdo da resposta (JSON, texto, schema).
- Monitoramento de endpoints em rede privada ou `localhost` (exigiria agente local; ver P-02).
- Múltiplas regiões de verificação.
- Equipes, compartilhamento, papéis e páginas de status públicas.
- Outros tipos de monitor (TCP, ping, heartbeat/cron).
- Exportação de relatórios, SLA, integrações de terceiros.
- Clientes web ou mobile.

## 7. Limitações da primeira versão

- Um único ponto de verificação: se o servidor do Pagode perde conectividade, os resultados desse período ficam `UNKNOWN`.
- Endpoints que só respondem dentro de redes privadas **não podem** ser monitorados.
- Sem alertas: o status só é visto ao abrir o app.
- Portas permitidas: 80 e 443 (ver P-03).
- Sem retentativa automática: uma verificação que falha é registrada como falha.
- O app exige conexão com a API para qualquer função (sem modo offline).

## 8. Regras de negócio

| ID | Regra |
|---|---|
| RN-01 | Cada monitor pertence a exatamente um usuário. Somente ele lê, altera ou exclui o monitor e seus resultados. |
| RN-02 | Só são aceitas URLs `http://` ou `https://`, com no máximo 2048 caracteres, sem credenciais embutidas (`usuario:senha@`). |
| RN-03 | Para criar um monitor, o usuário confirma que tem autorização para monitorar o endpoint. A data da confirmação é registrada. Alterar a URL exige nova confirmação. |
| RN-04 | Uma verificação é uma requisição `GET`, sem corpo e sem cabeçalhos personalizados. O `User-Agent` é fixo e identificável (`Pagode-Monitor/<versão>`). |
| RN-05 | A verificação é bem-sucedida quando o status HTTP final está na faixa esperada (padrão 200–299). Redirecionamentos são seguidos (máx. 5) e **cada salto é revalidado** pela política de destino (ver `security.md`). |
| RN-06 | A latência é o tempo, em ms, entre iniciar a requisição e receber os cabeçalhos da resposta. |
| RN-07 | O corpo da resposta nunca é lido nem armazenado. |
| RN-08 | Um monitor pausado não é agendado. Ao retomar, a próxima verificação é imediata. |
| RN-09 | Excluir um monitor remove todos os seus resultados. |
| RN-10 | Resultados são retidos por 30 dias e depois apagados. |
| RN-11 | Resultados `UNKNOWN` (falha do próprio Pagode) não entram no cálculo de disponibilidade. |
| RN-12 | Nunca há duas verificações simultâneas do mesmo monitor. |
| RN-13 | O limite é de 20 monitores por usuário (ativos ou pausados). |
| RN-14 | As mensagens de erro mostradas ao usuário nunca expõem endereços internos, detalhes de rede do servidor ou dados de outros usuários. |

## 9. Contrato de um monitor

### 9.1 Campos

| Campo | Tipo | Obrigatório | Padrão | Validação |
|---|---|---|---|---|
| `id` | UUID | gerado | — | imutável |
| `name` | texto | sim | — | 1–80 caracteres, sem espaços nas pontas |
| `url` | texto | sim | — | RN-02; porta 80/443; host público |
| `method` | enum | não | `GET` | somente `GET` no MVP |
| `intervalSeconds` | inteiro | não | `300` | um de: 60, 300, 900, 1800, 3600 |
| `timeoutMs` | inteiro | não | `10000` | 1000–30000 |
| `expectedStatusMin` / `expectedStatusMax` | inteiros | não | `200` / `299` | 100–599, min ≤ max |
| `followRedirects` | booleano | não | `true` | máx. 5 saltos |
| `authorizationConfirmed` | booleano (entrada) | sim | — | deve ser `true`; vira `authorizationConfirmedAt` |
| `isPaused` | booleano | não | `false` | — |

Campos somente leitura retornados pela API: `status`, `lastCheckedAt`, `lastLatencyMs`, `nextRunAt`, `createdAt`, `updatedAt`.

### 9.2 Exemplo de payload de criação

```json
{
  "name": "API de pedidos (produção)",
  "url": "https://api.exemplo.com.br/health",
  "intervalSeconds": 300,
  "timeoutMs": 10000,
  "expectedStatusMin": 200,
  "expectedStatusMax": 299,
  "followRedirects": true,
  "authorizationConfirmed": true
}
```

## 10. Classificação de resultados e falhas

### 10.1 Resultado de uma verificação (`outcome`)

| Valor | Significado |
|---|---|
| `UP` | Resposta recebida, status esperado, latência ≤ 3000 ms 🔶 |
| `DEGRADED` | Resposta recebida, status esperado, latência > 3000 ms |
| `DOWN` | Sem resposta válida: falha de rede/TLS, tempo esgotado ou status fora do esperado |
| `UNKNOWN` | O Pagode não conseguiu executar a verificação (falha interna ou atraso do agendador) |

### 10.2 Tipo de falha (`failureKind`), quando `DOWN` ou `UNKNOWN`

| Valor | Quando ocorre | Mensagem ao usuário (resumo) |
|---|---|---|
| `DNS_FAILURE` | O nome não resolve | "Não foi possível encontrar o endereço." |
| `CONNECTION_REFUSED` | Servidor recusou a conexão | "O servidor recusou a conexão." |
| `CONNECTION_RESET` | Conexão encerrada antes da resposta | "A conexão foi interrompida." |
| `TIMEOUT` | Passou de `timeoutMs` | "O servidor não respondeu a tempo." |
| `TLS_ERROR` | Certificado inválido, expirado ou nome incorreto | "O certificado do servidor não é válido." |
| `UNEXPECTED_STATUS` | Status fora da faixa esperada | "O servidor respondeu com o status 503." |
| `TOO_MANY_REDIRECTS` | Mais de 5 redirecionamentos | "Redirecionamentos demais." |
| `TARGET_NOT_ALLOWED` | O destino resolve para endereço bloqueado pela política (SSRF) | "Este endereço não pode ser monitorado." |
| `INTERNAL_ERROR` | Falha do Pagode (`UNKNOWN`) | "Não foi possível executar esta verificação." |

### 10.3 Status do monitor (derivado do último resultado)

`PENDING` (nunca verificado), `UP`, `DEGRADED`, `DOWN`, `UNKNOWN`, `PAUSED`.

No MVP o status acompanha o último resultado. Exigir N falhas consecutivas antes de marcar `DOWN` fica para quando houver alertas (P-14).

### 10.4 Disponibilidade

`disponibilidade = (UP + DEGRADED) / (UP + DEGRADED + DOWN)` na janela de 24 h ou 7 dias, ignorando `UNKNOWN`.

## 11. Limites iniciais

| Limite | Valor |
|---|---|
| Monitores por usuário | 20 |
| Intervalo mínimo | 60 s |
| Timeout máximo | 30 s |
| Redirecionamentos | 5 |
| URL | 2048 caracteres |
| Retenção de resultados | 30 dias |
| Portas de destino | 80, 443 |
| Tamanho do corpo da requisição de API | 64 KB |
| Verificações simultâneas no worker | 10 |
| Rate limit de login | 5 falhas / 15 min por e-mail + IP |
| Rate limit de cadastro | 5 / hora por IP |
| Rate limit de recuperação de senha | 3 / hora por e-mail, 10 / hora por IP |
| Rate limit da API autenticada | 120 req / min por usuário |

Todos os valores são ajustáveis por configuração no backend. Os números acima são ponto de partida e precisam de aprovação (P-08).

## 12. Design

Arquivo Figma: https://www.figma.com/design/Na7G0G9SSVW3h7lvy26fph
Estado: **parcial**. Contém as fundações (variáveis de cor claro/escuro, medidas, estilos de texto e de efeito). Componentes e telas estão pendentes (ver P-13 em `technical-decisions.md`).

Direção visual definida (já aplicada nas variáveis): jabuticaba (roxo profundo) como cor da marca e da barra lateral, neutros levemente violeta, verde/âmbar/vermelho/azul reservados para status (sempre acompanhados de ícone e texto), títulos em Bricolage Grotesque e texto em Instrument Sans, motivo gráfico "batida" (faixa de barras verticais, uma por verificação).
