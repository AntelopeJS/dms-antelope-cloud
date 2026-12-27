import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import LogViewer from '../app/components/LogViewer.vue'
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

async function mountViewer(environment: string) {
	const requests: SseRequest[] = []
	const sources = ref(SOURCES)
	vi.stubGlobal('useApiData', () => ({ data: sources }))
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
	return { wrapper, requests, sources }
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
