<script setup lang="ts">
import { usePublishSummary } from '../composables/usePublishSummary'

/**
 * The icon of the navbar publish chip: a rocket with the state of the publish
 * in its corner. Pending changes draw a warning count, a running publish an
 * accent spinner, a published project a success dot and a failed publish an
 * error dot.
 */
const { state, count } = usePublishSummary()
</script>

<template>
	<span
		class="relative inline-flex items-center justify-center"
		:data-state="state"
	>
		<UIcon name="i-ph-rocket-launch-light" class="size-full" />
		<span
			v-if="state === 'pending'"
			class="bg-warning text-inverted absolute -top-1.5 -right-2 grid h-3.5 min-w-3.5 place-items-center rounded-full px-1 font-mono text-[9px] leading-none font-bold"
			data-testid="chip-count"
		>
			{{ count }}
		</span>
		<UIcon
			v-else-if="state === 'publishing'"
			name="i-ph-circle-notch"
			class="text-primary absolute -top-1 -right-1.5 size-3 animate-spin"
			data-testid="chip-spinner"
		/>
		<span
			v-else
			class="ring-default absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2"
			:class="state === 'failed' ? 'bg-error' : 'bg-success'"
			:data-testid="`chip-dot-${state}`"
		/>
	</span>
</template>
