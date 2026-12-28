import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, type Ref, toValue } from 'vue'
import PublishChipIcon from '../app/components/PublishChipIcon.vue'
import PublishForm from '../app/components/PublishForm.vue'
import PublishPopover from '../app/components/PublishPopover.vue'
import publishChip from '../app/plugins/publish-chip.client'
import type {
	ChangesSummary,
	PublishEnvironment,
	PublishJob,
} from '../app/types/publishing'
import { dms, file, installDms, job, summary } from './helpers/dms'
import { DONE_STEPS, form, PROPS } from './helpers/publish-form'

/** The data every caller of one key shares. */
interface PageRead {
	readonly data: Ref<unknown>
	readonly refresh: () => Promise<void>
	count: number
	isRefreshedByPage: boolean
}

interface Page {
	/** What the summary route answers from now on. */
	answer: ChangesSummary
	readonly loggedIn: Ref<boolean>
	/** Whether the publish side panel is open. */
	readonly isPanelOpen: Ref<boolean>
	/** How many times the chip read the summary route. */
	chipReads: () => number
	/** The refresh a page makes on its own, once its realtime topics connect. */
	catchUp: () => Promise<void>
}

/**
 * A page of the DMS, whose data changes only when it is read again: by the
 * refresh the page makes on its own, for the reads that did not opt out and
 * were made once, or by an action of the user, which does the same and tells
 * the `onPageBlocksRefresh` listeners.
 */
function installPage(answer: ChangesSummary): Page {
	const { loggedIn, isPanelOpen } = installDms()
	const reads = new Map<string, PageRead>()
	const listeners: (() => void)[] = []
	let chip: PageRead | undefined
	const page: Page = {
		answer,
		loggedIn,
		isPanelOpen,
		chipReads: () => chip?.count ?? 0,
		catchUp: async () => {
			for (const read of reads.values())
				if (read.isRefreshedByPage && read.count > 0) await read.refresh()
		},
	}

	/** What the summary route answers, without the environments when the URL leaves them out. */
	function answerTo(url: string): unknown {
		const { pathname, searchParams } = new URL(url, 'http://dms.test')
		if (pathname !== PROPS.summaryUrl) return null
		return searchParams.get('environments') === 'none'
			? { ...page.answer, environments: null }
			: page.answer
	}

	function newRead(urlOf: () => string): PageRead {
		const read: PageRead = {
			data: ref(null),
			count: 0,
			isRefreshedByPage: false,
			refresh: async () => {
				read.count += 1
				read.data.value = answerTo(urlOf())
			},
		}
		return read
	}

	dms.useApiData.mockImplementation((source, options) => {
		const key = options.key ?? toValue(source)
		const read = reads.get(key) ?? newRead(() => toValue(source))
		reads.set(key, read)
		if (options.key) chip = read
		read.isRefreshedByPage ||= options.refreshOnPageRefresh !== false
		if (options.immediate !== false) void read.refresh()
		return { ...read, error: ref(null), clear: vi.fn() }
	})
	dms.onPageBlocksRefresh.mockImplementation((listener) =>
		listeners.push(listener),
	)
	dms.refreshPageBlocks.mockImplementation(() => {
		for (const listener of listeners) listener()
		return page.catchUp()
	})
	return page
}

function target(name: string): PublishEnvironment {
	return { name, branch: `env/${name}`, commit: null, version: null }
}

/** Publishes from the form, whose job then reads as each of `jobs` in turn. */
async function publish(...jobs: (PublishJob | null)[]): Promise<void> {
	for (const latest of jobs)
		dms.authFetch.mockResolvedValueOnce({ job: latest })
	const wrapper = mount(PublishForm, { props: PROPS })
	await form(wrapper).message.setValue('Go')
	await wrapper.find('form').trigger('submit')
	await flushPromises()
}

describe('the publish summary the chip shows', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	it('is read once while a page loads, not again when the page catches up', async () => {
		const page = installPage(summary())
		publishChip()
		mount(PublishChipIcon)
		mount(PublishPopover)
		await flushPromises()

		await page.catchUp()

		expect(page.chipReads()).toBe(1)
	})

	it('is up to date as soon as a publish ends', async () => {
		const page = installPage(summary({ files: [file('added', 'a.ts')] }))
		publishChip()
		await flushPromises()
		const chip = mount(PublishChipIcon)
		const panel = mount(PublishPopover)
		await publish(job(), job({ status: 'succeeded', steps: DONE_STEPS }))
		expect(chip.attributes('data-state')).toBe('pending')

		page.answer = summary({ files: [] })
		await vi.advanceTimersByTimeAsync(750)

		expect(chip.attributes('data-state')).toBe('published')
		expect(panel.find('[data-testid="popover-heading"]').text()).toBe(
			'0 changes',
		)
	})

	it('is up to date as soon as a publish is interrupted', async () => {
		const page = installPage(summary({ files: [file('added', 'a.ts')] }))
		publishChip()
		await flushPromises()
		const panel = mount(PublishPopover)
		await publish(job(), null)
		expect(panel.find('[data-testid="popover-pending"]').exists()).toBe(false)

		page.answer = summary({
			pending: { number: 16, tag: 'release/v16', name: 'Version 16' },
		})
		await vi.advanceTimersByTimeAsync(750)

		expect(panel.find('[data-testid="popover-pending"]').exists()).toBe(true)
	})

	it('names the target of the project in the open panel, poll after poll, and follows it', async () => {
		const page = installPage(summary({ environments: [target('staging')] }))
		publishChip()
		await flushPromises()
		page.isPanelOpen.value = true
		await flushPromises()
		const panel = mount(PublishPopover)
		const line = () => panel.find('[data-testid="popover-target"]').text()
		expect(line()).toBe('Publishes to Staging env/staging')

		await vi.advanceTimersByTimeAsync(30_000)
		expect(page.chipReads()).toBe(4)
		expect(line()).toBe('Publishes to Staging env/staging')

		page.answer = summary({ environments: [target('qa')] })
		await vi.advanceTimersByTimeAsync(15_000)
		expect(line()).toBe('Publishes to Qa env/qa')
	})

	it('never empties the environments the publish form lists', async () => {
		const page = installPage(summary({ environments: [target('staging')] }))
		publishChip()
		const wrapper = mount(PublishForm, { props: PROPS })
		await flushPromises()

		await vi.advanceTimersByTimeAsync(30_000)

		expect(page.chipReads()).toBe(3)
		expect(wrapper.find('[data-testid="env-staging"]').exists()).toBe(true)
		expect(form(wrapper).submit.text()).toBe('Publish to Staging')
	})

	it('is not read with no session, even when the page refreshes', async () => {
		const page = installPage(summary())
		page.loggedIn.value = false
		publishChip()

		await dms.refreshPageBlocks()

		expect(page.chipReads()).toBe(0)
	})
})
