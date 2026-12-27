import type {
	ChangesSummary,
	ChipState,
	CloudStepId,
	EnvironmentLive,
	PublishEnvironment,
	PublishJob,
	PublishStep,
	PublishSteps,
	Refusal,
	StepId,
	StepState,
} from '../types/publishing'

export const SUMMARY_ROUTE = '/dms/pages/modules/antelope-cloud/changes/summary'
export const CHANGES_PAGE_PATH = '/modules/antelope-cloud/changes'

export const IDLE_POLL_MS = 15_000
export const RUNNING_POLL_MS = 750
export const RECONNECT_POLL_MS = 3_000
export const CLOUD_POLL_MS = 2_000
export const CLOUD_FOLLOW_MS = 20 * 60_000

/** Icons of a step that has not run yet. */
export const STEP_ICONS: Record<StepId, string> = {
	commit: 'i-ph-git-commit-light',
	tag: 'i-ph-tag-light',
	move: 'i-ph-git-branch-light',
	push: 'i-ph-cloud-arrow-up-light',
}

export const STATE_ICONS: Record<
	Exclude<StepState, 'todo' | 'running'>,
	string
> = {
	done: 'i-ph-check-light',
	failed: 'i-ph-x-light',
	skipped: 'i-ph-minus-light',
}

/** The steps that happen on AntelopeJS Cloud after the push, in order. */
const CLOUD_STEPS: readonly {
	id: CloudStepId
	title: string
	icon: string
}[] = [
	{ id: 'provision', title: 'Provision resources', icon: 'i-ph-cube-light' },
	{ id: 'build', title: 'Build image', icon: 'i-ph-package-light' },
	{ id: 'health', title: 'Health check', icon: 'i-ph-heartbeat-light' },
	{
		id: 'switch',
		title: 'Switch traffic',
		icon: 'i-ph-arrows-left-right-light',
	},
]

/** What a Cloud step says under its title while it is followed. */
const CLOUD_DETAILS: Record<StepState, string> = {
	todo: 'Waiting',
	running: 'In progress',
	done: 'Done',
	skipped: 'Skipped',
	failed: 'Failed',
}

/** A Cloud step of the publish dialog: what it draws, whatever the Cloud said. */
export interface CloudStepView {
	id: CloudStepId
	title: string
	icon: string
	state: StepState
	detail: string
}

/** Whether the git steps pushed the version, so that the Cloud can build it. */
function isPushed(job: PublishJob): boolean {
	return job.steps.some((step) => step.id === 'push' && step.state === 'done')
}

function waitingDetail(job: PublishJob, cloud: PublishSteps | null): string {
	if (cloud?.state === 'unavailable') return 'Not followed here'
	return isPushed(job) ? 'Waiting for AntelopeJS Cloud' : 'After the push'
}

/**
 * The four Cloud steps of a publish: each as the Cloud reports it while its
 * deployment is followed, else still to do, waiting for the push or for the
 * Cloud.
 */
export function cloudStepViews(
	job: PublishJob,
	cloud: PublishSteps | null,
): CloudStepView[] {
	const reported = new Map(
		cloud?.state === 'following'
			? cloud.steps.map((step) => [step.id, step.status])
			: [],
	)
	return CLOUD_STEPS.map((step) => {
		const state = reported.get(step.id)
		return state === undefined
			? { ...step, state: 'todo', detail: waitingDetail(job, cloud) }
			: { ...step, state, detail: CLOUD_DETAILS[state] }
	})
}

/** The publish dialog's title and description. */
export interface PublishHeading {
	title: string
	description: string
}

/**
 * The publish dialog's heading: the git steps' while they run or after they
 * failed; once pushed, `Publishing` while the Cloud deployment is followed,
 * then whether it went live or failed; `published` when it is not followed.
 */
export function publishHeading(
	job: PublishJob,
	cloud: PublishSteps | null,
	isFollowing: boolean,
): PublishHeading {
	const target = environmentLabel(job.environment)
	const version = `v${job.version.number}`
	if (job.status === 'running')
		return {
			title: 'Publishing',
			description: `${job.version.name} → ${target}`,
		}
	if (job.status === 'failed') {
		const failed = job.steps.find(({ id }) => id === job.failure?.step)
		return {
			title: 'Publish failed',
			description: failed ? `${failed.title} failed` : '',
		}
	}
	const tagged = `Tagged ${job.version.tag}`
	if (cloud?.state === 'following' && cloud.outcome === 'live')
		return { title: `${version} is live on ${target}`, description: tagged }
	if (cloud?.state === 'following' && cloud.outcome === 'failed')
		return { title: `${version} failed on ${target}`, description: tagged }
	if (isFollowing)
		return { title: 'Publishing', description: `${version} → ${target}` }
	return { title: `${version} is published to ${target}`, description: tagged }
}

/** Whether the answer says only that AntelopeJS Cloud did not answer the DMS: a failed read, not news about the deployment. */
export function isCloudUnread(cloud: PublishSteps): boolean {
	return cloud.state === 'unavailable' && cloud.reason === 'unreachable'
}

/** Whether nothing more comes of a publish's Cloud steps: it went live, failed, or cannot be followed. */
export function isCloudSettled(cloud: PublishSteps): boolean {
	if (cloud.state === 'unavailable') return !isCloudUnread(cloud)
	return cloud.state === 'following' && cloud.outcome !== 'running'
}

/** Refusals of the summary route that leave the chip without anything to say. */
const UNUSABLE_REPOSITORY_CODES: ReadonlySet<string> = new Set([
	'not_a_repository',
	'no_origin',
	'detached_head',
	'on_environment_branch',
	'unreadable_working_copy',
])

/** Answers that mean the signed-in user may not see Publishing. */
export const HIDING_STATUSES: ReadonlySet<number> = new Set([401, 403, 404])

/** `preview` → `Preview`. */
export function environmentLabel(name: string): string {
	return name.charAt(0).toUpperCase() + name.slice(1)
}

/** The version label of an environment's row: `v15 → v16`, or `new branch`. */
export function environmentRoute(
	env: PublishEnvironment,
	nextNumber: number,
): string {
	if (env.commit === null) return `new branch → v${nextNumber}`
	const current = env.version === null ? 'unversioned' : `v${env.version}`
	return `${current} → v${nextNumber}`
}

/** What the navbar chip draws for the latest summary. */
export function chipState(summary: ChangesSummary): ChipState {
	if (summary.job?.status === 'running') return 'publishing'
	if (summary.job?.status === 'failed') return 'failed'
	return summary.files.length > 0 ? 'pending' : 'published'
}

/** Whether the chip has nothing to show: the repository cannot be published from, and no job exists. */
export function isRepositoryUnusable(summary: ChangesSummary): boolean {
	if (summary.job !== null) return false
	return (
		!summary.ready &&
		summary.refusal !== null &&
		UNUSABLE_REPOSITORY_CODES.has(summary.refusal.code)
	)
}

/** The step whose log the log box shows: the running one, else the last that ran. */
export function logStep(job: PublishJob): PublishStep | undefined {
	const running = job.steps.find((step) => step.state === 'running')
	if (running) return running
	return job.steps.filter((step) => step.state !== 'todo').at(-1)
}

/** Whether the version exists in the local repository, whatever happened to origin. */
export function isSavedLocally(job: PublishJob): boolean {
	return job.steps.some(
		(step) =>
			(step.id === 'commit' || step.id === 'tag') && step.state === 'done',
	)
}

/** The refs origin holds after a failed push. */
export function reachedRefs(job: PublishJob): string[] {
	return (job.failure?.origin ?? [])
		.filter((ref) => ref.reached)
		.map((ref) => ref.ref)
}

/** What the Changes page and the publish panel say about a version origin lacks. */
export interface PendingNotice {
	title: string
	description: string
}

/** Whether the next publish pushes the version origin lacks again, as it was made. */
export function isRetry(summary: ChangesSummary): boolean {
	return summary.pending?.number === summary.nextVersion.number
}

/**
 * The notice of a version saved locally that origin lacks, such as the one a
 * refused push leaves, or `null` when there is none or a publish runs.
 */
export function pendingNotice(summary: ChangesSummary): PendingNotice | null {
	const { pending, nextVersion, job } = summary
	if (pending === null || job?.status === 'running') return null
	return {
		title: `${pending.tag} is saved locally and has not reached origin`,
		description: isRetry(summary)
			? 'Publish again to push it.'
			: `Your branch moved on since, so the next publish makes ${nextVersion.tag} and leaves ${pending.tag} local.`,
	}
}

/** The alert title of a failed publish. */
export function failureTitle(job: PublishJob): string {
	const sent = job.failure?.origin ?? []
	if (job.failure?.step === 'push' && sent.length === 0)
		return 'Could not confirm what reached origin'
	const reached = reachedRefs(job).length
	if (reached === 0) return 'Nothing reached origin'
	return reached === sent.length
		? 'The version reached origin'
		: 'Part of the version reached origin'
}

/** The HTTP status a failed request carries, as ofetch and fetch report it. */
export function errorStatus(error: unknown): number | undefined {
	if (typeof error !== 'object' || error === null) return undefined
	for (const key of ['statusCode', 'status']) {
		const value = Reflect.get(error, key)
		if (typeof value === 'number') return value
	}
	return undefined
}

function isFix(value: unknown): value is NonNullable<Refusal['fix']> {
	return (
		typeof value === 'object' &&
		value !== null &&
		'label' in value &&
		'to' in value &&
		typeof value.label === 'string' &&
		typeof value.to === 'string'
	)
}

function isRefusal(value: unknown): value is Refusal {
	return (
		typeof value === 'object' &&
		value !== null &&
		'code' in value &&
		'message' in value &&
		typeof value.code === 'string' &&
		typeof value.message === 'string' &&
		(!('fix' in value) || isFix(value.fix))
	)
}

/** The refusal a 400 or 409 answer carries in its body, if it has one. */
export function refusalOf(error: unknown): Refusal | undefined {
	if (typeof error !== 'object' || error === null) return undefined
	const body: unknown = Reflect.get(error, 'data')
	if (typeof body !== 'object' || body === null || !('refusal' in body))
		return undefined
	return isRefusal(body.refusal) ? body.refusal : undefined
}

/** How the "What's live" widget reads the routes it polls. */
export const LIVE_POLL_MS = 15_000

/** The badge of an environment's state in the "What's live" widget. */
export const LIVE_BADGES: Record<
	EnvironmentLive['state'],
	{ label: string; color: 'success' | 'info' | 'neutral' | 'error' | 'warning' }
> = {
	live: { label: 'Live', color: 'success' },
	building: { label: 'Building', color: 'info' },
	sleeping: { label: 'Sleeping', color: 'neutral' },
	failed: { label: 'Failed', color: 'error' },
	waiting: { label: 'Waiting', color: 'warning' },
	unknown: { label: 'Unknown', color: 'neutral' },
}
