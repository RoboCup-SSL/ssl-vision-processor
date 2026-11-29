#!/usr/bin/env bash
#
# Runs deb-check.sh on each release's package from build-deb.sh, each in a
# throwaway ubuntu:<release> container running systemd:
#
#   packaging/deb-check-container.sh            # 22.04, 24.04 and 26.04
#   packaging/deb-check-container.sh 24.04
#
# The containers are privileged, as systemd needs, and removed afterwards.

set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")

releases=("$@")
[ ${#releases[@]} -gt 0 ] || releases=(22.04 24.04 26.04)

status=0
for release in "${releases[@]}"; do
	debs=("$repo"/build-deb/ssl-vision-processor_*~ubuntu"$release"_amd64.deb)
	[ -e "${debs[0]}" ] || {
		echo "deb-check: no package for $release: packaging/build-deb.sh $release" >&2
		exit 1
	}
	[ ${#debs[@]} -eq 1 ] || {
		echo "deb-check: more than one package for $release in build-deb/" >&2
		exit 1
	}

	image="ssl-vision-processor-check:$release"
	docker build --quiet -t "$image" - >/dev/null <<EOF
FROM ubuntu:$release
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends systemd systemd-sysv dbus dbus-user-session udev ffmpeg \
	&& rm -rf /var/lib/apt/lists/* && rm -f /usr/sbin/policy-rc.d
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
EOF

	name="ssl-vision-processor-check-$release"
	docker rm -f "$name" >/dev/null 2>&1 || true
	docker run -d --name "$name" --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw \
		-v "$repo:/src:ro" "$image" >/dev/null
	echo "deb-check: Ubuntu $release"
	if ! docker exec "$name" bash -c '
		until systemctl is-system-running 2>/dev/null | grep -qE "running|degraded"; do sleep 0.2; done
		apt-get update -qq
		/src/packaging/deb-check.sh "/src/build-deb/$(basename "$1")"' _ "${debs[0]}"; then
		status=1
	fi
	docker rm -f "$name" >/dev/null
done
exit $status
