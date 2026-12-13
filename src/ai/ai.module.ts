import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

import type { AppConfig } from '../config/config.types.js';
import { AiSummaryService } from './application/ai-summary.service.js';
import { AI_SUMMARY_GENERATOR_PORT } from './domain/ai-summary-generator.port.js';
import { GeminiSummaryAdapter } from './infrastructure/gemini-summary.adapter.js';
import { NoopAiSummaryAdapter } from './infrastructure/noop-ai-summary.adapter.js';

@Module({
	imports: [ConfigModule],
	providers: [
		{
			provide: AI_SUMMARY_GENERATOR_PORT,
			inject: [ConfigService],
			useFactory: (config: ConfigService<AppConfig, true>) => {
				const driver = config.getOrThrow('ai.driver', { infer: true });

				if (driver === 'gemini') {
					return new GeminiSummaryAdapter(
						config.getOrThrow('ai.gemini', { infer: true }),
					);
				}

				if (driver === 'noop') {
					return new NoopAiSummaryAdapter();
				}

				throw new Error('AI_DRIVER must be "gemini" or "noop".');
			},
		},
		AiSummaryService,
	],
	exports: [AiSummaryService],
})
export class AiModule {}
