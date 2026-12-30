-- Cria o papel de runtime da API (somente leitura e escrita de dados, sem alterar tabelas).
-- Rode UMA vez no SQL Editor do Neon, com o papel dono do banco (ex.: neondb_owner),
-- ANTES do primeiro deploy. Esse papel dono é o que executa as migrações.
-- Troque a senha abaixo só no editor; nunca grave a senha neste arquivo.
CREATE ROLE pagode_app LOGIN PASSWORD 'TROQUE_POR_UMA_SENHA_LONGA_E_ALEATORIA';

GRANT USAGE ON SCHEMA public TO pagode_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pagode_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pagode_app;

-- O que as próximas migrações criarem já nasce acessível à API.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pagode_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO pagode_app;
