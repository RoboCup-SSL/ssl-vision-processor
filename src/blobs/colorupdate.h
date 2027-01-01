#pragma once
#include <list>
#include "hypothesis.h"

void updateColors(const std::list<std::unique_ptr<BotHypothesis>>& bestBotModels, const std::list<std::unique_ptr<BallHypothesis>>& ballCandidates);
