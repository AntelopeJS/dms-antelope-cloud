import { ref, type Ref } from 'vue'
import { vi } from 'vitest'
import type {
	ChangesSummary,
	ChangedFile,
	PublishJob,
	PublishStep,
} from '../../app/types/publishing'

/** The DMS globals the module's components call, replaced for a test. */
export const dms = {
	useApiData: vi.fn(),
	authFetch: vi.fn(),
	refreshPageBlocks: vi.fn(),
	registerHeaderAction: vi.fn(),
	registerSidePanel: vi.fn(),
}

export interface ApiDataStub {
	data: Ref<unknown>
	error: Ref<unknown>
	refresh: ReturnType<typeof vi.fn>
}

/** Installs the DMS globals; every read answers `data`, or fails with `error`. */
export function installDms(
	answer: { data?: unknown; error?: unknown } = {},
): ApiDataStub {
	const stub: ApiDataStub = {
		data: ref(answer.data ?? null),
		error: ref(answer.error ?? null),
		refresh: vi.fn().mockResolvedValue(undefined),
	}
	dms.useApiData.mockReturnValue(stub)
	dms.refreshPageBlocks.mockResolvedValue(undefined)
	vi.stubGlobal('useApiData', dms.useApiData)
	vi.stubGlobal('useAuthFetch', () => ({ $authFetch: dms.authFetch }))
	vi.stubGlobal('refreshPageBlocks', dms.refreshPageBlocks)
	vi.stubGlobal('registerHeaderAction', dms.registerHeaderAction)
	vi.stubGlobal('registerSidePanel', dms.registerSidePanel)
	return stub
}

export function file(
	kind: ChangedFile['kind'],
	path: string,
	additions: number | null = 1,
	deletions: number | null = 0,
): ChangedFile {
	return { kind, path, additions, deletions }
}

export function step(
	id: PublishStep['id'],
	state: PublishStep['state'],
	log = '',
): PublishStep {
	return { id, state, title: `title ${id}`, detail: `detail ${id}`, log }
}

export function job(overrides: Partial<PublishJob> = {}): PublishJob {
	return {
		id: 'job-1',
		status: 'running',
		version: { number: 16, tag: 'release/v16', name: 'Version 16' },
		environment: 'preview',
		steps: [
			step('commit', 'todo'),
			step('tag', 'todo'),
			step('move', 'todo'),
			step('push', 'todo'),
		],
		failure: null,
		startedAt: '2026-11-05T10:00:00.000Z',
		finishedAt: null,
		...overrides,
	}
}

export function summary(
	overrides: Partial<ChangesSummary> = {},
): ChangesSummary {
	return {
		ready: true,
		refusal: null,
		branch: 'develop',
		since: { number: 15, tag: 'release/v15', name: 'Version 15' },
		pending: null,
		files: [file('modified', 'src/a.ts', 2, 1)],
		totals: { files: 1, additions: 2, deletions: 1 },
		nextVersion: { number: 16, tag: 'release/v16' },
		environments: [
			{
				name: 'preview',
				branch: 'env/preview',
				commit: 'a'.repeat(40),
				version: 15,
			},
		],
		job: null,
		...overrides,
	}
}
