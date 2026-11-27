<script setup lang="ts">
import { computed } from 'vue'
import type {
	PublishJob,
	PublishStep,
	PublishSteps,
	StepState,
} from '../types/publishing'
import {
	type CloudStepView,
	cloudStepViews,
	failureTitle,
	isSavedLocally,
	logStep,
	reachedRefs,
	STATE_ICONS,
	STEP_ICONS,
} from '../utils/publish-state'

/**
 * The route of one publish: the four git steps with their live state, the four
 * AntelopeJS Cloud steps as `cloud` reports them, the failure when there is
 * one, and the log of the step at work, scrolled within a box of about twelve
 * lines. It draws the `job` and `cloud` it is given and reads nothing.
 */
const props = defineProps<{ job: PublishJob; cloud: PublishSteps | null }>()

const cloudSteps = computed(() => cloudStepViews(props.job, props.cloud))
const cloudFailure = computed(() =>
	props.cloud?.state === 'following' && props.cloud.failure
		? { ...props.cloud.failure, url: props.cloud.deploymentUrl }
		: null,
)
const log = computed(() => logStep(props.job))
const reached = computed(() => reachedRefs(props.job))
const isFailed = computed(
	() => props.job.status === 'failed' && props.job.failure !== null,
)

function markIcon(state: StepState, idle: string): string {
	return state === 'todo' || state === 'running' ? idle : STATE_ICONS[state]
}

function stepIcon(step: PublishStep): string {
	return markIcon(step.state, STEP_ICONS[step.id])
}

function cloudIcon(step: CloudStepView): string {
	return markIcon(step.state, step.icon)
}

const STEP_TONES: Record<StepState, string> = {
	todo: 'opacity-60',
	running: 'border-primary/40 ring-primary/20 ring-2',
	done: '',
	skipped: 'opacity-80',
	failed: 'border-error/40 bg-error/10',
}

const MARK_TONES: Record<StepState, string> = {
	todo: 'text-muted',
	running: 'text-primary border-primary/40',
	done: 'text-primary bg-primary/10 border-primary/40',
	skipped: 'text-muted',
	failed: 'text-error bg-error/10 border-error/40',
}
</script>

<template>
	<div class="flex min-w-0 flex-col gap-3 text-sm">
		<div class="flex flex-col gap-2">
			<span class="text-muted flex items-center gap-1.5 text-xs font-medium">
				<UIcon name="i-ph-git-branch-light" class="size-3.5" />
				In your repository
			</span>
			<ol class="m-0 grid list-none grid-cols-2 gap-2 p-0">
				<li
					v-for="step in props.job.steps"
					:key="step.id"
					class="border-default bg-default flex min-w-0 items-start gap-2 rounded-md border p-2.5"
					:class="STEP_TONES[step.state]"
					:data-testid="`route-step-${step.id}`"
					:data-state="step.state"
				>
					<span
						class="grid size-[22px] shrink-0 place-items-center rounded-full border text-xs"
						:class="MARK_TONES[step.state]"
					>
						<UIcon
							v-if="step.state === 'running'"
							name="i-ph-circle-notch"
							class="size-3.5 animate-spin"
							data-testid="route-spinner"
						/>
						<UIcon v-else :name="stepIcon(step)" class="size-3.5" />
					</span>
					<span class="min-w-0 text-[12.5px] leading-tight">
						<b class="text-highlighted block truncate font-semibold">
							{{ step.title }}
						</b>
						<small
							class="text-dimmed mt-0.5 block truncate font-mono text-[10.5px]"
						>
							{{ step.detail }}
						</small>
					</span>
				</li>
			</ol>
		</div>

		<div class="flex flex-col gap-2" data-testid="route-cloud-group">
			<span class="text-muted flex items-center gap-1.5 text-xs font-medium">
				<UIcon name="i-ph-cloud-light" class="size-3.5" />
				On AntelopeJS Cloud
			</span>
			<ol class="m-0 grid list-none grid-cols-2 gap-2 p-0">
				<li
					v-for="step in cloudSteps"
					:key="step.id"
					class="border-default bg-default flex min-w-0 items-start gap-2 rounded-md border p-2.5"
					:class="STEP_TONES[step.state]"
					:data-testid="`route-cloud-${step.id}`"
					:data-state="step.state"
				>
					<span
						class="grid size-[22px] shrink-0 place-items-center rounded-full border text-xs"
						:class="MARK_TONES[step.state]"
					>
						<UIcon
							v-if="step.state === 'running'"
							name="i-ph-circle-notch"
							class="size-3.5 animate-spin"
							data-testid="route-cloud-spinner"
						/>
						<UIcon v-else :name="cloudIcon(step)" class="size-3.5" />
					</span>
					<span class="min-w-0 text-[12.5px] leading-tight">
						<b class="text-highlighted block truncate font-semibold">
							{{ step.title }}
						</b>
						<small class="text-dimmed mt-0.5 block truncate text-[10.5px]">
							{{ step.detail }}
						</small>
					</span>
				</li>
			</ol>
			<p
				v-if="props.cloud?.state === 'unavailable'"
				class="text-muted m-0 text-xs"
				data-testid="route-cloud-unavailable"
			>
				{{ props.cloud.message }}
			</p>
		</div>

		<UAlert
			v-if="cloudFailure"
			color="error"
			variant="subtle"
			icon="i-ph-warning-circle-light"
			:title="cloudFailure.title"
			data-testid="route-cloud-failure"
		>
			<template #description>
				<p class="m-0">{{ cloudFailure.visitors }}</p>
				<DmsLink
					:to="cloudFailure.url"
					class="text-primary mt-1 inline-flex items-center gap-1 text-[12.5px] font-medium"
					data-testid="route-cloud-deployment"
				>
					View deployment
					<UIcon name="i-ph-arrow-right-light" class="size-3.5" />
				</DmsLink>
				<DmsLink
					v-if="cloudFailure.buildLogUrl"
					:to="cloudFailure.buildLogUrl"
					class="text-primary mt-1 ml-4 inline-flex items-center gap-1 text-[12.5px] font-medium"
					data-testid="route-cloud-build-log"
				>
					Build log
					<UIcon name="i-ph-terminal-window" class="size-3.5" />
				</DmsLink>
			</template>
		</UAlert>

		<UAlert
			v-if="isFailed && props.job.failure"
			color="error"
			variant="subtle"
			icon="i-ph-warning-circle-light"
			:title="failureTitle(props.job)"
			data-testid="route-failure"
		>
			<template #description>
				<p class="m-0">{{ props.job.failure.message }}</p>
				<ul
					v-if="reached.length > 0"
					class="m-0 mt-1 list-none p-0"
					data-testid="route-reached"
				>
					<li v-for="ref in reached" :key="ref" class="font-mono text-xs">
						{{ ref }}
					</li>
				</ul>
				<p
					v-if="isSavedLocally(props.job)"
					class="m-0 mt-1"
					data-testid="route-saved-locally"
				>
					Your version is saved locally
				</p>
			</template>
		</UAlert>

		<pre
			v-if="log && log.log"
			class="border-default bg-elevated text-toned m-0 max-h-60 max-w-full min-w-0 overflow-auto rounded-md border px-3 py-2.5 font-mono text-[11.5px] leading-relaxed whitespace-pre"
			:class="{ 'border-error/40 text-error': isFailed }"
			data-testid="route-log"
			>{{ log.log }}</pre>
	</div>
</template>
