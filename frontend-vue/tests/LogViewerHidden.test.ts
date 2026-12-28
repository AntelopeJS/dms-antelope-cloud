import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import LogViewer from '../app/components/LogViewer.vue'
import type { SseRequest } from '../app/utils/log-stream'

const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS
const LIMIT_MS = 5 * MINUTE_MS
/** The longest wait the viewer makes between two tries while every stream is taken. */
const RETRY_MS = 30 * SECOND_MS

const SOURCES = {
	environments: [
		{
			id: 'env-production',
			name: 'production',
			services: [
				{ id: 'svc-web', name: 'web' },
				{ id: 'svc-worker', name: 'worker' },
			],
		},
	],
}

interface Stream extends SseRequest {
	isOpen: boolean
}

async function setTab(state: 'hidden' | 'visible'): Promise<void> {
	vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
	document.dispatchEvent(new Event('visibilitychange'))
	await flushPromises()
}

async function mountViewer() {
	const streams: Stream[] = []
	const sources = ref(SOURCES)
	vi.stubGlobal('useApiData', () => ({ data: sources, error: ref(null) }))
	vi.stubGlobal('useApiErrorPresenter', () => ({ resolveError: vi.fn() }))
	vi.stubGlobal('useSessionRecovery', () => ({
		refreshSession: vi.fn(),
		redirectToAuth: vi.fn(),
	}))
	vi.stubGlobal('useDmsRoute', () => ({ query: {} }))
	vi.stubGlobal('useDmsRuntimeConfig', () => ({
		public: { dms: { baseURL: 'http://api.test' } },
	}))
	vi.stubGlobal('openSseStream', (request: SseRequest) => {
		const stream: Stream = {
			...request,
			isOpen: true,
			onEvent: (...event) => {
				if (stream.isOpen) request.onEvent(...event)
			},
			onClose: (reason) => {
				if (!stream.isOpen) return
				stream.isOpen = false
				request.onClose?.(reason)
			},
		}
		streams.push(stream)
		return { close: () => stream.onClose?.('aborted') }
	})
	const wrapper = mount(LogViewer, {
		props: { sourcesUrl: '/logs/sources', streamUrl: '/logs/stream' },
	})
	await flushPromises()

	const latest = (): Stream => {
		const stream = streams.at(-1)
		if (!stream) throw new Error('The viewer opened no stream')
		return stream
	}
	return {
		wrapper,
		sources,
		requested: () =>
			streams.map(({ url }) => {
				const { searchParams } = new URL(url)
				return [searchParams.get('service'), searchParams.get('after')]
			}),
		open: () => streams.filter(({ isOpen }) => isOpen).length,
		async status(status: string, retryMs: number | null = null) {
			latest().onEvent('status', { status, retryMs }, null)
			if (status !== 'live') latest().onClose?.('eof')
			await flushPromises()
		},
		async print(message: string, id: string) {
			const at = '2026-11-10T10:00:00.000Z'
			latest().onEvent(
				'line',
				{ at, level: 'info', message, instance: null },
				id,
			)
			await flushPromises()
		},
		messages: () =>
			['Listening', 'Order paid'].map(
				(message) => wrapper.find('ol').text().split(message).length - 1,
			),
		notice: () => wrapper.find('[data-testid="log-notice"] b').text(),
		isLive: () => wrapper.find('[data-testid="log-live"]').exists(),
	}
}

async function mountLive() {
	const viewer = await mountViewer()
	await viewer.status('live')
	await viewer.print('Listening', '7')
	return viewer
}

async function hideFor(ms: number): Promise<void> {
	await setTab('hidden')
	await vi.advanceTimersByTimeAsync(ms)
}

describe('AntelopeCloudLogViewer in a hidden tab', () => {
	enableAutoUnmount(afterEach)
	beforeEach(() => {
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	it('closes its stream once the tab has been hidden for 5 minutes, and opens none until it shows', async () => {
		const viewer = await mountLive()

		await hideFor(LIMIT_MS - SECOND_MS)
		expect(viewer.open()).toBe(1)
		await vi.advanceTimersByTimeAsync(SECOND_MS)
		expect(viewer.open()).toBe(0)

		await vi.advanceTimersByTimeAsync(60 * MINUTE_MS)
		expect(viewer.requested()).toHaveLength(1)
	})

	it('closes the stream of a tab that was hidden before the page loaded', async () => {
		await setTab('hidden')
		const viewer = await mountLive()

		await vi.advanceTimersByTimeAsync(LIMIT_MS)

		expect(viewer.open()).toBe(0)
	})

	it('keeps its lines and resumes after the last one when the tab shows', async () => {
		const viewer = await mountLive()

		await hideFor(LIMIT_MS)
		await setTab('visible')
		expect(viewer.requested()).toEqual([
			['svc-web', null],
			['svc-web', '7'],
		])
		expect(viewer.messages()).toEqual([1, 0])

		await viewer.status('live')
		await viewer.print('Order paid', '8')
		expect(viewer.messages()).toEqual([1, 1])
		expect(viewer.isLive()).toBe(true)
	})

	it('keeps a stream that sent no line yet, and closes it at the next 5 minutes once one came', async () => {
		const viewer = await mountViewer()
		await viewer.status('live')

		await hideFor(LIMIT_MS)
		expect(viewer.open()).toBe(1)

		await viewer.print('Listening', '7')
		await vi.advanceTimersByTimeAsync(LIMIT_MS)
		expect(viewer.open()).toBe(0)
		expect(viewer.requested()).toHaveLength(1)
	})

	it('stops asking for a stream while every one is taken, and asks again when the tab shows', async () => {
		const viewer = await mountViewer()
		const refuseFor = async (ms: number) => {
			for (let waited = 0; waited < ms; waited += RETRY_MS) {
				await viewer.status('busy', RETRY_MS)
				await vi.advanceTimersByTimeAsync(RETRY_MS)
			}
		}
		await setTab('hidden')
		await refuseFor(LIMIT_MS)
		const asked = viewer.requested().length

		await refuseFor(10 * MINUTE_MS)
		expect(viewer.requested()).toHaveLength(asked)

		await setTab('visible')
		expect(viewer.requested()).toHaveLength(asked + 1)
	})

	it('changes nothing when the tab shows again 4 min 59 s later', async () => {
		const viewer = await mountLive()

		await hideFor(LIMIT_MS - SECOND_MS)
		await setTab('visible')
		await vi.advanceTimersByTimeAsync(10 * MINUTE_MS)

		expect(viewer.requested()).toHaveLength(1)
		expect(viewer.open()).toBe(1)
		expect(viewer.isLive()).toBe(true)
	})

	it('does not say Live on return until the relay does, and says so when every stream is taken by then', async () => {
		const viewer = await mountLive()

		await hideFor(LIMIT_MS)
		await setTab('visible')
		expect(viewer.isLive()).toBe(false)

		await viewer.status('busy', SECOND_MS)
		expect(viewer.isLive()).toBe(false)
		expect(viewer.notice()).toBe('Every log stream of this workspace is taken')
		expect(viewer.messages()).toEqual([1, 0])
	})

	it('opens one stream, of the new service, when the service changes after a return', async () => {
		const viewer = await mountLive()
		await hideFor(LIMIT_MS)
		await setTab('visible')

		await viewer.wrapper
			.findAll('[data-testid="log-services"] button')[1]
			?.trigger('click')
		await flushPromises()

		expect(viewer.requested().slice(2)).toEqual([['svc-worker', null]])
		expect(viewer.open()).toBe(1)
		await vi.advanceTimersByTimeAsync(10 * MINUTE_MS)
		expect(viewer.requested()).toHaveLength(3)
	})

	it('closes the stream of a source that changed while it was paused', async () => {
		const viewer = await mountLive()
		await hideFor(LIMIT_MS)

		viewer.sources.value = {
			environments: [
				{
					id: 'env-qa',
					name: 'qa',
					services: [{ id: 'svc-qa', name: 'web' }],
				},
			],
		}
		await flushPromises()
		await viewer.print('Listening', '1')
		await vi.advanceTimersByTimeAsync(LIMIT_MS)

		expect(viewer.requested().slice(1)).toEqual([['svc-qa', null]])
		expect(viewer.open()).toBe(0)
	})

	it('does not reopen a stream that ended for good while the tab was hidden', async () => {
		const viewer = await mountLive()
		await setTab('hidden')
		await viewer.status('ended')

		await vi.advanceTimersByTimeAsync(LIMIT_MS)
		await setTab('visible')

		expect(viewer.requested()).toHaveLength(1)
		expect(viewer.notice()).toBe('The log stream ended')
	})

	it.each([
		['hidden', MINUTE_MS],
		['paused', LIMIT_MS],
	])(
		'leaves no stream, timer or listener behind when it goes while %s',
		async (_, hiddenMs) => {
			const viewer = await mountLive()
			await hideFor(hiddenMs)
			const removed = vi.spyOn(document, 'removeEventListener')

			viewer.wrapper.unmount()
			expect(viewer.open()).toBe(0)
			expect(vi.getTimerCount()).toBe(0)
			expect(removed.mock.calls.map(([type]) => type)).toContain(
				'visibilitychange',
			)

			await setTab('visible')
			await vi.advanceTimersByTimeAsync(10 * MINUTE_MS)
			expect(viewer.requested()).toHaveLength(1)
		},
	)
})
