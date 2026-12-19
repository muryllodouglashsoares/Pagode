# Pagode — Requisitos funcionais e não funcionais

> Status: rascunho para aprovação (Fase 0). Regras de negócio (`RN-xx`) e limites estão em `product-scope.md`.
> Prioridade: **M** = obrigatório no MVP, **D** = desejável no MVP.
> A coluna "Design" indica se há tela no Figma na Fase 0.

## 1. Requisitos funcionais

### 1.1 Autenticação e conta

| ID | Requisito | Pri. | Critério de aceite | Design |
|---|---|---|---|---|
| RF-AUT-01 | O usuário cria conta com nome, e-mail e senha. | M | Senha de 10–128 caracteres; e-mail válido; conta criada inicia sessão; erros de validação aparecem por campo. | Sim |
| RF-AUT-02 | O e-mail é normalizado (minúsculas, sem espaços nas pontas) e único. | M | `Ana@X.com` e `ana@x.com` são a mesma conta. | — |
| RF-AUT-03 | O usuário entra com e-mail e senha. | M | Credenciais inválidas retornam a mesma mensagem, sem indicar se o e-mail existe. | Sim |
| RF-AUT-04 | Excesso de tentativas é limitado. | M | Após 5 falhas em 15 min o login é bloqueado temporariamente e o app mostra quanto tempo falta. | Sim |
| RF-AUT-05 | O usuário pede recuperação de senha pelo e-mail. | M | A resposta é igual exista ou não a conta. Se existir, um código de 8 caracteres válido por 15 min é enviado. | Sim |
| RF-AUT-06 | O usuário define nova senha com o código. | M | Código inválido, expirado ou usado mostra erro claro; 5 tentativas erradas invalidam o código; sucesso encerra todas as sessões da conta. | Sim |
| RF-AUT-07 | O usuário sai da conta. | M | A sessão é revogada no servidor e o armazenamento local é limpo. | Parcial (menu) |
| RF-AUT-08 | Verificação de e-mail no cadastro. | D | Depende de P-04. | Não |

### 1.2 Sessão

| ID | Requisito | Pri. | Critério de aceite |
|---|---|---|---|
| RF-SES-01 | A sessão é renovada automaticamente sem ação do usuário. | M | Token de acesso de 15 min renovado em segundo plano; usuário não vê interrupção. |
| RF-SES-02 | A sessão expira. | M | Renovação válida por 30 dias; teto absoluto de 90 dias; ao expirar o app volta ao login com a mensagem "Sua sessão expirou. Entre de novo." |
| RF-SES-03 | Reuso de um token de renovação já usado revoga a família de sessões. | M | Verificável por teste de integração. |
| RF-SES-04 | O app reabre já autenticado enquanto a sessão for válida. | M | Credencial guardada com criptografia do sistema (ver `security.md`). |

### 1.3 Shell desktop

| ID | Requisito | Pri. | Critério de aceite | Design |
|---|---|---|---|---|
| RF-SHL-01 | Janela com barra de título própria, navegação lateral e barra superior. | M | Itens: Início, Monitores, Configurações. Item ativo destacado, navegável por teclado. | Sim |
| RF-SHL-02 | Tela de boas-vindas para conta sem monitores. | M | Explica em uma frase o que fazer e leva à criação do primeiro monitor. | Sim |
| RF-SHL-03 | Estado vazio da lista de monitores. | M | Texto orienta a ação; botão "Criar monitor". | Sim |
| RF-SHL-04 | Estados de carregamento e erro de dados. | M | Esqueleto durante carregamento; erro com ação "Tentar de novo". | Sim |
| RF-SHL-05 | Indicador de conexão com a API na barra superior. | M | Mostra "Conectado", "Reconectando" ou "Sem conexão". | Sim |
| RF-SHL-06 | Menu do usuário. | M | Mostra nome e e-mail; ação "Sair". | Sim |
| RF-SHL-07 | Tema claro e escuro. | M | Segue o tema do sistema; todos os componentes definidos nos dois temas. | Sim |

### 1.4 Monitores (implementação na Fase 1)

| ID | Requisito | Pri. | Critério de aceite |
|---|---|---|---|
| RF-MON-01 | Criar monitor conforme o contrato (`product-scope.md` §9). | M | Validação de todos os campos; confirmação de autorização obrigatória (RN-03); limite de 20 (RN-13). |
| RF-MON-02 | Listar monitores com status, latência e última verificação. | M | Ordenação por nome ou status. |
| RF-MON-03 | Ver detalhes de um monitor. | M | Status, últimas 100 verificações, disponibilidade 24 h e 7 d, latência média 24 h. |
| RF-MON-04 | Editar monitor. | M | Mudança de URL exige nova confirmação (RN-03). |
| RF-MON-05 | Pausar e retomar. | M | RN-08. |
| RF-MON-06 | Excluir com confirmação. | M | RN-09. |
| RF-MON-07 | Pedir verificação imediata. | D | Respeita o rate limit e a regra de não sobreposição (RN-12). |

### 1.5 Verificação e resultados (backend, Fase 1)

| ID | Requisito | Pri. | Critério de aceite |
|---|---|---|---|
| RF-CHK-01 | Executar verificações no intervalo configurado. | M | 95% iniciam em até 10 s do horário previsto. |
| RF-CHK-02 | Classificar cada resultado (`outcome`, `failureKind`). | M | Conforme `product-scope.md` §10. |
| RF-CHK-03 | Aplicar a política anti-SSRF em toda verificação e em cada redirecionamento. | M | Casos de teste de `security.md` §8 passam. |
| RF-CHK-04 | Registrar `UNKNOWN` quando a execução falhar por causa do Pagode. | M | Não entra na disponibilidade. |
| RF-CHK-05 | Apagar resultados com mais de 30 dias. | M | Job diário; verificável por teste. |
| RF-CHK-06 | Retomar após reinício do serviço sem duplicar nem perder agendamentos. | M | RN-12. |

## 2. Requisitos não funcionais

| ID | Categoria | Requisito |
|---|---|---|
| RNF-01 | Segurança | Cumprir `security.md`. Nenhuma credencial em texto puro no disco, nos logs ou no renderer. |
| RNF-02 | Desempenho (API) | Leituras de listagem com p95 abaixo de 300 ms para um usuário com 20 monitores. |
| RNF-03 | Desempenho (app) | Janela principal interativa em até 3 s após abrir, com sessão válida e rede normal. |
| RNF-04 | Confiabilidade | O worker é seguro contra reinício: uma verificação interrompida expira o lease e é reexecutada. |
| RNF-05 | Observabilidade | Logs estruturados em JSON com `requestId`, dados sensíveis mascarados, `/health` (vivo) e `/ready` (banco acessível). |
| RNF-06 | Usabilidade | Toda tela de dados tem estados de carregamento, vazio e erro. |
| RNF-07 | Acessibilidade | Contraste mínimo WCAG 2.2 AA; navegação completa por teclado; foco visível; status nunca indicado só por cor. |
| RNF-08 | Internacionalização | Interface em pt-BR; textos centralizados para permitir outros idiomas depois. |
| RNF-09 | Plataformas | Windows 10/11 e macOS 12+ no MVP. Linux sujeito a P-07. |
| RNF-10 | Dados | Horários em UTC no banco e na API (ISO 8601); conversão para fuso local só na interface. |
| RNF-11 | Privacidade | Coletar o mínimo (nome, e-mail, monitores, resultados). Exclusão de conta sujeita a P-11 (LGPD). |
| RNF-12 | Qualidade | Build, lint, testes unitários e de integração obrigatórios no CI antes de qualquer merge. |
| RNF-13 | Portabilidade do ambiente | `docker compose up` sobe o PostgreSQL e as dependências de desenvolvimento em uma máquina limpa. |

## 3. Matriz de rastreabilidade (resumo)

| Documento | Cobre |
|---|---|
| `architecture.md` | RF-SHL, RF-SES, RF-CHK, RNF-02 a RNF-05, RNF-13 |
| `data-model.md` | RF-AUT-02, RF-SES-03, RF-MON, RF-CHK-05, RNF-10 |
| `security.md` | RF-AUT-03 a RF-AUT-07, RF-SES, RF-CHK-03, RNF-01 |
| Figma | RF-AUT-01/03/04/05/06, RF-SHL, RNF-06, RNF-07 |
