# Pagode — Decisões técnicas e pendências

> Status: rascunho para aprovação (Fase 0).
> A pilha obrigatória (Electron, React + TypeScript, Vite, Node.js + Fastify + TypeScript, PostgreSQL, Prisma, Docker Compose, Figma) foi mantida sem alterações. Bibliotecas auxiliares dentro dessa pilha estão propostas em DT-14 e precisam de aprovação (P-06).

## 1. Registro de decisões

| ID | Decisão | Estado |
|---|---|---|
| DT-01 | Monorepo com pnpm workspaces (`apps/desktop`, `apps/api`, `packages/contracts`) | Proposta |
| DT-02 | Contratos compartilhados em `packages/contracts` com schemas zod | Proposta |
| DT-03 | O renderer não tem rede: o main process é o único cliente da API | Proposta |
| DT-04 | Renderer servido por protocolo `app://`, CSP estrita | Proposta |
| DT-05 | Access token JWT curto + refresh token opaco rotativo | Proposta |
| DT-06 | Hash de senha com argon2id | Proposta |
| DT-07 | Scheduler com lease no PostgreSQL, sem fila externa | Proposta |
| DT-08 | Verificações executadas só no servidor | Proposta |
| DT-09 | Corpo da resposta monitorada nunca é lido | Proposta |
| DT-10 | Guarda SSRF com resolução e conexão ao IP validado | Proposta |
| DT-11 | Recuperação de senha por código digitado no app | Proposta |
| DT-12 | Erros `problem+json` na API e `Result<T>` no IPC | Proposta |
| DT-13 | Isolamento por `user_id` no repository; RLS avaliado depois | Proposta |
| DT-14 | Bibliotecas auxiliares | Aguardando aprovação |
| DT-15 | Ferramentas de build e empacotamento do Electron | Implementada |
| DT-16 | Datas em UTC (`timestamptz`) e e-mail normalizado sem `citext` | Proposta |
| DT-17 | Fase 2 não cria colunas de agendamento nem de resultado; status é derivado | Implementada |
| DT-18 | IPv6 por lista de permissão (`2000::/3`); endereços mapeados e NAT64 são recusados, mesmo quando o IPv4 embutido é público | Implementada |
| DT-19 | Nome que não resolve no cadastro é aceito; a execução valida de novo | Implementada |
| DT-20 | Lista de monitores sem paginação: a cota é limitada a 100 por usuário | Implementada |
| DT-21 | Produção em Render (API) e Neon (banco); migrações no Pre-Deploy; health check contínuo em `/health`, com o banco conferido na subida (`deploy.md`) | Implementada |

## 2. Detalhe das decisões

### DT-01 — Monorepo pnpm

- **Contexto:** desktop e API compartilham contratos; versões precisam andar juntas.
- **Decisão:** workspaces pnpm.
- **Alternativas:** repositórios separados (contratos duplicados, versões divergem); npm/yarn workspaces (sem ganho aqui).
- **Consequências:** um único CI e lockfile. Exige disciplina de fronteira entre pacotes.

### DT-02 — Pacote de contratos com zod

- **Contexto:** validar entrada na API, no IPC e tipar o renderer sem escrever três vezes.
- **Decisão:** schemas zod em `packages/contracts`; tipos derivados por inferência.
- **Alternativas:** JSON Schema + geração de tipos (mais ferramentas); tipos manuais (divergem).
- **Consequências:** zod entra no bundle do main e da API. O renderer importa só tipos.

### DT-03 — Renderer sem rede

- **Contexto:** um XSS no renderer é o cenário de maior impacto em apps Electron.
- **Decisão:** `connect-src 'none'` e todas as chamadas à API pelo main via métodos IPC nomeados. Tokens ficam no main.
- **Alternativas:** renderer chama a API com `fetch` e guarda token em memória (mais simples; XSS passa a roubar o token e falar com a API).
- **Consequências:** mais código de ponte (um método por operação). Em troca, o renderer fica sem credenciais e sem saída de rede. Não usar um "proxy genérico" (`api.request(path, body)`), pois reintroduziria o risco.

### DT-04 — Protocolo `app://` e CSP

- **Decisão:** servir o build do React por `protocol.handle('app', ...)`, com cabeçalho CSP e proteção contra path traversal.
- **Alternativas:** `file://` (origem opaca, CSP e políticas de mesma origem mais fracas).
- **Consequências:** pequeno código no main; em desenvolvimento o Vite serve por `http://localhost` com CSP relaxada só nesse modo.

### DT-05 — Tokens

- **Decisão:** access JWT de 15 min (`HS256`, segredo de 256 bits) + refresh opaco de 256 bits, 30 dias, rotativo, com detecção de reuso e teto absoluto de 90 dias.
- **Alternativas:** sessões opacas consultadas no banco a cada requisição (revogação instantânea, mais leituras por requisição); JWT longo sem refresh (revogação ruim); `EdDSA`/`RS256` (útil quando houver mais de um serviço verificando tokens; desnecessário com uma API).
- **Consequências:** access revogado só expira em até 15 min; mitigado pela vida curta. Trocar para chave assimétrica depois é compatível, pois o formato do token não muda para o cliente.

### DT-06 — argon2id

- **Decisão:** argon2id com parâmetros calibrados (mínimo OWASP: 19 MiB, t=2, p=1).
- **Alternativas:** bcrypt (limitado a 72 bytes, sem custo de memória); scrypt (aceitável, menos adotado).
- **Consequências:** dependência nativa (`argon2`) que precisa compilar/baixar binário no CI e na imagem da API.

### DT-07 — Scheduler no PostgreSQL

- **Contexto:** executar verificações periódicas com segurança contra reinício e múltiplas instâncias.
- **Decisão:** coluna `next_run_at` + lease (`lease_until`, `lease_owner`) reservados com `FOR UPDATE SKIP LOCKED`.
- **Alternativas:** `setInterval` por monitor em memória (perde estado, sobrepõe em escala); Redis + BullMQ (nova infraestrutura); pg-boss (biblioteca a mais para um caso simples).
- **Consequências:** sem componente novo. Latência de agendamento de até 5 s (período do loop). Se o volume crescer, migrar para fila dedicada sem mudar o contrato.

### DT-08 — Verificações só no servidor

- **Decisão:** o checker roda no backend.
- **Alternativas:** o desktop executa as verificações (permitiria monitorar `localhost` e redes privadas, mas só funcionaria com o app aberto e transferiria o risco de SSRF para a máquina do usuário).
- **Consequências:** funciona com o app fechado; não alcança redes privadas (**P-02**). A propriedade de "monitoramento contínuo" é central ao produto.

### DT-09 — Corpo da resposta não lido

- **Decisão:** a verificação mede até os cabeçalhos e encerra a conexão.
- **Consequências:** reduz memória, tempo, risco de vazamento por SSRF e dados armazenados. Impede validar conteúdo da resposta (fora do MVP).

### DT-10 — Guarda SSRF

- **Decisão:** lista de permissão (unicast global), resolução de DNS própria, conexão ao IP validado, redirecionamentos manuais revalidados. Detalhes em `security.md` §8.
- **Alternativas:** apenas validar a URL textualmente (vulnerável a rebinding e notações alternativas); bloquear só `127.0.0.1` e `10/8` (incompleto).

### DT-11 — Recuperação por código

- **Decisão:** o e-mail contém um código de 8 caracteres digitado no app.
- **Alternativas:** link com *deep link* (`pagode://`) exige registrar protocolo, tratar entrada externa e ainda depende de o SO abrir o app certo; link para uma página web exige um site que o produto não tem.
- **Consequências:** nenhuma entrada externa no app; experiência com um passo manual a mais.

### DT-12 — Formatos de erro

- **Decisão:** API em `application/problem+json` (RFC 9457) com campo `code` estável; IPC em `Result<T>`.
- **Consequências:** o main mapeia `code` → mensagem de interface; o renderer não interpreta HTTP.

### DT-13 — Isolamento de dados

- **Decisão:** `userId` em toda consulta, testado por integração. RLS fica como melhoria a avaliar na Fase 1.
- **Consequências:** o RLS exigiria definir o usuário atual por transação e complica o Prisma; o ganho é defesa em profundidade.

### DT-14 — Bibliotecas auxiliares propostas

| Área | Biblioteca | Motivo |
|---|---|---|
| Validação | `zod` | DT-02 |
| Fastify | `fastify-type-provider-zod`, `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/jwt` | Validação tipada, cabeçalhos, limites, JWT |
| Senha | `argon2` | DT-06 |
| HTTP do checker | `node:http`/`node:https` (substitui `undici`, ver DT-17) | `lookup`, cancelamento e limite de cabeçalhos já vêm no Node |
| E-mail | `nodemailer` | SMTP |
| Logs | `pino` (nativo do Fastify) | Redação de campos |
| Renderer | `@tanstack/react-query`, `react-router` | Estado de servidor e rotas |
| Fontes | `@fontsource` (empacotadas) | Sem requisição externa; CSP `font-src 'self'` |
| Testes | `vitest`, `@testing-library/react`, `playwright` (Electron) | Unitário, componente, ponta a ponta |

Nenhuma é uma substituição de tecnologia da pilha obrigatória.

### DT-15 — Build e empacotamento do Electron

- **Decisão (implementada):** `electron-vite` compila; `electron-builder` empacota o instalador Windows x64 (NSIS), com *fuses* (`security.md` §2.7), distribuído pelo workflow Release Desktop.
- **Consequências:** o pacote leva só `out/` e `package.json` (dependências já embutidas pelo Vite; uma dependência nativa ou externa no *main* exigiria rever `files`). O `appId` não deve mudar. Sem assinatura (P-07) e sem atualização automática nesta etapa.
- **Alternativa:** configurar Vite manualmente para os três alvos (mais configuração para manter).

### DT-16 — Tempo e e-mail

- Todo horário em `timestamptz`/UTC e ISO 8601 na API.
- E-mail normalizado na aplicação, com `CHECK` no banco.

### DT-17 — Motor HTTP e acionamento sob demanda (Fase 3)

- **Decisão:** `node:http`/`node:https` com `lookup` fixo; pedidos pela tabela `check_requests`, consumida por consulta periódica.
- **Alternativas:** `undici` (dependência a mais sem necessidade); endpoint HTTP interno no worker (porta, segredo e pedidos perdidos em reinícios); `LISTEN/NOTIFY` (não funciona no pooler do Neon); Redis (sem demanda).
- **Consequências:** até 2 s de espera para iniciar; o banco não fica ocioso.

## 3. Pendências que precisam de aprovação

| ID | Pendência | Recomendação |
|---|---|---|
| P-01 | **Roadmap Pagode v2.0 não foi anexado.** Escopo, fases e critérios de aceite desta especificação vêm apenas do enunciado da Fase 0. | Enviar o roadmap para conferir escopo, divisão de fases e critérios. |
| P-02 | Verificações só no servidor impedem monitorar `localhost` e redes privadas. | Aceitar no MVP; avaliar agente local depois. |
| P-03 | Portas de destino limitadas a 80 e 443. Muitas APIs usam 8080 ou 8443. | Manter 80/443 no MVP; avaliar lista maior depois. |
| P-04 | Verificação de e-mail no cadastro. | Sim, recomendado (reduz abuso do checker). Exige SMTP e uma tela adicional. |
| P-05 | Recuperação de senha por código (DT-11). | Aprovar. |
| P-06 | Bibliotecas de DT-14, checagem de senha vazada (lista local ou serviço externo). | Aprovar DT-14; decidir sobre senha vazada. |
| P-07 | Sistemas operacionais e distribuição: Windows e macOS no MVP? Linux? Assinatura de código, atualização automática, política de versão mínima do app. | Windows + macOS; Linux depois. |
| P-08 | Limites iniciais (20 monitores, 60 s, 30 dias, 3000 ms para `DEGRADED`, rate limits). | Aprovar como padrão ajustável. |
| P-09 | Idioma: somente pt-BR no MVP. | Aprovar. |
| P-10 | Onde a API será hospedada. Define a rede de saída restrita (S-09), TLS, segredos e backups. | Definir antes da Fase 1. |
| P-11 | Exclusão de conta e exportação de dados (LGPD); retenção de dados de sessão. | Incluir exclusão de conta no MVP ou logo após. |
| P-12 | A skill `humanizer` não está disponível nesta sessão. O texto das telas foi revisado manualmente (frases curtas, voz ativa, sem jargão de marketing). | Informar se há guia de tom de voz próprio. |
| P-13 | **Figma bloqueado pelo plano.** A conta `zaron's team` é Starter com assento de visualização: limite de 20 chamadas de ferramenta por mês (esgotado), 3 páginas por arquivo e 1 modo por coleção de variáveis. Foram criados no arquivo apenas as variáveis (primitivos, `Tema Claro`, `Tema Escuro`, `Medidas`), 11 estilos de texto, 4 estilos de efeito e as 3 páginas. **Componentes e telas não foram criados.** O tema escuro está em uma coleção separada porque o plano não permite 2 modos; com Professional, migrar para uma coleção `Cor` com modos Claro/Escuro. | Liberar um assento com edição (Full/Dev) ou aguardar a renovação da cota e retomar o design (componentes e telas). |
| P-14 | Confirmar N falhas consecutivas antes de marcar `DOWN` (necessário quando houver alertas). | Decidir com o roadmap. |
| P-15 | Nome, domínio e página de informações do Pagode (para o `User-Agent`), e contato de segurança. | Definir antes de publicar. |

## 4. Dúvidas em aberto

1. O app tem tela de configurações no MVP? Apenas "Sair" e tema, ou também perfil e troca de senha? (Projetado: item de navegação "Configurações" sem conteúdo.)
2. O usuário pode ter mais de uma sessão ativa (vários computadores)? (Assumido: sim, sem tela de gerenciamento.)
3. O fuso horário exibido é o do sistema? (Assumido: sim.)
