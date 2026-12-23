import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, type Ref, toValue } from 'vue'
import PublishChipIcon from '../app/components/PublishChipIcon.vue'
import PublishForm from '../app/components/PublishForm.vue'
import PublishPopover from '../app/components/PublishPopover.vue'
import publishChip from '../app/plugins/publish-chip.client'
import type { ChangesSummary, PublishJob } from '../app/types/publishing'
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
	const { loggedIn } = installDms()
	const reads = new Map<string, PageRead>()
	const listeners: (() => void)[] = []
	let chip: PageRead | undefined
	const page: Page = {
		answer,
		loggedIn,
		chipReads: () => chip?.count ?? 0,
		catchUp: async () => {
			for (const read of reads.values())
				if (read.isRefreshedByPage && read.count > 0) await read.refresh()
		},
	}

	function newRead(url: string): PageRead {
		const read: PageRead = {
			data: ref(null),
			count: 0,
			isRefreshedByPage: false,
			refresh: async () => {
				read.count += 1
				if (url === PROPS.summaryUrl) read.data.value = page.answer
			},
		}
		return read
	}

	dms.useApiData.mockImplementation((source, options) => {
		const url = toValue(source)
		const key = options.key ?? url
		const read = reads.get(key) ?? newRead(url)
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

	it('is not read with no session, even when the page refreshes', async () => {
		const page = installPage(summary())
		page.loggedIn.value = false
		publishChip()

		await dms.refreshPageBlocks()

		expect(page.chipReads()).toBe(0)
	})
})
