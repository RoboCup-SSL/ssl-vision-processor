#!/usr/bin/env bash
#
# Runs in the build container, from build-deb.sh: compiles ssl-vision-processor
# against this release's libraries, packages it, and checks the package with
# lintian. /src is the checkout, read-only; the .deb goes to /out.

set -euo pipefail

release=$1 dist=$2 version=$3 mtime=$4 maintainer=$5 commit=$6 date=$7 baseline=$8

work=$(mktemp -d)
stage="$work/stage"
mkdir -p "$stage"

# Only the sources: the checkout's own build folders belong to another
# toolchain.
tar -C /src -cf - CMakeLists.txt cmake kernel src proto tools | tar -C "$work" -xf -

# FOSS camera drivers only. NATIVE_ARCH off and a fixed -march, so the binary
# runs on any machine with the baseline CPU, not just this one.
cmake -S "$work" -B "$work/build" -DCMAKE_BUILD_TYPE=Release -DTOOLCHAIN_CHECK=OFF \
	-DNATIVE_ARCH=OFF -DCMAKE_CXX_FLAGS="-march=$baseline" \
	-DWITH_SPINNAKER=OFF -DWITH_MVIMPACT=OFF -DWITH_DC1394=ON >/dev/null
if ! cmake --build "$work/build" --target ssl-vision-processor -j"$(nproc)" >"$work/build.log" 2>&1; then
	cat "$work/build.log" >&2
	exit 1
fi

install -m 0755 "$work/build/ssl-vision-processor" "$stage/ssl-vision-processor"
strip --strip-unneeded --remove-section=.comment "$stage/ssl-vision-processor"
if readelf -lW "$stage/ssl-vision-processor" | grep -q 'GNU_STACK.*RWE'; then
	echo "build-in-container: the binary has an executable stack" >&2
	exit 1
fi
readelf -d "$stage/ssl-vision-processor" | grep -q 'libdc1394' || {
	echo "build-in-container: built without FireWire (DC1394) support" >&2
	exit 1
}

# sed replacement text, with its special characters escaped.
esc() {
	printf '%s' "$1" | sed -e 's/[|&\\]/\\&/g'
}
fill() {
	sed -e "s|@VERSION@|$(esc "$version")|" -e "s|@MTIME@|$(esc "$mtime")|" \
		-e "s|@MAINTAINER@|$(esc "$maintainer")|" -e "s|@COMMIT@|$(esc "$commit")|" \
		-e "s|@DATE@|$(esc "$date")|" -e "s|@DIST@|$(esc "$dist")|" \
		-e "s|@RELEASE@|$(esc "$release")|" -e "s|@STAGE@|$(esc "$stage")|" "$@"
}

fill /src/packaging/changelog | gzip -9n >"$stage/changelog.gz"
for page in ssl-vision-processor ssl-vision-processor-cameras; do
	gzip -9n <"/src/packaging/$page.1" >"$stage/$page.1.gz"
done

# The libraries the binary links against, with the versions this release's
# packages declare. dpkg-shlibdeps wants a source package's layout to work in:
# a debian/control, and the binary in the package's folder.
mkdir -p "$work/shlibs/debian/ssl-vision-processor/usr/bin"
printf 'Source: ssl-vision-processor\n\nPackage: ssl-vision-processor\nArchitecture: any\n' >"$work/shlibs/debian/control"
cp "$stage/ssl-vision-processor" "$work/shlibs/debian/ssl-vision-processor/usr/bin/"
shlibs=$(cd "$work/shlibs" && dpkg-shlibdeps -O debian/ssl-vision-processor/usr/bin/ssl-vision-processor)
shlibs=${shlibs#shlibs:Depends=}
printf '%s\n' "$shlibs" | sed 's/, /\n/g' | sed 's/^\(.*\)$/  - "\1"/' >"$work/shlibs.yaml"

fill /src/packaging/nfpm.yaml |
	awk -v deps="$work/shlibs.yaml" '/^  # @SHLIBS@$/ { while ((getline line < deps) > 0) print line; next } { print }' \
		>"$stage/nfpm.yaml"

deb="/out/ssl-vision-processor_${version}_amd64.deb"
(cd /src/packaging && nfpm package --config "$stage/nfpm.yaml" --packager deb --target "$deb" >/dev/null)
lintian --fail-on error,warning "$deb"
echo "$deb"
rm -rf "$work"
