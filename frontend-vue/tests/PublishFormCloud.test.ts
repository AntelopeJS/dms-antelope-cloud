import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PublishForm from '../app/components/PublishForm.vue'
import type { PublishSteps } from '../app/types/publishing'
import { dms, installDms, job, step, summary } from './helpers/dms'
import { DONE_STEPS, form, PROPS } from './helpers/publish-form'

describe('PublishForm AntelopeJS Cloud steps', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	const COMMIT = '4be81a2'.padEnd(40, '0')
	const PUSHED = job({
		status: 'succeeded',
		steps: DONE_STEPS,
		commit: COMMIT,
		finishedAt: '2026-11-05T10:00:05.000Z',
	})
	const STEPS_URL = `${PROPS.cloudStepsUrl}?environment=preview&commit=${COMMIT}`
	const NEXT_VERSION = { number: 17, tag: 'release/v17', name: 'Version 17' }
	const NEXT_RUNNING = job({
		id: 'job-2',
		version: NEXT_VERSION,
		steps: [
			step('commit', 'running'),
			step('tag', 'todo'),
			step('move', 'todo'),
			step('push', 'todo'),
		],
	})
	const NEXT_COMMIT = 'c0ffee1'.padEnd(40, '0')
	const NEXT_PUSHED = job({
		id: 'job-2',
		status: 'succeeded',
		version: NEXT_VERSION,
		steps: DONE_STEPS,
		commit: NEXT_COMMIT,
	})
	const NEXT_STEPS_URL = `${PROPS.cloudStepsUrl}?environment=preview&commit=${NEXT_COMMIT}`
	const UNREACHABLE: PublishSteps = {
		state: 'unavailable',
		reason: 'unreachable',
		message:
			'AntelopeJS Cloud did not answer, so its deployment cannot be followed here. Open Deployments to see it.',
	}

	function following(
		outcome: 'running' | 'live' | 'failed',
		failure: {
			title: string
			visitors: string
			buildLogUrl: string | null
		} | null = null,
	): PublishSteps {
		return {
			state: 'following',
			deploymentId: 'dep-preview-6',
			deploymentUrl: '/modules/antelope-cloud/deployment/dep-preview-6',
			steps: [
				{ id: 'provision', status: 'skipped' },
				{ id: 'build', status: 'done' },
				{
					id: 'health',
					status:
						outcome === 'running'
							? 'running'
							: outcome === 'live'
								? 'done'
								: 'failed',
				},
				{ id: 'switch', status: outcome === 'live' ? 'done' : 'todo' },
			],
			outcome,
			failure,
		}
	}

	/** Answers the publish with `PUSHED`, then each Cloud read with the next answer; an Error fails the read. */
	function cloudAnswers(...answers: (PublishSteps | Error)[]) {
		const queue = [...answers]
		dms.authFetch.mockImplementation(async (url: string) => {
			if (url === PROPS.publishUrl) return { job: PUSHED }
			const next = queue.length > 1 ? queue.shift() : queue[0]
			if (next instanceof Error) throw next
			return next
		})
	}

	function cloudReads(): number {
		return dms.authFetch.mock.calls.filter(([url]) => url === STEPS_URL).length
	}

	async function publish(wrapper: VueWrapper): Promise<void> {
		await form(wrapper).message.setValue('Go')
		await wrapper.find('form').trigger('submit')
		await flushPromises()
	}

	function heading(wrapper: VueWrapper): string {
		return wrapper.find('[role="dialog"] h3').text()
	}

	it('follows the deployment of the pushed commit every 2 s until it is live, and stops there', async () => {
		installDms({ data: summary() })
		cloudAnswers(
			{ state: 'waiting', steps: [] },
			following('running'),
			following('live'),
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)

		expect(cloudReads()).toBe(1)
		expect(heading(wrapper)).toBe('Publishing')
		expect(wrapper.find('[role="dialog"] > p').text()).toBe('v16 → Preview')

		await vi.advanceTimersByTimeAsync(2000)
		expect(cloudReads()).toBe(2)
		expect(
			wrapper
				.find('[data-testid="route-cloud-health"]')
				.attributes('data-state'),
		).toBe('running')

		await vi.advanceTimersByTimeAsync(2000)
		expect(heading(wrapper)).toBe('v16 is live on Preview')
		expect(wrapper.find('button[type="button"]').text()).toBe('Close')

		await vi.advanceTimersByTimeAsync(10_000)
		expect(cloudReads()).toBe(3)
	})

	it('says the deployment failed, at which step, and what visitors still see', async () => {
		installDms({ data: summary() })
		cloudAnswers(
			following('failed', {
				title: 'Failed at the health check',
				visitors:
					'Visitors still see v15 on Preview: AntelopeJS Cloud kept it serving.',
				buildLogUrl: null,
			}),
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)

		expect(heading(wrapper)).toBe('v16 failed on Preview')
		const failure = wrapper.find('[data-testid="route-cloud-failure"]')
		expect(failure.find('b').text()).toBe('Failed at the health check')
		expect(failure.text()).toContain(
			'Visitors still see v15 on Preview: AntelopeJS Cloud kept it serving.',
		)
		await vi.advanceTimersByTimeAsync(10_000)
		expect(cloudReads()).toBe(1)
	})

	it('stops after five failed reads in a row, and points to Deployments', async () => {
		installDms({ data: summary() })
		cloudAnswers(
			following('running'),
			new Error('502'),
			new Error('502'),
			new Error('502'),
			new Error('502'),
			new Error('502'),
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)
		await vi.advanceTimersByTimeAsync(4 * 2000)
		expect(wrapper.find('[data-testid="publish-cloud-lost"]').exists()).toBe(
			false,
		)

		await vi.advanceTimersByTimeAsync(2000)
		const lost = wrapper.find('[data-testid="publish-cloud-lost"]')
		expect(lost.find('b').text()).toBe(
			'The AntelopeJS Cloud steps could not be read.',
		)
		expect(
			lost.find('[data-testid="publish-cloud-deployments"]').attributes('href'),
		).toBe(PROPS.deploymentsUrl)
		expect(cloudReads()).toBe(6)

		await vi.advanceTimersByTimeAsync(10_000)
		expect(cloudReads()).toBe(6)
	})

	it('follows the deployment again from the button once the reads failed, after AntelopeJS Cloud restarted', async () => {
		installDms({ data: summary() })
		const fail = new Error('502')
		cloudAnswers(
			following('running'),
			fail,
			fail,
			fail,
			fail,
			fail,
			following('running'),
			following('live'),
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)
		await vi.advanceTimersByTimeAsync(5 * 2000)
		expect(cloudReads()).toBe(6)

		await wrapper
			.find('[data-testid="publish-cloud-follow-again"]')
			.trigger('click')
		await flushPromises()
		expect(cloudReads()).toBe(7)
		expect(wrapper.find('[data-testid="publish-cloud-lost"]').exists()).toBe(
			false,
		)

		await vi.advanceTimersByTimeAsync(2000)
		expect(heading(wrapper)).toBe('v16 is live on Preview')
	})

	it('follows again for another 20 minutes from the button after it gave up', async () => {
		installDms({ data: summary() })
		cloudAnswers(following('running'))
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)
		await vi.advanceTimersByTimeAsync(20 * 60_000)
		const reads = cloudReads()

		await wrapper
			.find('[data-testid="publish-cloud-follow-again"]')
			.trigger('click')
		await vi.advanceTimersByTimeAsync(10 * 60_000)

		expect(cloudReads()).toBeGreaterThan(reads + 100)
		expect(wrapper.find('[data-testid="publish-cloud-lost"]').exists()).toBe(
			false,
		)
	})

	it('counts only failed reads in a row: a good read between them starts the count again', async () => {
		installDms({ data: summary() })
		const fail = new Error('502')
		cloudAnswers(
			following('running'),
			fail,
			fail,
			fail,
			fail,
			following('running'),
			fail,
			fail,
			fail,
			fail,
			following('running'),
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)

		await vi.advanceTimersByTimeAsync(10 * 2000)

		expect(cloudReads()).toBe(11)
		expect(wrapper.find('[data-testid="publish-cloud-lost"]').exists()).toBe(
			false,
		)
		expect(heading(wrapper)).toBe('Publishing')
	})

	it('keeps following the deployment when the next publish is refused', async () => {
		installDms({ data: summary() })
		let posts = 0
		dms.authFetch.mockImplementation(
			async (_url: string, options?: { method?: string }) => {
				if (options?.method !== 'POST')
					return following(cloudReads() < 3 ? 'running' : 'live')
				posts += 1
				if (posts === 1) return { job: PUSHED }
				throw new Error('409')
			},
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)

		await publish(wrapper)
		expect(wrapper.find('[data-testid="publish-refusal"]').exists()).toBe(true)
		expect(heading(wrapper)).toBe('Publishing')

		await vi.advanceTimersByTimeAsync(2 * 2000)
		expect(heading(wrapper)).toBe('v16 is live on Preview')
	})

	it('reads the steps of a replaced publish no more once the next publish starts', async () => {
		installDms({ data: summary() })
		const posted = [PUSHED, NEXT_RUNNING]
		dms.authFetch.mockImplementation(
			async (url: string, options?: { method?: string }) => {
				if (options?.method === 'POST') return { job: posted.shift() }
				if (url === PROPS.statusUrl) return { job: NEXT_RUNNING }
				return following('running')
			},
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)
		expect(cloudReads()).toBe(1)
		await wrapper.find('[role="dialog"] button').trigger('click')

		await publish(wrapper)
		await vi.advanceTimersByTimeAsync(10_000)

		expect(cloudReads()).toBe(1)
	})

	it('stops following the publish before once it shows a publish started elsewhere', async () => {
		const stub = installDms({ data: summary() })
		dms.authFetch.mockImplementation(
			async (url: string, options?: { method?: string }) => {
				if (options?.method === 'POST') return { job: PUSHED }
				if (url === PROPS.statusUrl) return { job: NEXT_RUNNING }
				return following('running')
			},
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)
		expect(cloudReads()).toBe(1)

		stub.data.value = summary({ job: NEXT_RUNNING })
		await flushPromises()
		await vi.advanceTimersByTimeAsync(10_000)

		expect(cloudReads()).toBe(1)
	})

	it('keeps following through an answer that AntelopeJS Cloud did not answer, with the steps it last reported on screen', async () => {
		installDms({ data: summary() })
		cloudAnswers(following('running'), UNREACHABLE, following('live'))
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)

		await vi.advanceTimersByTimeAsync(2000)
		expect(heading(wrapper)).toBe('Publishing')
		expect(
			wrapper
				.find('[data-testid="route-cloud-health"]')
				.attributes('data-state'),
		).toBe('running')

		await vi.advanceTimersByTimeAsync(2000)
		expect(cloudReads()).toBe(3)
		expect(heading(wrapper)).toBe('v16 is live on Preview')
	})

	it('counts each answer that AntelopeJS Cloud did not answer as a failed read, and stops after five in a row', async () => {
		installDms({ data: summary() })
		cloudAnswers(following('running'), UNREACHABLE)
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)

		await vi.advanceTimersByTimeAsync(5 * 2000)
		expect(cloudReads()).toBe(6)
		expect(wrapper.find('[data-testid="publish-cloud-lost"] b').text()).toBe(
			'The AntelopeJS Cloud steps could not be read.',
		)
		await vi.advanceTimersByTimeAsync(10_000)
		expect(cloudReads()).toBe(6)
	})

	it('shows the Cloud steps of a new publish as after the push while its git steps run, not those of the publish before', async () => {
		installDms({ data: summary() })
		const posted = [PUSHED, NEXT_RUNNING]
		dms.authFetch.mockImplementation(
			async (url: string, options?: { method?: string }) => {
				if (options?.method === 'POST') return { job: posted.shift() }
				if (url === PROPS.statusUrl) return { job: NEXT_RUNNING }
				return following('live')
			},
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)
		expect(heading(wrapper)).toBe('v16 is live on Preview')
		await wrapper.find('[role="dialog"] button').trigger('click')

		await publish(wrapper)

		const switchStep = wrapper.find('[data-testid="route-cloud-switch"]')
		expect(switchStep.attributes('data-state')).toBe('todo')
		expect(switchStep.text()).toContain('After the push')
	})

	it('shows the Cloud steps of a publish started elsewhere as after the push, not those of the publish before', async () => {
		const stub = installDms({ data: summary() })
		dms.authFetch.mockImplementation(
			async (url: string, options?: { method?: string }) => {
				if (options?.method === 'POST') return { job: PUSHED }
				if (url === PROPS.statusUrl) return { job: NEXT_RUNNING }
				return following('live')
			},
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)
		expect(heading(wrapper)).toBe('v16 is live on Preview')

		stub.data.value = summary({ job: NEXT_RUNNING })
		await flushPromises()

		const switchStep = wrapper.find('[data-testid="route-cloud-switch"]')
		expect(switchStep.attributes('data-state')).toBe('todo')
		expect(switchStep.text()).toContain('After the push')
	})

	it('drops a late answer about the publish before once it follows the next one', async () => {
		installDms({ data: summary() })
		const posted = [PUSHED, NEXT_RUNNING]
		let answerLate: (answer: PublishSteps) => void = () => undefined
		let firstReads = 0
		dms.authFetch.mockImplementation(
			async (url: string, options?: { method?: string }) => {
				if (options?.method === 'POST') return { job: posted.shift() }
				if (url === PROPS.statusUrl) return { job: NEXT_PUSHED }
				if (url === STEPS_URL) {
					firstReads += 1
					if (firstReads === 1) return following('running')
					return new Promise<PublishSteps>((resolve) => {
						answerLate = resolve
					})
				}
				return following('running')
			},
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)
		await vi.advanceTimersByTimeAsync(2000)
		await publish(wrapper)
		await vi.advanceTimersByTimeAsync(750)

		answerLate(following('live'))
		await vi.advanceTimersByTimeAsync(10_000)

		expect(heading(wrapper)).toBe('Publishing')
		expect(
			dms.authFetch.mock.calls.filter(([url]) => url === NEXT_STEPS_URL),
		).toHaveLength(6)
	})

	it('keeps following while the dialog is closed, and shows where it got when it opens again', async () => {
		installDms({ data: summary() })
		cloudAnswers(following('running'), following('live'))
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)
		await wrapper.find('[role="dialog"] button').trigger('click')
		expect(wrapper.find('[role="dialog"]').exists()).toBe(false)

		await vi.advanceTimersByTimeAsync(2000)
		await wrapper.find('[data-testid="publish-show"]').trigger('click')

		expect(cloudReads()).toBe(2)
		expect(heading(wrapper)).toBe('v16 is live on Preview')
	})

	it('gives up following after 20 minutes', async () => {
		installDms({ data: summary() })
		cloudAnswers(following('running'))
		const wrapper = mount(PublishForm, { props: PROPS })
		await publish(wrapper)

		await vi.advanceTimersByTimeAsync(20 * 60_000)
		const reads = cloudReads()
		await vi.advanceTimersByTimeAsync(10_000)

		expect(cloudReads()).toBe(reads)
		expect(wrapper.find('[data-testid="publish-cloud-lost"] b').text()).toBe(
			'AntelopeJS Cloud is still deploying after 20 minutes.',
		)
	})
})
