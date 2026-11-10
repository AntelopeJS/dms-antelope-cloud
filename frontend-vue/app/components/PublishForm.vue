<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type {
	ChangesSummary,
	PublishInput,
	PublishJob,
} from '../types/publishing'
import {
	environmentLabel,
	environmentRoute,
	isRetry,
	pendingNotice,
	refusalOf,
	RUNNING_POLL_MS,
} from '../utils/publish-state'
import PublishRoute from './PublishRoute.vue'

/**
 * Publishes the working copy as a version: a commit message, an optional
 * version name and release notes, and the environment to deploy to. A version
 * saved locally that origin lacks shows above the form; when the next publish
 * pushes it again, the form asks only for the environment. Submitting
 * posts to `publishUrl`, opens the route of the job in a dialog and reads
 * `statusUrl` until the job is over. A publish already running when the page
 * opens is read the same way.
 */
const props = defineProps<{
	summaryUrl: string
	publishUrl: string
	statusUrl: string
}>()

const MAX_POLL_FAILURES = 5

const { $authFetch } = useAuthFetch()
const { data: summary, refresh: refreshSummary } =
	useApiData<ChangesSummary | null>(() => props.summaryUrl, {
		default: () => null,
	})

const message = ref('')
const versionName = ref('')
const releaseNotes = ref('')
const chosenEnvironment = ref<string | null>(null)
const refusalMessage = ref<string | null>(null)
const isInterrupted = ref(false)
const job = ref<PublishJob | null>(null)
const isDialogOpen = ref(false)
const isSubmitting = ref(false)

const environment = computed({
	get: () =>
		chosenEnvironment.value ?? summary.value?.environments[0]?.name ?? null,
	set: (name: string | null) => {
		chosenEnvironment.value = name
	},
})
const environmentItems = computed(() =>
	(summary.value?.environments ?? []).map((env) => ({
		value: env.name,
		label: env.branch,
		description: environmentRoute(env, summary.value?.nextVersion.number ?? 0),
	})),
)
const isRunning = computed(() => job.value?.status === 'running')
const isUpToDate = computed(
	() =>
		summary.value?.ready === false &&
		summary.value.refusal?.code === 'nothing_to_publish',
)
const retryTag = computed(() =>
	summary.value && isRetry(summary.value)
		? summary.value.nextVersion.tag
		: null,
)
const notice = computed(() =>
	summary.value && !isRunning.value ? pendingNotice(summary.value) : null,
)
const canSubmit = computed(
	() =>
		(retryTag.value !== null || message.value.trim() !== '') &&
		environment.value !== null &&
		!isSubmitting.value &&
		!isRunning.value,
)
const submitLabel = computed(() => {
	const target = environmentLabel(environment.value ?? '')
	return retryTag.value === null
		? `Publish to ${target}`.trim()
		: `Push ${retryTag.value} to ${target}`.trim()
})
const versionHint = computed(() => {
	const next = summary.value?.nextVersion.number
	return next === undefined
		? 'Leave empty for the default name.'
		: `Tagged as release/v${next}. Leave empty for “Version ${next}”.`
})

const dialogTitle = computed(() => {
	const current = job.value
	if (!current) return ''
	if (current.status === 'succeeded') {
		return `v${current.version.number} is published to ${environmentLabel(current.environment)}`
	}
	return current.status === 'failed' ? 'Publish failed' : 'Publishing'
})
const dialogDescription = computed(() => {
	const current = job.value
	if (!current) return ''
	if (current.status === 'running') {
		return `${current.version.name} → ${environmentLabel(current.environment)}`
	}
	if (current.status !== 'failed') return `Tagged ${current.version.tag}`
	const failed = current.steps.find(({ id }) => id === current.failure?.step)
	return failed ? `${failed.title} failed` : ''
})

let pollTimer: ReturnType<typeof setTimeout> | undefined
let isMounted = true

onBeforeUnmount(() => {
	isMounted = false
	clearTimeout(pollTimer)
})

function buildInput(name: string): PublishInput {
	if (retryTag.value !== null) return { environment: name }
	const input: PublishInput = {
		message: message.value.trim(),
		environment: name,
	}
	if (versionName.value.trim() !== '')
		input.versionName = versionName.value.trim()
	if (releaseNotes.value.trim() !== '')
		input.releaseNotes = releaseNotes.value.trim()
	return input
}

async function finish(): Promise<void> {
	if (job.value?.status === 'succeeded') {
		message.value = ''
		versionName.value = ''
		releaseNotes.value = ''
	}
	await refreshPageBlocks()
}

async function readJob(): Promise<PublishJob | null> {
	const answer = await $authFetch<{ job: PublishJob | null }>(props.statusUrl)
	return answer.job
}

function schedulePoll(failures: number): void {
	pollTimer = setTimeout(() => void poll(failures), RUNNING_POLL_MS)
}

async function interrupt(): Promise<void> {
	job.value = null
	isDialogOpen.value = false
	isInterrupted.value = true
	await refreshPageBlocks()
}

async function poll(failures: number): Promise<void> {
	if (!isMounted) return
	try {
		const latest = await readJob()
		if (!isMounted) return
		if (latest === null) {
			await interrupt()
			return
		}
		job.value = latest
		if (latest.status === 'running') schedulePoll(0)
		else await finish()
	} catch {
		if (failures + 1 < MAX_POLL_FAILURES) schedulePoll(failures + 1)
		else
			refusalMessage.value =
				'Lost track of the publish. Reload the page to see where it stands.'
	}
}

function adopt(latest: PublishJob | null | undefined): void {
	if (latest?.status !== 'running' || isRunning.value) return
	job.value = latest
	isInterrupted.value = false
	schedulePoll(0)
}

onMounted(() => adopt(summary.value?.job))
watch(() => summary.value?.job, adopt)

async function submit(): Promise<void> {
	const name = environment.value
	if (!canSubmit.value || name === null) return
	isSubmitting.value = true
	refusalMessage.value = null
	isInterrupted.value = false
	try {
		const answer = await $authFetch<{ job: PublishJob }>(props.publishUrl, {
			method: 'POST',
			body: buildInput(name),
		})
		job.value = answer.job
		isDialogOpen.value = true
		if (answer.job.status === 'running') schedulePoll(0)
		else await finish()
	} catch (error) {
		refusalMessage.value =
			refusalOf(error)?.message ?? 'The publish request failed. Try again.'
		await refreshSummary()
	} finally {
		isSubmitting.value = false
	}
}
</script>

<template>
	<div class="flex min-w-0 flex-col gap-4 text-sm">
		<UAlert
			v-if="notice"
			color="warning"
			variant="subtle"
			icon="i-ph-cloud-slash-light"
			:title="notice.title"
			:description="notice.description"
			data-testid="publish-pending"
		/>
		<UAlert
			v-if="isInterrupted"
			color="warning"
			variant="subtle"
			icon="i-ph-warning-circle-light"
			title="The publish was interrupted. Check Versions before publishing again."
			data-testid="publish-interrupted"
		/>
		<p
			v-if="isUpToDate"
			class="text-muted m-0"
			data-testid="publish-up-to-date"
		>
			Everything is published. Edits you make appear here.
		</p>
		<UAlert
			v-else-if="summary && !summary.ready && summary.refusal"
			color="warning"
			variant="subtle"
			icon="i-ph-warning-circle-light"
			:title="summary.refusal.message"
			data-testid="publish-not-ready"
		/>
		<form
			v-else-if="summary"
			class="flex flex-col gap-4"
			@submit.prevent="submit"
		>
			<p v-if="retryTag" class="text-muted m-0" data-testid="publish-retry">
				Publishing again pushes {{ retryTag }} as it was made.
			</p>
			<template v-else>
				<UFormField label="Commit message" required>
					<UInput
						v-model="message"
						class="w-full"
						icon="i-ph-git-commit-light"
						:maxlength="500"
						data-testid="publish-message"
					/>
				</UFormField>
				<UFormField label="Version name" :hint="versionHint">
					<UInput
						v-model="versionName"
						class="w-full"
						:maxlength="120"
						data-testid="publish-version-name"
					/>
				</UFormField>
				<UFormField label="Release notes" hint="optional">
					<UTextarea
						v-model="releaseNotes"
						class="w-full"
						:rows="2"
						:maxlength="5000"
						placeholder="What changes for your team or customers…"
						data-testid="publish-release-notes"
					/>
				</UFormField>
			</template>
			<UFormField label="Deploy to">
				<URadioGroup
					v-model="environment"
					:items="environmentItems"
					value-key="value"
				/>
			</UFormField>
			<UAlert
				v-if="refusalMessage"
				color="error"
				variant="subtle"
				icon="i-ph-warning-circle-light"
				:title="refusalMessage"
				data-testid="publish-refusal"
			/>
			<div>
				<UButton
					type="submit"
					icon="i-ph-rocket-launch-light"
					:label="submitLabel"
					:disabled="!canSubmit"
					:loading="isSubmitting"
					data-testid="publish-submit"
				/>
			</div>
		</form>

		<UModal
			v-model:open="isDialogOpen"
			:title="dialogTitle"
			:description="dialogDescription"
		>
			<template #body>
				<PublishRoute v-if="job" :job="job" />
			</template>
			<template #footer>
				<div class="flex w-full items-center justify-end gap-2">
					<UButton
						color="neutral"
						variant="outline"
						:label="job?.status === 'running' ? 'Run in background' : 'Close'"
						@click="isDialogOpen = false"
					/>
				</div>
			</template>
		</UModal>
	</div>
</template>
