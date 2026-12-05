#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
command -v docker >/dev/null
docker info --format '{{.OSType}}' | grep -qx linux

run_id="$(date +%Y%m%d%H%M%S)-$$"
fixture_suffix="$(openssl rand -hex 8)"
project="forge-pp-v11-linux-${run_id}"
image="forge-pp-v11-linux:${run_id}"
base_image="node:22-bookworm-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee"
test_container="${project}-test"
pg_container="${project}-pg"
store_container="${project}-s3"
network="${project}-net"
evidence_dir="${FORGE_V11_LINUX_EVIDENCE_DIR:-docs/architecture/pp-v11/evidence/linux-${run_id}}"
mkdir -p "$evidence_dir"

cleanup() {
  docker logs "$test_container" >"$evidence_dir/test-container.log" 2>&1 || true
  docker logs "$pg_container" >"$evidence_dir/postgres-container.log" 2>&1 || true
  docker logs "$store_container" >"$evidence_dir/object-store-container.log" 2>&1 || true
  docker rm -fv "$test_container" "$store_container" "$pg_container" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  docker image rm "$image" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p node_modules
docker build --build-arg "BASE_IMAGE=$base_image" -f scripts/docker/pp-v11-linux.Dockerfile -t "$image" .
{
  printf 'candidate_commit=%s\n' "$(git rev-parse HEAD)"
  printf 'working_tree=%s\n' "$(if git diff --quiet && git diff --cached --quiet; then echo clean; else echo modified; fi)"
  printf 'package_lock_sha256=%s\n' "$(shasum -a 256 package-lock.json | awk '{print $1}')"
  printf 'docker_os=%s\n' "$(docker info --format '{{.OSType}}')"
  printf 'docker_arch=%s\n' "$(docker info --format '{{.Architecture}}')"
  printf 'linux_kernel=%s\n' "$(docker info --format '{{.KernelVersion}}')"
  printf 'docker_cgroup_version=%s\n' "$(docker info --format '{{.CgroupVersion}}')"
  printf 'test_base=%s\n' "$base_image"
  printf 'test_image_id=%s\n' "$(docker image inspect "$image" --format '{{.Id}}')"
} | tee "$evidence_dir/environment.txt"
docker network create --internal "$network" >/dev/null
docker run -d --name "$pg_container" --network "$network" --network-alias db \
  -e POSTGRES_DB=forge_ai_test -e POSTGRES_USER=forge_ai -e POSTGRES_HOST_AUTH_METHOD=trust \
  postgres:17-alpine@sha256:3540c0362c809df084ffac0ae69fe794515f9de92692f02178bcdce0ef0302ac >/dev/null
docker run -d --name "$store_container" --network "$network" --network-alias store \
  -e RUSTFS_ACCESS_KEY=forge-local-s3 -e RUSTFS_SECRET_KEY=forge-local-only-secret \
  -e RUSTFS_ADDRESS=:9000 -e RUSTFS_CONSOLE_ENABLE=false rustfs/rustfs@sha256:b81d16a90ee25bd9511280127ca1471788c6e874cf0f0da759645f46b2dc1d74 /data >/dev/null

for _ in $(seq 1 60); do
  if docker exec "$pg_container" pg_isready -h 127.0.0.1 -U forge_ai -d forge_ai_test >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$pg_container" pg_isready -h 127.0.0.1 -U forge_ai -d forge_ai_test

docker run -d --name "$test_container" --network "$network" --privileged --cgroupns private \
  --memory 1536m --memory-swap 1536m --pids-limit 256 \
  -v "$PWD:/workspace:ro" -v /workspace/node_modules \
  -e NODE_ENV=test -e NODE_OPTIONS=--experimental-strip-types \
  -e FORGE_OUTPUT_CGROUP_ROOT=/sys/fs/cgroup/decoders \
  -e FORGE_OUTPUT_PHASE_B_REQUIRE_MEDIA=true \
  -e PG_CONTAINER="$pg_container" -e S3_CONTAINER="$store_container" \
  --entrypoint sh "$image" -ec '
    [ "$(cat /proc/self/cgroup)" = "0::/" ]
    mount -o remount,rw /sys/fs/cgroup
    mkdir /sys/fs/cgroup/supervisor /sys/fs/cgroup/decoders
    echo "$$" > /sys/fs/cgroup/supervisor/cgroup.procs
    echo "+memory +pids" > /sys/fs/cgroup/cgroup.subtree_control
    printf "536870912\n" > /sys/fs/cgroup/decoders/memory.max
    printf "0\n" > /sys/fs/cgroup/decoders/memory.swap.max
    printf "96\n" > /sys/fs/cgroup/decoders/pids.max
    echo "+memory +pids" > /sys/fs/cgroup/decoders/cgroup.subtree_control
    grep -qw memory /sys/fs/cgroup/decoders/cgroup.controllers
    grep -qw pids /sys/fs/cgroup/decoders/cgroup.controllers
    test "$(cat /sys/fs/cgroup/decoders/memory.max)" = 536870912
    test "$(cat /sys/fs/cgroup/decoders/memory.swap.max)" = 0
    test "$(cat /sys/fs/cgroup/decoders/pids.max)" = 96
    node --input-type=module -e '\''
      import net from "node:net";
      for (const [port, host, target] of [[54330,"db",5432],[9000,"store",9000]]) {
        net.createServer(local => {
          const remote = net.connect(target, host, () => local.pipe(remote).pipe(local));
          local.on("error", () => remote.destroy());
          remote.on("error", () => local.destroy());
        }).listen(port, "127.0.0.1");
      }
    '\'' >/dev/null 2>&1 &
    for _ in $(seq 1 60); do
      if node --input-type=module -e "const r=await fetch(\"http://127.0.0.1:9000/health\",{signal:AbortSignal.timeout(500)});if(r.ok)process.exit(0)" >/dev/null 2>&1; then break; fi
      sleep 1
    done
    fetch_status=$(node --input-type=module -e "const r=await fetch(\"http://127.0.0.1:9000/health\");console.log(r.status)")
    test "$fetch_status" = 200
    printf "kernel="; uname -sr
    printf "node="; node --version
    printf "cgroup_root=%s\n" "$FORGE_OUTPUT_CGROUP_ROOT"
    printf "memory.max=%s memory.swap.max=%s pids.max=%s\n" \
      "$(cat /sys/fs/cgroup/decoders/memory.max)" \
      "$(cat /sys/fs/cgroup/decoders/memory.swap.max)" \
      "$(cat /sys/fs/cgroup/decoders/pids.max)"
    exec sleep infinity
  ' >/dev/null

docker inspect "$test_container" --format 'test_container={{.Name}} image={{.Image}} memory={{.HostConfig.Memory}} swap={{.HostConfig.MemorySwap}} pids={{.HostConfig.PidsLimit}} cgroupns={{.HostConfig.CgroupnsMode}}'
docker stats --no-stream --format 'container={{.Name}} cpu={{.CPUPerc}} memory={{.MemUsage}}' "$test_container" "$pg_container" "$store_container"
docker network inspect "$network" --format 'network={{.Name}} internal={{.Internal}} attached_containers={{len .Containers}}' \
  | tee "$evidence_dir/network.txt"
for name in "$test_container" "$pg_container" "$store_container"; do
  docker inspect "$name" --format 'container={{.Name}} published_ports={{len .HostConfig.PortBindings}}'
done | tee -a "$evidence_dir/network.txt"
docker exec "$test_container" sh -ec '
  node --input-type=module -e '\''
    import fs from "node:fs";
    const root="/sys/fs/cgroup";
    console.log(`kernel=${fs.readFileSync("/proc/sys/kernel/osrelease","utf8").trim()}`);
    console.log(`cgroup_fs_type=0x${fs.statfsSync(root).type.toString(16)}`);
    console.log(`root_controllers=${fs.readFileSync(`${root}/cgroup.controllers`,"utf8").trim()}`);
    console.log(`root_subtree_control=${fs.readFileSync(`${root}/cgroup.subtree_control`,"utf8").trim()}`);
    console.log(`decoder_controllers=${fs.readFileSync(`${root}/decoders/cgroup.controllers`,"utf8").trim()}`);
    console.log(`decoder_subtree_control=${fs.readFileSync(`${root}/decoders/cgroup.subtree_control`,"utf8").trim()}`);
  '\''
  printf "decoder_memory_max=%s decoder_swap_max=%s decoder_pids_max=%s\n" \
    "$(cat /sys/fs/cgroup/decoders/memory.max)" \
    "$(cat /sys/fs/cgroup/decoders/memory.swap.max)" \
    "$(cat /sys/fs/cgroup/decoders/pids.max)"
' | tee "$evidence_dir/cgroup-setup.txt"

run_suite() {
  local suite="$1" database="$2" variable="$3" test_file="$4"
  docker exec "$pg_container" createdb -U forge_ai "$database"
  docker exec -e "DATABASE_URL_TEST=postgresql://forge_ai@127.0.0.1:54330/forge_ai_test" \
    -e "FORGE_OUTPUT_PHASE_B_PRIVATE_DRAFT=${5:-false}" \
    -e "${variable}=postgresql://forge_ai@127.0.0.1:54330/${database}" \
    "$test_container" sh -ec "cd /workspace && node --test --test-reporter=tap scripts/${test_file}" \
    2>&1 | tee "$evidence_dir/${suite}.log" | tail -n 16
  docker exec "$pg_container" dropdb -U forge_ai "$database"
}

run_suite p09-d "forge_p09d_fixture_${fixture_suffix}" FORGE_P09D_FIXTURE_DATABASE p09-d-model-safety.test.mjs
run_suite p003a forge_p003a_test FORGE_P003A_FIXTURE_DATABASE p003a-image-generation.test.mjs
run_suite workflow-output-b "forge_output_b_fixture_${fixture_suffix}" FORGE_OUTPUT_PHASE_B_FIXTURE_DATABASE workflow-canvas-output-b.test.mjs
run_suite private-workflow-output-b "forge_output_b_fixture_$(openssl rand -hex 8)" FORGE_OUTPUT_PHASE_B_FIXTURE_DATABASE workflow-canvas-output-b.test.mjs true

docker exec -e DATABASE_URL_TEST=postgresql://forge_ai@127.0.0.1:54330/forge_ai_test \
  -e FORGE_AI_ENABLED=false "$test_container" sh -ec \
  'cd /workspace && node --test --test-reporter=tap scripts/pp-v11-batch.test.mjs' \
  2>&1 | tee "$evidence_dir/pp-v11-worker-batch.log" | tail -n 16

docker exec "$pg_container" psql -U forge_ai -d forge_ai_test -X -A -t \
  -c "SELECT 'connections='||count(*) FROM pg_stat_activity WHERE datname='forge_ai_test'" \
  | tee "$evidence_dir/postgres.txt"
docker stats --no-stream --format 'container={{.Name}} cpu={{.CPUPerc}} memory={{.MemUsage}}' \
  "$test_container" "$pg_container" "$store_container" | tee "$evidence_dir/container-resources.txt"
docker exec "$test_container" sh -ec '
  root="$FORGE_OUTPUT_CGROUP_ROOT"
  printf "decoder_children=%s\n" "$(find "$root" -maxdepth 1 -type d -name "forge-output-*" | wc -l)"
  printf "decoder_root_memory=%s decoder_root_pids=%s\n" \
    "$(cat "$root/memory.current")" "$(cat "$root/pids.current")"
' | tee "$evidence_dir/cgroup-final.txt"
printf 'Linux media acceptance passed. Evidence: %s\n' "$evidence_dir"
