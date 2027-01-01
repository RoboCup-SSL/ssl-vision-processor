#pragma once
#include "opencl.h"

typedef struct __attribute__ ((packed)) RGB {
	cl_uchar r;
	cl_uchar g;
	cl_uchar b;

	auto operator<=>(const RGB&) const = default;
} RGB;


void gpu_processing_init();

void raw2quad(const RawImage& img, std::shared_ptr<CLImage>* channels);
std::shared_ptr<CLImage> quad2rgba(std::shared_ptr<CLImage>* channels);
void rgba2blobCenter(const std::shared_ptr<CLImage>* channels, std::shared_ptr<CLImage>& flat, std::shared_ptr<CLImage>& gradDot, std::shared_ptr<CLImage>& blobCenter);

void streamQuad(std::shared_ptr<CLImage>* channels);
void streamImage(CLImage& img);
