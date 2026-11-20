#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
sandbox=$(mktemp -d /tmp/forge-full-test.XXXXXX)
pg_name="forge-test-pg-${sandbox##*.}"
s3_name="forge-test-s3-${sandbox##*.}"
pg_id=
s3_id=
cleanup() {
  if [[ -n "$s3_id" ]]; then docker rm -fv "$s3_id" >/dev/null || true; fi
  if [[ -n "$pg_id" ]]; then docker rm -fv "$pg_id" >/dev/null || true; fi
  rm -rf "$sandbox"
}
trap cleanup EXIT

ca_bundle=${SSL_CERT_FILE:-/etc/ssl/cert.pem}
if [[ ! -r "$ca_bundle" ]]; then ca_bundle=/etc/ssl/certs/ca-certificates.crt; fi
cp "$ca_bundle" "$sandbox/ca.pem"
mkdir "$sandbox/current"
# Include working-tree changes and untracked source, excluding ignored local data.
git ls-files --cached --others --exclude-standard -z |
  tar --null -T - -cf - |
  tar -xf - -C "$sandbox/current"

revisions=(42d1bdca5eee1360959ebe53a514d7768f27e62a e21252a2e5997e46af164d00269c29658f988213 fff8fdc2b58f3187342280c811d8a4254de5fff7 0fcf47dfd687963b8f6bddd693b52b1aaf6ee4c6)
for index in "${!revisions[@]}"; do
  mkdir "$sandbox/$index"
  git archive "${revisions[$index]}" | tar -xf - -C "$sandbox/$index"
done

# The loopback ports are visible only within this temporary network namespace.
pg_id=$(docker run -d --name "$pg_name" -e POSTGRES_DB=forge_ai_test -e POSTGRES_USER=forge_ai \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine -p 54330 -c listen_addresses=127.0.0.1)
s3_id=$(docker run -d --name "$s3_name" --network "container:$pg_id" \
  -e RUSTFS_ADDRESS=127.0.0.1:9000 -e RUSTFS_CONSOLE_ENABLE=false \
  -e RUSTFS_ACCESS_KEY=forge-local-s3 -e RUSTFS_SECRET_KEY=forge-local-only-secret rustfs/rustfs:latest /data)

docker run --rm --network "container:$pg_id" \
  --mount "type=bind,src=$sandbox,dst=/fixture,readonly" node:22-bookworm-slim bash -ec '
    export DATABASE_URL_TEST=postgresql://forge_ai@127.0.0.1:54330/forge_ai_test
    export FORGE_D03_A_BASELINE=/run/forge/0 FORGE_D03_B_BASELINE=/run/forge/1
    export FORGE_D03_C_BASELINE=/run/forge/2 FORGE_D03_D_BASELINE=/run/forge/3
    mkdir -p /run/forge
    cp -R /fixture/. /run/forge/
    cd /run/forge/current
    sed -i "s|http://deb.debian.org|https://deb.debian.org|g" /etc/apt/sources.list.d/debian.sources
    apt-get -o Acquire::https::Timeout=20 -o Acquire::https::CaInfo=/fixture/ca.pem -o APT::Update::Error-Mode=any update -qq
    apt-get -o Acquire::https::CaInfo=/fixture/ca.pem install -y -qq --no-install-recommends python3
    npm ci --no-audit --no-fund
    ln -s /run/forge/current/node_modules /run/forge/node_modules
    for attempt in {1..60}; do
      if node --input-type=module -e "import pg from \"pg\"; const c = new pg.Client({connectionString:process.env.DATABASE_URL_TEST,connectionTimeoutMillis:1000}); await c.connect(); await c.end(); if (!(await fetch(\"http://127.0.0.1:9000/health\",{signal:AbortSignal.timeout(1000)})).ok) process.exit(1)" >/dev/null 2>&1; then
        npm run typecheck
        npm run lint
        npm run build
        npm test
        exit
      fi
      sleep 1
    done
    echo "Temporary PostgreSQL or RustFS did not become ready" >&2
    exit 1
  '
