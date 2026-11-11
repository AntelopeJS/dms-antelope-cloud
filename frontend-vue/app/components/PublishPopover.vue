<script setup lang="ts">
import { computed } from 'vue'
import { usePublishSummary } from '../composables/usePublishSummary'
import {
	CHANGES_PAGE_PATH,
	environmentLabel,
	pendingNotice,
} from '../utils/publish-state'
import ChangedFiles from './ChangedFiles.vue'
import PublishRoute from './PublishRoute.vue'

/**
 * The body of the publish side panel: what would ship, the environment it
 * would go to, the first files, a link to review and publish, the route of
 * the publish while one runs or after one failed, and a version saved locally
 * that origin lacks.
 */
const PREVIEW_LIMIT = 3

const { summary, count } = usePublishSummary()

const job = computed(() => {
	const latest = summary.value?.job
	return latest && latest.status !== 'succeeded' ? latest : null
})
const target = computed(() => summary.value?.environments[0] ?? null)
const notice = computed(() =>
	summary.value ? pendingNotice(summary.value) : null,
)
const heading = computed(
	() => `${count.value} ${count.value === 1 ? 'change' : 'changes'}`,
)
</script>

<template>
	<div
		v-if="summary"
		class="flex min-h-0 flex-col gap-4 overflow-y-auto p-4 text-sm"
	>
		<div class="flex flex-col gap-1">
			<h3
				class="text-highlighted flex items-center gap-2 text-base font-semibold"
			>
				<UIcon name="i-ph-rocket-launch-light" class="size-4 shrink-0" />
				<span data-testid="popover-heading">{{ heading }}</span>
				<span
					v-if="summary.branch"
					class="text-muted font-mono text-xs font-normal"
				>
					on {{ summary.branch }}
				</span>
			</h3>
			<p
				v-if="target"
				class="text-muted m-0 text-xs"
				data-testid="popover-target"
			>
				Publishes to {{ environmentLabel(target.name) }}
				<span class="font-mono">{{ target.branch }}</span>
			</p>
		</div>

		<PublishRoute v-if="job" :job="job" :cloud="null" />

		<UAlert
			v-if="notice"
			color="warning"
			variant="subtle"
			icon="i-ph-cloud-slash-light"
			:title="notice.title"
			:description="notice.description"
			data-testid="popover-pending"
		/>

		<ChangedFiles
			:files="summary.files"
			:limit="PREVIEW_LIMIT"
			:review-href="CHANGES_PAGE_PATH"
		/>

		<DmsLink
			:to="CHANGES_PAGE_PATH"
			class="text-primary inline-flex items-center gap-1 text-[12.5px] font-medium"
			data-testid="popover-review"
		>
			Review and publish
			<UIcon name="i-ph-arrow-right-light" class="size-3.5" />
		</DmsLink>
	</div>
</template>
