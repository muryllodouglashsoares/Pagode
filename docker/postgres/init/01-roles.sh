#!/bin/sh
# Cria os papéis de menor privilégio (architecture.md §6) e o banco de testes.
#   pagode_migrator: DDL, usado só por `prisma migrate`.
#   pagode_app:      DML, usado pela API em runtime. Sem superusuário.
# Executado uma única vez, na inicialização do volume.
set -eu

: "${POSTGRES_USER:?}" "${POSTGRES_DB:?}" "${PAGODE_MIGRATOR_PASSWORD:?}" "${PAGODE_APP_PASSWORD:?}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v mig_pw="$PAGODE_MIGRATOR_PASSWORD" -v app_pw="$PAGODE_APP_PASSWORD" -v dbname="$POSTGRES_DB" <<'EOSQL'
-- CREATEDB no migrator: o `prisma migrate dev` precisa de um banco-sombra (somente desenvolvimento).
CREATE ROLE pagode_migrator LOGIN CREATEDB PASSWORD :'mig_pw';
CREATE ROLE pagode_app LOGIN PASSWORD :'app_pw';

CREATE DATABASE pagode_test OWNER pagode_migrator;
ALTER DATABASE :"dbname" OWNER TO pagode_migrator;

REVOKE ALL ON DATABASE :"dbname" FROM PUBLIC;
REVOKE ALL ON DATABASE pagode_test FROM PUBLIC;
GRANT CONNECT ON DATABASE :"dbname" TO pagode_app;
GRANT CONNECT ON DATABASE pagode_test TO pagode_app;
EOSQL

for db in "$POSTGRES_DB" pagode_test; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<'EOSQL'
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO pagode_app;
GRANT ALL ON SCHEMA public TO pagode_migrator;
-- Tudo que o migrator criar daqui em diante já nasce com DML para a API.
ALTER DEFAULT PRIVILEGES FOR ROLE pagode_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pagode_app;
ALTER DEFAULT PRIVILEGES FOR ROLE pagode_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO pagode_app;
EOSQL
done
