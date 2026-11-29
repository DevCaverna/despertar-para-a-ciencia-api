import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AcademicWorkModel } from '../models/academic-work.model.js';
import { AcademicWorkRepository } from './academic-work.repository.js';

const source = { id: 'source-id', name: 'Science Journal', issn: '12345678' };

function row(index: number): AcademicWorkModel {
	return {
		id: `work-${index}`,
		doi: `10.1234/work-${index}`,
		title: `Research ${index}`,
		authors: ['Ada Lovelace'],
		abstract: null,
		publicationDate: null,
		journal: null,
		url: null,
		source,
	};
}

describe('AcademicWorkRepository', () => {
	let repository: AcademicWorkRepository;
	let sql: ReturnType<typeof vi.fn>;
	let transaction: ReturnType<typeof vi.fn>;
	let query: ReturnType<typeof vi.fn>;
	let interpolatedValues: unknown[];
	let sqlText: string;

	beforeEach(() => {
		const builder = {
			returnsRow: vi.fn().mockReturnThis(),
			build: vi.fn().mockReturnValue('search-query'),
		};
		sql = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
			sqlText = strings.join('?');
			interpolatedValues = values;
			return builder;
		});
		query = vi
			.fn()
			.mockResolvedValue([{ items: JSON.stringify([row(1)]) }]);
		transaction = vi.fn(
			(operation: (tx: { query: typeof query }) => unknown) =>
				operation({ query }),
		);
		repository = new AcademicWorkRepository({
			database: {
				raw: { sql },
				transaction,
			},
		} as unknown as PrismaService);
	});

	it('searches stored work metadata with parameterized terms and maps the results', async () => {
		await expect(repository.list(1, 10, 'Ada %_')).resolves.toEqual({
			items: [row(1)],
			page: 1,
			perPage: 10,
			hasNextPage: false,
		});
		expect(interpolatedValues).toContain('Ada %_');
		expect(sqlText).toContain('strpos(lower(work.title)');
		expect(sqlText).toContain('unnest(work.authors)');
		expect(sqlText).not.toContain('Ada %_');
		expect(query).toHaveBeenCalledWith('search-query');
		expect(transaction).toHaveBeenCalledOnce();
	});

	it('uses an extra result to report another search page', async () => {
		query.mockResolvedValue([
			{
				items: JSON.stringify(
					Array.from({ length: 11 }, (_, index) => row(index)),
				),
			},
		]);

		const result = await repository.list(2, 10, 'Research');

		expect(result.items).toHaveLength(10);
		expect(result.page).toBe(2);
		expect(result.hasNextPage).toBe(true);
	});

	it('rejects malformed rows returned from the search query', async () => {
		query.mockResolvedValue([
			{ items: JSON.stringify([{ id: 'broken' }]) },
		]);

		await expect(repository.list(1, 10, 'Research')).rejects.toThrow(
			'Academic work search returned an invalid result.',
		);
	});
});
