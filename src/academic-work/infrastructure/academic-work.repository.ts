import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../prisma/prisma.service.js';
import type { AcademicWorkCandidate } from '../application/academic-work-source.port.js';
import type {
	AcademicWorkModel,
	AcademicWorkPageModel,
} from '../models/academic-work.model.js';

const BATCH_SIZE = 100;

interface AcademicWorkSearchRow {
	id: string;
	doi: string;
	title: string;
	authors: string[];
	abstract: string | null;
	publicationDate: string | null;
	journal: string | null;
	url: string | null;
	source: { id: string; name: string; issn: string };
}

function isAcademicWorkSearchRow(
	value: unknown,
): value is AcademicWorkSearchRow {
	if (!value || typeof value !== 'object') return false;
	const row = value as Record<string, unknown>;
	const source = row.source;
	return (
		typeof row.id === 'string' &&
		typeof row.doi === 'string' &&
		typeof row.title === 'string' &&
		Array.isArray(row.authors) &&
		row.authors.every((author) => typeof author === 'string') &&
		(row.abstract === null || typeof row.abstract === 'string') &&
		(row.publicationDate === null ||
			typeof row.publicationDate === 'string') &&
		(row.journal === null || typeof row.journal === 'string') &&
		(row.url === null || typeof row.url === 'string') &&
		typeof source === 'object' &&
		source !== null &&
		typeof (source as Record<string, unknown>).id === 'string' &&
		typeof (source as Record<string, unknown>).name === 'string' &&
		typeof (source as Record<string, unknown>).issn === 'string'
	);
}

@Injectable()
export class AcademicWorkRepository {
	constructor(private readonly prisma: PrismaService) {}

	async list(
		page: number,
		perPage: number,
		search?: string,
	): Promise<AcademicWorkPageModel> {
		if (search) return this.search(page, perPage, search);

		const items: AcademicWorkModel[] = [];
		for await (const work of this.prisma.database.orm.public.ExternalWork.orderBy(
			[(fields) => fields.createdAt.desc(), (fields) => fields.id.desc()],
		)
			.offset((page - 1) * perPage)
			.limit(perPage + 1)
			.select(
				'id',
				'doi',
				'title',
				'authors',
				'abstract',
				'publicationDate',
				'journal',
				'url',
			)
			.include('source', (source) => source.select('id', 'name', 'issn'))
			.all()) {
			items.push({
				...work,
				authors: [...work.authors],
				source: work.source!,
			});
		}
		return {
			items: items.slice(0, perPage),
			page,
			perPage,
			hasNextPage: items.length > perPage,
		};
	}

	private async search(
		page: number,
		perPage: number,
		search: string,
	): Promise<AcademicWorkPageModel> {
		const query = this.prisma.database.raw.sql`
			SELECT COALESCE(jsonb_agg(
				jsonb_build_object(
					'id', result.id::text,
					'doi', result.doi,
					'title', result.title,
					'authors', result.authors,
					'abstract', result.abstract,
					'publicationDate', result."publicationDate",
					'journal', result.journal,
					'url', result.url,
					'source', jsonb_build_object(
						'id', result."sourceId"::text,
						'name', result."sourceName",
						'issn', result."sourceIssn"
					)
				)
			), '[]'::jsonb)::text AS items
			FROM (
				SELECT
					work.id,
					work.doi,
					work.title,
					work.authors,
					work.abstract,
					work."publicationDate",
					work.journal,
					work.url,
					source.id AS "sourceId",
					source.name AS "sourceName",
					source.issn AS "sourceIssn"
				FROM public."externalWork" AS work
				INNER JOIN public."academicSource" AS source ON source.id = work."sourceId"
				WHERE strpos(lower(work.title), lower(${search})) > 0
					OR strpos(lower(work.doi), lower(${search})) > 0
					OR strpos(lower(work.journal), lower(${search})) > 0
					OR strpos(lower(source.name), lower(${search})) > 0
					OR EXISTS (
						SELECT 1
						FROM unnest(work.authors) AS author
						WHERE strpos(lower(author), lower(${search})) > 0
					)
				ORDER BY work."createdAt" DESC, work.id DESC
				OFFSET ${(page - 1) * perPage}
				LIMIT ${perPage + 1}
			) AS result
		`
			.returnsRow({ items: 'pg/text@1' })
			.build();
		const [row] = await this.prisma.database.transaction((tx) =>
			tx.query(query),
		);
		const results: unknown = JSON.parse(row.items);
		if (
			!Array.isArray(results) ||
			!results.every(isAcademicWorkSearchRow)
		) {
			throw new Error('Academic work search returned an invalid result.');
		}
		const items: AcademicWorkModel[] = results;
		return {
			items: items.slice(0, perPage),
			page,
			perPage,
			hasNextPage: items.length > perPage,
		};
	}

	async get(id: string): Promise<AcademicWorkModel | null> {
		const work = await this.prisma.database.orm.public.ExternalWork.where({
			id,
		})
			.select(
				'id',
				'doi',
				'title',
				'authors',
				'abstract',
				'publicationDate',
				'journal',
				'url',
			)
			.include('source', (source) => source.select('id', 'name', 'issn'))
			.first();
		return work
			? { ...work, authors: [...work.authors], source: work.source! }
			: null;
	}

	async importWorks(
		issn: string,
		name: string,
		candidates: readonly AcademicWorkCandidate[],
	): Promise<number> {
		const database = this.prisma.database;
		const worksByDoi = new Map<string, AcademicWorkCandidate>();
		for (const candidate of candidates) {
			if (!worksByDoi.has(candidate.externalId)) {
				worksByDoi.set(candidate.externalId, candidate);
			}
		}
		// Acquire DOI locks in the same order across concurrent imports.
		const works = [...worksByDoi.values()].sort((a, b) =>
			a.externalId < b.externalId ? -1 : 1,
		);

		return database.transaction(async (tx) => {
			const source = await tx.orm.public.AcademicSource.upsert({
				create: { issn, name },
				update: {},
				conflictOn: { issn },
			});

			let imported = 0;
			for (let offset = 0; offset < works.length; offset += BATCH_SIZE) {
				const batch = works.slice(offset, offset + BATCH_SIZE);
				const insert = database.raw.sql`
					WITH inserted AS (
						INSERT INTO public."externalWork"
							("sourceId", doi, title, authors, abstract, "publicationDate", journal, url)
						SELECT ${source.id}::uuid, "externalId", title, authors, abstract, "publicationDate", journal, url
						FROM ROWS FROM (
							jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) AS (
								"externalId" text, title text, authors text[], abstract text,
								"publicationDate" text, journal text, url text
							)
						) WITH ORDINALITY
						ORDER BY ordinality
						ON CONFLICT (doi) DO NOTHING
						RETURNING doi
					)
					SELECT count(*)::int AS count FROM inserted
				`
					.returnsRow({ count: 'pg/int4@1' })
					.build();
				// oxlint-disable-next-line no-await-in-loop -- Batches share one transaction and must preserve DOI lock order.
				const [row] = await tx.query(insert);
				imported += row.count;
			}
			return imported;
		});
	}
}
