import { type MaybeRefOrGetter, ref, type Ref, toValue, watch } from 'vue'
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
	onPageBlocksRefresh: vi.fn(),
	registerHeaderAction: vi.fn(),
	registerSidePanel: vi.fn(),
}

export interface ApiDataStub {
	data: Ref<unknown>
	error: Ref<unknown>
	refresh: ReturnType<typeof vi.fn>
	clear: ReturnType<typeof vi.fn>
	loggedIn: Ref<boolean>
	/** Whether the publish side panel is open. */
	isPanelOpen: Ref<boolean>
}

/** What a routed read answers for a URL; throwing makes the read fail. */
export type ApiRoute = (url: URL) => unknown

/** The URLs the routed reads asked, in order. */
export const routedReads: string[] = []

function routeOf(
	routes: Readonly<Record<string, ApiRoute>>,
	url: string | null | undefined,
): ApiRoute | undefined {
	if (url == null) return undefined
	const { pathname } = new URL(url, 'http://dms.test')
	return Object.hasOwn(routes, pathname) ? routes[pathname] : undefined
}

function routedStub(
	source: MaybeRefOrGetter<string | null | undefined>,
	routes: Readonly<Record<string, ApiRoute>>,
): ApiDataStub {
	const stub: ApiDataStub = {
		data: ref(null),
		error: ref(null),
		refresh: vi.fn().mockResolvedValue(undefined),
		clear: vi.fn(),
		loggedIn: ref(true),
		isPanelOpen: ref(false),
	}
	watch(
		() => toValue(source),
		(url) => {
			const route = routeOf(routes, url)
			if (url == null || !route) return
			routedReads.push(url)
			try {
				stub.data.value = route(new URL(url, 'http://dms.test'))
				stub.error.value = null
			} catch (error) {
				stub.error.value = error
			}
		},
		{ immediate: true },
	)
	return stub
}

/**
 * Installs the DMS globals. A read of a URL whose path `routes` names answers
 * what its route returns, again each time the URL changes; every other read
 * answers `data`, or fails with `error`.
 */
export function installDms(
	answer: {
		data?: unknown
		error?: unknown
		routes?: Record<string, ApiRoute>
	} = {},
): ApiDataStub {
	const stub: ApiDataStub = {
		data: ref(answer.data ?? null),
		error: ref(answer.error ?? null),
		refresh: vi.fn().mockResolvedValue(undefined),
		clear: vi.fn(),
		loggedIn: ref(answer.loggedIn ?? true),
		isPanelOpen: ref(false),
	}
	const routes = answer.routes ?? {}
	routedReads.length = 0
	dms.useApiData.mockImplementation(
		(source: MaybeRefOrGetter<string | null | undefined>) =>
			routeOf(routes, toValue(source)) ? routedStub(source, routes) : stub,
	)
	dms.refreshPageBlocks.mockResolvedValue(undefined)
	vi.stubGlobal('useApiData', dms.useApiData)
	vi.stubGlobal('useDmsUserSession', () => ({ loggedIn: stub.loggedIn }))
	vi.stubGlobal('useSidePanel', () => ({ isOpen: stub.isPanelOpen }))
	vi.stubGlobal('useAuthFetch', () => ({ $authFetch: dms.authFetch }))
	vi.stubGlobal('refreshPageBlocks', dms.refreshPageBlocks)
	vi.stubGlobal('onPageBlocksRefresh', dms.onPageBlocksRefresh)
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
		commit: null,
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
