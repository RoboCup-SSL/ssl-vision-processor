#!/usr/bin/env bash
#
# Builds ssl-vision-processor's .deb for each Ubuntu LTS release given, by
# default all of them, each in a stock ubuntu:<release> container so the
# binary links against that release's own libraries:
#
#   packaging/build-deb.sh              # 22.04, 24.04 and 26.04
#   packaging/build-deb.sh 24.04
#
# The packages land in build-deb/, one per release:
# ssl-vision-processor_<version>~ubuntu<release>_amd64.deb. Needs docker, and
# go for nfpm (pinned in packaging/go.mod), which runs in the container.
#
# Settings, from the environment:
#   DEB_VERSION     the version without its ~ubuntu suffix; deb-version.sh's
#                   by default
#   DEB_MAINTAINER  the package's maintainer field
#   CPU_BASELINE    the oldest x86-64 CPUs the binary runs on (gcc -march):
#                   x86-64-v2 by default, about 2009 on

set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")

releases=("$@")
[ ${#releases[@]} -gt 0 ] || releases=(22.04 24.04 26.04)

fail() {
	echo "build-deb: $*" >&2
	exit 1
}

[ -e "$repo/proto/cmake/SSLProtocolDefs.cmake" ] ||
	fail "the proto submodule is missing: git submodule update --init --recursive"

version=${DEB_VERSION:-$("$here/deb-version.sh")}
maintainer=${DEB_MAINTAINER:-RoboCup SSL Technical Committee <rc-ssl-tc@lists.robocup.org>}
baseline=${CPU_BASELINE:-x86-64-v2}
# The last commit's, so rebuilding a commit gives the same package.
mtime=$(git -C "$repo" log -1 --format=%cI)
date=$(date -R -u -d "@$(git -C "$repo" log -1 --format=%ct)")
commit=$(git -C "$repo" rev-parse --short HEAD)

out="$repo/build-deb"
mkdir -p "$out"
tools=$(mktemp -d)
trap 'rm -rf "$tools"' EXIT

# Static, so it runs in any release's container.
CGO_ENABLED=0 go -C "$here" build -o "$tools/nfpm" github.com/goreleaser/nfpm/v2/cmd/nfpm

for release in "${releases[@]}"; do
	case "$release" in
	22.04) dist=jammy ;;
	24.04) dist=noble ;;
	26.04) dist=resolute ;;
	*) fail "unknown release $release: 22.04, 24.04 or 26.04" ;;
	esac

	echo "build-deb: Ubuntu $release ($dist)"
	docker build --quiet --build-arg RELEASE="$release" -t "ssl-vision-processor-build:$release" "$here" >/dev/null
	rm -f "$out"/ssl-vision-processor_*~ubuntu"$release"_*.deb
	docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp \
		-v "$repo:/src:ro" -v "$out:/out" -v "$tools/nfpm:/usr/local/bin/nfpm:ro" \
		"ssl-vision-processor-build:$release" /src/packaging/build-in-container.sh \
		"$release" "$dist" "$version~ubuntu$release" "$mtime" "$maintainer" "$commit" "$date" "$baseline"
done

ls "$out"/*.deb
