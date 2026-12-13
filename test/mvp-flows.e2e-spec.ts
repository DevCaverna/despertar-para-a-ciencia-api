import { randomInt, randomUUID } from 'node:crypto';

import { UnauthorizedException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
	ACADEMIC_WORK_SOURCE_PORT,
	type AcademicWorkSourcePort,
} from '../src/academic-work/application/academic-work-source.port.js';
import {
	AI_SUMMARY_GENERATOR_PORT,
	type AiSummaryGeneratorPort,
} from '../src/ai/domain/ai-summary-generator.port.js';
import { AppModule } from '../src/app.module.js';
import { AUTH_PORT } from '../src/auth/domain/auth.port.js';
import type { AuthUser } from '../src/auth/domain/auth.types.js';
import { UserRole } from '../src/auth/domain/user-role.js';
import { configureApplication } from '../src/bootstrap.js';

describe('MVP main editorial flows (e2e)', () => {
	const pool = new Pool({ connectionString: process.env.DATABASE_URL });
	const suffix = randomUUID();
	const issn = String(randomInt(0, 99_999_999)).padStart(8, '0');
	const doi = `10.1234/mvp-${suffix}`;
	const collabEmail = `mvp-collab-${suffix}@example.com`;
	const adminEmail = `mvp-admin-${suffix}@example.com`;
	const emails = [collabEmail, adminEmail];

	let app: NestExpressApplication | undefined;
	let collaboratorId: string;
	let adminId: string;

	const sourceSearch = vi
		.fn<AcademicWorkSourcePort['search']>()
		.mockResolvedValue({
			items: [
				{
					externalId: doi,
					title: 'Quantum Effects in Photosynthesis',
					authors: ['Ada Lovelace', 'Rosalind Franklin'],
					abstract:
						'Experimental evidence of long-lived coherence in photosynthetic complexes.',
					publicationDate: '2025-11',
					journal: 'Journal of Science Communication',
					url: `https://doi.org/${doi}`,
				},
			],
		});

	const generateSummary = vi
		.fn<AiSummaryGeneratorPort['generateSummary']>()
		.mockResolvedValue({
			summary:
				'Resumo auxiliar gerado pela IA apenas para apoio à leitura do trabalho.',
			keyPoints: ['Evidência experimental de coerência quântica'],
		});

	beforeAll(async () => {
		const { rows: users } = await pool.query<{ id: string }>(
			`INSERT INTO public.user (name, email)
			 VALUES ($1, $2), ($3, $4)
			 RETURNING id`,
			['MVP Collaborator', collabEmail, 'MVP Admin', adminEmail],
		);
		collaboratorId = users[0].id;
		adminId = users[1].id;

		const tokenUsers: Record<string, AuthUser> = {
			collaborator: {
				subject: 'firebase-mvp-collab',
				id: collaboratorId,
				email: collabEmail,
				emailVerified: true,
				roles: [UserRole.COLLABORATOR],
			},
			admin: {
				subject: 'firebase-mvp-admin',
				id: adminId,
				email: adminEmail,
				emailVerified: true,
				roles: [UserRole.ADMIN],
			},
		};

		const module = await Test.createTestingModule({ imports: [AppModule] })
			.overrideProvider(AUTH_PORT)
			.useValue({
				validateToken: vi.fn((token: string): Promise<AuthUser> => {
					const resolved = tokenUsers[token];
					if (!resolved) {
						return Promise.reject(
							new UnauthorizedException('Invalid bearer token'),
						);
					}
					return Promise.resolve(resolved);
				}),
			})
			.overrideProvider(ACADEMIC_WORK_SOURCE_PORT)
			.useValue({ search: sourceSearch })
			.overrideProvider(AI_SUMMARY_GENERATOR_PORT)
			.useValue({ generateSummary })
			.compile();

		app = module.createNestApplication<NestExpressApplication>();
		await configureApplication(app);
	});

	afterAll(async () => {
		try {
			await app?.close();
			const authorIds = [collaboratorId, adminId].filter(Boolean);
			if (authorIds.length > 0) {
				await pool.query(
					'DELETE FROM public.post WHERE "authorId" = ANY($1)',
					[authorIds],
				);
			}
			await pool.query(
				'DELETE FROM public."externalWork" WHERE doi = $1',
				[doi],
			);
			await pool.query(
				'DELETE FROM public."academicSource" WHERE issn = $1',
				[issn],
			);
			await pool.query('DELETE FROM public.user WHERE email = ANY($1)', [
				emails,
			]);
		} finally {
			await pool.end();
		}
	});

	it('completes Flow 1: collaborator creates own post, submits, admin approves, and public reads it', async () => {
		const server = app!.getHttpServer();

		const created = await request(server)
			.post('/posts')
			.set('Authorization', 'Bearer collaborator')
			.send({
				title: 'Post autoral MVP',
				content: 'Conteúdo científico escrito pelo colaborador.',
			})
			.expect(201);

		expect(created.body).toMatchObject({
			authorId: collaboratorId,
			externalWorkId: null,
			title: 'Post autoral MVP',
			content: 'Conteúdo científico escrito pelo colaborador.',
			status: 'DRAFT',
		});

		const postId = (created.body as { id: string }).id;

		await request(server).get(`/posts/${postId}`).expect(404);

		const submitted = await request(server)
			.post(`/posts/drafts/${postId}/submit`)
			.set('Authorization', 'Bearer collaborator')
			.expect(200);

		expect(submitted.body).toEqual({
			id: postId,
			status: 'PENDING_REVIEW',
			updatedAt: expect.any(String),
		});

		await request(server).get(`/posts/${postId}`).expect(404);

		const queue = await request(server)
			.get('/posts/review-queue?perPage=100')
			.set('Authorization', 'Bearer admin')
			.expect(200);

		expect(queue.body).toMatchObject({
			items: expect.arrayContaining([
				expect.objectContaining({
					id: postId,
					title: 'Post autoral MVP',
					status: 'PENDING_REVIEW',
				}),
			]),
		});

		const queueDetail = await request(server)
			.get(`/posts/review-queue/${postId}`)
			.set('Authorization', 'Bearer admin')
			.expect(200);

		expect(queueDetail.body).toMatchObject({
			id: postId,
			title: 'Post autoral MVP',
			content: 'Conteúdo científico escrito pelo colaborador.',
			status: 'PENDING_REVIEW',
			externalWork: null,
		});

		const decision = await request(server)
			.patch(`/posts/review-queue/${postId}/decision`)
			.set('Authorization', 'Bearer admin')
			.send({ status: 'PUBLISHED' })
			.expect(200);

		expect(decision.body).toMatchObject({
			id: postId,
			status: 'PUBLISHED',
			publishedAt: expect.any(String),
		});

		const publicList = await request(server)
			.get('/posts?perPage=100')
			.expect(200);

		expect(publicList.body).toMatchObject({
			items: expect.arrayContaining([
				expect.objectContaining({
					id: postId,
					title: 'Post autoral MVP',
				}),
			]),
		});

		const publicDetail = await request(server)
			.get(`/posts/${postId}`)
			.expect(200);

		expect(publicDetail.body).toMatchObject({
			id: postId,
			title: 'Post autoral MVP',
			content: 'Conteúdo científico escrito pelo colaborador.',
			academicSource: null,
		});
	});

	it('completes Flow 2: admin syncs work, collaborator reads AI auxiliary summary without creating a post, writes own draft, submits, admin reviews & publishes, and public reads with academicSource', async () => {
		const server = app!.getHttpServer();

		const synced = await request(server)
			.post('/academic-works/sync')
			.set('Authorization', 'Bearer admin')
			.send({ issn, name: 'Journal of Science Communication' })
			.expect(201);

		expect(synced.body).toEqual({
			found: 1,
			imported: 1,
			ignored: 0,
		});

		const worksList = await request(server)
			.get('/academic-works?perPage=100')
			.set('Authorization', 'Bearer collaborator')
			.expect(200);

		const importedWork = (
			worksList.body as {
				items: Array<{ id: string; doi: string }>;
			}
		).items.find((item) => item.doi === doi);

		expect(importedWork).toBeDefined();
		const externalWorkId = importedWork!.id;

		const workDetail = await request(server)
			.get(`/academic-works/${externalWorkId}`)
			.set('Authorization', 'Bearer collaborator')
			.expect(200);

		expect(workDetail.body).toMatchObject({
			id: externalWorkId,
			doi,
			title: 'Quantum Effects in Photosynthesis',
			abstract:
				'Experimental evidence of long-lived coherence in photosynthetic complexes.',
		});

		const summaryResponse = await request(server)
			.post(`/academic-works/${externalWorkId}/summary`)
			.set('Authorization', 'Bearer collaborator')
			.expect(200);

		expect(summaryResponse.body).toEqual({
			externalWorkId,
			summary:
				'Resumo auxiliar gerado pela IA apenas para apoio à leitura do trabalho.',
			keyPoints: ['Evidência experimental de coerência quântica'],
		});

		const { rows: postsAfterSummary } = await pool.query<{
			count: string;
		}>(
			'SELECT count(*)::text AS count FROM public.post WHERE "externalWorkId" = $1',
			[externalWorkId],
		);
		expect(postsAfterSummary[0].count).toBe('0');

		const createdDraft = await request(server)
			.post('/posts')
			.set('Authorization', 'Bearer collaborator')
			.send({
				title: 'Como a física quântica ajuda as plantas',
				content:
					'Texto autoral escrito pelo colaborador após consultar o trabalho.',
				externalWorkId,
			})
			.expect(201);

		expect(createdDraft.body).toMatchObject({
			authorId: collaboratorId,
			externalWorkId,
			title: 'Como a física quântica ajuda as plantas',
			content:
				'Texto autoral escrito pelo colaborador após consultar o trabalho.',
			status: 'DRAFT',
		});

		const aiPostId = (createdDraft.body as { id: string }).id;

		const updated = await request(server)
			.patch(`/posts/${aiPostId}`)
			.set('Authorization', 'Bearer collaborator')
			.send({
				content: 'Texto revisado e enriquecido pelo colaborador.',
			})
			.expect(200);

		expect(updated.body).toMatchObject({
			id: aiPostId,
			title: 'Como a física quântica ajuda as plantas',
			content: 'Texto revisado e enriquecido pelo colaborador.',
		});

		await request(server).get(`/posts/${aiPostId}`).expect(404);

		await request(server)
			.post(`/posts/drafts/${aiPostId}/submit`)
			.set('Authorization', 'Bearer collaborator')
			.expect(200)
			.expect(({ body }) => {
				expect(body).toMatchObject({
					id: aiPostId,
					status: 'PENDING_REVIEW',
				});
			});

		const reviewDetail = await request(server)
			.get(`/posts/review-queue/${aiPostId}`)
			.set('Authorization', 'Bearer admin')
			.expect(200);

		expect(reviewDetail.body).toMatchObject({
			id: aiPostId,
			title: 'Como a física quântica ajuda as plantas',
			content: 'Texto revisado e enriquecido pelo colaborador.',
			status: 'PENDING_REVIEW',
			externalWork: expect.objectContaining({
				id: externalWorkId,
				doi,
				title: 'Quantum Effects in Photosynthesis',
				abstract:
					'Experimental evidence of long-lived coherence in photosynthetic complexes.',
			}),
		});

		const published = await request(server)
			.patch(`/posts/review-queue/${aiPostId}/decision`)
			.set('Authorization', 'Bearer admin')
			.send({ status: 'PUBLISHED' })
			.expect(200);

		expect(published.body).toMatchObject({
			id: aiPostId,
			status: 'PUBLISHED',
			publishedAt: expect.any(String),
		});

		const publicList = await request(server)
			.get('/posts?perPage=100')
			.expect(200);

		expect(publicList.body).toMatchObject({
			items: expect.arrayContaining([
				expect.objectContaining({
					id: aiPostId,
					title: 'Como a física quântica ajuda as plantas',
				}),
			]),
		});

		const publicDetail = await request(server)
			.get(`/posts/${aiPostId}`)
			.expect(200);

		expect(publicDetail.body).toMatchObject({
			id: aiPostId,
			title: 'Como a física quântica ajuda as plantas',
			content: 'Texto revisado e enriquecido pelo colaborador.',
			academicSource: {
				title: 'Quantum Effects in Photosynthesis',
				journal: 'Journal of Science Communication',
				doi,
				url: `https://doi.org/${doi}`,
			},
		});
	});
});
