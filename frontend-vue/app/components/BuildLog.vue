<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useDmsRoute } from '#dms/frontend-module'
import { type BuildLogAnswer, isOpenedBy, noticeOf } from '../utils/build-log'
import { fillPageParams, matchRouteParams } from '../utils/changed-files'
import { errorStatus } from '../utils/publish-state'
import LogLine from './LogLine.vue'

/**
 * The end of the log of a deployment's failed build, in the rows of the
 * Logs page. It shows and reads nothing until the page's query holds
 * `openQuery`, which the failure banner's "Build log" link sets; then it
 * reads `fetchUrl` once, with the newest line in view, and again only on
 * Reload. `{{params.X}}` tokens of `fetchUrl` take the parameters of the
 * page path, matched against `routePattern`. Above the lines it says when
 * older ones are left out; in place of them, that the Cloud keeps none, that
 * the log is gone, why the DMS refused the read, or that the Cloud did not
 * answer.
 */
const props = defineProps<{
	fetchUrl: string
	routePattern: string
	/** The `key=value` of the page's query that opens the log. */
	openQuery: string
}>()

const route = useDmsRoute(props.routePattern)
const isOpen = computed(() => isOpenedBy(route.query, props.openQuery))
const url = computed(() => {
	if (!isOpen.value) return null
	const params = matchRouteParams(props.routePattern, route.path)
	return params ? fillPageParams(props.fetchUrl, params) : null
})

const { data, error, pending, refresh } = useApiData<BuildLogAnswer | null>(
	() => url.value,
	{ server: false, lazy: true, refreshOnPageRefresh: false },
)

const { resolveError } = useApiErrorPresenter()

const HTTP_SERVER_ERROR = 500

const list = ref<HTMLElement | null>(null)
const lines = computed(() =>
	data.value?.state === 'lines' ? data.value.lines : [],
)
const refusal = computed(() => {
	const status = errorStatus(error.value)
	if (status === undefined || status >= HTTP_SERVER_ERROR) return null
	const failure = resolveError(error.value, {
		fallbackKey: 'dms_antelope_cloud.errors.cloud_unreachable',
	})
	return failure?.message ?? null
})
const notice = computed(() =>
	noticeOf(data.value ?? null, Boolean(error.value), refusal.value),
)
const isReading = computed(() => Boolean(pending.value))

watch(lines, async () => {
	await nextTick()
	if (list.value) list.value.scrollTop = list.value.scrollHeight
})
</script>

<template>
	<section
		v-if="isOpen"
		class="flex min-w-0 flex-col gap-3 text-sm"
		aria-label="Build log"
		data-testid="build-log"
	>
		<div class="flex items-center justify-between gap-2">
			<h3 class="text-highlighted m-0 text-sm font-semibold">Build log</h3>
			<UButton
				label="Reload"
				size="sm"
				variant="ghost"
				icon="i-ph-arrow-clockwise"
				:loading="isReading"
				data-testid="build-log-reload"
				@click="refresh()"
			/>
		</div>

		<UAlert
			v-if="notice"
			:color="notice.color"
			variant="subtle"
			:icon="notice.icon"
			:title="notice.title"
			:description="notice.description"
			data-testid="build-log-notice"
		/>

		<ol
			v-if="lines.length > 0"
			ref="list"
			class="border-default bg-elevated border-thin font-label m-0 max-h-[60vh] min-h-40 list-none overflow-auto rounded-md p-2 text-xs"
			aria-label="Build log lines"
		>
			<LogLine v-for="(line, index) in lines" :key="index" :line="line" />
		</ol>
		<p
			v-else-if="isReading && !notice"
			class="text-muted m-0"
			data-testid="build-log-reading"
		>
			Reading the build log…
		</p>
	</section>
</template>
