/*
     Copyright 2024 Felix Weinmann

     Licensed under the Apache License, Version 2.0 (the "License");
     you may not use this file except in compliance with the License.
     You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

     Unless required by applicable law or agreed to in writing, software
     distributed under the License is distributed on an "AS IS" BASIS,
     WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
     See the License for the specific language governing permissions and
     limitations under the License.
 */
#include <yaml-cpp/yaml.h>
#include <sys/stat.h>
#include "log.h"

#include "cl_kernels.h"
#include "Resources.h"
#include "rtpstreamer.h"
#include "config.h"
#include "driver/cameradriver.h"

Resources::Resources(const std::string& configPath) : configPath(configPath) {
	openCl = std::make_shared<OpenCL>();
	gcSocket = std::make_shared<GCSocket>("224.5.23.1", 10003);
	socket = std::make_shared<VisionSocket>("224.5.23.2", 10006);
	perspective = std::make_shared<Perspective>(socket);

	raw2quadKernel = openCl->compile(kernel_raw2quad_cl, camera->format().kernelOptions);
	resampling = openCl->compile(kernel_resampling_cl, camera->format().kernelOptions);
	gradientDot = openCl->compile(kernel_gradientDot_cl);
	satHorizontal = openCl->compile(kernel_satHorizontal_cl);
	satVertical = openCl->compile(kernel_satVertical_cl);
	satBlobCenter = openCl->compile(kernel_satBlobCenter_cl);
	quad2rgbaKernel = openCl->compile(kernel_quad2rgba_cl, camera->format().kernelOptions);
	quad2nv12 = openCl->compile(kernel_quad2nv12_cl, camera->format().kernelOptions);
	rgba2nv12 = openCl->compile(kernel_rgba2nv12_cl);
	f2nv12 = openCl->compile(kernel_f2nv12_cl);
}

void Resources::raw2quad(const RawImage& img, std::shared_ptr<CLImage>* channels) {
	for(int i = 0; i < 4; i++)
		channels[i] = openCl->acquire(&PixelFormat::U8, img.width, img.height, img.name);

	openCl->await(raw2quadKernel, cl::EnqueueArgs(cl::NDRange(img.width, img.height)), img.buffer, channels[0]->image, channels[1]->image, channels[2]->image, channels[3]->image);
}

std::shared_ptr<CLImage> Resources::quad2rgba(std::shared_ptr<CLImage>* channels) {
	std::shared_ptr<CLImage> rgba = openCl->acquire(&PixelFormat::RGBA8, channels[0]->width, channels[0]->height, channels[0]->name);
	openCl->await(quad2rgbaKernel, cl::EnqueueArgs(cl::NDRange(channels[0]->width, channels[0]->height)), channels[0]->image, channels[1]->image, channels[2]->image, channels[3]->image, rgba->image);
	return rgba;
}

void Resources::rgba2blobCenter(const std::shared_ptr<CLImage>* channels, std::shared_ptr<CLImage>& flat, std::shared_ptr<CLImage>& gradDot, std::shared_ptr<CLImage>& blobCenter) {
	cl::NDRange visibleFieldRange(perspective->reprojectedFieldSize[0], perspective->reprojectedFieldSize[1]);
	flat = openCl->acquire(&PixelFormat::RGBA8, perspective->reprojectedFieldSize[0], perspective->reprojectedFieldSize[1], channels[0]->name);
	gradDot = openCl->acquire(&PixelFormat::F32, perspective->reprojectedFieldSize[0], perspective->reprojectedFieldSize[1], channels[0]->name);
	std::shared_ptr<CLImage> gradDotHor = openCl->acquire(&PixelFormat::F32, perspective->reprojectedFieldSize[0], perspective->reprojectedFieldSize[1], channels[0]->name);
	std::shared_ptr<CLImage> gradDotSat = openCl->acquire(&PixelFormat::F32, perspective->reprojectedFieldSize[0], perspective->reprojectedFieldSize[1], channels[0]->name);
	blobCenter = openCl->acquire(&PixelFormat::F32, perspective->reprojectedFieldSize[0], perspective->reprojectedFieldSize[1], channels[0]->name);

	cl::Event e1 = openCl->run(resampling, cl::EnqueueArgs(visibleFieldRange), channels[0]->image, channels[1]->image, channels[2]->image, channels[3]->image, flat->image, perspective->getCLCameraModel(), REPROJECTION_HEIGHT, perspective->fieldScale, perspective->visibleFieldExtent[0], perspective->visibleFieldExtent[2]);
	cl::Event e2 = openCl->run(gradientDot, cl::EnqueueArgs(e1, visibleFieldRange), flat->image, gradDot->image, (int)ceilf(perspective->maxBlobRadius / perspective->fieldScale) / 3);
	cl::Event e3 = openCl->run(satHorizontal, cl::EnqueueArgs(e2, cl::NDRange(perspective->reprojectedFieldSize[1])), gradDot->image, gradDotHor->image);
	cl::Event e4 = openCl->run(satVertical, cl::EnqueueArgs(e3, cl::NDRange(perspective->reprojectedFieldSize[0])), gradDotHor->image, gradDotSat->image);
	openCl->await(satBlobCenter, cl::EnqueueArgs(e4, visibleFieldRange), gradDotSat->image, blobCenter->image, (int)ceilf(perspective->minBlobRadius / perspective->fieldScale));
}

void Resources::streamQuad(std::shared_ptr<CLImage>* channels) {
	std::shared_ptr<RawImage> nv12 = openCl->acquireNV12(channels[0]->width, channels[0]->height);
	openCl->await(quad2nv12, cl::EnqueueArgs(cl::NDRange(channels[0]->width, channels[0]->height)), channels[0]->image, channels[1]->image, channels[2]->image, channels[3]->image, nv12->buffer);
	rtpStreamer.sendFrame(nv12);
}

void Resources::streamImage(CLImage &img) {
	cl::Kernel kernel;
	if(img.format == &PixelFormat::RGBA8) {
		kernel = rgba2nv12;
	} else if(img.format == &PixelFormat::F32) {
		kernel = f2nv12;
	} else {
		WARN("Unimplemented pixel format submitted for streaming.");
		return;
	}

	std::shared_ptr<RawImage> nv12 = openCl->acquireNV12(img.width, img.height);
	openCl->await(kernel, cl::EnqueueArgs(cl::NDRange(img.width, img.height)), img.image, nv12->buffer);
	rtpStreamer.sendFrame(nv12);
}
