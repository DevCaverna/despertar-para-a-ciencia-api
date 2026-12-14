import { describe, expect, it, vi } from 'vitest';

import {
	AiProviderError,
	type AiSummaryGeneratorPort,
	type GenerateSummaryInput,
} from '../domain/ai-summary-generator.port.js';
import { NoopAiSummaryAdapter } from '../infrastructure/noop-ai-summary.adapter.js';
import { AiSummaryService } from './ai-summary.service.js';

const validInput: GenerateSummaryInput = {
	title: 'Study title',
	authors: ['Ada Lovelace'],
	abstract: 'Study abstract.',
	doi: '10.1234/test',
};

describe('AiSummaryService', () => {
	it('delegates valid inputs to the configured port', async () => {
		const generateSummary = vi.fn().mockResolvedValue({
			summary: 'Resumo explicativo gerado.',
			keyPoints: ['Ponto-chave 1', 'Ponto-chave 2'],
		});
		const service = new AiSummaryService({
			generateSummary,
		} satisfies AiSummaryGeneratorPort);

		await expect(service.generateSummary(validInput)).resolves.toEqual({
			summary: 'Resumo explicativo gerado.',
			keyPoints: ['Ponto-chave 1', 'Ponto-chave 2'],
		});
		expect(generateSummary).toHaveBeenCalledWith(validInput);
	});

	it('rejects blank title or abstract before invoking the provider', async () => {
		const generateSummary = vi.fn();
		const service = new AiSummaryService({
			generateSummary,
		} satisfies AiSummaryGeneratorPort);

		await expect(
			service.generateSummary({ ...validInput, abstract: '   ' }),
		).rejects.toEqual(new AiProviderError('invalid-input'));
		expect(generateSummary).not.toHaveBeenCalled();
	});

	it('fails explicitly when using NoopAiSummaryAdapter', async () => {
		const service = new AiSummaryService(new NoopAiSummaryAdapter());

		await expect(service.generateSummary(validInput)).rejects.toEqual(
			new AiProviderError('configuration'),
		);
	});
});
