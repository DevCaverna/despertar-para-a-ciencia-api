import { randomUUID } from 'node:crypto';

import { UnauthorizedException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { AUTH_PORT } from '../src/auth/domain/auth.port.js';
import type { AuthUser } from '../src/auth/domain/auth.types.js';
import { UserRole } from '../src/auth/domain/user-role.js';
import { configureApplication } from '../src/bootstrap.js';

const DUMMY_UUIDV7 = '019abcde-f000-7000-8000-000000000001';

describe('Authentication and RBAC matrix (e2e)', () => {
	const pool = new Pool({ connectionString: process.env.DATABASE_URL });
	const suffix = randomUUID();
	const userEmail = `rbac-user-${suffix}@example.com`;
	const collaboratorEmail = `rbac-collab-${suffix}@example.com`;
	const adminEmail = `rbac-admin-${suffix}@example.com`;
	const emails = [userEmail, collaboratorEmail, adminEmail];

	let app: NestExpressApplication | undefined;
	let userId: string;
	let collaboratorId: string;
	let adminId: string;

	beforeAll(async () => {
		const { rows: users } = await pool.query<{ id: string }>(
			`INSERT INTO public.user (name, email)
			 VALUES ($1, $2), ($3, $4), ($5, $6)
			 RETURNING id`,
			[
				'RBAC User',
				userEmail,
				'RBAC Collaborator',
				collaboratorEmail,
				'RBAC Admin',
				adminEmail,
			],
		);
		userId = users[0].id;
		collaboratorId = users[1].id;
		adminId = users[2].id;

		const tokenUsers: Record<string, AuthUser> = {
			user: {
				subject: 'firebase-rbac-user',
				id: userId,
				email: userEmail,
				emailVerified: true,
				roles: [UserRole.USER],
			},
			collaborator: {
				subject: 'firebase-rbac-collaborator',
				id: collaboratorId,
				email: collaboratorEmail,
				emailVerified: true,
				roles: [UserRole.COLLABORATOR],
			},
			admin: {
				subject: 'firebase-rbac-admin',
				id: adminId,
				email: adminEmail,
				emailVerified: true,
				roles: [UserRole.ADMIN],
			},
		};

		const authPort = {
			validateToken: vi.fn((token: string): Promise<AuthUser> => {
				if (token === 'invalid-token' || token === 'expired-token') {
					return Promise.reject(
						new UnauthorizedException('Invalid bearer token'),
					);
				}
				const resolved = tokenUsers[token];
				if (!resolved) {
					return Promise.reject(
						new UnauthorizedException('Invalid bearer token'),
					);
				}
				return Promise.resolve(resolved);
			}),
			getUserByEmail: vi.fn().mockResolvedValue(null),
			getUserByUid: vi.fn().mockResolvedValue(null),
			markEmailVerified: vi.fn().mockResolvedValue(undefined),
			setUserClaims: vi.fn().mockResolvedValue(undefined),
			enableUser: vi.fn().mockResolvedValue(undefined),
			disableUser: vi.fn().mockResolvedValue(undefined),
			revokeSessions: vi.fn().mockResolvedValue(undefined),
		};

		const module = await Test.createTestingModule({ imports: [AppModule] })
			.overrideProvider(AUTH_PORT)
			.useValue(authPort)
			.compile();

		app = module.createNestApplication<NestExpressApplication>();
		await configureApplication(app);
	});

	afterAll(async () => {
		try {
			await app?.close();
			await pool.query('DELETE FROM public.user WHERE email = ANY($1)', [
				emails,
			]);
		} finally {
			await pool.end();
		}
	});

	it('rejects unauthenticated, invalid, and expired tokens with 401 on protected routes', async () => {
		const server = app!.getHttpServer();

		await Promise.all([
			request(server).get('/users/profile').expect(401),
			request(server).get('/users').expect(401),
			request(server)
				.post('/academic-works/sync')
				.send({ issn: '12345678', name: 'Journal' })
				.expect(401),
			request(server).get('/academic-works').expect(401),
			request(server)
				.post('/posts')
				.send({ title: 'Title', content: 'Content' })
				.expect(401),
			request(server).get('/posts/drafts').expect(401),
			request(server)
				.post('/posts/from-academic-work')
				.send({ externalWorkId: DUMMY_UUIDV7 })
				.expect(401),
			request(server).get('/posts/review-queue').expect(401),
			request(server)
				.patch(`/posts/review-queue/${DUMMY_UUIDV7}/decision`)
				.send({ status: 'PUBLISHED' })
				.expect(401),
		]);

		await Promise.all([
			request(server)
				.get('/users/profile')
				.set('Authorization', 'Bearer invalid-token')
				.expect(401),
			request(server)
				.get('/posts/drafts')
				.set('Authorization', 'Bearer invalid-token')
				.expect(401),
			request(server)
				.get('/posts/review-queue')
				.set('Authorization', 'Bearer invalid-token')
				.expect(401),
			request(server)
				.get('/users')
				.set('Authorization', 'Bearer invalid-token')
				.expect(401),
			request(server)
				.get('/users/profile')
				.set('Authorization', 'Bearer expired-token')
				.expect(401),
			request(server)
				.get('/posts/drafts')
				.set('Authorization', 'Bearer expired-token')
				.expect(401),
			request(server)
				.get('/posts/review-queue')
				.set('Authorization', 'Bearer expired-token')
				.expect(401),
			request(server)
				.get('/users')
				.set('Authorization', 'Bearer expired-token')
				.expect(401),
		]);

		const publicPosts = await request(server).get('/posts').expect(200);
		expect(publicPosts.body).toHaveProperty('items');
	});

	it('restricts USER role to profile endpoints and denies editorial and admin routes with 403', async () => {
		const server = app!.getHttpServer();
		const auth = 'Bearer user';

		await request(server)
			.get('/users/profile')
			.set('Authorization', auth)
			.expect(200);

		await Promise.all([
			request(server)
				.get('/users')
				.set('Authorization', auth)
				.expect(403),
			request(server)
				.patch(`/users/${collaboratorId}/roles`)
				.set('Authorization', auth)
				.send({ roles: [UserRole.COLLABORATOR] })
				.expect(403),
			request(server)
				.patch(`/users/${collaboratorId}/status`)
				.set('Authorization', auth)
				.send({ active: false })
				.expect(403),
			request(server)
				.post('/academic-works/sync')
				.set('Authorization', auth)
				.send({ issn: '12345678', name: 'Journal' })
				.expect(403),
			request(server)
				.get('/academic-works')
				.set('Authorization', auth)
				.expect(403),
			request(server)
				.post('/posts')
				.set('Authorization', auth)
				.send({ title: 'T', content: 'C' })
				.expect(403),
			request(server)
				.get('/posts/drafts')
				.set('Authorization', auth)
				.expect(403),
			request(server)
				.post('/posts/from-academic-work')
				.set('Authorization', auth)
				.send({ externalWorkId: DUMMY_UUIDV7 })
				.expect(403),
			request(server)
				.get('/posts/review-queue')
				.set('Authorization', auth)
				.expect(403),
			request(server)
				.patch(`/posts/review-queue/${DUMMY_UUIDV7}/decision`)
				.set('Authorization', auth)
				.send({ status: 'PUBLISHED' })
				.expect(403),
		]);
	});

	it('allows COLLABORATOR on editorial routes while denying ADMIN-only routes with 403', async () => {
		const server = app!.getHttpServer();
		const auth = 'Bearer collaborator';

		await Promise.all([
			request(server)
				.get('/posts/drafts')
				.set('Authorization', auth)
				.expect(200),
			request(server)
				.get('/academic-works')
				.set('Authorization', auth)
				.expect(200),
			request(server)
				.get('/users')
				.set('Authorization', auth)
				.expect(403),
			request(server)
				.patch(`/users/${userId}/roles`)
				.set('Authorization', auth)
				.send({ roles: [UserRole.ADMIN] })
				.expect(403),
			request(server)
				.patch(`/users/${userId}/status`)
				.set('Authorization', auth)
				.send({ active: false })
				.expect(403),
			request(server)
				.post('/academic-works/sync')
				.set('Authorization', auth)
				.send({ issn: '12345678', name: 'Journal' })
				.expect(403),
			request(server)
				.get('/posts/review-queue')
				.set('Authorization', auth)
				.expect(403),
			request(server)
				.get(`/posts/review-queue/${DUMMY_UUIDV7}`)
				.set('Authorization', auth)
				.expect(403),
			request(server)
				.patch(`/posts/review-queue/${DUMMY_UUIDV7}/decision`)
				.set('Authorization', auth)
				.send({ status: 'PUBLISHED' })
				.expect(403),
		]);
	});

	it('allows ADMIN on administrative and editorial routes', async () => {
		const server = app!.getHttpServer();
		const auth = 'Bearer admin';

		await Promise.all([
			request(server)
				.get('/users')
				.set('Authorization', auth)
				.expect(200),
			request(server)
				.get('/posts/review-queue')
				.set('Authorization', auth)
				.expect(200),
			request(server)
				.get('/academic-works')
				.set('Authorization', auth)
				.expect(200),
			request(server)
				.get('/posts/drafts')
				.set('Authorization', auth)
				.expect(200),
		]);
	});
});
