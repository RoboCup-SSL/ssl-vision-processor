# Vision Processor
A replacement for the aging (ssl-vision)[https://github.com/RoboCup-SSL/ssl-vision].
The shape based blob detector and decentralized software architecture is intended to
minimize setup time and improve detection rates in uneven illumination conditions.
It currently supports Teledyne FLIR (Spinnaker), Matrix Vision (Bluefox3/mvIMPACT) and OpenCV camera backends.

![Software architecture](architecture.png)

The `ssl-vision-processor` is the image processing component that processes a camera feed
to multicast the detected robot and ball positions and a debug video livestream.
The geometry publisher `geom_publisher.py` publishes the field geometry
for all ssl-vision-processors, teams and the game controller.
`cam_viewer.py` opens the `mpv` video player with the camera streams from the ssl-vision-processor instances.

## GUI

`gui/` is a browser interface that replaces `geom_publisher.py`: it holds the field geometry and camera settings,
locks in calibrations, and publishes the geometry. To use it, see [`gui/README.md`](gui/README.md); to work on it,
see [`gui/DEVELOPMENT.md`](gui/DEVELOPMENT.md).

## Installing from packages (Ubuntu 24.04, 26.04)

Each release has a `.deb` of ssl-vision-processor per Ubuntu LTS, `ssl-vision-processor_*-ubuntu<release>_amd64.deb`,
with FireWire and V4L support (not Spinnaker or mvIMPACT). It runs each camera as its own service:

    sudo apt install ./ssl-vision-processor_*-ubuntu24.04_amd64.deb
    ssl-vision-processor-cameras devices                   # the cameras plugged in
    sudo ssl-vision-processor-cameras add 0 /dev/v4l/by-id/usb-...-video-index0
    ssl-vision-processor-cameras opencl                    # is the GPU's OpenCL driver installed?

It needs an OpenCL driver. Without a GPU's it falls back to the CPU (PoCL), which doesn't work yet on Ubuntu 26.04: there
it needs a GPU's OpenCL driver. See `man ssl-vision-processor-cameras`, and
[packaging/README.md](packaging/README.md) for how it's built. The GUI is
packaged separately, as `ssl-vision-processor-gui`: see [gui/README.md](gui/README.md).

## Dependency installation and compilation

### Only geom_publisher.py cam_viewer.py (e.g. vision expert laptop)
Required only for the geometry publisher and camera viewer.
`mpv` is optional and only required for the camera viewer.

Debian/Ubuntu based distributions: `apt install protobuf-compiler python3-protobuf python3-yaml mpv`

Arch based distributions: `pacman -S make python-protobuf python-yaml mpv`

Installation with PIP: `pip install protobuf pyyaml`

### ssl-vision-processor automatic (recommended)

1. Install the camera SDK required for your camera type
   (Arch user repository mvIMPACT: `mvimpact-acquire` Spinnaker: `spinnaker-sdk`)
2. Debian/Ubuntu/Arch Linux/Manjaro: Run `./setup.sh`.
   If the script wants to install an OpenCL driver for the wrong GPU (e.g. integrated graphics card)
   or you want, need or have a different OpenCL driver skip the driver installation with `SKIP_DRIVERS=1 ./setup.sh`.


### ssl-vision-processor manual

1. Install the camera SDK required for your camera type
   (Arch user repository mvIMPACT: `mvimpact-acquire` Spinnaker: `spinnaker-sdk`)
2. Install the required dependencies:

   - cmake
   - Eigen3
   - ffmpeg
   - gcc
   - OpenCL (GPU based runtime recommended)
   - OpenCV
   - protobuf
   - yaml-cpp
   - libdc1394 (optional, for FireWire cameras)

3. Compile ssl-vision-processor:

    git submodule update --init --recursive
    cmake -B build .
    make -C build ssl-vision-processor

   The same works inside `nix develop` (see `flake.nix`). A build directory belongs to the toolchain that configured
   it: to switch between nix and the distro packages, delete `build` first, or CMake stops with an error.


## Setup

1. Complete the dependency installation and compilation section.
2. Copy `config/legacy/config-minimal.yml` or `config/legacy/config.yml` to the repo root as a
   `config[X].yml` for each camera, and fill it in. Skip the `geometry` section for now.
   The camera ids are assigned like in ssl-vision:
   ![Camera id pattern](camera_ids.png)
3. Start `build/ssl-vision-processor config[X].yml` for each camera.
4. Tune the orientation and position of each camera.
   You can view the camera feeds with `python/cam_viewer.py --cameras <X>`.
5. Restart the `ssl-vision-processor`s for the generation of a new sample image `img/[X].raw.jpg`
   and complete the `geometry` section of each camera config with it.
   Visual explanation how to determine `line_corners`: ![Line corner example](line_corners.png)
6. Restart all `ssl-vision-processor`s to pick up the new `geometry` section.
   Subsequent edits to thresholds, tracking limits and color references in `config[X].yml`
   are picked up live (within ~0.5 s) without a restart; camera, geometry, network and stream
   sections still require a restart.
7. Copy `config/legacy/geometry-divA.yml` or `config/legacy/geometry-divB.yml` to `geometry[X].yml`
   and modify it to match your field geometry.
   (for simple use cases configuring the field size, penalty area and goal will suffice)
8. Start `python/geom_publisher.py geometry[X].yml`.
   The calibration is successful when the reprojected livestream views are parallel to the image frame.
   If the calibration is unsuccessful, restart the geom_publisher for a new geometry calibration.
   For setups with multiple cameras it is recommended to tune the calibration by hand.

The reference configs live in [config/](config/README.md) and are read-only: copy one and edit the
copy. Every other `.yml` config, wherever it is (your `config[X].yml`/`geometry[X].yml`, the GUI's
`vision.yml`), is gitignored and won't be committed. If you need to track a variant anyway, `git add -f`
it.


## Troubleshooting

Further information regarding setup and troubleshooting can be found in [documentation.md](documentation.md).

The camera livestream cycles through 4 different views:
1. **Raw camera data**
   If the data is very bright, dark or miscolored consider adjusting
   the camera `gain`, `exposure` and `white_balance` in your `config[X].yml`.
2. **Reprojected color delta**
   If the visible reprojected image extent does not match the field boundary the geometry calibration has issues.
   If color blobs are desaturated in the center your image might be overexposed/too bright (`gain`, `exposure`).
3. **Gradient dot product**
   All color blobs should be visible here as black and white checkered rings.
4. **Blob circularity score**
   If the blob score of some undetected blobs is too faint consider reducing the `circularity` threshold.

### No OpenCL platform/device found

If no OpenCL platform can be found despite OpenCL driver installation, check the users groups and permission to compute
on the GPU (e.g. for Intel: ![necessary user groups](https://www.intel.com/content/www/us/en/docs/oneapi/installation-guide-hpc-cluster/2023-0/step-4-set-up-user-permissions-for-using-the.html#SET-PERMISSIONS)).

### Bots frequently changing team and IDs

If the blobs are nearly white: adjust exposure, gain and gamma such that the blobs are no longer oversaturated.

### Ghost balls at field line crossings

- Adjust the white balance such that field lines have no orange tint.
- Carefully try increasing the `score` threshold.

### Balls undetected or blobs are attributed the wrong color

If blobs are attributed the wrong color (or balls are seemingly undetected despite high blob scores)
adjust the reference colors under `color`.

### Bot detections are lost in close distance

If bot detections are lost when multiple bots are in close distance (e.g. during collisions), increase `clipping_tolerance`.

### Calibration is wrong on a field missing some standard lines

If your physical field is missing one of the optional SSL markings (center-to-center line, halfway line, center circle, or penalty-area stretches), the calibration is fed lines that the camera cannot see and the reprojection does not match the field boundary.
In `geometry[X].yml` set the corresponding flag under `optional_field_lines` to `false`:

    optional_field_lines:
      goal2goal: false     # set to false if your field has no end-to-end center line
      halfway: true
      centercircle: true
      penalty: true

### Bottom half of frames looks smeared / blurred (H.264 network source)

H.264 RTSP streams can silently produce corrupted frames on slower or throttled machines. Switch the source to MJPEG, or run on a machine with a real OpenCL GPU.

### Spinnaker camera probe

With Spinnaker available, the build also produces `build/spinnaker_probe`, a binary that creates a dump of a camera's
settings (GenICam node maps) as JSON, including the pixel format the driver will select on that camera.
It never changes camera settings. Stop the `ssl-vision-processor` using the camera first.

    build/spinnaker_probe --list                    # connected cameras
    build/spinnaker_probe --serial <S> -o cam.json  # dump one camera
    build/spinnaker_probe --interfaces              # host NICs/USB controllers, e.g. GigE subnet issues

Attach the output when reporting a camera model the driver handles badly.

### If nothing else helps

Activate `stream: raw_feed: true` in your `config[X].yml` and record the video livestream
with `ffmpeg -protocol_whitelist file,rtp,udp -i python/cam[X].sdp cam[X].mp4`.
Publish the resulting video including your `config[X].yml` and `geometry[X].yml` for further remote analysis in a bug report.
