# ssl-vision-processor's Debian package

`ssl-vision-processor` packages `ssl-vision-processor` for Ubuntu LTS releases, with one systemd service per camera. It's
independent of the GUI's package (`gui/packaging/`): neither depends on the other, they share no files, and each
installs alone. The one thing they share is the `rcssl` group, which both create (idempotently, via sysusers). The
GUI's `-runCameras` uses whichever `ssl-vision-processor` is on `PATH`, this package's or a source build.

## Building

```sh
packaging/build-deb.sh          # Ubuntu 24.04 and 26.04
packaging/build-deb.sh 24.04    # one release
```

The packages land in `build-deb/`, one per release: `ssl-vision-processor_<version>~ubuntu<release>_amd64.deb`. It
needs Docker and Go. `DEB_VERSION`, `DEB_MAINTAINER` and `CPU_BASELINE` (default `x86-64-v2`) override the defaults.

Only the FOSS camera drivers are built: OpenCV (V4L, video files, streams) and DC1394 (FireWire). Spinnaker and
mvIMPACT can't be redistributed this way; a restricted release is a separate, later plan. amd64 only for now.

### Why Docker

`ssl-vision-processor` links against shared libraries whose versions differ by release (OpenCV is `406` on 24.04 and `410` on
26.04; FFmpeg 6 and 8), so a package only installs on the release it was built on. The
[`Dockerfile`](Dockerfile) is that build machine: a stock `ubuntu:<release>` with the release's `-dev` packages and the
packaging tools. Nothing from it ships. It's not nix: an Ubuntu package has to be built against Ubuntu's libraries.

In the container, [`build-in-container.sh`](build-in-container.sh) compiles with `NATIVE_ARCH=OFF` and
`-march=$CPU_BASELINE` (so the binary runs on any machine with that CPU level, not just the builder), strips it, finds
the library dependencies with `dpkg-shlibdeps`, packages it and runs lintian.

### Why nfpm and go.mod

[nfpm](https://nfpm.goreleaser.com) assembles the `.deb` from [`nfpm.yaml`](nfpm.yaml): the control fields, every file
and where it installs, the conffile, the maintainer scripts and the debconf files. It's the tool, and the layout, the
GUI's package uses. nfpm is a Go program: [`go.mod`](go.mod) and `go.sum` pin its version (a copy of the GUI's pin, so
neither build needs the other's folder; `go` 1.26.4 is nfpm's own minimum). `build-deb.sh` compiles it once, statically,
and mounts it into each container. No Go ships in the package.

nfpm doesn't expand variables in most fields, so `build-in-container.sh` fills the `@...@` placeholders with `sed`, and
replaces the `# @SHLIBS@` line with `dpkg-shlibdeps`'s result. That needs a stand-in `debian/control` and package folder
for `dpkg-shlibdeps` to run in.

The alternative is Debian's own tooling: a `debian/` folder built with `dpkg-buildpackage` and debhelper, which works
out the library dependencies itself and handles the units, sysusers, udev rules and debconf. The build container
already has `dpkg-dev`, so it would drop Go, nfpm and the placeholder filling, at the cost of the two packages being
built differently. The maintainer scripts, units and `ssl-vision-processor-cameras` would carry over unchanged.

## What it installs

| File in `packaging/`                                       | Installed as                                                                     |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------- |
| (built)                                                    | `/usr/bin/ssl-vision-processor`                                                  |
| `ssl-vision-processor-cameras`                             | `/usr/bin/`: sets up cameras, system or `--user`. The setup logic lives here     |
| `ssl-vision-processor@.service`                            | The system service template, one instance per camera ID, as `rcssl-vp`, hardened |
| `ssl-vision-processor@.user.service`                       | The same as a user service template                                              |
| `configure-service`                                        | `/usr/lib/ssl-vision-processor/`: applies the setup answers, through the command |
| `debian/templates`, `debian/config`                        | The two debconf questions: run cameras as services, and which camera IDs         |
| `debian/postinst`, `prerm`, `postrm`                       | Users, udev, then the answers or an upgrade's restart; stop on remove; purge     |
| `sysusers.conf`                                            | The `rcssl` group and the `rcssl-vp` user                                        |
| `udev/70-ssl-vision-processor-*.rules`                     | One file per camera family: V4L and IIDC FireWire devices for the `video` group  |
| `default`                                                  | `/etc/default/ssl-vision-processor` (conffile): environment for every camera     |
| `ssl-vision-processor.1`, `ssl-vision-processor-cameras.1` | The man pages                                                                    |
| `changelog`, `copyright`                                   | The Debian changelog (one entry, pointing at the releases) and licenses          |
| `deb-version.sh`                                           | The version, from git; the same scheme as the GUI's, plus `~ubuntu<release>`     |

Each system camera `N` is configured in `/etc/rcssl/vision-processor/camN.yml`, works in
`/var/lib/rcssl/vision-processor/camN` (its debug images go to `img/` there) and caches OpenCL kernels in
`/var/cache/rcssl/vision-processor`. The user service uses the same paths under `~/.config`, `~/.local/state` and
`~/.cache`: the unit files differ only in the user and the hardening, because `%E`, `%S` and `%C` resolve to the right
place for each.

Remove keeps every camera's configuration and enable link, so a reinstall runs the same cameras. Purge removes them,
the debug images, the kernel cache and the debconf answers. Users' `--user` cameras are never touched.

## Setting up cameras

The install asks whether to run cameras as system services (no, at boot, or now; no by default, so an unattended
install starts nothing) and which camera IDs this machine runs. It doesn't ask which physical camera each one is: at
install time it's often not plugged in. Each camera chosen gets a configuration with `driver: DUMMY`, the protocol's
"no camera", and its service is enabled, but skipped until it has a source: the units' `ExecCondition` runs
`ssl-vision-processor-cameras ready`, so a camera without one isn't started to fail and restart every few seconds.

Until the GUI can assign a source to a camera service (see below), it's set with the command:

```sh
ssl-vision-processor-cameras devices                    # cameras plugged in, as sources
sudo ssl-vision-processor-cameras add 0 /dev/v4l/by-id/usb-...-video-index0
ssl-vision-processor-cameras list
ssl-vision-processor-cameras opencl                     # GPUs, OpenCL drivers, and what's missing
ssl-vision-processor-cameras --user add 2 /dev/video0   # your own user service instead
```

## OpenCL

The package depends on `pocl-opencl-icd | opencl-icd`, so a machine with no OpenCL driver gets PoCL, on the CPU. A
GPU's driver is vendor-specific and can't be a dependency: every install and reconfigure prints a line when a GPU here
has no OpenCL driver (`ssl-vision-processor-cameras opencl --hint`), naming the package to install. AMD through Mesa's
Rusticl also needs `RUSTICL_ENABLE=radeonsi` in `/etc/default/ssl-vision-processor`.

The CPU fallback doesn't work everywhere yet, so those machines need a GPU's OpenCL driver:

| Release | PoCL | CPU fallback                                                                                       |
| ------- | ---- | -------------------------------------------------------------------------------------------------- |
| 24.04   | 5.0  | Works                                                                                              |
| 26.04   | 6.0  | Doesn't work: it refuses one of ssl-vision-processor's image formats (`Image creation error: -59`) |

On 26.04 the warning at install says so when there's no GPU driver. Mesa's software Rusticl
(`mesa-opencl-icd` with `RUSTICL_ENABLE=llvmpipe`) does run ssl-vision-processor there, and `deb-check.sh` uses it to stand
in for a GPU; it isn't the package's default.

Ubuntu 22.04 isn't built. Its PoCL (1.8, LLVM 13) fails on CPUs newer than its LLVM, such as AMD Zen 4 and 5
(`unknown target CPU 'generic'`), and GitHub's runners are among them, so the package couldn't be checked there.
Its systemd (249) also blocks every device under `ProtectClock=` (see the unit file).

## Later: a restricted Spinnaker package

A camera SDK's package adds its own `70-ssl-vision-processor-<family>.rules` (FLIR's USB vendors `1e10` and `1724`)
and re-triggers its devices in its postinst. Spinnaker's USB cameras also need a bigger USB buffer than Linux's 16 MB
default: a `tmpfiles.d` line, `w /sys/module/usbcore/parameters/usbfs_memory_mb - - - - 1000`, applied at boot and by
`systemd-tmpfiles --create` in the postinst, replaces the SDK's edit to `rc.local`.

## C++ changes to revisit

None blocks this package; each removes a workaround or a pitfall.

1. **PoCL 6.0 (Ubuntu 26.04)** rejects an image `allocImage` creates (`src/opencl.cpp`), with `CL_INVALID_OPERATION`,
   though it reports image support: one of the one-channel `CL_R` formats, allocated with `CL_MEM_ALLOC_HOST_PTR`. Until
   that's fixed, 26.04 has no CPU fallback.
2. **OpenCL device choice and fallback** (`src/opencl.cpp`). It takes the first GPU, and if that GPU's kernels fail to
   compile or its images can't be allocated, exits, even with PoCL installed. Try each device in turn, GPUs first; take
   an override (an environment variable or a config key); and warn clearly when it ends up on the CPU. Without this,
   "falls back to PoCL" only holds when no GPU driver is installed at all.
3. **Exit codes that tell permanent errors from temporary ones** (`FATAL` in `src/log.h` always exits 1). A bad
   configuration or a missing OpenCL driver restarts every 5 seconds forever, like an unplugged camera. A separate code
   for configuration and OpenCL errors would let the units say `RestartPreventExitStatus=`.
4. **Wait on `driver: DUMMY`** (`openCamera` in `src/driver/cameradriver.cpp` has no case for it, though `DummyDriver`
   exists), and take a camera's source over the network from the GUI. Then the units' `ExecCondition` goes, and the
   GUI assigns each service's camera.
5. **`--version`**, for bug reports and `ssl-vision-processor-cameras opencl`. Today any argument is a config path.
6. **An image folder setting**, and relative paths in the configuration resolved against its folder rather than the
   working folder. Today debug images go to `img/` in the working folder and `bot_heights_file` defaults to
   `robot-heights.yml` there, so the units set the working folder and the command writes an absolute path; the GUI's
   `-runCameras` links `img` instead.
7. **`--cam-id`**, overriding `cam_id`, so the service's instance number can't disagree with the file. It becomes the
   main input once configuration comes over the network.
8. **A camera list**, like `spinnaker_probe --list`, for V4L and DC1394. `ssl-vision-processor-cameras devices` reads
   sysfs instead, and counts FireWire cameras by GUID as the DC1394 driver does.
