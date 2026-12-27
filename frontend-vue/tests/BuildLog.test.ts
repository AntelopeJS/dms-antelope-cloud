import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, type Ref } from 'vue'
import BuildLog from '../app/components/BuildLog.vue'
import type { BuildLogAnswer } from '../app/utils/build-log'
import { setRoutePath, setRouteQuery } from './helpers/frontend-module'

const PROPS = {
	fetchUrl:
		'/dms/pages/modules/antelope-cloud/deployment/{{params.id}}/build-log',
	routePattern: '/modules/antelope-cloud/deployment/:id',
	openQuery: 'log=build',
}
const PAGE = '/modules/antelope-cloud/deployment/dep-preview-3'
const LOG_URL =
	'/dms/pages/modules/antelope-cloud/deployment/dep-preview-3/build-log'

function line(message: string, level = 'info', instance: string | null = null) {
	return { at: '2026-11-10T10:00:00.000Z', level, message, instance }
}

interface Read {
	data: Ref<BuildLogAnswer | null>
	error: Ref<unknown>
	pending: Ref<boolean>
	refresh: ReturnType<typeof vi.fn>
	/** The URL each call of `useApiData` was given, read now. */
	urls: () => (string | null)[]
	options: () => unknown[]
}

/** Replaces `useApiData` with a read a test answers by hand. */
function installRead(answer: BuildLogAnswer | null = null): Read {
	const sources: (() => string | null)[] = []
	const options: unknown[] = []
	const read: Read = {
		data: ref(answer),
		error: ref(null),
		pending: ref(false),
		refresh: vi.fn().mockResolvedValue(undefined),
		urls: () => sources.map((source) => source()),
		options: () => options,
	}
	vi.stubGlobal('useApiData', (source: () => string | null, given: unknown) => {
		sources.push(source)
		options.push(given)
		return read
	})
	vi.stubGlobal('useApiErrorPresenter', () => ({
		resolveError: (failure: Error) => ({ message: failure.message }),
	}))
	return read
}

function notice(wrapper: ReturnType<typeof mount>): string | null {
	const found = wrapper.find('[data-testid="build-log-notice"]')
	return found.exists() ? found.find('b').text() : null
}

/** Each row as its level, then its level label, its instance when it has one, and its message. */
function lines(wrapper: ReturnType<typeof mount>): string[] {
	return wrapper
		.findAll('[data-testid="log-line"]')
		.map((item) =>
			[
				item.attributes('data-level'),
				...item.findAll('span').map((span) => span.text()),
			].join(' | '),
		)
}

describe('AntelopeCloudBuildLog', () => {
	beforeEach(() => {
		setRoutePath(PAGE)
		setRouteQuery({})
	})

	it('shows nothing and asks for no log until the address of the page asks for it', async () => {
		const read = installRead()
		const wrapper = mount(BuildLog, { props: PROPS })
		await flushPromises()

		expect(wrapper.find('[data-testid="build-log"]').exists()).toBe(false)
		expect(read.urls()).toEqual([null])

		setRouteQuery({ log: 'build' })
		await flushPromises()

		expect(wrapper.find('[data-testid="build-log"]').exists()).toBe(true)
		expect(read.urls()).toEqual([LOG_URL])
	})

	it('reads the log of the deployment the page shows, and opts out of the reads a refresh of the page makes', () => {
		setRouteQuery({ log: 'build', other: '1' })
		const read = installRead()
		mount(BuildLog, { props: PROPS })

		expect(read.urls()).toEqual([LOG_URL])
		expect(read.options()).toEqual([
			{ server: false, lazy: true, refreshOnPageRefresh: false },
		])
	})

	it('stays closed for another value of the query, and reads nothing on a page that is not a deployment', () => {
		const read = installRead()
		setRouteQuery({ log: 'service' })
		const other = mount(BuildLog, { props: PROPS })
		const closed = other.find('[data-testid="build-log"]').exists()
		setRouteQuery({ log: 'build' })
		setRoutePath('/modules/antelope-cloud/deployments')
		mount(BuildLog, { props: PROPS })

		expect(closed).toBe(false)
		expect(read.urls()).toEqual([null, null])
	})

	it('shows the lines in the order written, each with its level and the instance that wrote it, and no notice for a whole log', async () => {
		setRouteQuery({ log: 'build' })
		installRead({
			state: 'lines',
			truncated: false,
			lines: [
				line('Build recipe: AntelopeJS'),
				line('ERR_PNPM_OUTDATED_LOCKFILE', 'error', 'build-1-pod'),
			],
		})
		const wrapper = mount(BuildLog, { props: PROPS })
		await flushPromises()

		expect(lines(wrapper)).toEqual([
			'info | info | Build recipe: AntelopeJS',
			'error | error | build-1-pod | ERR_PNPM_OUTDATED_LOCKFILE',
		])
		expect(wrapper.find('time').attributes('datetime')).toBe(
			'2026-11-10T10:00:00.000Z',
		)
		expect(notice(wrapper)).toBeNull()
	})

	it('says that older lines are left out when the read reached its bound', () => {
		setRouteQuery({ log: 'build' })
		installRead({ state: 'lines', truncated: true, lines: [line('last')] })
		const wrapper = mount(BuildLog, { props: PROPS })

		expect(notice(wrapper)).toBe('Only the end of the log is shown')
		expect(lines(wrapper)).toHaveLength(1)
	})

	it.each([
		[
			{ state: 'lines', truncated: false, lines: [] },
			'AntelopeJS Cloud holds no line of this build log',
		],
		[{ state: 'gone' }, 'This build log is no longer available'],
		[{ state: 'none' }, 'No build of this deployment failed'],
		[{ state: 'unreachable' }, 'AntelopeJS Cloud did not answer'],
	] as const)('says why there is no line to show for %o', (answer, title) => {
		setRouteQuery({ log: 'build' })
		installRead(answer)
		const wrapper = mount(BuildLog, { props: PROPS })

		expect(notice(wrapper)).toBe(title)
		expect(lines(wrapper)).toEqual([])
	})

	it('says the Cloud did not answer when the read fails, and reads again on Reload', async () => {
		setRouteQuery({ log: 'build' })
		const read = installRead()
		read.error.value = new Error('502')
		const wrapper = mount(BuildLog, { props: PROPS })

		expect(notice(wrapper)).toBe('AntelopeJS Cloud did not answer')

		await wrapper.find('[data-testid="build-log-reload"]').trigger('click')

		expect(read.refresh).toHaveBeenCalledOnce()
	})

	it('says why the DMS refused the read, not that the Cloud did not answer', () => {
		setRouteQuery({ log: 'build' })
		const read = installRead()
		read.error.value = Object.assign(
			new Error('AntelopeJS Cloud refused the stored sign-in. Sign in again.'),
			{ statusCode: 409 },
		)
		const wrapper = mount(BuildLog, { props: PROPS })

		expect(wrapper.find('[data-testid="build-log-notice"]').text()).toBe(
			'The build log could not be readAntelopeJS Cloud refused the stored sign-in. Sign in again.',
		)
	})

	it('says it is reading while the first answer is on its way, then shows the lines', async () => {
		setRouteQuery({ log: 'build' })
		const read = installRead()
		read.pending.value = true
		const wrapper = mount(BuildLog, { props: PROPS })
		const reading = wrapper.find('[data-testid="build-log-reading"]').exists()

		read.data.value = { state: 'lines', truncated: false, lines: [line('ok')] }
		read.pending.value = false
		await flushPromises()

		expect(reading).toBe(true)
		expect(wrapper.find('[data-testid="build-log-reading"]').exists()).toBe(
			false,
		)
		expect(lines(wrapper)).toHaveLength(1)
	})
})
