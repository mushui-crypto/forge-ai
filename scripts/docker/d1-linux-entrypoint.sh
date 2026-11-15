#!/bin/sh
set -eu
# Private cgroup namespace: / is this owned container, never the VM-wide host tree.
[ "$(cat /proc/self/cgroup)" = '0::/' ]
mount -t cgroup2 -o remount,rw none /sys/fs/cgroup
mkdir /sys/fs/cgroup/supervisor
for pid in $(cat /sys/fs/cgroup/cgroup.procs); do { echo "$pid" > /sys/fs/cgroup/supervisor/cgroup.procs; } 2>/dev/null || true; done
echo '+memory +pids' > /sys/fs/cgroup/cgroup.subtree_control
mkdir /sys/fs/cgroup/decoders
echo '+memory +pids' > /sys/fs/cgroup/decoders/cgroup.subtree_control
# Existing acceptance fixtures strictly require local-only 54330/9000 endpoints.
socat TCP-LISTEN:54330,bind=127.0.0.1,reuseaddr,fork TCP:host.docker.internal:54330 &
socat TCP-LISTEN:9000,bind=127.0.0.1,reuseaddr,fork TCP:host.docker.internal:9000 &
exec sleep infinity
