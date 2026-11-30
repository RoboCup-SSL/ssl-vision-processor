#!/usr/bin/env bash
#
# Installs ssl-vision-processor's .deb as an admin would and checks the result:
# a camera from a test video, running on PoCL; the setup questions through
# dpkg-reconfigure; an upgrade; a user's own camera; remove and purge. It
# changes the machine it runs on: run it only in a throwaway container with
# systemd, as deb-check-container.sh does.
#
# Usage: deb-check.sh <.deb>

set -euo pipefail

deb=$(realpath "$1")
package=ssl-vision-processor
helper=ssl-vision-processor-cameras
conf=/etc/rcssl/vision-processor
video=/opt/rcssl-test.mp4

fail() {
	echo "deb-check: $*" >&2
	exit 1
}

unit() {
	echo "$package@$1.service"
}

# wait_using_device waits for camera $1's ssl-vision-processor to set up OpenCL.
wait_using_device() {
	for _ in $(seq 1 600); do
		if journalctl -u "$(unit "$1")" --no-pager -o cat 2>/dev/null | grep -q 'Using device:'; then
			return
		fi
		systemctl --quiet is-active "$(unit "$1")" || break
		sleep 0.1
	done
	journalctl -u "$(unit "$1")" --no-pager -n 30 >&2 || true
	fail "camera $1 didn't start on OpenCL"
}

# check_running checks camera $1 is running, and still is a few seconds later,
# unrestarted.
check_running() {
	systemctl --quiet is-active "$(unit "$1")" || fail "camera $1 isn't running"
	wait_using_device "$1"
	sleep 3
	systemctl --quiet is-active "$(unit "$1")" || fail "camera $1 stopped"
	[ "$(systemctl show -p NRestarts --value "$(unit "$1")")" = 0 ] || fail "camera $1 restarted"
}

reconfigure() {
	printf '%s\n' "$package $package/service select $1" "$package $package/cameras multiselect $2" |
		debconf-set-selections
	DEBIAN_FRONTEND=noninteractive dpkg-reconfigure "$package"
}

[ -d /run/systemd/system ] || fail "needs systemd running: use deb-check-container.sh"

# A test video, readable by the service user. ssl-vision-processor reads a file as
# fast as it can and exits at its end: half an hour of video lasts a minute or
# so, long enough for each check.
ffmpeg -loglevel error -y -f lavfi -i testsrc=size=640x480:rate=30 -t 1800 -preset ultrafast -pix_fmt yuv420p "$video"

# Ubuntu 26.04's PoCL can't run ssl-vision-processor (packaging/README.md): Mesa's
# software Rusticl stands in for a GPU's driver there.
opencl_env=""
if [ "$(. /etc/os-release && echo "$VERSION_ID")" = 26.04 ]; then
	DEBIAN_FRONTEND=noninteractive apt-get install -y mesa-opencl-icd >/dev/null
	opencl_env=RUSTICL_ENABLE=llvmpipe
fi

# A non-interactive install takes the defaults: no camera services.
DEBIAN_FRONTEND=noninteractive apt-get install -y "$deb" >/dev/null
if ldd /usr/bin/ssl-vision-processor | grep 'not found'; then
	fail "ssl-vision-processor is missing libraries"
fi
id -nG rcssl-vp | tr ' ' '\n' | grep -qx rcssl || fail "rcssl-vp isn't in the rcssl group"
[ -z "$($helper list | tail -n +2)" ] || fail "a default install set up cameras"
[ -f /etc/default/$package ] || fail "no /etc/default/$package"
[ -z "$opencl_env" ] || echo "$opencl_env" >>/etc/default/$package
if udevadm verify --help >/dev/null 2>&1; then
	udevadm verify /usr/lib/udev/rules.d/70-ssl-vision-processor-*.rules >/dev/null ||
		fail "the udev rules don't verify"
fi

# The service's sandbox lets it open cameras and GPUs, which the test video
# and PoCL never do. Nodes for a V4L and a DRM device that don't exist: opening
# one fails with "No such device" when the sandbox allows it, and "Operation
# not permitted" when it doesn't (ProtectClock= did that on systemd 249).
mknod -m 0666 /dev/rcssl-test-v4l c 81 250
mknod -m 0666 /dev/rcssl-test-drm c 226 250
cat >/opt/rcssl-devtest.sh <<'EOF'
for dev in /dev/rcssl-test-v4l /dev/rcssl-test-drm; do
	(exec 3<"$dev") 2>&1 || true
done
EOF
$helper add --no-start 7 none 2>/dev/null
mkdir -p "/run/systemd/system/$(unit 7).d"
cat >"/run/systemd/system/$(unit 7).d/devtest.conf" <<'EOF'
[Service]
Type=oneshot
Restart=no
ExecCondition=
ExecStart=
ExecStart=/bin/sh /opt/rcssl-devtest.sh
EOF
systemctl daemon-reload
systemctl start "$(unit 7)"
opened=$(journalctl -u "$(unit 7)" --no-pager -o cat)
rm -r "/run/systemd/system/$(unit 7).d" /opt/rcssl-devtest.sh /dev/rcssl-test-v4l /dev/rcssl-test-drm "$conf/cam7.yml"
systemctl daemon-reload
if printf '%s\n' "$opened" | grep -q 'not permitted' ||
	[ "$(printf '%s\n' "$opened" | grep -c 'No such device')" != 2 ]; then
	printf '%s\n' "$opened" >&2
	fail "the service can't open camera or GPU devices"
fi

# A camera from the test video.
$helper add 1 "$video"
grep -qx 'cam_id: 1' $conf/cam1.yml || fail "cam1.yml has the wrong cam_id"
[ "$($helper source 1)" = "$video" ] || fail "cam1.yml has the wrong source"
systemctl --quiet is-enabled "$(unit 1)" || fail "camera 1 isn't enabled"
check_running 1
[ -d /var/lib/rcssl/vision-processor/cam1/img ] || fail "camera 1 has no img folder"
journalctl -u "$(unit 1)" --no-pager -o cat | grep 'Using device:'

# Obvious conflicts are refused.
if $helper add 2 "$video" 2>/dev/null; then
	fail "two cameras were given the same source"
fi
if $helper add 9 "$video" 2>/dev/null; then
	fail "camera 9 was accepted"
fi

# The setup questions: cameras 1 and 3. Camera 1 keeps its source; camera 3 has
# none, so its service is enabled but skipped, not failing.
reconfigure now "1, 3"
[ "$($helper source 1)" = "$video" ] || fail "reconfigure changed camera 1's source"
systemctl --quiet is-active "$(unit 1)" || fail "reconfigure stopped camera 1"
[ "$($helper source 3)" = none ] || fail "camera 3 has a source nobody gave it"
systemctl --quiet is-enabled "$(unit 3)" || fail "camera 3 isn't enabled"
systemctl start "$(unit 3)" || true
[ "$(systemctl show -p ActiveState --value "$(unit 3)")" = inactive ] || fail "camera 3 without a source isn't skipped cleanly"
[ "$(systemctl show -p ConditionResult --value "$(unit 3)")" = no ] || fail "camera 3 wasn't skipped by its condition"

# Then camera 3 only: camera 1 stops, and keeps its configuration.
reconfigure now "3"
! systemctl --quiet is-enabled "$(unit 1)" || fail "reconfigure left camera 1 enabled"
! systemctl --quiet is-active "$(unit 1)" || fail "reconfigure left camera 1 running"
[ -f $conf/cam1.yml ] || fail "reconfigure removed cam1.yml"

# Camera 3 gets its source.
$helper add 3 "$video"
check_running 3

# An upgrade keeps the cameras, and restarts the running ones.
pid=$(systemctl show -p MainPID --value "$(unit 3)")
DEBIAN_FRONTEND=noninteractive apt-get install -y --reinstall "$deb" >/dev/null
systemctl --quiet is-enabled "$(unit 3)" || fail "the upgrade disabled camera 3"
systemctl --quiet is-active "$(unit 3)" || fail "the upgrade stopped camera 3"
[ "$(systemctl show -p MainPID --value "$(unit 3)")" != "$pid" ] || fail "the upgrade didn't restart camera 3"

# A user's own camera.
useradd --create-home --groups video,render labuser 2>/dev/null || useradd --create-home labuser
loginctl enable-linger labuser
uid=$(id -u labuser)
for _ in $(seq 1 100); do
	[ -S "/run/user/$uid/bus" ] && break
	sleep 0.1
done
as_user() {
	runuser -u labuser -- env XDG_RUNTIME_DIR="/run/user/$uid" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus" "$@"
}
if as_user $helper --user add 3 "$video" 2>/dev/null; then
	fail "a user camera 3 was accepted with system camera 3 enabled"
fi
if [ -n "$opencl_env" ]; then
	as_user mkdir -p /home/labuser/.config/rcssl/vision-processor
	echo "$opencl_env" | as_user tee /home/labuser/.config/rcssl/vision-processor/environment >/dev/null
fi
as_user $helper --user add 5 "$video"
[ -f /home/labuser/.config/rcssl/vision-processor/cam5.yml ] || fail "no user cam5.yml"
for _ in $(seq 1 600); do
	as_user journalctl --user -u "$(unit 5)" --no-pager -o cat 2>/dev/null | grep -q 'Using device:' && break
	journalctl _UID="$uid" --no-pager -o cat 2>/dev/null | grep -q 'Using device:' && break
	sleep 0.1
done
as_user systemctl --user --quiet is-active "$(unit 5)" || fail "the user's camera 5 isn't running"
as_user $helper --user remove 5
! as_user systemctl --user --quiet is-active "$(unit 5)" || fail "the user's camera 5 still runs"

# Remove stops every camera and keeps their configuration.
DEBIAN_FRONTEND=noninteractive apt-get remove -y "$package" >/dev/null
! systemctl --quiet is-active "$(unit 3)" || fail "remove left camera 3 running"
! command -v ssl-vision-processor >/dev/null || fail "remove left the binary"
[ -f $conf/cam3.yml ] || fail "remove deleted cam3.yml"

# Purge removes what the package and its command made for system cameras, and
# leaves users' own.
DEBIAN_FRONTEND=noninteractive apt-get purge -y "$package" >/dev/null
[ ! -e $conf ] || fail "purge left $conf"
[ ! -e /var/lib/rcssl/vision-processor ] || fail "purge left /var/lib/rcssl/vision-processor"
[ -z "$(find /etc/systemd/system -name "$package@*.service" -type l)" ] || fail "purge left enable links"
[ -z "$(debconf-show $package 2>/dev/null)" ] || fail "purge left debconf answers"
[ -f /home/labuser/.config/rcssl/vision-processor/cam5.yml ] || fail "purge removed a user's camera"

echo "deb-check: ok ($deb)"
