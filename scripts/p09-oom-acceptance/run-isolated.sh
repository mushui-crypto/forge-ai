#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
project="forge-p002b-$(date +%s)-$$"
mode=${1:-oom}
case "$mode" in oom|regression|formal|window|admin|l2|recovery|recovery-limit|recovery-disconnect) ;; *) exit 2 ;; esac
image=${FORGE_OOM_TEST_IMAGE:-forge-p002b-audit}
dockerfile=scripts/docker/d1-linux.Dockerfile
if [ "$mode" = formal ] || [ "$mode" = window ] || [ "$mode" = admin ] || [ "$mode" = l2 ] || [ "${mode#recovery}" != "$mode" ]; then
  image=${FORGE_OOM_TEST_IMAGE:-forge-p002b-formal}
  dockerfile=scripts/p09-oom-acceptance/formal/Dockerfile
fi
if [ -z "${FORGE_OOM_TEST_IMAGE:-}" ]; then
  docker build -q -f "$dockerfile" -t "$image" .
fi
# Reusing a cached image is safe only with the same dependency lock.
image_lock=$(docker run --rm --network none --entrypoint sha256sum "$image" /workspace/package-lock.json)
checkout_lock=$(shasum -a 256 package-lock.json)
[ "${image_lock%% *}" = "${checkout_lock%% *}" ]
docker network create --internal "$project" >/dev/null
cleanup() {
  docker rm -fv "$project-test" "$project-db" "$project-store" >/dev/null 2>&1 || true
  docker network rm "$project" >/dev/null
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
docker run -d --name "$project-db" --network "$project" --network-alias db \
  -e POSTGRES_DB=forge_ai_test -e POSTGRES_USER=forge_ai -e POSTGRES_HOST_AUTH_METHOD=trust \
  postgres:17-alpine >/dev/null
docker run -d --name "$project-store" --network "$project" --network-alias store \
  -e RUSTFS_ACCESS_KEY=forge-local-s3 -e RUSTFS_SECRET_KEY=forge-local-only-secret \
  -e RUSTFS_ADDRESS=:9000 -e RUSTFS_CONSOLE_ENABLE=false rustfs/rustfs:latest /data >/dev/null
attempt=0
until docker exec "$project-db" pg_isready -h 127.0.0.1 -U forge_ai -d forge_ai_test >/dev/null 2>&1; do
  attempt=$((attempt+1))
  [ "$attempt" -lt 30 ]
  sleep 1
done
w03_db="forge_w03_fixture_$(openssl rand -hex 8)"
if [ "$mode" = regression ]; then
  docker exec "$project-db" createdb -U forge_ai "$w03_db"
fi
if [ "$mode" = formal ] || [ "$mode" = window ] || [ "$mode" = admin ] || [ "$mode" = l2 ] || [ "${mode#recovery}" != "$mode" ]; then
  docker run -d --name "$project-test" --network "$project" --privileged --cgroupns private \
    --memory 1536m --memory-swap 1536m --pids-limit 256 --tmpfs /run --tmpfs /tmp \
    -v "$PWD:/workspace:ro" -v /workspace/node_modules \
    --entrypoint sh "$image" -ec '
      [ "$(cat /proc/self/cgroup)" = "0::/" ]
      mount -o remount,rw /sys/fs/cgroup
      export container=docker
      touch /run/forge-p002b-b1-owned
      exec /lib/systemd/systemd --unit=sysinit.target
    ' >/dev/null
  if [ "$mode" = l2 ]; then
    [ "$(docker network inspect -f '{{.Internal}}' "$project")" = true ]
    [ "$(docker network inspect -f '{{len .Containers}}' "$project")" = 3 ]
    for name in "$project-test" "$project-db" "$project-store"; do
      [ "$(docker inspect -f '{{len .HostConfig.PortBindings}}' "$name")" = 0 ]
      docker inspect -f '{{.Name}} id={{.Id}} image={{.Image}} cgroup={{.HostConfig.CgroupnsMode}} memory={{.HostConfig.Memory}} swap={{.HostConfig.MemorySwap}} pids={{.HostConfig.PidsLimit}}' "$name"
    done
    for name in "$project-db" "$project-store"; do
      [ -z "$(docker inspect -f '{{range .Mounts}}{{if eq .Type "bind"}}bind{{end}}{{end}}' "$name")" ]
    done
    git diff --quiet HEAD -- server src scripts/p09-media-worker
    printf 'build=%s network=%s
' "$(git rev-parse HEAD)" "$(docker network inspect -f '{{.Id}}' "$project")"
    shasum -a 256 package-lock.json scripts/p09-media-worker/runtime.py scripts/p09-media-worker/admin_recovery.py
  fi
  docker exec -e FORGE_FORMAL_MODE="$mode" -e FORGE_PROBE_INTERVAL_MS="${FORGE_PROBE_INTERVAL_MS:-50}" \
    "$project-test" sh /workspace/scripts/p09-oom-acceptance/formal/setup.sh
  exit
fi
docker run --rm --name "$project-test" --network "$project" --privileged --cgroupns private \
  --memory 1536m --memory-swap 1536m --pids-limit 256 \
  -v "$PWD:/workspace:ro" -v /workspace/node_modules \
  -e DATABASE_URL_TEST=postgresql://forge_ai@127.0.0.1:54330/forge_ai_test \
  -e FORGE_W03_FIXTURE_DATABASE="postgresql://forge_ai@127.0.0.1:54330/$w03_db" -e NODE_ENV=test \
  -e FORGE_OUTPUT_CGROUP_ROOT=/sys/fs/cgroup/decoders \
  --entrypoint sh "$image" -ec '
    export NODE_OPTIONS=--experimental-strip-types
    [ "$(cat /proc/self/cgroup)" = "0::/" ]
    mount -o remount,rw /sys/fs/cgroup
    mkdir /sys/fs/cgroup/supervisor /sys/fs/cgroup/decoders
    echo "$$" > /sys/fs/cgroup/supervisor/cgroup.procs
    echo "+memory +pids" > /sys/fs/cgroup/cgroup.subtree_control
    echo 536870912 > /sys/fs/cgroup/decoders/memory.max
    echo 0 > /sys/fs/cgroup/decoders/memory.swap.max
    echo 96 > /sys/fs/cgroup/decoders/pids.max
    echo "+memory +pids" > /sys/fs/cgroup/decoders/cgroup.subtree_control
    socat TCP-LISTEN:54330,bind=127.0.0.1,reuseaddr,fork TCP:db:5432 &
    socat TCP-LISTEN:9000,bind=127.0.0.1,reuseaddr,fork TCP:store:9000 &
    node --input-type=module -e "
      for (let i=0;i<30;i++) {
        try { const r=await fetch(\"http://127.0.0.1:9000/health\",{signal:AbortSignal.timeout(500)}); if(r.ok) process.exit(0) } catch {}
        await new Promise(resolve=>setTimeout(resolve,1000))
      }
      process.exit(1)
    "
    node --version
    uname -sr
    if [ "$1" = oom ]; then
      FORGE_TEST_PROMOTION_OOM=1 node --test scripts/p09-c02-04b-promotion-e2e.mjs
    elif [ "$1" = regression ]; then
      node --test --test-concurrency=1 scripts/p09-c02-04b-promotion-e2e.mjs \
        scripts/p09-c02-04a-promotion.test.mjs scripts/p09-d1-output.test.mjs \
        scripts/w03-output-promotion.test.mjs scripts/p09-d2-text.test.mjs \
        scripts/p09-d3-normal-server.test.mjs scripts/p085-c3-authorization.test.mjs \
        scripts/p085-d-asset-api.test.mjs scripts/workflow-output-cards.test.mjs
    else
      exit 2
    fi
  ' sh "$mode"
