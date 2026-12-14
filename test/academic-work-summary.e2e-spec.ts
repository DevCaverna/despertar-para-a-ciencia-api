import { randomInt, randomUUID } from 'node:crypto';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
	AI_SUMMARY_GENERATOR_PORT,
	AiProviderError,
	type AiSummaryGeneratorPort,
} from '../src/ai/domain/ai-summary-generator.port.js';
import { AppModule } from '../src/app.module.js';
import { AUTH_PORT } from '../src/auth/domain/auth.port.js';
import { UserRole } from '../src/auth/domain/user-role.js';
import { configureApplication } from '../src/bootstrap.js';

describe('AI auxiliary summary for ExternalWork (e2e)', () => {
	const pool = new Pool({ connectionString: process.env.DATABASE_URL });
	const email = `ai-summary-${randomUUID()}@example.com`;
	const issn = String(randomInt(0, 99_999_999)).padStart(8, '0');
	const dois = [
		`10.1234/${randomUUID()}-with-abstract`,
		`10.1234/${randomUUID()}-no-abstract`,
		`10.1234/${randomUUID()}-ai-failure`,
	];

	let app: NestExpressApplication | undefined;
	let authorId: string;
	let sourceId: string;
	let workWithAbstractId: string;
	let workWithoutAbstractId: string;
	let workForFailureId: string;

	const generateSummary = vi.fn<AiSummaryGeneratorPort['generateSummary']>();

	beforeAll(async () => {
		const { rows: users } = await pool.query<{ id: string }>(
			'INSERT INTO public.user (name, email) VALUES ($1, $2) RETURNING id',
			['AI Summary Reader', email],
		);
		authorId = users[0].id;

		const { rows: sources } = await pool.query<{ id: string }>(
			'INSERT INTO public."academicSource" (name, issn) VALUES ($1, $2) RETURNING id',
			['AI Summary Journal', issn],
		);
		sourceId = sources[0].id;

		const { rows: works } = await pool.query<{ id: string }>(
			`INSERT INTO public."externalWork" ("sourceId", doi, title, authors, abstract)
			 VALUES ($1, $2, 'Work with abstract', ARRAY['Ada Lovelace'], 'Detailed scientific abstract.'),
			        ($1, $3, 'Work without abstract', ARRAY['Grace Hopper'], NULL),
			        ($1, $4, 'Work for failure', ARRAY['Alan Turing'], 'Abstract for timeout scenario.')
			 RETURNING id`,
			[sourceId, dois[0], dois[1], dois[2]],
		);
		workWithAbstractId = works[0].id;
		workWithoutAbstractId = works[1].id;
		workForFailureId = works[2].id;

		const module = await Test.createTestingModule({ imports: [AppModule] })
			.overrideProvider(AUTH_PORT)
			.useValue({
				validateToken: vi.fn((token: string) =>
					Promise.resolve({
						subject: 'firebase-ai-summary-user',
						id: authorId,
						email,
						emailVerified: true,
						roles: [
							token === 'user'
								? UserRole.USER
								: UserRole.COLLABORATOR,
						],
					}),
				),
			})
			.overrideProvider(AI_SUMMARY_GENERATOR_PORT)
			.useValue({ generateSummary })
			.compile();

		app = module.createNestApplication<NestExpressApplication>();
		await configureApplication(app);
	});

	afterAll(async () => {
		try {
			await app?.close();
			if (sourceId) {
				await pool.query(
					'DELETE FROM public."externalWork" WHERE "sourceId" = $1',
					[sourceId],
				);
				await pool.query(
					'DELETE FROM public."academicSource" WHERE id = $1',
					[sourceId],
				);
			}
			if (authorId) {
				await pool.query('DELETE FROM public.user WHERE id = $1', [
					authorId,
				]);
			}
		} finally {
			await pool.end();
		}
	});

	it('generates an auxiliary AI summary without creating or modifying any Post', async () => {
		generateSummary.mockResolvedValueOnce({
			summary: 'Resumo explicativo para apoiar a compreensão do estudo.',
			keyPoints: [
				'Ponto principal do trabalho',
				'Conclusão baseada no resumo',
			],
		});

		const server = app!.getHttpServer();
		const response = await request(server)
			.post(`/academic-works/${workWithAbstractId}/summary`)
			.set('Authorization', 'Bearer collaborator')
			.expect(200);

		expect(response.body).toEqual({
			externalWorkId: workWithAbstractId,
			summary: 'Resumo explicativo para apoiar a compreensão do estudo.',
			keyPoints: [
				'Ponto principal do trabalho',
				'Conclusão baseada no resumo',
			],
		});

		const { rows } = await pool.query<{ count: string }>(
			'SELECT count(*)::text AS count FROM public.post WHERE "externalWorkId" = $1',
			[workWithAbstractId],
		);
		expect(rows[0].count).toBe('0');
	});

	it('enforces role, UUIDv7, existence, abstract, and provider error boundaries', async () => {
		const server = app!.getHttpServer();
		const callsBefore = generateSummary.mock.calls.length;

		await request(server)
			.post(`/academic-works/${workWithAbstractId}/summary`)
			.set('Authorization', 'Bearer user')
			.expect(403);

		await request(server)
			.post(
				'/academic-works/550e8400-e29b-41d4-a716-446655440000/summary',
			)
			.set('Authorization', 'Bearer collaborator')
			.expect(400);

		await request(server)
			.post(
				'/academic-works/019abcde-f000-7000-8000-000000000999/summary',
			)
			.set('Authorization', 'Bearer collaborator')
			.expect(404);

		await request(server)
			.post(`/academic-works/${workWithoutAbstractId}/summary`)
			.set('Authorization', 'Bearer collaborator')
			.expect(422);
		expect(generateSummary).toHaveBeenCalledTimes(callsBefore);

		generateSummary.mockRejectedValueOnce(new AiProviderError('timeout'));
		await request(server)
			.post(`/academic-works/${workForFailureId}/summary`)
			.set('Authorization', 'Bearer collaborator')
			.expect(503);
	});

	it('documents POST /academic-works/{id}/summary and removes /posts/from-academic-work from OpenAPI', () => {
		const document = SwaggerModule.createDocument(
			app!,
			new DocumentBuilder().build(),
		);
		expect(document.paths['/posts/from-academic-work']).toBeUndefined();
		expect(
			document.paths['/academic-works/{id}/summary']?.post?.responses[
				'200'
			],
		).toMatchObject({
			content: {
				'application/json': {
					schema: {
						$ref: '#/components/schemas/AcademicWorkSummaryModel',
					},
				},
			},
		});
	});
});
