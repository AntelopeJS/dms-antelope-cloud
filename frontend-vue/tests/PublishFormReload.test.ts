import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PublishForm from '../app/components/PublishForm.vue'
import type { PublishSteps } from '../app/types/publishing'
import { dms, installDms, job, step, summary } from './helpers/dms'
import { DONE_STEPS, PROPS } from './helpers/publish-form'

const COMMIT = '4be81a2'.padEnd(40, '0')
const STEPS_URL = `${PROPS.cloudStepsUrl}?environment=preview&commit=${COMMIT}`
const MINUTE_MS = 60_000

const TAGGING = job({
	steps: [
		step('commit', 'done'),
		step('tag', 'running'),
		step('move', 'todo'),
		step('push', 'todo'),
	],
})

/** What the changes summary says while a publish runs: the form is refused, the job is there. */
function whileRunning(running = TAGGING) {
	return summary({
		ready: false,
		refusal: {
			code: 'publish_running',
			message: 'A publish is running. Wait for it to finish.',
		},
		job: running,
	})
}

function pushedMinutesAgo(minutes: number) {
	return job({
		status: 'succeeded',
		steps: DONE_STEPS,
		commit: COMMIT,
		finishedAt: new Date(Date.now() - minutes * MINUTE_MS).toISOString(),
	})
}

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

function dialogTitle(wrapper: ReturnType<typeof mount>): string {
	return wrapper.find('[role="dialog"] h3').text()
}

function stateOf(wrapper: ReturnType<typeof mount>, testid: string): string {
	return (
		wrapper.find(`[data-testid="${testid}"]`).attributes('data-state') ?? ''
	)
}

describe('PublishForm after a reload or a lost connection', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	it('opens the dialog on a publish that runs when the page loads, with the steps it reached', async () => {
		installDms({ data: whileRunning() })
		dms.authFetch.mockResolvedValue({ job: TAGGING })
		const wrapper = mount(PublishForm, { props: PROPS })
		await flushPromises()

		expect(dialogTitle(wrapper)).toBe('Publishing')
		expect(stateOf(wrapper, 'route-step-commit')).toBe('done')
		expect(stateOf(wrapper, 'route-step-tag')).toBe('running')
	})

	it('lets the owner open the progress again after closing the dialog of a publish that runs', async () => {
		installDms({ data: whileRunning() })
		dms.authFetch.mockResolvedValue({ job: TAGGING })
		const wrapper = mount(PublishForm, { props: PROPS })
		await flushPromises()

		await wrapper.find('[role="dialog"] button').trigger('click')
		expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
		await wrapper.find('[data-testid="publish-show"]').trigger('click')

		expect(dialogTitle(wrapper)).toBe('Publishing')
	})

	it('says it is reconnecting while the DMS does not answer, keeps reading, and shows the publish again once it does', async () => {
		installDms({ data: whileRunning() })
		const lost = Object.assign(new Error('fetch failed'), { statusCode: 502 })
		const answers: (Error | { job: typeof TAGGING })[] = [
			...Array.from({ length: 12 }, () => lost),
			{
				job: job({
					steps: [
						step('commit', 'done'),
						step('tag', 'done'),
						step('move', 'running'),
						step('push', 'todo'),
					],
				}),
			},
		]
		dms.authFetch.mockImplementation(async () => {
			const next = answers.length > 1 ? answers.shift() : answers[0]
			if (next instanceof Error) throw next
			return next
		})
		const wrapper = mount(PublishForm, { props: PROPS })
		await flushPromises()
		expect(wrapper.find('[data-testid="publish-reconnecting"]').exists()).toBe(
			false,
		)

		await vi.advanceTimersByTimeAsync(10_000)
		expect(wrapper.find('[data-testid="publish-reconnecting"]').exists()).toBe(
			true,
		)
		expect(wrapper.find('[data-testid="publish-refusal"]').exists()).toBe(false)

		await vi.advanceTimersByTimeAsync(30_000)
		expect(wrapper.find('[data-testid="publish-reconnecting"]').exists()).toBe(
			false,
		)
		expect(stateOf(wrapper, 'route-step-move')).toBe('running')
	})

	it('shows the Cloud steps again when the page loads after the push while AntelopeJS Cloud still deploys', async () => {
		installDms({ data: summary({ job: pushedMinutesAgo(2) }) })
		dms.authFetch.mockResolvedValueOnce(deployment('running'))
		dms.authFetch.mockResolvedValueOnce(deployment('running'))
		dms.authFetch.mockResolvedValue(deployment('live'))
		const wrapper = mount(PublishForm, { props: PROPS })
		await flushPromises()

		expect(dms.authFetch).toHaveBeenCalledWith(STEPS_URL)
		expect(dialogTitle(wrapper)).toBe('Publishing')
		expect(stateOf(wrapper, 'route-cloud-build')).toBe('running')

		await vi.advanceTimersByTimeAsync(4000)
		expect(dialogTitle(wrapper)).toBe('v16 is live on Preview')
	})

	it('stays closed when the page loads after the push and AntelopeJS Cloud already went live', async () => {
		installDms({ data: summary({ job: pushedMinutesAgo(2) }) })
		dms.authFetch.mockResolvedValue(deployment('live'))
		const wrapper = mount(PublishForm, { props: PROPS })
		await flushPromises()
		await vi.advanceTimersByTimeAsync(10_000)

		expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
		expect(dms.authFetch).toHaveBeenCalledTimes(1)
	})

	it('does not follow a publish that pushed more than 20 minutes before the page loaded', async () => {
		installDms({ data: summary({ job: pushedMinutesAgo(21) }) })
		mount(PublishForm, { props: PROPS })
		await flushPromises()
		await vi.advanceTimersByTimeAsync(5000)

		expect(dms.authFetch).not.toHaveBeenCalled()
	})

	it('reads the Cloud steps of the publish it showed again only once, however often the summary is read', async () => {
		const stub = installDms({ data: summary({ job: pushedMinutesAgo(2) }) })
		dms.authFetch.mockResolvedValue(deployment('live'))
		mount(PublishForm, { props: PROPS })
		await flushPromises()

		stub.data.value = summary({ job: pushedMinutesAgo(2) })
		await flushPromises()

		expect(dms.authFetch).toHaveBeenCalledTimes(1)
	})
})
