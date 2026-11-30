This release has two programs, packaged separately: the **SSL Vision Processor GUI**, and **`ssl-vision-processor`**, which does the camera processing. Install either or both.

- `ssl-vision-processor-gui` `.tar.gz`: the GUI with its user guide, for any 64-bit Linux. Start with the [quick start](https://github.com/RoboCup-SSL/ssl-vision-processor/blob/master/gui/README.md#quick-start).
- `ssl-vision-processor-gui_*.deb`: the same GUI for Ubuntu, which can also run it as a service.
- `ssl-vision-processor_*-ubuntu<release>_amd64.deb`: `ssl-vision-processor` for Ubuntu 24.04 or 26.04 (take your release's), with one service per camera. FOSS camera drivers only: V4L (webcams, capture cards) and FireWire. Without a GPU's OpenCL driver it runs on the CPU, which doesn't work yet on 26.04: there it needs a GPU's driver. See [its packaging notes](https://github.com/RoboCup-SSL/ssl-vision-processor/blob/master/packaging/README.md).
- `SHA256SUMS`: check your download with `sha256sum --check --ignore-missing SHA256SUMS`.
