import { mount } from '@vue/test-utils'
import { toValue } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PublishChipIcon from '../app/components/PublishChipIcon.vue'
import PublishPopover from '../app/components/PublishPopover.vue'
import publishChip from '../app/plugins/publish-chip.client'
import { dms, file, installDms, job, step, summary } from './helpers/dms'

describe('PublishChipIcon', () => {
	it('draws a warning count when files are pending', () => {
		installDms({
			data: summary({
				files: [
					file('added', 'a.ts'),
					file('added', 'b.ts'),
					file('modified', 'c.ts'),
				],
			}),
		})
		const wrapper = mount(PublishChipIcon)
		expect(wrapper.attributes('data-state')).toBe('pending')
		expect(wrapper.find('[data-testid="chip-count"]').text()).toBe('3')
		expect(wrapper.find('[data-testid="chip-count"]').classes()).toContain(
			'bg-warning',
		)
	})

	it('draws an accent spinner while a publish runs, even with files pending', () => {
		installDms({ data: summary({ job: job() }) })
		const wrapper = mount(PublishChipIcon)
		expect(wrapper.attributes('data-state')).toBe('publishing')
		expect(wrapper.find('[data-testid="chip-spinner"]').classes()).toContain(
			'animate-spin',
		)
		expect(wrapper.find('[data-testid="chip-count"]').exists()).toBe(false)
	})

	it('draws a success dot and no count when everything is published', () => {
		installDms({ data: summary({ files: [] }) })
		const wrapper = mount(PublishChipIcon)
		expect(wrapper.attributes('data-state')).toBe('published')
		expect(
			wrapper.find('[data-testid="chip-dot-published"]').classes(),
		).toContain('bg-success')
		expect(wrapper.find('[data-testid="chip-count"]').exists()).toBe(false)
	})

	it('draws an error dot when the latest publish failed', () => {
		const failed = job({
			status: 'failed',
			steps: [
				step('commit', 'done'),
				step('tag', 'done'),
				step('move', 'done'),
				step('push', 'failed'),
			],
			failure: { step: 'push', message: 'rejected', origin: [] },
		})
		installDms({ data: summary({ job: failed }) })
		const wrapper = mount(PublishChipIcon)
		expect(wrapper.attributes('data-state')).toBe('failed')
		expect(wrapper.find('[data-testid="chip-dot-failed"]').classes()).toContain(
			'bg-error',
		)
	})

	it('goes back to a count once new files follow a successful publish', () => {
		installDms({
			data: summary({
				job: job({ status: 'succeeded' }),
				files: [file('added', 'a.ts')],
			}),
		})
		expect(mount(PublishChipIcon).attributes('data-state')).toBe('pending')
	})
})

describe('the publish chip registration', () => {
	it('registers the header action on the side panel that holds the popover', () => {
		installDms({ data: summary() })
		publishChip()
		const action = dms.registerHeaderAction.mock.calls[0]?.[0]
		const panel = dms.registerSidePanel.mock.calls[0]?.[0]
		expect(action).toMatchObject({
			id: 'antelope-cloud-publish',
			iconComponent: 'AntelopeCloudPublishChipIcon',
			sidePanelId: 'antelope-cloud-publish',
		})
		expect(panel).toMatchObject({
			id: action.sidePanelId,
			component: 'AntelopeCloudPublishPopover',
		})
	})

	it('shows the chip for an owner the summary answers to', () => {
		installDms({ data: summary() })
		publishChip()
		expect(dms.registerHeaderAction.mock.calls[0]?.[0].isVisible()).toBe(true)
	})

	it.each([401, 403, 404])('hides the chip on a %i answer', (status) => {
		installDms({
			data: summary(),
			error: Object.assign(new Error('refused'), { statusCode: status }),
		})
		publishChip()
		expect(dms.registerHeaderAction.mock.calls[0]?.[0].isVisible()).toBe(false)
	})

	it('keeps the chip shown through a server error', () => {
		installDms({
			data: summary(),
			error: Object.assign(new Error('boom'), { statusCode: 500 }),
		})
		publishChip()
		expect(dms.registerHeaderAction.mock.calls[0]?.[0].isVisible()).toBe(true)
	})

	it('hides the chip before the first answer and for a repository that cannot publish', () => {
		const stub = installDms()
		publishChip()
		const action = dms.registerHeaderAction.mock.calls[0]?.[0]
		expect(action.isVisible()).toBe(false)
		stub.data.value = summary({
			ready: false,
			refusal: { code: 'not_a_repository', message: 'Not a git repository.' },
		})
		expect(action.isVisible()).toBe(false)
	})

	it('hides the chip when git could not read the working copy, rather than say it is published', () => {
		installDms({
			data: summary({
				ready: false,
				files: [],
				refusal: { code: 'unreadable_working_copy', message: 'Unreadable.' },
			}),
		})
		publishChip()
		expect(dms.registerHeaderAction.mock.calls[0]?.[0].isVisible()).toBe(false)
	})

	it('shows the same chip whether or not the read left the environments out and what they refuse', () => {
		const left = { ready: true, refusal: null, environments: null }
		const none = {
			ready: false,
			refusal: { code: 'no_publish_target', message: 'No environment.' },
			environments: [],
		}
		const shown = [none, left].map((overrides) => {
			dms.registerHeaderAction.mockClear()
			installDms({ data: summary(overrides) })
			publishChip()
			return [
				dms.registerHeaderAction.mock.calls[0]?.[0].isVisible(),
				mount(PublishChipIcon).html(),
			]
		})
		expect(shown[0]?.[0]).toBe(true)
		expect(shown[1]).toEqual(shown[0])
	})

	it('keeps the chip when the only refusal is that nothing is left to publish', () => {
		installDms({
			data: summary({
				ready: false,
				files: [],
				refusal: {
					code: 'nothing_to_publish',
					message: 'Everything is published.',
				},
			}),
		})
		publishChip()
		expect(dms.registerHeaderAction.mock.calls[0]?.[0].isVisible()).toBe(true)
	})
})

describe('the summary polling', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	it('reads the summary route again after 15 s when idle', async () => {
		const stub = installDms({ data: summary() })
		publishChip()
		await vi.advanceTimersByTimeAsync(0)
		stub.refresh.mockClear()
		expect(toValue(dms.useApiData.mock.calls[0]?.[0])).toBe(
			'/dms/pages/modules/antelope-cloud/changes/summary?environments=none',
		)
		await vi.advanceTimersByTimeAsync(14_999)
		expect(stub.refresh).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(stub.refresh).toHaveBeenCalledTimes(1)
	})

	it('reads every 750 ms while a job runs', async () => {
		const stub = installDms({ data: summary({ job: job() }) })
		publishChip()
		await vi.advanceTimersByTimeAsync(0)
		stub.refresh.mockClear()
		await vi.advanceTimersByTimeAsync(1_500)
		expect(stub.refresh).toHaveBeenCalledTimes(2)
	})

	it('never reads the summary with no session, whatever the delay or the panel', async () => {
		const stub = installDms({ loggedIn: false })
		publishChip()
		stub.isPanelOpen.value = true
		await vi.advanceTimersByTimeAsync(120_000)
		expect(stub.refresh).not.toHaveBeenCalled()
	})

	it('reads at once at sign-in, keeps polling, and stops and hides the chip at sign-out', async () => {
		const stub = installDms({ loggedIn: false, data: summary() })
		publishChip()
		const action = dms.registerHeaderAction.mock.calls[0]?.[0]

		stub.loggedIn.value = true
		await vi.advanceTimersByTimeAsync(0)
		expect(stub.refresh).toHaveBeenCalledTimes(1)
		await vi.advanceTimersByTimeAsync(15_000)
		expect(stub.refresh).toHaveBeenCalledTimes(2)
		await vi.advanceTimersByTimeAsync(15_000)
		expect(stub.refresh).toHaveBeenCalledTimes(3)

		stub.clear.mockReset().mockImplementation(() => (stub.data.value = null))
		stub.loggedIn.value = false
		await vi.advanceTimersByTimeAsync(0)
		expect(stub.clear).toHaveBeenCalledTimes(1)
		await vi.advanceTimersByTimeAsync(120_000)
		expect(stub.refresh).toHaveBeenCalledTimes(3)
		expect(action.isVisible()).toBe(false)
	})

	it('slows down to a read a minute for a user the route refuses', async () => {
		const stub = installDms({
			error: Object.assign(new Error('refused'), { statusCode: 403 }),
		})
		publishChip()
		await vi.advanceTimersByTimeAsync(0)
		stub.refresh.mockClear()
		await vi.advanceTimersByTimeAsync(59_999)
		expect(stub.refresh).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(stub.refresh).toHaveBeenCalledTimes(1)
	})

	it('skips the read while the tab is hidden', async () => {
		const stub = installDms({ data: summary() })
		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
		publishChip()
		await vi.advanceTimersByTimeAsync(0)
		stub.refresh.mockClear()
		await vi.advanceTimersByTimeAsync(15_000)
		expect(stub.refresh).not.toHaveBeenCalled()
	})
})

describe('PublishPopover', () => {
	const MANY = [
		file('added', 'a.ts'),
		file('added', 'b.ts'),
		file('modified', 'c.ts'),
		file('modified', 'd.ts'),
		file('deleted', 'e.ts', 0, 9),
	]

	it('shows the count, the branch, the target and the first three files with a link to the rest', () => {
		installDms({ data: summary({ files: MANY }) })
		const wrapper = mount(PublishPopover)
		expect(wrapper.find('[data-testid="popover-heading"]').text()).toBe(
			'5 changes',
		)
		expect(wrapper.text()).toContain('on develop')
		expect(wrapper.find('[data-testid="popover-target"]').text()).toBe(
			'Publishes to Preview env/preview',
		)
		expect(wrapper.findAll('li')).toHaveLength(3)
		expect(wrapper.find('[data-testid="changed-files-more"]').text()).toBe(
			'2 more files',
		)
		expect(
			wrapper.find('[data-testid="changed-files-more"]').attributes('href'),
		).toBe('/modules/antelope-cloud/changes')
	})

	it('links to the changes page to review and publish', () => {
		installDms({ data: summary() })
		const link = mount(PublishPopover).find('[data-testid="popover-review"]')
		expect(link.text()).toBe('Review and publish')
		expect(link.attributes('href')).toBe('/modules/antelope-cloud/changes')
	})

	it('says everything is published when no file is pending', () => {
		installDms({ data: summary({ files: [] }) })
		const wrapper = mount(PublishPopover)
		expect(wrapper.find('[data-testid="changed-files-empty"]').text()).toBe(
			'Everything is published',
		)
	})

	it('shows a version saved locally that origin lacks, and hides it while a publish runs', () => {
		const pending = { number: 16, tag: 'release/v16', name: 'Version 16' }
		installDms({ data: summary({ pending }) })
		expect(
			mount(PublishPopover).find('[data-testid="popover-pending"] b').text(),
		).toBe('release/v16 is saved locally and has not reached origin')

		installDms({ data: summary({ pending, job: job() }) })
		expect(
			mount(PublishPopover).find('[data-testid="popover-pending"]').exists(),
		).toBe(false)
	})

	it('shows the route while a job runs or after one failed, and not after one succeeded', () => {
		installDms({ data: summary({ job: job() }) })
		expect(
			mount(PublishPopover).find('[data-testid="route-step-commit"]').exists(),
		).toBe(true)

		installDms({
			data: summary({
				job: job({
					status: 'failed',
					failure: { step: 'commit', message: 'x', origin: [] },
				}),
			}),
		})
		expect(
			mount(PublishPopover).find('[data-testid="route-failure"]').exists(),
		).toBe(true)

		installDms({ data: summary({ job: job({ status: 'succeeded' }) }) })
		expect(
			mount(PublishPopover).find('[data-testid="route-step-commit"]').exists(),
		).toBe(false)
	})
})
