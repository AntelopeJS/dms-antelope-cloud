import { computed, type ComputedRef, type Ref } from 'vue'
import type { ChipState, ChipSummary } from '../types/publishing'
import {
	chipState,
	errorStatus,
	HIDING_STATUSES,
	IDLE_POLL_MS,
	isRepositoryUnusable,
	RUNNING_POLL_MS,
	SUMMARY_ROUTE,
} from '../utils/publish-state'

/** The id of the publish side panel, which holds the popover. */
export const PUBLISH_PANEL_ID = 'antelope-cloud-publish'

const SUMMARY_KEY = 'antelope-cloud:publish-summary'
const CLOSED_PANEL_ROUTE = `${SUMMARY_ROUTE}?environments=none`
const REFUSED_POLL_MS = 60_000

/** What `usePublishSummary` hands to the chip and its popover. */
export interface PublishSummary {
	summary: Readonly<Ref<ChipSummary | null | undefined>>
	error: Readonly<Ref<unknown>>
	/** Whether the owner has nothing to see: refused, or the repository cannot publish. */
	isHidden: ComputedRef<boolean>
	state: ComputedRef<ChipState>
	count: ComputedRef<number>
	refresh: () => Promise<void>
	/** Drops the cached summary, so the chip hides until the next read. */
	clear: () => void
}

/**
 * How long to wait before reading the summary again: 750 ms while a publish job
 * runs, 15 s otherwise, and 60 s for a user the route refuses. The plugin
 * polls only while a user is signed in.
 */
export function nextPollDelay(
	summary: ChipSummary | null | undefined,
	error: unknown,
): number {
	const status = errorStatus(error)
	if (status !== undefined && HIDING_STATUSES.has(status))
		return REFUSED_POLL_MS
	return summary?.job?.status === 'running' ? RUNNING_POLL_MS : IDLE_POLL_MS
}

/**
 * The changes summary, shared by every caller through one key. The publish
 * chip plugin reads it, only while a user is signed in, again on the delay
 * {@link nextPollDelay} gives. A 401, 403 or 404 answer hides the chip. No
 * read starts on its own: the plugin starts the first one at sign-in, and the
 * refresh a page makes once its realtime topics connect leaves the summary out.
 * Only the popover shows the environments, so a read asks for them, and waits
 * for AntelopeJS Cloud, only while the panel is open.
 */
export function usePublishSummary(): PublishSummary {
	const { isOpen } = useSidePanel(PUBLISH_PANEL_ID)
	const { data, error, refresh, clear } = useApiData<ChipSummary | null>(
		() => (isOpen.value ? SUMMARY_ROUTE : CLOSED_PANEL_ROUTE),
		{
			key: SUMMARY_KEY,
			watch: false,
			server: false,
			lazy: true,
			immediate: false,
			refreshOnPageRefresh: false,
			default: () => null,
		},
	)

	const isRefused = computed(() => {
		const status = errorStatus(error.value)
		return status !== undefined && HIDING_STATUSES.has(status)
	})
	const isHidden = computed(
		() => isRefused.value || !data.value || isRepositoryUnusable(data.value),
	)
	const state = computed<ChipState>(() =>
		data.value ? chipState(data.value) : 'published',
	)
	const count = computed(() => data.value?.files.length ?? 0)

	return {
		summary: data,
		error,
		isHidden,
		state,
		count,
		refresh: () => refresh(),
		clear: () => clear(),
	}
}
