import type { Server } from 'node:http';

import type { INestApplication } from '@nestjs/common';
import { ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest';

import { AuthService } from '../auth/application/auth.service.js';
import { UserRole } from '../auth/domain/user-role.js';
import { AuthGuard } from '../auth/presentation/auth.guard.js';
import { AcademicWorkController } from './academic-work.controller.js';
import { AcademicWorkService } from './application/academic-work.service.js';

const actor = {
	subject: 'firebase-user',
	id: '019abcde-f000-7000-8000-000000000001',
	email: 'author@example.com',
	roles: [UserRole.COLLABORATOR],
	emailVerified: true,
};
const workId = '019abcde-f000-7000-8000-000000000003';

describe('AcademicWorkController', () => {
	let app: INestApplication;
	const list = vi.fn();
	const get = vi.fn();
	const sync = vi.fn();
	const generateSummary = vi.fn();
	const validateToken = vi.fn();

	beforeAll(async () => {
		const module = await Test.createTestingModule({
			controllers: [AcademicWorkController],
			providers: [
				Reflector,
				{
					provide: AcademicWorkService,
					useValue: { list, get, sync, generateSummary },
				},
				{ provide: AuthService, useValue: { validateToken } },
				{ provide: 'APP_GUARD', useClass: AuthGuard },
			],
		}).compile();
		app = module.createNestApplication();
		app.useGlobalPipes(
			new ValidationPipe({
				whitelist: true,
				forbidNonWhitelisted: true,
				transform: true,
			}),
		);
		await app.init();
	});

	beforeEach(() => {
		vi.clearAllMocks();
		validateToken.mockResolvedValue(actor);
		generateSummary.mockResolvedValue({
			externalWorkId: workId,
			summary: 'Resumo auxiliar explicativo.',
			keyPoints: ['Ponto 1'],
		});
	});

	afterAll(async () => {
		await app.close();
	});

	it('requires authentication and COLLABORATOR or ADMIN role for auxiliary AI summary', async () => {
		const server = app.getHttpServer() as Server;

		await request(server)
			.post(`/academic-works/${workId}/summary`)
			.expect(401);

		validateToken.mockResolvedValueOnce({
			...actor,
			roles: [UserRole.USER],
		});
		await request(server)
			.post(`/academic-works/${workId}/summary`)
			.set('Authorization', 'Bearer valid-token')
			.expect(403);

		await request(server)
			.post(
				'/academic-works/550e8400-e29b-41d4-a716-446655440000/summary',
			)
			.set('Authorization', 'Bearer valid-token')
			.expect(400);

		expect(generateSummary).not.toHaveBeenCalled();

		await request(server)
			.post(`/academic-works/${workId}/summary`)
			.set('Authorization', 'Bearer valid-token')
			.expect(200, {
				externalWorkId: workId,
				summary: 'Resumo auxiliar explicativo.',
				keyPoints: ['Ponto 1'],
			});
		expect(generateSummary).toHaveBeenCalledWith(actor, workId);

		const admin = { ...actor, roles: [UserRole.ADMIN] };
		validateToken.mockResolvedValueOnce(admin);
		await request(server)
			.post(`/academic-works/${workId}/summary`)
			.set('Authorization', 'Bearer valid-token')
			.expect(200);
		expect(generateSummary).toHaveBeenCalledWith(admin, workId);
	});
});
