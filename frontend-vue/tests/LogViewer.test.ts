import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import LogViewer from '../app/components/LogViewer.vue'
import { LOG_TIME } from '../app/utils/log-line'
import type { SseRequest } from '../app/utils/log-stream'

const SOURCES = {
	environments: [
		{
			id: 'env-preview',
			name: 'preview',
			services: [{ id: 'svc-pw', name: 'web' }],
		},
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

const PROPS = {
	sourcesUrl: '/dms/pages/logs/sources',
	streamUrl: '/dms/pages/logs/stream',
}

function line(message: string, level = 'info') {
	return { at: '2026-11-10T10:00:00.000Z', level, message, instance: 'web-1' }
}

async function mountViewer(
	environment: string,
	answer: { data: typeof SOURCES | null; error?: Error } = { data: SOURCES },
) {
	const requests: SseRequest[] = []
	const sources = ref(answer.data)
	const error = ref(answer.error ?? null)
	vi.stubGlobal('useApiData', () => ({ data: sources, error }))
	vi.stubGlobal('useApiErrorPresenter', () => ({
		resolveError: (failure: Error) => ({ message: failure.message }),
	}))
	const session = {
		refreshSession: vi.fn().mockResolvedValue(true),
		redirectToAuth: vi.fn().mockResolvedValue(undefined),
	}
	vi.stubGlobal('useSessionRecovery', () => session)
	vi.stubGlobal('useDmsRoute', () => ({ query: { environment } }))
	vi.stubGlobal('useDmsRuntimeConfig', () => ({
		public: { dms: { baseURL: 'http://api.test' } },
	}))
	vi.stubGlobal('openSseStream', (request: SseRequest) => {
		requests.push(request)
		return { close: () => undefined }
	})
	const wrapper = mount(LogViewer, { props: PROPS })
	await flushPromises()
	return { wrapper, requests, sources, session }
}

function lines(wrapper: Awaited<ReturnType<typeof mountViewer>>['wrapper']) {
	return wrapper.findAll('[data-testid="log-line"]').map((item) => item.text())
}

describe('AntelopeCloudLogViewer', () => {
	afterEach(() => {
		vi.useRealTimers()
	})

	it('streams the first service of the environment the URL names, and shows its lines live', async () => {
		const { wrapper, requests } = await mountViewer('env-production')

		requests[0]?.onEvent('status', { status: 'live', retryMs: null }, null)
		requests[0]?.onEvent('line', line('Listening on port 3000'), '1')
		await flushPromises()

		expect(requests.map(({ url }) => url)).toEqual([
			'http://api.test/dms/pages/logs/stream?environment=env-production&service=svc-web',
		])
		expect(lines(wrapper)).toHaveLength(1)
		expect(lines(wrapper)[0]).toContain('Listening on port 3000')
		expect(wrapper.find('[data-testid="log-live"]').exists()).toBe(true)
	})

	it('keeps its one stream when the sources answer again with the same environment and service', async () => {
		const { requests, sources } = await mountViewer('env-production')

		sources.value = structuredClone(SOURCES)
		await flushPromises()

		expect(requests).toHaveLength(1)
	})

	it.each([
		[
			'the sources could not be read',
			{ data: null, error: new Error('AntelopeJS Cloud did not answer.') },
			'The environments could not be readAntelopeJS Cloud did not answer.',
		],
		[
			'the project has no environment',
			{ data: { environments: [] } },
			'This project has no environment yetLogs show here once one runs a service.',
		],
		[
			'the environment runs no service',
			{
				data: {
					environments: [{ id: 'env-qa', name: 'qa', services: [] }],
				},
			},
			'qa runs no service yetLogs show here once it runs one.',
		],
	])(
		'says that %s, and does not wait for a line that cannot come',
		async (_, answer, text) => {
			const { wrapper, requests } = await mountViewer('env-qa', answer)

			expect(wrapper.find('[data-testid="log-waiting"]').exists()).toBe(false)
			expect(wrapper.find('[data-testid="log-notice"]').text()).toBe(text)
			expect(requests).toHaveLength(0)
		},
	)

	it('waits without a notice while the sources are on their way', async () => {
		const { wrapper } = await mountViewer('env-production', { data: null })

		expect(wrapper.find('[data-testid="log-waiting"]').exists()).toBe(true)
		expect(wrapper.find('[data-testid="log-notice"]').exists()).toBe(false)
	})

	it('offers a service switch only for an environment that runs more than one service', async () => {
		const production = await mountViewer('env-production')
		const preview = await mountViewer('env-preview')

		expect(
			production.wrapper
				.findAll('[data-testid="log-services"] button')
				.map((one) => one.text()),
		).toEqual(['web', 'worker'])
		expect(preview.wrapper.find('[data-testid="log-services"]').exists()).toBe(
			false,
		)
	})

	it('says it is reconnecting, with the time the stream dropped, once the stream ends without a closing status', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		vi.setSystemTime(new Date(2026, 10, 10, 10, 15, 30))
		const { wrapper, requests } = await mountViewer('env-production')

		requests[0]?.onEvent('line', line('Listening'), '1')
		requests[0]?.onClose?.('eof')
		await flushPromises()

		expect(wrapper.find('[data-testid="log-notice"]').text()).toBe(
			'Reconnecting…Stream dropped at 10:15:30. Missed lines will be replayed.',
		)
		expect(lines(wrapper)).toHaveLength(1)
	})

	it('names the time it really tries again at while every stream is taken, however often and whatever wait is asked for', async () => {
		vi.useFakeTimers()
		vi.setSystemTime(new Date(2026, 10, 10, 10, 15, 30))
		vi.spyOn(Math, 'random').mockReturnValue(0)
		const { wrapper, requests } = await mountViewer('env-production')

		const named: string[] = []
		const opened: string[] = []
		for (const retryMs of [1000, 1000, 1000, 60_000]) {
			const request = requests.at(-1)
			request?.onEvent('status', { status: 'busy', retryMs }, null)
			request?.onClose?.('eof')
			await flushPromises()
			named.push(wrapper.find('[data-testid="log-notice"] p').text())
			await vi.advanceTimersToNextTimerAsync()
			opened.push(`Trying again at ${LOG_TIME.format(new Date())}.`)
		}

		expect(requests).toHaveLength(5)
		expect(named).toEqual(opened)
	})

	it('resumes after the last line once the DMS session that ran out is renewed', async () => {
		vi.useFakeTimers()
		const { wrapper, requests } = await mountViewer('env-production')

		requests[0]?.onEvent('line', line('Listening'), '7')
		requests[0]?.onError?.({ status: 401 })
		requests[0]?.onClose?.('error')
		await flushPromises()
		await vi.advanceTimersByTimeAsync(250)

		expect(requests).toHaveLength(2)
		expect(requests[1]?.url).toContain('&after=7')
		expect(wrapper.find('[data-testid="log-notice"] b').text()).toBe(
			'Reconnecting…',
		)
	})

	it('goes to the sign-in of the DMS when its session cannot be renewed, and does not say AntelopeJS Cloud refused', async () => {
		vi.useFakeTimers()
		const { wrapper, requests, session } = await mountViewer('env-production')
		session.refreshSession.mockResolvedValue(false)

		requests[0]?.onError?.({ status: 401 })
		requests[0]?.onClose?.('error')
		await flushPromises()
		await vi.advanceTimersByTimeAsync(60_000)

		expect(session.redirectToAuth).toHaveBeenCalledOnce()
		expect(wrapper.find('[data-testid="log-notice"]').exists()).toBe(false)
		expect(requests).toHaveLength(1)
	})

	it('says the environment is sleeping', async () => {
		const { wrapper, requests } = await mountViewer('env-production')

		requests[0]?.onEvent('status', { status: 'sleeping', retryMs: null }, null)
		await flushPromises()

		expect(wrapper.find('[data-testid="log-notice"]').text()).toContain(
			'production is sleeping',
		)
	})

	it('says no line matches the search and level, and Clear filters brings the lines back', async () => {
		const { wrapper, requests } = await mountViewer('env-production')
		requests[0]?.onEvent('line', line('Listening on port 3000'), '1')
		requests[0]?.onEvent('line', line('Payment failed', 'error'), '2')
		await flushPromises()

		await wrapper.find('input[aria-label="Search lines"]').setValue('timeout')
		await wrapper
			.findAll('[aria-label="Level"] button')
			.find((button) => button.text() === 'Error')
			?.trigger('click')
		const noMatch = wrapper.find('[data-testid="log-no-match"]').text()
		await wrapper
			.findAll('button')
			.find((button) => button.text() === 'Clear filters')
			?.trigger('click')

		expect(noMatch).toContain('No lines match "timeout" at Error.')
		expect(lines(wrapper)).toHaveLength(2)
	})

	it('goes to the newest line when Follow is turned back on, before another line arrives', async () => {
		const { wrapper, requests } = await mountViewer('env-production')
		const list = wrapper.find('ol').element
		Object.defineProperty(list, 'scrollHeight', { value: 500 })
		const follow = wrapper
			.findAll('button')
			.find((button) => button.text() === 'Follow')

		await follow?.trigger('click')
		requests[0]?.onEvent('line', line('Listening on port 3000'), '1')
		await flushPromises()
		const whileOff = list.scrollTop
		await follow?.trigger('click')
		await flushPromises()

		expect([whileOff, list.scrollTop]).toEqual([0, 500])
	})
})
