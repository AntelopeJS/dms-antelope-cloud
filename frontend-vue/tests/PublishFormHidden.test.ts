import {
	enableAutoUnmount,
	flushPromises,
	mount,
	type VueWrapper,
} from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PublishForm from '../app/components/PublishForm.vue'
import type { PublishJob, PublishSteps } from '../app/types/publishing'
import { dms, installDms, job, step, summary } from './helpers/dms'
import { DONE_STEPS, form, PROPS } from './helpers/publish-form'

const MINUTE_MS = 60_000
const POLL_MS = 2000
const COMMIT = '4be81a2'.padEnd(40, '0')
const RUNNING = job()
const PUSHED = job({
	status: 'succeeded',
	steps: DONE_STEPS,
	commit: COMMIT,
	finishedAt: '2026-11-05T10:00:05.000Z',
})

function deployment(outcome: 'running' | 'live'): PublishSteps {
	return {
		state: 'following',
		deploymentId: 'dep-preview-6',
		deploymentUrl: '/modules/antelope-cloud/deployment/dep-preview-6',
		steps: [
			{ id: 'provision', status: 'skipped' },
			{ id: 'build', status: outcome === 'live' ? 'done' : 'running' },
			{ id: 'health', status: outcome === 'live' ? 'done' : 'todo' },
			{ id: 'switch', status: outcome === 'live' ? 'done' : 'todo' },
		],
		outcome,
		failure: null,
	}
}

/** What the DMS answers from now on; a test changes it as the publish moves. */
interface Server {
	posted: PublishJob
	job: PublishJob | null
	steps: () => PublishSteps | Promise<PublishSteps>
}

function serve(overrides: Partial<Server> = {}): Server {
	const server: Server = {
		posted: PUSHED,
		job: PUSHED,
		steps: () => deployment('running'),
		...overrides,
	}
	dms.authFetch.mockImplementation(
		async (url: string, options?: { method?: string }) => {
			if (options?.method === 'POST') return { job: server.posted }
			if (url === PROPS.statusUrl) return { job: server.job }
			return server.steps()
		},
	)
	return server
}

function cloudReads(): number {
	return dms.authFetch.mock.calls.filter(([url]) =>
		String(url).startsWith(PROPS.cloudStepsUrl),
	).length
}

async function setTab(state: 'hidden' | 'visible'): Promise<void> {
	vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
	document.dispatchEvent(new Event('visibilitychange'))
	await flushPromises()
}

async function publish(): Promise<VueWrapper> {
	const wrapper = mount(PublishForm, { props: PROPS })
	await form(wrapper).message.setValue('Go')
	await wrapper.find('form').trigger('submit')
	await flushPromises()
	return wrapper
}

function heading(wrapper: VueWrapper): string {
	return wrapper.find('[role="dialog"] h3').text()
}

describe('PublishForm in a hidden tab', () => {
	enableAutoUnmount(afterEach)
	beforeEach(() => {
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	it('reads no Cloud step during 5 minutes hidden, then once on return and every 2 s again', async () => {
		installDms({ data: summary() })
		serve()
		await publish()
		const before = cloudReads()

		await setTab('hidden')
		await vi.advanceTimersByTimeAsync(5 * MINUTE_MS)
		expect(cloudReads() - before).toBe(0)

		await setTab('visible')
		expect(cloudReads() - before).toBe(1)
		await vi.advanceTimersByTimeAsync(3 * POLL_MS)
		expect(cloudReads() - before).toBe(4)
	})

	it('says the version is live after one read when the tab returns past the 20 minutes', async () => {
		installDms({ data: summary() })
		const server = serve()
		const wrapper = await publish()
		const before = cloudReads()

		await setTab('hidden')
		server.steps = () => deployment('live')
		await vi.advanceTimersByTimeAsync(25 * MINUTE_MS)
		await setTab('visible')

		expect(cloudReads() - before).toBe(1)
		expect(heading(wrapper)).toBe('v16 is live on Preview')
		expect(wrapper.find('[data-testid="publish-cloud-lost"]').exists()).toBe(
			false,
		)
		await vi.advanceTimersByTimeAsync(5 * POLL_MS)
		expect(cloudReads() - before).toBe(1)
	})

	it('gives up after one read when the tab returns past the 20 minutes and AntelopeJS Cloud still deploys', async () => {
		installDms({ data: summary() })
		serve()
		const wrapper = await publish()
		const before = cloudReads()

		await setTab('hidden')
		await vi.advanceTimersByTimeAsync(25 * MINUTE_MS)
		await setTab('visible')
		await vi.advanceTimersByTimeAsync(5 * POLL_MS)

		expect(cloudReads() - before).toBe(1)
		expect(wrapper.find('[data-testid="publish-cloud-lost"] b').text()).toBe(
			'AntelopeJS Cloud is still deploying after 20 minutes.',
		)
	})

	it('sees the push end while hidden, and follows the deployment on return even if the DMS forgot the publish', async () => {
		installDms({ data: summary() })
		const server = serve({ posted: RUNNING, job: RUNNING })
		const wrapper = await publish()

		await setTab('hidden')
		server.job = PUSHED
		await vi.advanceTimersByTimeAsync(MINUTE_MS)
		server.job = null
		await vi.advanceTimersByTimeAsync(MINUTE_MS)
		expect(dms.refreshPageBlocks).toHaveBeenCalledTimes(1)
		expect(cloudReads()).toBe(0)

		await setTab('visible')
		expect(cloudReads()).toBe(1)
		await vi.advanceTimersByTimeAsync(POLL_MS)
		expect(cloudReads()).toBe(2)
		expect(wrapper.find('[data-testid="publish-interrupted"]').exists()).toBe(
			false,
		)
		expect(heading(wrapper)).toBe('Publishing')
	})

	it('rests after the first read when the page loads hidden during a deployment, and follows it on return', async () => {
		const finishedAt = new Date(Date.now() - 2 * MINUTE_MS).toISOString()
		installDms({ data: summary({ job: { ...PUSHED, finishedAt } }) })
		const server = serve()
		await setTab('hidden')
		const wrapper = mount(PublishForm, { props: PROPS })
		await vi.advanceTimersByTimeAsync(5 * MINUTE_MS)
		expect(cloudReads()).toBe(1)

		server.steps = () => deployment('live')
		await setTab('visible')
		expect(cloudReads()).toBe(2)
		expect(heading(wrapper)).toBe('v16 is live on Preview')
	})

	it('keeps one read every 2 s after the tab hid and showed during a read', async () => {
		installDms({ data: summary() })
		const server = serve()
		await publish()
		let answer: (steps: PublishSteps) => void = () => undefined
		server.steps = () =>
			new Promise((resolve) => {
				answer = resolve
			})
		await vi.advanceTimersByTimeAsync(POLL_MS)
		const before = cloudReads()

		await setTab('hidden')
		await vi.advanceTimersByTimeAsync(3 * POLL_MS)
		await setTab('visible')
		server.steps = () => deployment('running')
		answer(deployment('running'))
		await flushPromises()
		expect(cloudReads() - before).toBe(0)

		await vi.advanceTimersByTimeAsync(5 * POLL_MS)
		expect(cloudReads() - before).toBe(5)
	})

	it('counts no failed read for the time hidden', async () => {
		installDms({ data: summary() })
		const server = serve()
		const wrapper = await publish()
		server.steps = () => Promise.reject(new Error('502'))
		await vi.advanceTimersByTimeAsync(3 * POLL_MS)

		await setTab('hidden')
		await vi.advanceTimersByTimeAsync(5 * MINUTE_MS)
		await setTab('visible')
		expect(wrapper.find('[data-testid="publish-cloud-lost"]').exists()).toBe(
			false,
		)

		await vi.advanceTimersByTimeAsync(POLL_MS)
		expect(wrapper.find('[data-testid="publish-cloud-lost"] b').text()).toBe(
			'The AntelopeJS Cloud steps could not be read.',
		)
	})

	it('reads nothing on return about a publish that another one replaced while hidden', async () => {
		const stub = installDms({ data: summary() })
		const server = serve()
		await publish()
		await setTab('hidden')
		await vi.advanceTimersByTimeAsync(MINUTE_MS)
		const before = cloudReads()

		const next = job({ id: 'job-2' })
		server.job = next
		stub.data.value = summary({ job: next })
		await flushPromises()
		await setTab('visible')
		await vi.advanceTimersByTimeAsync(5 * POLL_MS)

		expect(cloudReads()).toBe(before)
	})

	it('reads nothing when the tab shows after the form is gone', async () => {
		installDms({ data: summary() })
		serve()
		const wrapper = await publish()
		await setTab('hidden')
		await vi.advanceTimersByTimeAsync(MINUTE_MS)
		const before = cloudReads()

		wrapper.unmount()
		await setTab('visible')
		await vi.advanceTimersByTimeAsync(5 * POLL_MS)

		expect(cloudReads()).toBe(before)
	})
})
