# Produção: Neon + Render

```
Electron (main) ──HTTPS──▶ Render: API Fastify ──TLS, pooled──▶ Neon PostgreSQL
                             Pre-Deploy: prisma migrate deploy ──TLS, direta──▲
```

O renderer continua sem rede. O desktop só conhece a URL pública da API.

Custos: o Pre-Deploy Command exige plano **pago** no Render (Blueprint: `0.5c-512mb`).
Confirme os preços atuais nas páginas do Render e do Neon.

## 1. GitHub

Envie o projeto para um repositório, na branch `main`. Confira em **Actions** se o workflow
**CI** ficou verde: o Render só publica commits seguintes quando ele passa.

## 2. Neon

1. Crie uma conta em neon.com e um **New project**: nome `pagode`, região
   **AWS US East (N. Virginia)**, PostgreSQL 16 ou mais novo. O banco `neondb` e o papel dono
   (`neondb_owner`) já vêm criados.
2. Gere uma senha no seu terminal e guarde em um gerenciador de senhas:
   `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`
3. Abra o **SQL Editor**, cole o conteúdo de [`infra/neon/roles.sql`](../infra/neon/roles.sql),
   troque a senha de exemplo pela sua e execute. Faça isso **antes** do primeiro deploy.
4. Clique em **Connect** e monte as duas URLs:

| Variável                 | Papel          | Connection pooling            | Uso                |
| ------------------------ | -------------- | ----------------------------- | ------------------ |
| `DATABASE_URL`           | `pagode_app`   | **ligado** (host tem `-pooler`) | API em execução    |
| `MIGRATION_DATABASE_URL` | `neondb_owner` | **desligado** (sem `-pooler`)   | somente migrações  |

Para a primeira, copie a URL pooled e, se ela vier com outro usuário, troque usuário e senha por
`pagode_app` e a senha do passo 2. Mantenha `?sslmode=require` (a API eleva para `verify-full`);
`channel_binding=require` pode ficar.

## 3. Render

1. Em dashboard.render.com: **New → Blueprint**, conecte o GitHub e escolha o repositório.
2. O Render lê o `render.yaml`. Preencha `DATABASE_URL` e `MIGRATION_DATABASE_URL`.
   O `JWT_SECRET` é gerado pelo próprio Render.
3. Clique em **Apply** e acompanhe os logs: build → `migrate deploy` → `Server listening`.
4. Abra `https://SEU-SERVICO.onrender.com/health` e `/ready`. Os dois devem mostrar
   `{"status":"ok"}`. A URL exata está no topo da página do serviço.

Se preferir criar o serviço manualmente (**New → Web Service**):

| Campo              | Valor |
| ------------------ | ----- |
| Branch             | `main` |
| Root Directory     | vazio (raiz do repositório) |
| Runtime / Region   | Node / Virginia |
| Build Command      | `pnpm install --frozen-lockfile --prod=false --filter "@pagode/api..." && pnpm --filter @pagode/api build` |
| Pre-Deploy Command | `pnpm --filter @pagode/api db:migrate` |
| Start Command      | `node apps/api/dist/server.js` |
| Health Check Path  | `/health` |
| Auto-Deploy        | After CI Checks Pass |
| Variáveis          | `NODE_ENV=production`, `HOST=0.0.0.0`, `TRUST_PROXY=3`, `LOG_LEVEL=info`, `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `JWT_SECRET` (`openssl rand -hex 32`) |

`PORT` é fornecida pelo Render; não cadastre.

### Conferir o IP do cliente (uma vez)

O limite de tentativas usa o IP. `TRUST_PROXY=3` segue a cadeia observada no Render
(Cloudflare + rede interna), que **não é documentada oficialmente**. Rode:

```bash
curl -H "X-Forwarded-For: 1.2.3.4" https://SEU-SERVICO.onrender.com/v1/me
```

Nos logs, o campo `remoteAddress` dessa requisição deve ser o **seu** IP público.
Se aparecer `1.2.3.4`, diminua o número; se aparecer um IP da Cloudflare ou interno, aumente.

### `/health` x `/ready`

A API só abre a porta depois de o banco responder, então um deploy sem banco falha e a versão
anterior continua no ar. O Render usa `/health` de forma contínua porque sondar `/ready` a cada
poucos segundos impede o Neon de suspender (no plano gratuito, a cota mensal acabaria antes do
fim do mês) e reiniciaria a API quando o problema é o banco. Use `/ready` no seu monitoramento.

### Worker (opcional até haver uso)

O `render.yaml` **não** cria o worker, para não gerar custo sem decisão sua. Para publicá-lo, crie
**New → Background Worker** (confirme o preço do plano) na mesma região:

| Campo | Valor |
| --- | --- |
| Build Command | `pnpm install --frozen-lockfile --prod=false --filter "@pagode/worker..." && pnpm --filter @pagode/worker build` |
| Start Command | `node apps/worker/dist/main.js` |
| Variáveis | `NODE_ENV=production`, `DATABASE_URL` (a mesma da API, pooled) |

Publique a API primeiro: o Pre-Deploy dela aplica a migração das tabelas usadas pelo worker. Sem o worker,
os pedidos de verificação vencem sem executar. Ele consulta o banco a cada 2 s, o que mantém o Neon ativo
(ajuste `WORKER_POLL_INTERVAL_MS`). Antes de aceitar usuários externos, restrinja a saída de rede do worker
(`security.md`, S-09 e S-10).

## 4. Desktop

### Executar a partir do código

```bash
pnpm install
# macOS/Linux
MAIN_VITE_API_URL=https://SEU-SERVICO.onrender.com pnpm build:desktop:prod
# Windows (PowerShell)
$env:MAIN_VITE_API_URL="https://SEU-SERVICO.onrender.com"; pnpm build:desktop:prod
# abrir o que foi gerado (não use `start:desktop`, que refaz o build)
pnpm --filter @pagode/desktop exec electron .
```

Em vez da variável, você pode gravar `MAIN_VITE_API_URL=...` em `.env.release` na raiz.
Se abrir o PowerShell com a variável definida para outro trabalho, feche a janela depois.
Em desenvolvimento nada muda: `pnpm dev:api` e `pnpm dev:desktop` usam o `.env` local.

Teste: crie uma conta, crie um monitor, feche e reabra o app (a sessão deve continuar), saia e
entre de novo. O indicador deve mostrar **Conectado**.

### Instalador Windows (GitHub Actions)

O workflow **Release Desktop** (`.github/workflows/release-desktop.yml`) gera um instalador NSIS
x64. Quem instala não precisa de Node.js nem de pnpm.

**Configurar uma vez**

1. Em **Settings → Secrets and variables → Actions → Variables → New repository variable**, crie
   `PAGODE_API_URL` com a URL HTTPS pública da API no Render (sem barra no final). É uma
   *Variable*, não um *Secret*: ela fica visível dentro do app.
2. Em **Settings → Actions → General**, mantenha o Actions habilitado e permita as actions
   `actions/*` e `pnpm/action-setup`. A permissão padrão do token pode ficar somente leitura:
   o job de publicação pede `contents: write` sozinho. Em uma organização, a política dela pode
   impedir isso.
3. Releases não precisam de segredo nenhum. Recomendado: em **Settings → Rules → Rulesets**,
   restrinja quem pode criar tags `v*`.

O workflow precisa estar na branch padrão para o botão **Run workflow** aparecer.

**Gerar um instalador manualmente**

**Actions → Release Desktop → Run workflow**. Ao terminar, baixe o artifact
`pagode-windows-x64` no rodapé da execução (zip com o `.exe` e o `SHA256SUMS.txt`, guardado por
30 dias). Nenhuma Release é criada.

**Publicar uma versão oficial**

1. Atualize `version` em `apps/desktop/package.json` (formato `X.Y.Z`) e faça o merge em `main`
   com o CI verde.
2. Crie a tag no commit de `main`: `git tag v0.1.0 && git push origin v0.1.0`.
3. Acompanhe em **Actions** e baixe o instalador em **Releases**.

A tag precisa ser exatamente `v` + a versão do app; caso contrário o workflow para antes de
compilar. A mesma versão aparece no nome do arquivo e dentro do app. Pré-lançamentos
(`-beta`) não são aceitos, porque `MIN_CLIENT_VERSION` só entende `X.Y.Z`. Uma Release
existente não é sobrescrita: para corrigir, publique uma versão nova.

**O que o workflow confere:** tag, URL, lint, typecheck, testes (a integração com banco fica no
CI), conteúdo do pacote, ausência de `.env` e credenciais, URL embutida, *fuses* e, no runner
Windows, instalar, abrir a tela de login e desinstalar.

**Gerar localmente (no Windows, PowerShell)**

```powershell
pnpm install --frozen-lockfile
$env:MAIN_VITE_API_URL="https://SEU-SERVICO.onrender.com"
pnpm package:desktop
pnpm --filter @pagode/desktop verify:package
```

O resultado fica em `apps/desktop/dist/Pagode-Setup-<versão>-x64.exe`. Em Linux ou macOS o mesmo
comando depende do Wine com suporte a 32 bits; prefira o workflow.

**Limitações**

- O instalador **não é assinado**: o Windows SmartScreen avisa ("Mais informações → Executar
  assim mesmo"). Distribua apenas pelo GitHub e compare o SHA-256 quando necessário.
- Ícone: coloque `apps/desktop/resources/icon.ico`. Sem ele é usado o ícone do Electron.
- Sem atualização automática: instale a versão nova por cima.
- Desinstalar mantém os dados do usuário em `%APPDATA%\Pagode`.

## 5. Atualizações futuras

1. Altere o código. Se mudar o `schema.prisma`: `pnpm db:migrate:dev --name descricao`
   (banco local), revise o SQL e versione a pasta criada em `prisma/migrations`.
2. `pnpm check`.
3. Abra um pull request; com o CI verde, faça o merge em `main`.
4. O Render compila, aplica as migrações e só então troca a versão.

Nunca edite ou apague uma migração já aplicada e nunca use `db push` em produção.

**Se a migração falhar**, o deploy é cancelado e a versão anterior continua. O Prisma marca a
migração como falha e bloqueia as próximas: corrija a causa e use `prisma migrate resolve`
(com `MIGRATION_DATABASE_URL` apontando para o Neon) antes de publicar de novo.

**Voltar a versão** (Rollback no Render) troca o código, não o banco. Por isso, mude o schema em
duas etapas:

1. **Expandir:** adicione tabela ou coluna nova (opcional ou com valor padrão). A versão antiga
   continua funcionando.
2. **Contrair:** remova ou renomeie o antigo só em um deploy posterior, quando nada mais o usa.

Antes de uma migração que apaga ou transforma dados, crie um **branch** no Neon como cópia.

### Desktop antigo com API nova

- Acrescentar campos às respostas é seguro: o app descarta o que não conhece.
- Remover ou renomear campos, ou acrescentar um **valor** a uma lista fechada (ex.: um novo
  `status` de monitor), quebra apps antigos. Crie uma rota nova (`/v2/...`) ou publique o app
  novo primeiro e depois defina `MIN_CLIENT_VERSION` no Render (ex.: `0.2.0`). Apps mais antigos
  passam a receber o aviso "Atualize o aplicativo". Aumente a `version` do
  `apps/desktop/package.json` a cada lançamento.

## 6. Limites conhecidos

- Uma instância só: os limites de requisição e de login ficam em memória.
- Backups: confira a janela de restauração do seu plano do Neon (curta no gratuito).
- Cadastro aberto, sem verificação de e-mail, recuperação de senha nem exclusão de conta.
- Verificação só sob demanda; não há execução automática (Fase 4).
