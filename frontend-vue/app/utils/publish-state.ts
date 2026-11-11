import type {
	ChangesSummary,
	ChipState,
	PublishEnvironment,
	PublishJob,
	PublishStep,
	Refusal,
	StepId,
	StepState,
} from '../types/publishing'

export const SUMMARY_ROUTE = '/dms/pages/modules/antelope-cloud/changes/summary'
export const CHANGES_PAGE_PATH = '/modules/antelope-cloud/changes'

export const IDLE_POLL_MS = 15_000
export const RUNNING_POLL_MS = 750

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

/** The steps that happen on AntelopeJS Cloud, which no task connects yet. */
export const CLOUD_STEPS: readonly {
	id: string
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

/** Refusals of the summary route that leave the chip without anything to say. */
const UNUSABLE_REPOSITORY_CODES: ReadonlySet<string> = new Set([
	'not_a_repository',
	'no_origin',
	'detached_head',
	'on_environment_branch',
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
	return reachedRefs(job).length === 0
		? 'Nothing reached origin'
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

function isRefusal(value: unknown): value is Refusal {
	return (
		typeof value === 'object' &&
		value !== null &&
		'code' in value &&
		'message' in value &&
		typeof value.code === 'string' &&
		typeof value.message === 'string'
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
