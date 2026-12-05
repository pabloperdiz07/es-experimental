#!/bin/sh
# Executado pela imagem oficial do PostgreSQL na primeira inicialização.
# O DDL e a carga inicial de cada módulo são os MESMOS nas duas arquiteturas; muda só onde ficam:
#   DB_LAYOUT=monolith       -> banco "shop" com um schema por módulo (papel único "shop")
#   DB_LAYOUT=microservices  -> um banco e um papel por serviço (catalog, inventory, ...), cada um com o seu schema
set -eu

DIR=/docker-entrypoint-initdb.d
MODULES="catalog inventory orders payments notifications"

create_owner() { # $1 = nome do papel e do banco
  psql -v ON_ERROR_STOP=1 --quiet --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE ROLE "$1" LOGIN PASSWORD '$1';
CREATE DATABASE "$1" OWNER "$1";
SQL
}

apply_module() { # $1 = módulo, $2 = papel/banco que recebe o schema
  psql -v ON_ERROR_STOP=1 --quiet --username "$2" --dbname "$2" -f "$DIR/schema/$1.sql"
  if [ -f "$DIR/seed/$1.sql" ]; then
    psql -v ON_ERROR_STOP=1 --quiet --username "$2" --dbname "$2" -f "$DIR/seed/$1.sql"
  fi
}

case "${DB_LAYOUT:-}" in
  monolith)
    create_owner shop
    for m in $MODULES; do apply_module "$m" shop; done
    ;;
  microservices)
    for m in $MODULES; do
      create_owner "$m"
      apply_module "$m" "$m"
    done
    ;;
  *)
    echo "DB_LAYOUT deve ser 'monolith' ou 'microservices' (recebido: '${DB_LAYOUT:-}')" >&2
    exit 1
    ;;
esac
