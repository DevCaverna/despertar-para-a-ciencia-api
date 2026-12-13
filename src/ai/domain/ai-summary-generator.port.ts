export const AI_SUMMARY_GENERATOR_PORT = Symbol('AiSummaryGeneratorPort');

export interface GenerateSummaryInput {
	title: string;
	authors: string[];
	abstract: string;
	publicationDate?: string | null;
	journal?: string | null;
	doi: string;
	url?: string | null;
}

export interface GeneratedSummary {
	summary: string;
	keyPoints: string[];
}

export type AiProviderErrorCode =
	| 'configuration'
	| 'invalid-input'
	| 'invalid-response'
	| 'timeout'
	| 'unavailable';

/**
 * Typed domain error emitted by AI summary generation adapters.
 */
export class AiProviderError extends Error {
	constructor(public readonly code: AiProviderErrorCode) {
		super(`AI provider ${code}.`);
		this.name = 'AiProviderError';
	}
}

export interface AiSummaryGeneratorPort {
	generateSummary(input: GenerateSummaryInput): Promise<GeneratedSummary>;
}
