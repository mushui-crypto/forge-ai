#!/bin/sh
set -eu
[ -f /.dockerenv ] && [ -f /run/forge-p002b-b1-owned ]
[ "$(stat -fc %T /run)" = tmpfs ]
[ "$(cat /sys/fs/cgroup/memory.max)" = 1610612736 ]
[ "$(cat /sys/fs/cgroup/memory.swap.max)" = 0 ]
[ "$(cat /sys/fs/cgroup/pids.max)" = 256 ]
[ ! -e /run/docker.sock ] && [ ! -S /run/docker.sock ]
[ ! -e /etc/systemd/system/forge-media-broker.service ]
cd /workspace
attempt=0
until systemctl show -p SystemState >/dev/null 2>&1; do
  attempt=$((attempt+1))
  [ "$attempt" -lt 20 ]
  sleep 1
done
[ "$(cat /proc/1/comm)" = systemd ]
[ "$(stat -fc %T /sys/fs/cgroup)" = cgroup2fs ]
getent passwd forge-media-worker >/dev/null || useradd --system --user-group forge-media-worker
getent passwd forge-media-decoder >/dev/null || useradd --system --user-group forge-media-decoder
getent group forge-media-promotion >/dev/null || groupadd --system forge-media-promotion
useradd --uid 23111 --gid forge-media-promotion --no-create-home forge-b1-api
base=/opt/forge-media-worker/qualification
install -d -m 0755 "$base" /var/lib/forge-media-worker /var/log/forge-media-worker /etc/forge-media-worker
install -d -o root -g forge-media-decoder -m 0750 /var/lib/forge-media-qualification/current
install -d /var/lib/forge-media-qualification/other-task /run/forge-media-worker
# The unchanged decoder unit marks this path inaccessible. Ensure it exists.
install -m 000 /dev/null /run/docker.sock
install -m 0644 scripts/p09-media-worker/runtime.py scripts/p09-media-worker/admin_recovery.py scripts/p09-media-worker/decoder.mjs \
  server/src/modules/workflow-runtime/image-decode.mjs scripts/p09-oom-acceptance/formal/injection.mjs "$base"
cp -a /workspace/node_modules "$base/node_modules"
if [ ! -x /usr/bin/node ]; then ln -s "$(command -v node)" /usr/bin/node; fi
install -m 0644 scripts/p09-media-worker/units/* /etc/systemd/system/
install -d /etc/systemd/system/forge-media-decoder.service.d /etc/systemd/system/forge-media-broker.service.d
printf '[Service]\nEnvironment=FORGE_PROMOTION_ENABLED=1\n' > /etc/systemd/system/forge-media-broker.service.d/promotion.conf
printf '[Service]\nEnvironment=NODE_OPTIONS=--import=%s/injection.mjs\n' "$base" > /etc/systemd/system/forge-media-decoder.service.d/acceptance.conf
printf 'FORGE_PROMOTION_API_UID=23111\n' > /etc/forge-media-worker/promotion.env
trap 'journalctl -b --no-pager -u forge-media-promotion -u forge-media-broker -u forge-media-decoder -o json --output-fields=MESSAGE,_SYSTEMD_INVOCATION_ID,_BOOT_ID,__MONOTONIC_TIMESTAMP,__REALTIME_TIMESTAMP | tail -140' EXIT
mkdir /sys/fs/cgroup/forge-test-supervisor
echo "$$" > /sys/fs/cgroup/forge-test-supervisor/cgroup.procs
cat /sys/fs/cgroup/cgroup.controllers /sys/fs/cgroup/cgroup.subtree_control
[ -z "$(cat /sys/fs/cgroup/cgroup.procs)" ]
echo '+memory +pids' > /sys/fs/cgroup/cgroup.subtree_control
systemctl daemon-reload
systemctl start systemd-journald.service forge-media-promotion.service
attempt=0
until [ -S /run/forge-media-promotion/promotion.sock ] && [ -S /run/forge-media-broker/control.sock ]; do
  attempt=$((attempt+1))
  [ "$attempt" -lt 20 ]
  sleep 1
done
[ "$(cat /sys/fs/cgroup/forgemedia.slice/memory.max)" = 536870912 ]
[ "$(cat /sys/fs/cgroup/forgemedia.slice/memory.swap.max)" = 0 ]
[ "$(cat /sys/fs/cgroup/forgemedia.slice/pids.max)" = 96 ]
[ "$(systemctl show -P MemoryMax forge-media-decoder.service)" = 268435456 ]
[ "$(systemctl show -P MemorySwapMax forge-media-decoder.service)" = 0 ]
[ "$(systemctl show -P TasksMax forge-media-decoder.service)" = 32 ]
[ "$(systemctl show -P OOMPolicy forge-media-decoder.service)" = kill ]
[ "$(stat -c '%U:%G:%a' /run/forge-media-promotion/promotion.sock)" = forge-media-worker:forge-media-promotion:660 ]
[ "$(stat -c '%U:%G:%a' /run/forge-media-broker/control.sock)" = root:forge-media-worker:660 ]
[ "$(systemctl show -P User forge-media-decoder.service)" = forge-media-decoder ]
[ "$(systemctl show -P User forge-media-broker.service)" = root ]
[ "$(systemctl show -P User forge-media-promotion.service)" = forge-media-worker ]
test -f /sys/fs/cgroup/forgemedia.slice/cgroup.kill
test ! -e /var/lib/forge-media-qualification/current/isolation-latched
mkdir /sys/fs/cgroup/forge-staging
echo '+memory +pids' > /sys/fs/cgroup/forge-staging/cgroup.subtree_control
socat TCP-LISTEN:54330,bind=127.0.0.1,reuseaddr,fork TCP:db:5432 &
socat TCP-LISTEN:9000,bind=127.0.0.1,reuseaddr,fork TCP:store:9000 &
export DATABASE_URL_TEST=postgresql://forge_ai@127.0.0.1:54330/forge_ai_test
export FORGE_OUTPUT_CGROUP_ROOT=/sys/fs/cgroup/forge-staging
export NODE_OPTIONS=--experimental-strip-types
node -e 'fetch("http://127.0.0.1:9000/health",{signal:AbortSignal.timeout(5000)}).then(r=>{if(!r.ok)process.exit(1)})'
node --test scripts/p09-oom-acceptance/formal/promotion.mjs
