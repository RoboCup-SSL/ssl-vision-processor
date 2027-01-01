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
#pragma once


#include "match.h"
#include "udpsocket.h"
#include "vision/ssl_vision_detection.pb.h"

float atan2_fast(float y, float x);


class BallHypothesis {
public:
	BallHypothesis(const Match* blob);

	virtual void recalcPostColorCalib();

	void addToDetectionFrame(SSL_DetectionFrame* detection);

	const Match* blob;
	Eigen::Vector2f pos = {0, 0};
	float score = 1.0f;

private:
	void calcColorScore();
};


class BotHypothesis {
public:
	BotHypothesis(const Match* a, const Match* b, const Match* c, const Match* d, const Match* e);

	[[nodiscard]] bool isClipping(const BotHypothesis& other) const;

	[[nodiscard]] bool isClipping(const BallHypothesis& ball) const;

	void addToDetectionFrame(SSL_DetectionFrame* detection);

	virtual void recalcPostColorCalib() = 0;

	const Match* blobs[5];
	Eigen::Vector2f pos = {0, 0};
	float orientation = 0;
	float score = 1.0f;
	float offsetScore = 1.0f;
	int botId = -1;
	int blobAmount = 0;

private:
	inline void calcPos();

	inline void calcOffsetScore();
};


class DetectionBotHypothesis: public BotHypothesis {
public:
	DetectionBotHypothesis(const Match* a, const Match* b, const Match* c, const Match* d, const Match* e);

	void recalcPostColorCalib() override;

private:
	inline void calcBotId();
};


class TrackedBotHypothesis: public BotHypothesis {
public:
	TrackedBotHypothesis(const TrackingState& tracked, const Eigen::Vector3f& trackedPosition, const Match* a, const Match* b, const Match* c, const Match* d, const Match* e);

	void recalcPostColorCalib() override;

private:
	inline void calcTrackingScore();

	const float trackedScore;
	const Eigen::Vector3f trackedPosition;
};
