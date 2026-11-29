# The build machine for ssl-vision-processor's .deb: a stock Ubuntu LTS with
# the distribution's own -dev packages, so the binary links against exactly the
# libraries that release ships. build-deb.sh builds one image per release:
#
#   docker build --build-arg RELEASE=24.04 -t ssl-vision-processor-build:24.04 packaging
#
# Not nix: a package for Ubuntu has to be built against Ubuntu's libraries.

ARG RELEASE=24.04
FROM ubuntu:${RELEASE}

ENV DEBIAN_FRONTEND=noninteractive

# setup.sh's Debian package list, minus its runtime-only and Python packages
# (keep the three in sync: setup.sh, CI's build-apt job, and this). Plus the
# packaging tools: dpkg-dev for dpkg-shlibdeps, which works out the library
# dependencies, and lintian.
RUN apt-get update \
	&& apt-get install -y --no-install-recommends \
		build-essential cmake pkg-config libyaml-cpp-dev ocl-icd-opencl-dev \
		libeigen3-dev libopencv-dev protobuf-compiler libprotobuf-dev \
		libavcodec-dev libavformat-dev libavutil-dev libdc1394-dev \
		dpkg-dev lintian \
	&& rm -rf /var/lib/apt/lists/*
