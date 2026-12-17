<script setup lang="ts">
import { computed } from 'vue'
import type { EnvironmentsLive } from '../types/publishing'
import { LIVE_BADGES, LIVE_POLL_MS } from '../utils/publish-state'

/**
 * "What's live": one column per environment of the AntelopeJS Cloud project,
 * with the version it serves, its state and its address, read from
 * `fetchUrl` on mount and every 15 s while the page shows, and a link to
 * `deploymentsUrl`. Any DMS dashboard page can place it.
 */
const props = defineProps<{ fetchUrl: string; deploymentsUrl: string }>()

const { data, error } = useApiData<EnvironmentsLive | null>(
	() => props.fetchUrl,
	{ default: () => null, server: false, refreshInterval: LIVE_POLL_MS },
)

const environments = computed(() =>
	data.value?.state === 'ok' ? data.value.environments : [],
)
const message = computed(() => {
	if (error.value) return 'What each environment serves could not be read.'
	if (data.value?.state === 'unavailable') return data.value.message
	if (data.value?.state === 'ok' && environments.value.length === 0)
		return 'This AntelopeJS Cloud project has no environment yet.'
	return null
})
</script>

<template>
	<section
		class="border-default bg-default border-thin flex min-w-0 flex-col gap-3 rounded-lg p-4 text-sm"
		data-testid="whats-live"
	>
		<header class="flex items-center gap-2">
			<UIcon name="i-ph-rocket-launch-light" class="text-primary size-4" />
			<span class="text-highlighted text-xs font-semibold uppercase">
				What’s live
			</span>
			<DmsLink
				:to="props.deploymentsUrl"
				class="text-primary ml-auto inline-flex items-center gap-1 text-xs font-medium"
				data-testid="whats-live-deployments"
			>
				Open Deployments
				<UIcon name="i-ph-arrow-right-light" class="size-3.5" />
			</DmsLink>
		</header>
		<p v-if="message" class="text-muted m-0" data-testid="whats-live-empty">
			{{ message }}
		</p>
		<ul
			v-else
			class="m-0 grid list-none gap-3 p-0"
			:style="{
				gridTemplateColumns: `repeat(${Math.max(environments.length, 1)}, minmax(0, 1fr))`,
			}"
		>
			<li
				v-for="environment in environments"
				:key="environment.id"
				class="flex min-w-0 flex-col gap-1"
				:data-testid="`whats-live-${environment.name}`"
			>
				<span class="text-muted text-xs font-medium">
					{{ environment.label }}
				</span>
				<b
					v-if="environment.version"
					class="text-highlighted font-label text-base"
					data-testid="whats-live-version"
				>
					{{ environment.version }}
				</b>
				<span v-else class="text-muted" data-testid="whats-live-version">
					Nothing live yet
				</span>
				<span class="flex min-w-0 items-center gap-2">
					<UBadge
						:color="LIVE_BADGES[environment.state].color"
						variant="subtle"
						size="sm"
						:label="LIVE_BADGES[environment.state].label"
						data-testid="whats-live-state"
					/>
					<ULink
						v-if="environment.url"
						:to="environment.url"
						target="_blank"
						rel="noopener"
						class="text-muted min-w-0 truncate text-xs font-normal"
						data-testid="whats-live-url"
					>
						{{ environment.url.replace(/^https?:\/\//, '') }}
					</ULink>
					<span v-else class="text-dimmed text-xs">No public address</span>
				</span>
			</li>
		</ul>
	</section>
</template>
