import { computed, type ComputedRef, type Ref } from 'vue'
import type { ChangesSummary, ChipState } from '../types/publishing'
import {
	chipState,
	errorStatus,
	HIDING_STATUSES,
	IDLE_POLL_MS,
	isRepositoryUnusable,
	RUNNING_POLL_MS,
	SUMMARY_ROUTE,
} from '../utils/publish-state'

const SUMMARY_KEY = 'antelope-cloud:publish-summary'
const SIGNED_OUT_POLL_MS = 5_000
const REFUSED_POLL_MS = 60_000

/** What `usePublishSummary` hands to the chip and its popover. */
export interface PublishSummary {
	summary: Readonly<Ref<ChangesSummary | null | undefined>>
	error: Readonly<Ref<unknown>>
	/** Whether the owner has nothing to see: refused, or the repository cannot publish. */
	isHidden: ComputedRef<boolean>
	state: ComputedRef<ChipState>
	count: ComputedRef<number>
	refresh: () => Promise<void>
}

/**
 * How long to wait before reading the summary again: 750 ms while a publish job
 * runs, 15 s otherwise, 5 s while signed out so the chip shows soon after a
 * sign-in, and 60 s for a user the route refuses.
 */
export function nextPollDelay(
	summary: ChangesSummary | null | undefined,
	error: unknown,
): number {
	const status = errorStatus(error)
	if (status === 401) return SIGNED_OUT_POLL_MS
	if (status !== undefined && HIDING_STATUSES.has(status))
		return REFUSED_POLL_MS
	return summary?.job?.status === 'running' ? RUNNING_POLL_MS : IDLE_POLL_MS
}

/**
 * The changes summary, shared by every caller through one key. The publish
 * chip plugin reads it again on the delay {@link nextPollDelay} gives. A 401,
 * 403 or 404 answer hides the chip.
 */
export function usePublishSummary(): PublishSummary {
	const { data, error, refresh } = useApiData<ChangesSummary | null>(
		SUMMARY_ROUTE,
		{
			key: SUMMARY_KEY,
			server: false,
			lazy: true,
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
	}
}
