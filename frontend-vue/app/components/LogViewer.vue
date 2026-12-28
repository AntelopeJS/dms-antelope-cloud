<script setup lang="ts">
import {
	computed,
	nextTick,
	onBeforeUnmount,
	onMounted,
	ref,
	shallowRef,
	watch,
} from 'vue'
import {
	followLogs,
	INITIAL_LOG_STATE,
	type LevelFilter,
	type LogAction,
	reduceLog,
	visibleLines,
} from '../utils/log-stream'
import { LOG_TIME as TIME } from '../utils/log-line'
import LogLine from './LogLine.vue'

/**
 * The app logs of one service of an environment, streamed live from the
 * page's relay: an environment switch, a service switch when the
 * environment runs more than one, a search, a level filter and Follow, which
 * keeps the newest line in view. `?environment=` and `?service=` pick the
 * source on arrival. Above the lines it says when the environment sleeps,
 * when the stream dropped and is resuming, why it closed, and why there is no
 * service to stream; below them, that nothing matches the filters.
 *
 * A member may follow 3 log streams at a time, so once the browser tab has
 * been hidden for 5 minutes the viewer closes its stream, and resumes after
 * the last line when the tab shows again. A stream that sent no line yet
 * stays open, since it has no line to resume after.
 */
const props = defineProps<{
	/** Answers the environments and services the viewer may stream. */
	sourcesUrl: string
	/** The relay's SSE route; the viewer adds `environment` and `service`. */
	streamUrl: string
}>()

interface Source {
	readonly id: string
	readonly name: string
}

interface LogSources {
	readonly environments: readonly (Source & {
		readonly services: readonly Source[]
	})[]
}

interface Notice {
	readonly color: 'info' | 'warning' | 'error' | 'neutral'
	readonly icon: string
	readonly title: string
	readonly description: string
}

const LEVELS: readonly { readonly id: LevelFilter; readonly label: string }[] =
	[
		{ id: 'all', label: 'All' },
		{ id: 'warn', label: 'Warn+' },
		{ id: 'error', label: 'Error' },
	]

const HIDDEN_LIMIT_MS = 5 * 60_000

const { data: sources, error } = useApiData<LogSources>(() => props.sourcesUrl)
const { resolveError } = useApiErrorPresenter()
const { refreshSession, redirectToAuth } = useSessionRecovery()
const route = useDmsRoute()
const baseUrl = useDmsRuntimeConfig().public.dms.baseURL

const chosenEnvironment = ref<string | null>(route.query.environment ?? null)
const chosenService = ref<string | null>(route.query.service ?? null)
const state = shallowRef(INITIAL_LOG_STATE)
const follow = ref(true)
const list = ref<HTMLElement | null>(null)
let stop: (() => void) | null = null
let hiddenTimer: ReturnType<typeof setInterval> | undefined

const environments = computed(() => sources.value?.environments ?? [])
const environment = computed(
	() =>
		environments.value.find(({ id }) => id === chosenEnvironment.value) ??
		environments.value[0] ??
		null,
)
const services = computed(() => environment.value?.services ?? [])
const service = computed(
	() =>
		services.value.find(({ id }) => id === chosenService.value) ??
		services.value[0] ??
		null,
)
const shown = computed(() => visibleLines(state.value))
const levelLabel = computed(
	() => LEVELS.find(({ id }) => id === state.value.level)?.label ?? 'All',
)
const search = computed({
	get: () => state.value.search,
	set: (value: string) => dispatch({ type: 'filter', search: value }),
})

const noSourceNotice = computed<Notice | null>(() => {
	if (service.value) return null
	if (error.value) {
		return {
			color: 'error',
			icon: 'i-ph-plugs',
			title: 'The environments could not be read',
			description:
				resolveError(error.value, {
					fallbackKey: 'dms_antelope_cloud.errors.cloud_unreachable',
				})?.message ?? '',
		}
	}
	if (!sources.value) return null
	return environment.value
		? {
				color: 'neutral',
				icon: 'i-ph-cloud-slash',
				title: `${environment.value.name} runs no service yet`,
				description: 'Logs show here once it runs one.',
			}
		: {
				color: 'neutral',
				icon: 'i-ph-cloud-slash',
				title: 'This project has no environment yet',
				description: 'Logs show here once one runs a service.',
			}
})

const notice = computed<Notice | null>(() => {
	if (noSourceNotice.value) return noSourceNotice.value
	const connection = state.value.connection
	const environmentName = environment.value?.name ?? 'This environment'
	if (connection.kind === 'sleeping') {
		return {
			color: 'info',
			icon: 'i-ph-moon',
			title: `${environmentName} is sleeping`,
			description:
				'Its replicas are scaled to zero. Logs resume when someone opens it.',
		}
	}
	if (connection.kind === 'reconnecting') {
		return {
			color: 'warning',
			icon: 'i-ph-plugs',
			title: 'Reconnecting…',
			description: `Stream dropped at ${TIME.format(connection.droppedAt)}. Missed lines will be replayed.`,
		}
	}
	if (connection.kind === 'busy') {
		return {
			color: 'warning',
			icon: 'i-ph-hourglass',
			title: 'Every log stream of this workspace is taken',
			description: `Trying again at ${TIME.format(connection.retryAt)}.`,
		}
	}
	return connection.kind === 'closed' ? closedNotice(connection.reason) : null
})

function closedNotice(reason: 'not-deployed' | 'ended' | 'refused'): Notice {
	if (reason === 'not-deployed') {
		return {
			color: 'neutral',
			icon: 'i-ph-cloud-slash',
			title: `${service.value?.name ?? 'This service'} runs no deployment yet`,
			description: 'Its logs show once a deployment of it goes live.',
		}
	}
	if (reason === 'ended') {
		return {
			color: 'neutral',
			icon: 'i-ph-stop-circle',
			title: 'The log stream ended',
			description: 'Reload the page to read the latest lines.',
		}
	}
	return {
		color: 'error',
		icon: 'i-ph-prohibit',
		title: 'AntelopeJS Cloud refused this stream',
		description: 'Check the sign-in on the Connection page.',
	}
}

function dispatch(action: LogAction): void {
	state.value = reduceLog(state.value, action)
}

function chooseEnvironment(id: string): void {
	chosenEnvironment.value = id
	chosenService.value = null
}

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms))
}

async function renewSession(): Promise<boolean> {
	const renewed = await refreshSession()
	if (!renewed) await redirectToAuth()
	return renewed
}

function start(): void {
	stop?.()
	stop = null
	dispatch({ type: 'source-changed' })
	openStream()
}

function openStream(): void {
	if (!environment.value || !service.value) return
	const query = new URLSearchParams({
		environment: environment.value.id,
		service: service.value.id,
	})
	stop = followLogs({
		url: `${baseUrl}${props.streamUrl}?${query.toString()}`,
		open: openSseStream,
		dispatch,
		cursor: () => state.value.cursor,
		wait,
		renewSession,
	})
}

function pauseStream(): void {
	const { connection, cursor } = state.value
	const isResumable = cursor !== null || connection.kind === 'busy'
	if (!stop || !isResumable || connection.kind === 'closed') return
	stop()
	stop = null
	dispatch({ type: 'dropped', now: new Date() })
}

function onVisibilityChange(): void {
	clearInterval(hiddenTimer)
	if (document.visibilityState === 'hidden') {
		hiddenTimer = setInterval(pauseStream, HIDDEN_LIMIT_MS)
	} else if (!stop) {
		openStream()
	}
}

onMounted(() => {
	watch([() => environment.value?.id, () => service.value?.id], start, {
		immediate: true,
	})
	document.addEventListener('visibilitychange', onVisibilityChange)
	onVisibilityChange()
})

onBeforeUnmount(() => {
	document.removeEventListener('visibilitychange', onVisibilityChange)
	clearInterval(hiddenTimer)
	stop?.()
})

watch([follow, () => shown.value.lines], async () => {
	if (!follow.value) return
	await nextTick()
	if (list.value) list.value.scrollTop = list.value.scrollHeight
})
</script>

<template>
	<div class="flex min-w-0 flex-col gap-3 text-sm" data-testid="log-viewer">
		<div class="flex flex-wrap items-center gap-2">
			<div role="group" aria-label="Environment" class="flex gap-1">
				<UButton
					v-for="one in environments"
					:key="one.id"
					:label="one.name"
					size="sm"
					:variant="one.id === environment?.id ? 'soft' : 'ghost'"
					:aria-pressed="one.id === environment?.id"
					@click="chooseEnvironment(one.id)"
				/>
			</div>
			<div
				v-if="services.length > 1"
				role="group"
				aria-label="Service"
				class="flex gap-1"
				data-testid="log-services"
			>
				<UButton
					v-for="one in services"
					:key="one.id"
					:label="one.name"
					size="sm"
					:variant="one.id === service?.id ? 'soft' : 'ghost'"
					:aria-pressed="one.id === service?.id"
					@click="chosenService = one.id"
				/>
			</div>
			<UInput
				v-model="search"
				class="min-w-48 flex-1"
				size="sm"
				icon="i-ph-magnifying-glass"
				placeholder="Search lines"
				aria-label="Search lines"
			/>
			<div role="group" aria-label="Level" class="flex gap-1">
				<UButton
					v-for="one in LEVELS"
					:key="one.id"
					:label="one.label"
					size="sm"
					:variant="one.id === state.level ? 'soft' : 'ghost'"
					:aria-pressed="one.id === state.level"
					@click="dispatch({ type: 'filter', level: one.id })"
				/>
			</div>
			<UButton
				label="Follow"
				size="sm"
				icon="i-ph-arrow-line-down"
				:variant="follow ? 'soft' : 'ghost'"
				:aria-pressed="follow"
				@click="follow = !follow"
			/>
		</div>

		<UAlert
			v-if="notice"
			:color="notice.color"
			variant="subtle"
			:icon="notice.icon"
			:title="notice.title"
			:description="notice.description"
			data-testid="log-notice"
		/>

		<ol
			ref="list"
			class="border-default bg-elevated border-thin font-label m-0 max-h-[60vh] min-h-40 list-none overflow-auto rounded-md p-2 text-xs"
			aria-label="Log lines"
		>
			<LogLine v-for="line in shown.lines" :key="line.cursor" :line="line" />
			<li
				v-if="shown.empty === 'no-lines' && !noSourceNotice"
				class="text-muted p-4 text-center font-sans"
				data-testid="log-waiting"
			>
				Waiting for the first line…
			</li>
			<li
				v-else-if="shown.empty === 'no-match'"
				class="flex flex-col items-center gap-2 p-4 font-sans"
				data-testid="log-no-match"
			>
				<span class="text-muted">
					No lines match "{{ state.search }}" at {{ levelLabel }}.
				</span>
				<UButton
					label="Clear filters"
					size="sm"
					variant="outline"
					@click="dispatch({ type: 'clear-filters' })"
				/>
			</li>
		</ol>

		<p class="text-dimmed m-0 flex items-center gap-2 text-xs">
			<span
				v-if="state.connection.kind === 'live'"
				class="text-success flex items-center gap-1"
				data-testid="log-live"
			>
				<UIcon name="i-ph-circle-fill" class="size-2" />
				Live
			</span>
			Resumes where it left off if the connection drops.
		</p>
	</div>
</template>
