import { Inject, Injectable } from '@nestjs/common';

import {
	AI_SUMMARY_GENERATOR_PORT,
	AiProviderError,
	type AiSummaryGeneratorPort,
	type GenerateSummaryInput,
	type GeneratedSummary,
} from '../domain/ai-summary-generator.port.js';

/**
 * Application service mediating AI-assisted auxiliary summary generation through {@link AiSummaryGeneratorPort}.
 */
@Injectable()
export class AiSummaryService {
	constructor(
		@Inject(AI_SUMMARY_GENERATOR_PORT)
		private readonly generator: AiSummaryGeneratorPort,
	) {}

	async generateSummary(
		input: GenerateSummaryInput,
	): Promise<GeneratedSummary> {
		if (!input.title.trim() || !input.abstract.trim()) {
			throw new AiProviderError('invalid-input');
		}

		return this.generator.generateSummary(input);
	}
}
