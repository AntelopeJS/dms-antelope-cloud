<script setup lang="ts">
import {
	computed,
	onBeforeUnmount,
	onMounted,
	ref,
	shallowRef,
	watch,
} from 'vue'
import type {
	ChangesSummary,
	PublishInput,
	PublishJob,
	PublishNote,
	PublishSteps,
} from '../types/publishing'
import {
	CLOUD_FOLLOW_MS,
	CLOUD_POLL_MS,
	environmentLabel,
	environmentRoute,
	isCloudSettled,
	isCloudUnread,
	isRetry,
	pendingNotice,
	publishHeading,
	refusalOf,
	RUNNING_POLL_MS,
} from '../utils/publish-state'
import PublishRoute from './PublishRoute.vue'

/**
 * Publishes the working copy as a version: a commit message, an optional
 * version name and release notes, and the environment to deploy to, with what
 * the version adds there read from `publishNoteUrl`. A version saved locally
 * that origin lacks shows above the form; when the next publish pushes it
 * again, the form asks only for the environment. Submitting posts to
 * `publishUrl`, opens the route of the job in a dialog and reads `statusUrl`
 * until the job is over. A publish already running when the page opens is
 * read the same way. Once such a publish pushed, the dialog follows its
 * AntelopeJS Cloud steps from `cloudStepsUrl` until they end.
 */
const props = defineProps<{
	summaryUrl: string
	publishUrl: string
	statusUrl: string
	publishNoteUrl: string
	cloudStepsUrl: string
	deploymentsUrl: string
}>()

const MAX_POLL_FAILURES = 5

/** Why the dialog stopped following the Cloud steps before they ended. */
const CLOUD_LOST: Record<'unreadable' | 'timeout', string> = {
	unreadable: 'The AntelopeJS Cloud steps could not be read.',
	timeout: 'AntelopeJS Cloud is still deploying after 20 minutes.',
}

/**
 * One follow of a publish's Cloud steps. Only the current follow's answers
 * reach the screen: a read that lands after another follow began is dropped.
 */
interface CloudFollow {
	readonly url: string
	readonly deadline: number
	timer?: ReturnType<typeof setTimeout>
}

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
const cloud = ref<PublishSteps | null>(null)
const follow = shallowRef<CloudFollow | null>(null)
const isFollowing = computed(() => follow.value !== null)
const cloudLost = ref<keyof typeof CLOUD_LOST | null>(null)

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
const noteUrl = computed(() =>
	environment.value === null
		? null
		: `${props.publishNoteUrl}?environment=${encodeURIComponent(environment.value)}`,
)
const { data: noteData, error: noteError } = useApiData<PublishNote | null>(
	noteUrl,
	{ default: () => null },
)
const note = computed(() =>
	noteError.value || !noteData.value?.title ? null : noteData.value,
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

const heading = computed(() =>
	job.value
		? publishHeading(job.value, cloud.value, isFollowing.value)
		: { title: '', description: '' },
)
const isBusy = computed(() => isRunning.value || isFollowing.value)

let pollTimer: ReturnType<typeof setTimeout> | undefined
let isMounted = true

onBeforeUnmount(() => {
	isMounted = false
	clearTimeout(pollTimer)
	stopFollowing()
})

function stopFollowing(): void {
	clearTimeout(follow.value?.timer)
	follow.value = null
}

/** The Cloud steps at `url`, or null when the read failed or AntelopeJS Cloud did not answer the DMS. */
async function readSteps(url: string): Promise<PublishSteps | null> {
	try {
		const answer = await $authFetch<PublishSteps>(url)
		return isCloudUnread(answer) ? null : answer
	} catch {
		return null
	}
}

function loseCloud(why: keyof typeof CLOUD_LOST): void {
	stopFollowing()
	cloudLost.value = why
}

async function readCloud(
	current: CloudFollow,
	failures: number,
): Promise<void> {
	const answer = await readSteps(current.url)
	if (follow.value !== current) return
	if (answer !== null) cloud.value = answer
	const failed = answer === null ? failures + 1 : 0
	if (answer !== null && isCloudSettled(answer)) {
		stopFollowing()
		return
	}
	if (failed >= MAX_POLL_FAILURES) {
		loseCloud('unreadable')
		return
	}
	if (Date.now() + CLOUD_POLL_MS > current.deadline) {
		loseCloud('timeout')
		return
	}
	current.timer = setTimeout(
		() => void readCloud(current, failed),
		CLOUD_POLL_MS,
	)
}

function forgetCloud(): void {
	stopFollowing()
	cloud.value = null
	cloudLost.value = null
}

/** Shows a new publish, with its Cloud steps after the push until it pushes. */
function showNew(next: PublishJob): void {
	forgetCloud()
	job.value = next
}

/** Follows the Cloud steps of a publish this form saw push its commit. */
function followCloud(pushed: PublishJob): void {
	forgetCloud()
	if (pushed.status !== 'succeeded' || pushed.commit === null) return
	const query = new URLSearchParams({
		environment: pushed.environment,
		commit: pushed.commit,
	})
	const started: CloudFollow = {
		url: `${props.cloudStepsUrl}?${query.toString()}`,
		deadline: Date.now() + CLOUD_FOLLOW_MS,
	}
	follow.value = started
	void readCloud(started, 0)
}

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
	if (job.value) followCloud(job.value)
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
	showNew(latest)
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
	stopFollowing()
	try {
		const answer = await $authFetch<{ job: PublishJob }>(props.publishUrl, {
			method: 'POST',
			body: buildInput(name),
		})
		showNew(answer.job)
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
			<UAlert
				v-if="note"
				:color="note.tone === 'warning' ? 'warning' : 'info'"
				variant="subtle"
				:icon="note.icon ?? 'i-ph-cube'"
				:title="note.title"
				data-testid="publish-note"
			>
				<template #description>
					<p class="m-0">{{ note.description }}</p>
					<DmsLink
						v-for="action in note.actions?.filter((one) => one.to)"
						:key="action.label"
						:to="action.to"
						class="text-primary mt-1 inline-flex items-center gap-1 text-[12.5px] font-medium"
						data-testid="publish-note-action"
					>
						{{ action.label }}
						<UIcon name="i-ph-arrow-right-light" class="size-3.5" />
					</DmsLink>
				</template>
			</UAlert>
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
			<div class="flex flex-wrap items-center gap-2">
				<UButton
					type="submit"
					icon="i-ph-rocket-launch-light"
					:label="submitLabel"
					:disabled="!canSubmit"
					:loading="isSubmitting"
					data-testid="publish-submit"
				/>
				<UButton
					v-if="job && !isDialogOpen"
					color="neutral"
					variant="ghost"
					icon="i-ph-list-checks-light"
					:label="isBusy ? 'Show progress' : 'Show last publish'"
					data-testid="publish-show"
					@click="isDialogOpen = true"
				/>
			</div>
		</form>

		<UModal
			v-model:open="isDialogOpen"
			:title="heading.title"
			:description="heading.description"
		>
			<template #body>
				<div class="flex flex-col gap-3">
					<PublishRoute v-if="job" :job="job" :cloud="cloud" />
					<UAlert
						v-if="cloudLost"
						color="warning"
						variant="subtle"
						icon="i-ph-cloud-slash-light"
						:title="CLOUD_LOST[cloudLost]"
						data-testid="publish-cloud-lost"
					>
						<template #description>
							<DmsLink
								:to="props.deploymentsUrl"
								class="text-primary inline-flex items-center gap-1 text-[12.5px] font-medium"
								data-testid="publish-cloud-deployments"
							>
								Follow it on Deployments
								<UIcon name="i-ph-arrow-right-light" class="size-3.5" />
							</DmsLink>
						</template>
					</UAlert>
				</div>
			</template>
			<template #footer>
				<div class="flex w-full items-center justify-end gap-2">
					<UButton
						color="neutral"
						variant="outline"
						:label="isBusy ? 'Run in background' : 'Close'"
						@click="isDialogOpen = false"
					/>
				</div>
			</template>
		</UModal>
	</div>
</template>
