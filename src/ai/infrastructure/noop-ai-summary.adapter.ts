import { Injectable } from '@nestjs/common';

import {
	AiProviderError,
	type AiSummaryGeneratorPort,
	type GenerateSummaryInput,
	type GeneratedSummary,
} from '../domain/ai-summary-generator.port.js';

/**
 * Fallback AI adapter used when `AI_DRIVER=noop` is active.
 */
@Injectable()
export class NoopAiSummaryAdapter implements AiSummaryGeneratorPort {
	generateSummary(_input: GenerateSummaryInput): Promise<GeneratedSummary> {
		return Promise.reject(new AiProviderError('configuration'));
	}
}
