import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	NotFoundException,
	ServiceUnavailableException,
	UnprocessableEntityException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { mockUser } from '../../test/mocks/auth.mock.js';
import { AiProviderError } from '../ai/domain/ai-draft-generator.port.js';
import { UserRole } from '../auth/domain/user-role.js';
import { PostStatus } from './domain/post-status.js';
import type { Post } from './domain/post.js';
import { PostService } from './post.service.js';

const authorId = '019abcde-f000-7000-8000-000000000001';
const postId = '019abcde-f000-7000-8000-000000000002';
const externalWorkId = '019abcde-f000-7000-8000-000000000003';
const draft: Post = {
	id: postId,
	authorId,
	externalWorkId: null,
	title: 'Título original',
	content: 'Conteúdo original',
	status: PostStatus.DRAFT,
	rejectionReason: null,
	publishedAt: null,
	createdAt: '2026-10-02T12:00:00.000Z',
	updatedAt: '2026-10-02T12:00:00.000Z',
};

const sampleWork = {
	id: externalWorkId,
	sourceId: '019abcde-f000-7000-8000-000000000004',
	doi: '10.1234/example',
	title: 'Original research',
	authors: ['Ada Lovelace'],
	abstract: 'Study abstract.',
	publicationDate: '2026-01',
	journal: 'Science Journal',
	url: 'https://example.com/article',
	createdAt: '2026-10-01T12:00:00.000Z',
	updatedAt: '2026-10-01T12:00:00.000Z',
};

describe('PostService', () => {
	const actor = mockUser({ id: authorId, roles: [UserRole.COLLABORATOR] });
	let create: ReturnType<typeof vi.fn>;
	let first: ReturnType<typeof vi.fn>;
	let reviewFirst: ReturnType<typeof vi.fn>;
	let workFirst: ReturnType<typeof vi.fn>;
	let workWhere: ReturnType<typeof vi.fn>;
	let updateAll: ReturnType<typeof vi.fn>;
	let where: ReturnType<typeof vi.fn>;
	let externalWorkFirst: ReturnType<typeof vi.fn>;
	let query: Record<string, ReturnType<typeof vi.fn>>;
	let offset: ReturnType<typeof vi.fn>;
	let limit: ReturnType<typeof vi.fn>;
	let all: ReturnType<typeof vi.fn>;
	let getProfile: ReturnType<typeof vi.fn>;
	let generateDraft: ReturnType<typeof vi.fn>;
	let service: PostService;

	beforeEach(() => {
		create = vi.fn();
		first = vi.fn();
		reviewFirst = vi.fn();
		workFirst = vi.fn();
		workWhere = vi.fn(() => ({ select: () => ({ first: workFirst }) }));
		updateAll = vi.fn();
		all = vi.fn(() => [draft]);
		query = {};
		query.where = vi.fn(() => query);
		query.orderBy = vi.fn(() => query);
		query.offset = vi.fn(() => query);
		query.limit = vi.fn(() => query);
		query.select = vi.fn(() => query);
		query.include = vi.fn((relation: string) =>
			relation === 'author' ? { ...query, first: reviewFirst } : query,
		);
		query.all = all;
		query.first = first;
		query.updateAll = updateAll;
		limit = query.limit;
		offset = query.offset;
		where = vi.fn(() => query);
		externalWorkFirst = vi.fn();
		getProfile = vi.fn().mockResolvedValue({ id: authorId, active: true });
		generateDraft = vi.fn().mockResolvedValue({
			title: 'Título gerado',
			content: 'Conteúdo gerado',
		});
		service = new PostService(
			{
				database: {
					orm: {
						public: {
							Post: { create, first, where },
							ExternalWork: {
								first: externalWorkFirst,
								where: workWhere,
							},
						},
					},
				},
			} as never,
			{ getProfile } as never,
			{ t: vi.fn((key: string) => key) } as never,
			{ generateDraft } as never,
		);
	});

	it('returns the original academic citation only for derived published posts', async () => {
		first.mockResolvedValue({
			id: postId,
			title: draft.title,
			content: draft.content,
			publishedAt: draft.createdAt,
			author: null,
			externalWork: {
				title: 'Trabalho acadêmico original',
				doi: '10.1234/original',
				journal: null,
				url: null,
				source: { name: 'Journal from Crossref ISSN catalog' },
			},
		});

		await expect(service.getPublished(postId)).resolves.toEqual({
			id: postId,
			title: draft.title,
			content: draft.content,
			publishedAt: draft.createdAt,
			author: null,
			academicSource: {
				title: 'Trabalho acadêmico original',
				journal: 'Journal from Crossref ISSN catalog',
				doi: '10.1234/original',
				url: null,
			},
		});
		expect(query.include).toHaveBeenCalledWith(
			'externalWork',
			expect.any(Function),
		);

		first.mockResolvedValue({
			id: postId,
			title: draft.title,
			content: draft.content,
			publishedAt: draft.createdAt,
			author: null,
			externalWork: null,
		});
		await expect(service.getPublished(postId)).resolves.toMatchObject({
			academicSource: null,
		});
	});

	it('allows an administrator to create a draft', async () => {
		create.mockResolvedValue(draft);
		await expect(
			service.createDraft(
				mockUser({ id: authorId, roles: [UserRole.ADMIN] }),
				{
					title: draft.title,
					content: draft.content,
				},
			),
		).resolves.toEqual(draft);
	});

	it('submits only the validated draft content and returns confirmation', async () => {
		first.mockResolvedValue(draft);
		updateAll.mockResolvedValue([
			{ ...draft, status: PostStatus.PENDING_REVIEW },
		]);
		await expect(service.submitDraft(actor, postId)).resolves.toEqual({
			id: postId,
			status: PostStatus.PENDING_REVIEW,
			updatedAt: draft.updatedAt,
		});
		expect(where).toHaveBeenCalledWith({
			id: postId,
			authorId,
			status: PostStatus.DRAFT,
			title: draft.title,
			content: draft.content,
		});
		expect(updateAll).toHaveBeenCalledWith({
			status: PostStatus.PENDING_REVIEW,
			updatedAt: expect.any(String),
		});
	});

	it('returns only the linked academic work metadata in the protected review detail', async () => {
		const admin = mockUser({ roles: [UserRole.ADMIN] });
		const work = {
			id: '019abcde-f000-7000-8000-000000000003',
			title: 'Original academic work',
			authors: ['Emmy Noether'],
			journal: 'Academic Review',
			publicationDate: '2026-09',
			abstract: 'Original abstract.',
			doi: '10.1234/example',
			url: 'https://example.org/article',
		};
		reviewFirst.mockResolvedValue({
			...draft,
			status: PostStatus.PENDING_REVIEW,
			author: null,
			externalWorkId: work.id,
		});
		workFirst.mockResolvedValue(work);

		await expect(
			service.getReviewQueuePost(admin, postId),
		).resolves.toEqual({
			id: postId,
			title: draft.title,
			content: draft.content,
			createdAt: draft.createdAt,
			updatedAt: draft.updatedAt,
			author: null,
			status: PostStatus.PENDING_REVIEW,
			externalWork: work,
		});
		expect(where).toHaveBeenCalledExactlyOnceWith({
			id: postId,
			status: PostStatus.PENDING_REVIEW,
		});
		expect(workWhere).toHaveBeenCalledExactlyOnceWith({ id: work.id });
	});

	it.each([PostStatus.PUBLISHED, PostStatus.REJECTED])(
		'atomically limits a %s decision to a pending post and sets its date',
		async (status) => {
			const admin = mockUser({ roles: [UserRole.ADMIN] });
			updateAll.mockImplementation((changes: Partial<Post>) => [
				{ ...draft, ...changes },
			]);
			const updated = await service.decideReview(admin, postId, status);
			expect(getProfile).toHaveBeenCalledWith(admin);
			expect(where).toHaveBeenCalledExactlyOnceWith({
				id: postId,
				status: PostStatus.PENDING_REVIEW,
			});
			expect(updateAll).toHaveBeenCalledExactlyOnceWith({
				status,
				updatedAt: expect.any(String),
				publishedAt:
					status === PostStatus.PUBLISHED ? updated.updatedAt : null,
			});
			expect(updated.status).toBe(status);
		},
	);

	it.each([
		{ name: 'regular user', roles: [UserRole.USER] },
		{ name: 'collaborator', roles: [UserRole.COLLABORATOR] },
		{ name: 'actor without roles', roles: [] },
	])(
		'rejects a %s from every reviewer operation before querying posts',
		async ({ roles }) => {
			const unauthorizedActor = mockUser({ roles });

			await expect(
				service.listReviewQueue(unauthorizedActor, 1, 20),
			).rejects.toBeInstanceOf(ForbiddenException);
			await expect(
				service.getReviewQueuePost(unauthorizedActor, postId),
			).rejects.toBeInstanceOf(ForbiddenException);
			await expect(
				service.decideReview(
					unauthorizedActor,
					postId,
					PostStatus.PUBLISHED,
				),
			).rejects.toBeInstanceOf(ForbiddenException);

			expect(getProfile).not.toHaveBeenCalled();
			expect(where).not.toHaveBeenCalled();
			expect(first).not.toHaveBeenCalled();
			expect(workWhere).not.toHaveBeenCalled();
		},
	);

	it('requires an active local profile for every reviewer operation', async () => {
		getProfile.mockRejectedValue(new ForbiddenException());
		const admin = mockUser({ roles: [UserRole.ADMIN] });

		await expect(
			service.listReviewQueue(admin, 1, 20),
		).rejects.toBeInstanceOf(ForbiddenException);
		await expect(
			service.getReviewQueuePost(admin, postId),
		).rejects.toBeInstanceOf(ForbiddenException);
		await expect(
			service.decideReview(admin, postId, PostStatus.REJECTED),
		).rejects.toBeInstanceOf(ForbiddenException);

		expect(getProfile).toHaveBeenCalledTimes(3);
		expect(where).not.toHaveBeenCalled();
		expect(first).not.toHaveBeenCalled();
		expect(workWhere).not.toHaveBeenCalled();
	});

	it('distinguishes a missing post from a post already decided', async () => {
		const admin = mockUser({ roles: [UserRole.ADMIN] });
		updateAll.mockResolvedValue([]);
		first
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({ ...draft, status: PostStatus.PUBLISHED });
		await expect(
			service.decideReview(admin, postId, PostStatus.REJECTED),
		).rejects.toBeInstanceOf(NotFoundException);
		await expect(
			service.decideReview(admin, postId, PostStatus.REJECTED),
		).rejects.toBeInstanceOf(ConflictException);
	});

	it('rejects insufficient persisted content without writing', async () => {
		first.mockResolvedValue({ ...draft, content: ' \n ' });
		await expect(service.submitDraft(actor, postId)).rejects.toBeInstanceOf(
			BadRequestException,
		);
		expect(updateAll).not.toHaveBeenCalled();
	});

	it('reports a conflict when the validated version changed before submission', async () => {
		first.mockResolvedValue(draft);
		updateAll.mockResolvedValue([]);
		await expect(service.submitDraft(actor, postId)).rejects.toBeInstanceOf(
			ConflictException,
		);
	});

	it('rejects a regular user before writing a draft', async () => {
		await expect(
			service.createDraft(
				mockUser({ id: authorId, roles: [UserRole.USER] }),
				{
					title: draft.title,
					content: draft.content,
				},
			),
		).rejects.toBeInstanceOf(ForbiddenException);
		expect(getProfile).not.toHaveBeenCalled();
		expect(create).not.toHaveBeenCalled();
	});

	it('queries only the requested page of the authenticated author’s drafts', async () => {
		await expect(service.listDrafts(actor, 3, 10)).resolves.toEqual([
			draft,
		]);
		expect(where).toHaveBeenCalledWith({
			authorId,
			status: PostStatus.DRAFT,
		});
		expect(offset).toHaveBeenCalledWith(20);
		expect(limit).toHaveBeenCalledWith(10);
	});

	it('rejects pages whose offset cannot be represented as a safe integer', async () => {
		await expect(
			service.listDrafts(actor, Number.MAX_SAFE_INTEGER, 100),
		).rejects.toBeInstanceOf(BadRequestException);
		expect(where).not.toHaveBeenCalled();
	});

	it('loads only an owned draft for editing', async () => {
		first.mockResolvedValue(draft);
		await expect(service.getDraft(actor, postId)).resolves.toEqual(draft);
		first.mockResolvedValueOnce({ ...draft, authorId: 'other-author' });
		await expect(service.getDraft(actor, postId)).rejects.toBeInstanceOf(
			ForbiddenException,
		);
		first.mockResolvedValueOnce({ ...draft, status: PostStatus.PUBLISHED });
		await expect(service.getDraft(actor, postId)).rejects.toBeInstanceOf(
			ConflictException,
		);
	});

	it('does not allow a regular user to edit a draft', async () => {
		await expect(
			service.updateDraft(mockUser({ roles: [UserRole.USER] }), postId, {
				title: 'Alteração',
			}),
		).rejects.toBeInstanceOf(ForbiddenException);
		expect(first).not.toHaveBeenCalled();
	});

	it('creates a draft using the authenticated local profile as author', async () => {
		create.mockResolvedValue(draft);
		const body = {
			title: draft.title,
			content: draft.content,
			authorId: 'forged-author',
			status: PostStatus.PUBLISHED,
		};

		await expect(service.createDraft(actor, body)).resolves.toEqual(draft);
		expect(getProfile).toHaveBeenCalledWith(actor);
		expect(create).toHaveBeenCalledWith({
			authorId,
			title: draft.title,
			content: draft.content,
			status: PostStatus.DRAFT,
		});
	});

	it('associates a draft with an existing academic work', async () => {
		externalWorkFirst.mockResolvedValue({ id: externalWorkId });
		create.mockResolvedValue({ ...draft, externalWorkId });

		await expect(
			service.createDraft(actor, {
				title: draft.title,
				content: draft.content,
				externalWorkId,
			}),
		).resolves.toMatchObject({ externalWorkId });
		expect(externalWorkFirst).toHaveBeenCalledWith({ id: externalWorkId });
		expect(create).toHaveBeenCalledWith({
			authorId,
			title: draft.title,
			content: draft.content,
			status: PostStatus.DRAFT,
			externalWorkId,
		});
	});

	it('rejects a draft association with an unknown academic work', async () => {
		externalWorkFirst.mockResolvedValue(null);

		await expect(
			service.createDraft(actor, {
				title: draft.title,
				content: draft.content,
				externalWorkId,
			}),
		).rejects.toBeInstanceOf(NotFoundException);
		expect(create).not.toHaveBeenCalled();
	});

	it('does not create a post without an active local profile', async () => {
		getProfile.mockRejectedValue(new ForbiddenException());

		await expect(
			service.createDraft(actor, {
				title: 'Título',
				content: 'Conteúdo',
			}),
		).rejects.toBeInstanceOf(ForbiddenException);
		expect(create).not.toHaveBeenCalled();
	});

	it('updates only supplied fields of an owned draft', async () => {
		first.mockResolvedValue(draft);
		updateAll.mockResolvedValue([{ ...draft, title: 'Novo título' }]);

		await expect(
			service.updateDraft(actor, postId, { title: 'Novo título' }),
		).resolves.toMatchObject({ title: 'Novo título' });
		expect(where).toHaveBeenCalledWith({
			id: postId,
			authorId,
			status: PostStatus.DRAFT,
		});
		expect(updateAll).toHaveBeenCalledWith({
			title: 'Novo título',
			updatedAt: expect.any(String),
		});
	});

	it('replaces or clears the academic source on an owned draft', async () => {
		first.mockResolvedValue(draft);
		externalWorkFirst.mockResolvedValue({ id: externalWorkId });
		updateAll.mockResolvedValue([{ ...draft, externalWorkId }]);

		await expect(
			service.updateDraft(actor, postId, { externalWorkId }),
		).resolves.toMatchObject({ externalWorkId });
		expect(updateAll).toHaveBeenLastCalledWith({
			externalWorkId,
			updatedAt: expect.any(String),
		});

		updateAll.mockResolvedValue([{ ...draft, externalWorkId: null }]);
		await expect(
			service.updateDraft(actor, postId, { externalWorkId: null }),
		).resolves.toMatchObject({ externalWorkId: null });
		expect(updateAll).toHaveBeenLastCalledWith({
			externalWorkId: null,
			updatedAt: expect.any(String),
		});
	});

	it.each([UserRole.COLLABORATOR, UserRole.ADMIN])(
		'rejects %s editing another author’s draft',
		async (role) => {
			first.mockResolvedValue({ ...draft, authorId: 'another-author' });

			await expect(
				service.updateDraft({ ...actor, roles: [role] }, postId, {
					content: 'Alteração',
				}),
			).rejects.toBeInstanceOf(ForbiddenException);
			expect(where).not.toHaveBeenCalled();
		},
	);

	it.each([
		PostStatus.PENDING_REVIEW,
		PostStatus.PUBLISHED,
		PostStatus.REJECTED,
	])('rejects editing a %s post', async (status) => {
		first.mockResolvedValue({
			...draft,
			status,
		});

		await expect(
			service.updateDraft(actor, postId, { content: 'Alteração' }),
		).rejects.toBeInstanceOf(ConflictException);
		expect(where).not.toHaveBeenCalled();
	});

	it('rejects an inactive profile on all draft operations', async () => {
		getProfile.mockRejectedValue(new ForbiddenException());
		await expect(service.listDrafts(actor, 1, 20)).rejects.toBeInstanceOf(
			ForbiddenException,
		);
		await expect(service.getDraft(actor, postId)).rejects.toBeInstanceOf(
			ForbiddenException,
		);
		await expect(
			service.updateDraft(actor, postId, { title: 'Alteração' }),
		).rejects.toBeInstanceOf(ForbiddenException);
		expect(first).not.toHaveBeenCalled();
		expect(where).not.toHaveBeenCalled();
	});

	it('rejects a status change between the ownership check and update', async () => {
		first.mockResolvedValue(draft);
		updateAll.mockResolvedValue([]);

		await expect(
			service.updateDraft(actor, postId, { content: 'Alteração' }),
		).rejects.toBeInstanceOf(ConflictException);
	});

	it('rejects missing posts and empty updates', async () => {
		first.mockResolvedValue(null);
		await expect(
			service.updateDraft(actor, postId, { title: 'Novo título' }),
		).rejects.toBeInstanceOf(NotFoundException);
		await expect(
			service.updateDraft(actor, postId, {}),
		).rejects.toBeInstanceOf(BadRequestException);
		expect(where).not.toHaveBeenCalled();
	});

	it('generates a DRAFT post linked to the selected ExternalWork', async () => {
		const linkedDraft = { ...draft, externalWorkId };
		externalWorkFirst.mockResolvedValue(sampleWork);
		create.mockResolvedValue(linkedDraft);

		await expect(
			service.generateDraftFromWork(actor, externalWorkId),
		).resolves.toEqual(linkedDraft);
		expect(aiCallInput()).toEqual({
			title: sampleWork.title,
			authors: sampleWork.authors,
			abstract: sampleWork.abstract,
			publicationDate: sampleWork.publicationDate,
			journal: sampleWork.journal,
			doi: sampleWork.doi,
			url: sampleWork.url,
		});
		expect(create).toHaveBeenCalledWith({
			authorId,
			externalWorkId,
			title: 'Título gerado',
			content: 'Conteúdo gerado',
			status: PostStatus.DRAFT,
		});

		function aiCallInput(): unknown {
			return generateDraft.mock.calls[0]?.[0];
		}
	});

	it('rejects regular users, missing works, and works without an abstract before calling AI', async () => {
		await expect(
			service.generateDraftFromWork(
				mockUser({ roles: [UserRole.USER] }),
				externalWorkId,
			),
		).rejects.toBeInstanceOf(ForbiddenException);
		expect(externalWorkFirst).not.toHaveBeenCalled();

		externalWorkFirst.mockResolvedValueOnce(null);
		await expect(
			service.generateDraftFromWork(actor, externalWorkId),
		).rejects.toBeInstanceOf(NotFoundException);

		externalWorkFirst.mockResolvedValueOnce({
			...sampleWork,
			abstract: null,
		});
		await expect(
			service.generateDraftFromWork(actor, externalWorkId),
		).rejects.toBeInstanceOf(UnprocessableEntityException);
		expect(generateDraft).not.toHaveBeenCalled();
	});

	it('allows generating multiple DRAFT posts linked to the same ExternalWork', async () => {
		const secondDraft = {
			...draft,
			id: '019abcde-f000-7000-8000-000000000099',
			externalWorkId,
		};
		externalWorkFirst.mockResolvedValue(sampleWork);
		create
			.mockResolvedValueOnce({ ...draft, externalWorkId })
			.mockResolvedValueOnce(secondDraft);

		await expect(
			service.generateDraftFromWork(actor, externalWorkId),
		).resolves.toMatchObject({ id: draft.id, externalWorkId });
		await expect(
			service.generateDraftFromWork(actor, externalWorkId),
		).resolves.toMatchObject({ id: secondDraft.id, externalWorkId });
		expect(generateDraft).toHaveBeenCalledTimes(2);
		expect(create).toHaveBeenCalledTimes(2);
	});

	it('maps AI provider failures to ServiceUnavailableException without creating a post', async () => {
		externalWorkFirst.mockResolvedValue(sampleWork);
		generateDraft.mockRejectedValueOnce(new AiProviderError('timeout'));

		await expect(
			service.generateDraftFromWork(actor, externalWorkId),
		).rejects.toBeInstanceOf(ServiceUnavailableException);
		expect(create).not.toHaveBeenCalled();
	});
});
