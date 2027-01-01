# Pagode — Segurança

> Status: rascunho para aprovação (Fase 0). Este documento define os requisitos de segurança que a Fase 1 deve implementar e testar. A situação de cada item implementado está nas notas das seções e nos relatórios de fase.

## 1. Modelo de ameaças (resumo)

### 1.1 Ativos

Contas e credenciais dos usuários, tokens de sessão, lista de endpoints que cada usuário monitora, integridade do histórico, disponibilidade da API, e a **rede interna do servidor** (que o checker pode ser induzido a alcançar).

### 1.2 Atacantes considerados

| Atacante | Objetivo típico |
|---|---|
| Usuário autenticado malicioso | Usar o checker para alcançar a rede interna (SSRF), ler dados de outros usuários, abusar do serviço como fonte de tráfego |
| Atacante anônimo na internet | Força bruta de senhas, enumeração de contas, negação de serviço, injeção |
| Conteúdo malicioso dentro do renderer (XSS via dado exibido) | Escalar para execução de código ou roubo de token |
| Endpoint monitorado hostil | Responder de forma a explorar o cliente HTTP (redirecionamentos, respostas gigantes, lentidão) |
| Atacante local no computador do usuário | Ler tokens do disco |

### 1.3 Ameaças principais e controle

| Ameaça | Controle | Seção |
|---|---|---|
| Execução de código via renderer | `contextIsolation`, sandbox, sem Node, preload mínimo, CSP | 2, 3, 4 |
| Roubo de token por XSS | Renderer nunca vê tokens | 5 |
| Força bruta e enumeração | argon2id, rate limit, respostas uniformes | 5, 10 |
| Acesso a recurso de outro usuário (IDOR) | Filtro por `user_id`, 404 | 7 |
| SSRF no checker | Guarda de destino, pinagem de IP, revalidação em redirecionamento | 8 |
| Vazamento de dados internos via erro | Mensagens sanitizadas, corpo da resposta nunca retornado | 8 |
| Abuso como fonte de tráfego | Intervalo mínimo, limite de monitores, User-Agent identificável | 8 |
| Credenciais em log ou repositório | Mascaramento, `.env` fora do Git | 6 |
| Dependência comprometida | Lockfile, auditoria, fuses | 11 |

## 2. Hardening do Electron

Configuração obrigatória de toda `BrowserWindow`:

| Opção | Valor | Motivo |
|---|---|---|
| `contextIsolation` | `true` | Isola o preload do código da página |
| `nodeIntegration` | `false` | Renderer sem `require` |
| `nodeIntegrationInWorker`, `nodeIntegrationInSubFrames` | `false` | Idem |
| `sandbox` | `true` | O preload também roda em sandbox; só usa APIs permitidas (`contextBridge`, `ipcRenderer`) |
| `webSecurity` | `true` (padrão) | Nunca desligar |
| `allowRunningInsecureContent` | `false` | |
| `experimentalFeatures`, `enableBlinkFeatures` | não usar | |
| `webviewTag` | `false` | Sem `<webview>` |
| `spellcheck` | `false` | Evita enviar texto digitado a serviços externos |

Regras de processo:

1. **Navegação bloqueada**: `will-navigate` e `will-redirect` cancelam qualquer navegação para fora de `app://pagode/`.
2. **Janelas bloqueadas**: `setWindowOpenHandler` retorna `{ action: 'deny' }`. Links externos passam por `app.openExternal(key)` (lista fixa, apenas `https:`).
3. **Permissões negadas**: `session.setPermissionRequestHandler` e `setPermissionCheckHandler` negam tudo (câmera, microfone, geolocalização, notificações do navegador etc.). Reavaliar quando houver notificações (fora do MVP).
4. **Protocolo próprio**: o renderer é servido por `app://pagode/` via `protocol.handle`, registrado como `standard` e `secure`. O handler resolve caminhos dentro do diretório do build e rejeita `..` (path traversal).
5. **DevTools** desabilitado em produção.
6. **Instância única**: `requestSingleInstanceLock`.
7. **Fuses do Electron** (empacotamento): `RunAsNode` desligado, `EnableNodeOptionsEnvironmentVariable` desligado, `EnableNodeCliInspectArguments` desligado, `OnlyLoadAppFromAsar` ligado, `EnableEmbeddedAsarIntegrityValidation` ligado.
8. **Sem conteúdo remoto**: o app não carrega scripts, estilos, fontes ou imagens de terceiros. Fontes ficam empacotadas.

## 3. IPC e preload

- `contextBridge.exposeInMainWorld('pagode', {...})` com funções nomeadas e tipadas (lista em `architecture.md` §3.4).
- É proibido expor `ipcRenderer`, `ipcRenderer.send/invoke` genéricos, `require`, `process`, ou funções que aceitem nome de canal.
- Canais definidos como constantes em `contracts`; o preload usa só essas constantes.
- No main, cada `ipcMain.handle`:
  1. valida `event.senderFrame.url` (origem `app://pagode`) e que o frame é o principal;
  2. valida o argumento com schema zod estrito (`.strict()`), com limites de tamanho;
  3. executa e devolve `Result<T>`;
  4. captura exceções e devolve erro genérico com `code`.
- Os dados que voltam ao renderer são copiados (clonagem estruturada) e filtrados pelo schema de saída: tokens e campos internos nunca entram.
- Eventos main → renderer: somente `connection:changed`, com valor de enum.

## 4. Content Security Policy

Aplicada por cabeçalho (resposta do protocolo `app://`) e repetida em `<meta>` como cinto de segurança.

**Produção:**

```
default-src 'none';
script-src 'self';
style-src 'self';
img-src 'self' data:;
font-src 'self';
connect-src 'none';
base-uri 'none';
form-action 'none';
frame-ancestors 'none';
object-src 'none';
```

Pontos:

- `connect-src 'none'`: o renderer **não faz requisições de rede**. Tudo passa pelo main via IPC (DT-03). Um XSS não consegue exfiltrar dados por `fetch`.
- Sem `unsafe-inline` e sem `unsafe-eval` em scripts.
- Estilos: CSS em arquivos (sem CSS-in-JS em tempo de execução). Se uma biblioteca de componentes ou gráficos exigir `style` inline em atributos, a exceção permitida é **`style-src-attr 'unsafe-inline'`**, registrada como decisão explícita. Nunca `style-src 'unsafe-inline'`.
- **Desenvolvimento** (apenas): `script-src 'self'`, `connect-src ws://localhost:5173`, `style-src 'self' 'unsafe-inline'` para o HMR do Vite. A política de produção é testada no CI por teste de fumaça do build.

## 5. Autenticação, senhas e sessões

### 5.1 Senhas

- Hash **argon2id** (DT-06). Parâmetros iniciais: memória 19 MiB, 2 iterações, paralelismo 1 (mínimo recomendado pela OWASP); calibrar no servidor real para ~100–250 ms por hash. Parâmetros ficam no hash (formato PHC) para permitir reajuste com re-hash no login.
- Política: 10–128 caracteres, sem regras de composição obrigatórias, qualquer caractere Unicode permitido. Rejeitar senha igual ao e-mail. Checagem contra senhas vazadas conhecidas fica como pendência (P-06 — depende de serviço externo ou lista local).
- Comparação sempre em tempo constante. Quando o e-mail não existe, executar um hash fictício para igualar o tempo de resposta.
- A senha nunca é logada, retornada ou guardada fora do hash.

### 5.2 Tokens

| Token | Formato | Vida | Onde fica |
|---|---|---|---|
| Access | JWT assinado, `sub` = userId, `sid` = sessão, `iat`, `exp` | 15 min | Memória do main |
| Refresh | 256 bits aleatórios (CSPRNG), codificados em base64url | 30 dias, absoluto 90 dias | Main: `safeStorage`. Banco: SHA-256 do token |

- JWT com algoritmo fixado no servidor (`HS256` com segredo de 256 bits do ambiente, no MVP — DT-05); a verificação rejeita `alg` diferente e `none`.
- Rotação: cada uso do refresh emite um novo par e marca o anterior como rotacionado.
- **Detecção de reuso**: apresentar um refresh já rotacionado revoga toda a família (`refresh_reuse`) e registra evento de segurança. O app volta ao login.
- Revogação imediata do access token não é garantida antes dos 15 min; por isso a vida é curta. Logout, troca de senha e reuso revogam a sessão no banco, e o refresh deixa de funcionar na hora.
- Troca de senha por recuperação revoga **todas** as sessões do usuário.

### 5.3 Armazenamento no desktop

- Refresh token cifrado com `safeStorage` (Keychain no macOS, DPAPI no Windows, libsecret/kwallet no Linux) e gravado no diretório de dados do app.
- Se `safeStorage.isEncryptionAvailable()` for falso, ou no Linux o backend for `basic_text`, **não persistir**: o usuário precisará entrar de novo a cada abertura e o app mostra um aviso.
- O access token nunca é gravado em disco.
- Logout apaga o arquivo e zera a memória.

### 5.4 Sessão e expiração

- Reabrir o app tenta restaurar a sessão com o refresh guardado. Falhou, vai ao login.
- Expirada a sessão, o app mostra "Sua sessão expirou. Entre de novo." e preserva nada além do e-mail digitado.
- Não há "lembrar de mim" separado: o comportamento padrão já é manter a sessão por até 30 dias (com teto de 90).

### 5.5 Recuperação de senha

- Resposta idêntica exista ou não a conta (mesma mensagem, mesmo formato e tempo próximo).
- Código de 8 caracteres de alfabeto sem ambiguidade (base32 Crockford), ≈ 40 bits, gerado por CSPRNG.
- Guardado como HMAC-SHA-256 com chave do servidor. Validade de 15 min, uso único, 5 tentativas, apenas o pedido mais recente é válido.
- Rate limit: 3 pedidos/hora por e-mail e 10/hora por IP; tentativas de código limitadas por pedido e por IP.
- Após sucesso: sessões revogadas, e-mail de aviso "sua senha foi alterada" (depende de SMTP).
- O código nunca é logado. Em desenvolvimento chega ao Mailpit.

### 5.6 Cadastro

- Mensagens de erro de cadastro não confirmam se o e-mail já existe quando houver verificação de e-mail (P-04). Sem verificação, informar o conflito é inevitável por usabilidade; nesse caso o rate limit de cadastro (5/hora por IP) é a mitigação.

## 6. Proteção de credenciais e segredos

- Segredos (`JWT_SECRET`, `RESET_CODE_HMAC_KEY`, `DATABASE_URL`, credenciais SMTP) só em variáveis de ambiente, validadas na subida (falha rápida se ausentes ou fracas). Nunca no Git. `.env.example` sem valores reais.
- Segredos de produção em gerenciador de segredos da hospedagem, não em arquivos da imagem.
- Mascaramento de logs: `authorization`, `cookie`, `password`, `newPassword`, `code`, `refreshToken`, `accessToken`.
- Nada sensível em URLs (query string).
- O app desktop **não contém nenhum segredo**: a URL da API é pública e não há chave embutida.
- Banco: papéis de menor privilégio; conexão com TLS em produção; backups cifrados (responsabilidade da hospedagem).
- O Pagode não armazena credenciais de terceiros no MVP (sem cabeçalhos de autenticação nos monitores). Quando isso for adicionado, exigirá cifragem em repouso com chave gerenciada e redação em toda saída.

## 7. Autorização

1. Toda rota, exceto `/health`, `/ready`, `/v1/auth/*`, exige JWT válido e sessão não revogada.
2. O `userId` vem **sempre** do token, nunca do corpo ou da URL.
3. Acesso a monitor e resultados só por `where: { id, userId }`. Não existe consulta por `id` sem `userId` no repository.
4. Recurso de outro usuário: `404`.
5. Testes de integração obrigatórios: usuário A tenta ler, alterar, pausar, excluir e listar resultados de um monitor do usuário B, em todas as rotas.
6. Campos que o cliente não deve definir (`status`, `userId`, `nextRunAt`, `leaseUntil`) são rejeitados no schema de entrada (`.strict()`), evitando mass assignment.

## 8. SSRF e política de destino

> **Situação na Fase 3:** S-01 a S-08, S-11 e S-13 estão implementados (`packages/net-policy` e `apps/worker`).
> **S-09 e S-10 (firewall de saída e metadados na infraestrutura) continuam pendentes** e devem ser resolvidos
> antes de abrir o cadastro ao público.

Na execução, o worker revalida o destino em cada salto e entrega ao socket somente os IPs aprovados (`lookup`
fixo, sem segunda consulta DNS), mantendo `Host`, SNI e a verificação do certificado no nome original. Não envia
cookies nem credenciais, usa uma conexão nova por salto e não lê o corpo.

**Por que isso importa já no MVP.** O checker, que roda no servidor, faz requisições para URLs escolhidas por usuários. Sem controle, um usuário poderia fazer o servidor consultar `169.254.169.254` (metadados de nuvem), serviços internos ou o próprio banco. O risco existe a partir da primeira verificação executada; por isso a política abaixo é requisito da Fase 1, não evolução futura.

### 8.1 Controles

| # | Controle |
|---|---|
| S-01 | **Validação de URL** no cadastro e no `PATCH`: esquema `http`/`https`; sem `userinfo`; comprimento ≤ 2048; porta 80 ou 443 (explícita ou implícita); host não vazio. A URL é interpretada pelo parser WHATWG `URL` e **sempre usada na forma normalizada** (isso resolve notações decimal, hexadecimal e octal de IPv4). |
| S-02 | **Bloqueio por lista de permissão**: somente endereços unicast globais são permitidos. Todo o resto é bloqueado (ver 8.2). |
| S-03 | **Resolução e conexão no mesmo passo**: o checker resolve o DNS, valida **todos** os IPs retornados e conecta ao IP validado (função `lookup` personalizada no agente HTTP). Isso elimina a janela entre "validar" e "usar" (DNS rebinding). |
| S-04 | Se qualquer IP do conjunto resolvido for bloqueado, a verificação falha com `TARGET_NOT_ALLOWED`. |
| S-05 | **Redirecionamentos manuais**: o cliente não segue redirecionamentos sozinho. Cada `Location` passa por S-01 a S-04 antes de ser seguido; máximo 5; esquemas diferentes de `http`/`https` são rejeitados. |
| S-06 | **Corpo da resposta não é lido**: após receber os cabeçalhos, a conexão é encerrada. Nada do conteúdo é armazenado ou retornado (RN-07). Isso impede SSRF "cego" de virar leitura de dados. |
| S-07 | **Timeouts** de conexão e total (`timeoutMs` ≤ 30 s). Limite de cabeçalhos de resposta (16 KB). |
| S-08 | **Erros genéricos** ao usuário: apenas `failureKind` e mensagem padronizada (`product-scope.md` §10.2). Detalhes técnicos só em log interno. Nunca devolver IP resolvido interno, pilha ou texto de erro do sistema. |
| S-09 | **Rede de saída restrita** na infraestrutura: o processo do checker roda em sub-rede/regra de firewall que **nega** tráfego para faixas privadas, link-local e metadados. É defesa em profundidade e independe do código. |
| S-10 | **Sem credenciais de infraestrutura no host do checker** acessíveis por rede de metadados (usar IMDSv2 com salto limitado, ou desabilitar metadados). |
| S-11 | **Anti-abuso**: intervalo mínimo 60 s, 20 monitores por usuário, confirmação de autorização (RN-03), `User-Agent` fixo e identificável, rate limit nas rotas de criação/edição. |
| S-12 | **Agendamento pelo servidor, nunca pelo cliente**: o desktop não consegue disparar o checker com URL arbitrária; "verificar agora" (RF-MON-07) reexecuta um monitor já validado. |
| S-13 | Log registra apenas o **host** da URL e o resultado. |

### 8.2 Faixas bloqueadas (não exaustivo; a regra real é "somente unicast global")

IPv4: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, `240.0.0.0/4`, `255.255.255.255/32`.

IPv6: `::/128`, `::1/128`, `::ffff:0:0/96` (validar o IPv4 embutido), `64:ff9b::/96` (validar o IPv4 embutido), `100::/64`, `2001:db8::/32`, `2002::/16` (validar o IPv4 embutido), `fc00::/7`, `fe80::/10`, `ff00::/8`.

Hostnames bloqueados antes mesmo da resolução: `localhost`, `*.localhost`, `*.local`, `*.internal`, e nomes com ponto final (`localhost.`).

### 8.3 Casos de teste obrigatórios (RF-CHK-03)

| Entrada | Resultado esperado |
|---|---|
| `http://127.0.0.1/`, `http://localhost/`, `http://[::1]/`, `http://0.0.0.0/` | Rejeitada no cadastro |
| `http://2130706433/`, `http://0x7f000001/`, `http://0177.0.0.1/` | Rejeitada (normalizada para 127.0.0.1) |
| `http://169.254.169.254/latest/meta-data/` | Rejeitada |
| `http://10.0.0.5/`, `http://172.16.0.1/`, `http://192.168.1.1/`, `http://100.64.0.1/` | Rejeitada |
| `http://[::ffff:127.0.0.1]/`, `http://[::ffff:a9fe:a9fe]/` | Rejeitada |
| `http://exemplo.com@127.0.0.1/`, `http://usuario:senha@exemplo.com/` | Rejeitada (userinfo) |
| `ftp://exemplo.com/`, `file:///etc/passwd`, `gopher://...` | Rejeitada (esquema) |
| `http://exemplo.com:22/`, `:6379`, `:5432` | Rejeitada (porta) |
| Domínio que resolve para 10.x.x.x | `TARGET_NOT_ALLOWED` na execução |
| Domínio com dois registros A, um público e um privado | `TARGET_NOT_ALLOWED` |
| Domínio que alterna entre IP público e 127.0.0.1 a cada consulta (rebinding) | Conexão sempre ao IP validado; nunca ao privado |
| Servidor público que responde `302` para `http://169.254.169.254/` | `TARGET_NOT_ALLOWED` no salto |
| Servidor que responde `302` para `file:///`... | Rejeitado |
| Cadeia de 6 redirecionamentos | `TOO_MANY_REDIRECTS` |
| Servidor que nunca responde | `TIMEOUT` em ≤ `timeoutMs` |
| Resposta com corpo de 1 GB | Cabeçalhos lidos, conexão encerrada, memória estável |

### 8.4 Risco residual

- O primeiro salto pode revelar apenas se um host público responde. Sem leitura de corpo e com erros genéricos, o valor para um atacante é mínimo.
- Mudanças de DNS legítimas para faixa privada geram `TARGET_NOT_ALLOWED` e confundem o usuário; a mensagem explica o motivo.
- Endpoints privados e `localhost` não são suportados no MVP (P-02).

## 9. Tratamento de falhas de conexão

**Desktop → API**

- Timeout de 10 s por requisição; até 2 retentativas em `GET` com espera crescente (0,5 s, 1,5 s) para falha de rede e `502/503/504`. Nunca retentar `POST/PATCH/DELETE` automaticamente.
- Falha persistente: estado de conexão `reconnecting` e, depois, `offline`, exibido na barra superior; sondagem leve de `/health` a cada 15 s até voltar.
- Erros mostrados ao usuário são específicos e acionáveis: "Sem conexão com o Pagode. Verifique sua internet e tente de novo." Sem pilha, sem URLs.
- Renovação de token em *single-flight* (várias requisições simultâneas esperam a mesma renovação). `401` após renovar encerra a sessão local.
- Erro de TLS ao falar com a API é falha dura: não há opção de "continuar mesmo assim".

**API → banco:** falha vira erro genérico; `/ready` falha. **Worker → banco:** sem banco não há como gravar; nada é marcado como concluído, o pedido termina `FAILED` e o worker tenta de novo com espera crescente.

**Checker → alvo:** classificação em `failureKind` (§10 de `product-scope.md`); nenhuma falha do alvo derruba o worker (cada verificação isolada por timeout e captura de exceção).

## 10. Endurecimento da API

- `@fastify/helmet` com cabeçalhos de segurança (a API só serve JSON).
- Sem CORS: o único cliente é o main process, que não é um navegador. Origens cruzadas são recusadas.
- Limite de corpo de 64 KB; `Content-Type: application/json` obrigatório.
- Schemas estritos (campos extras rejeitados), saída serializada por schema.
- Rate limit por IP nas rotas públicas e por usuário nas autenticadas (valores em `product-scope.md` §11); `429` com `Retry-After`.
- Consultas somente via Prisma parametrizado; `$queryRaw` com parâmetros ligados, nunca concatenação.
- `trustProxy` configurado apenas quando houver proxy reverso conhecido, para que o IP do rate limit seja o real. É um número de saltos, aceitos só se a conexão imediata vier da rede interna; `true` é recusado em produção (`deploy.md`).
- HTTPS terminado no proxy/balanceador em produção; HSTS ativo.
- Erros nunca incluem pilha em produção.

## 11. Cadeia de suprimentos e distribuição

- `pnpm-lock.yaml` versionado; instalação com `--frozen-lockfile` no CI; `pnpm audit` no CI.
- Dependências mínimas e fixadas; revisão de pacotes novos (DT-14).
- Manter o Electron em versão major suportada e atualizar em até 30 dias após correções de segurança.
- Instaladores assinados (Windows e macOS, com notarização) e atualização automática apenas de fonte assinada (P-07).
- Fuses do Electron (§2) aplicados no empacotamento.

## 12. Riscos residuais e pendências de segurança

| Item | Estado |
|---|---|
| Checagem de senha vazada | Pendente (P-06) |
| Verificação de e-mail | Pendente (P-04) |
| Monitoramento de rede privada | Fora do MVP (P-02) |
| Row-Level Security no banco | Avaliar na Fase 1 (DT-13) |
| 2FA | Fora do MVP |
| Exclusão de conta e exportação (LGPD) | Pendente (P-11) |
| Política de resposta a incidentes e contato de segurança | Pendente (P-15) |
