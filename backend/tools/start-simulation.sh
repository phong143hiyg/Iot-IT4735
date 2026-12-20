#!/bin/sh
set -eu

backend_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
simulation_env="$backend_dir/.simulation.env"
if [ ! -f "$simulation_env" ]; then
  umask 077
  sim_db_password=$(openssl rand -hex 24)
  sim_jwt_secret=$(openssl rand -hex 32)
  (
    set -C
    printf 'SIM_DB_PASSWORD=%s\nSIM_JWT_SECRET=%s\n' \
      "$sim_db_password" "$sim_jwt_secret" > "$simulation_env"
  )
fi

exec docker compose --env-file "$simulation_env" -p esp32-library-sim \
  -f "$backend_dir/compose.simulation.yaml" up -d --build --wait "$@"
