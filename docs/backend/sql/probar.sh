#!/usr/bin/env bash
# Crea una base temporal, aplica las migraciones reales y el diseño pendiente, corre las pruebas y la borra.
# Usa las variables estándar de psql (PGHOST, PGPORT, PGUSER…) y requiere superusuario en
# un PostgreSQL 16 LOCAL DE PRUEBA: crea los roles app_* si faltan. No usar en producción.
set -euo pipefail
cd "$(dirname "$0")"
db="diseno_prueba_$$"
createdb "$db"
trap 'dropdb --if-exists "$db"' EXIT
for f in ../../../server/migrations/*.sql 0[2-5]-*.sql; do
  echo "== $f"
  psql -X -q -A -t -v ON_ERROR_STOP=1 -d "$db" -f "$f" 2>&1 | sed '/^$/d; s/^.*NOTICE:  //'
done
