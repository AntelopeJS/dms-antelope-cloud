/** What a changed file did, as the changes summary reports it. */
export type ChangeKind = 'added' | 'modified' | 'deleted'

/** A file of the working copy that differs from the last published version. */
export interface ChangedFile {
	kind: ChangeKind
	path: string
	additions: number | null
	deletions: number | null
}

/** A reason the changes page or a publish request refuses to go on. */
export interface Refusal {
	code: string
	message: string
	field?: string
	branch?: string
	/** The page that fills what an environment lacks, when the refusal names one. */
	fix?: { label: string; to: string }
}

/** A branch a version can be published to. */
export interface PublishEnvironment {
	name: string
	branch: string
	commit: string | null
	version: number | null
}

/** The four git steps of a publish, in order. */
export type StepId = 'commit' | 'tag' | 'move' | 'push'

export type StepState = 'todo' | 'running' | 'done' | 'skipped' | 'failed'

export interface PublishStep {
	id: StepId
	state: StepState
	title: string
	detail: string
	log: string
}

/** After a failed push: whether origin holds the SHA of one pushed ref. */
interface OriginRef {
	ref: string
	reached: boolean
}

interface PublishFailure {
	step: StepId
	message: string
	/** Each ref the push sent; empty when it sent none, or when origin could not be read after it. */
	origin: OriginRef[]
}

interface VersionRef {
	number: number
	tag: string
	name: string
}

export interface PublishJob {
	id: string
	status: 'running' | 'succeeded' | 'failed'
	version: VersionRef
	environment: string
	steps: PublishStep[]
	failure: PublishFailure | null
	/** The commit the publish pushes, known once the commit step ended. */
	commit: string | null
	startedAt: string
	finishedAt: string | null
}

/** What the publish chip and its panel read of the unpublished changes. */
export interface ChipSummary {
	ready: boolean
	refusal: Refusal | null
	branch: string | null
	/** The latest version origin holds. */
	since: VersionRef | null
	/** The latest version made here after `since` whose tag origin does not hold. */
	pending: VersionRef | null
	files: ChangedFile[]
	totals: { files: number; additions: number; deletions: number }
	nextVersion: { number: number; tag: string }
	/** The environments a publish may move, null when the read left them out. */
	environments: PublishEnvironment[] | null
	job: PublishJob | null
}

/** The unpublished changes with the environments a publish may move. */
export interface ChangesSummary extends ChipSummary {
	environments: PublishEnvironment[]
}

/** The body the publish route accepts; a retry needs no message. */
export interface PublishInput {
	message?: string
	versionName?: string
	releaseNotes?: string
	environment: string
}

/** The state the navbar chip draws. */
export type ChipState = 'pending' | 'publishing' | 'published' | 'failed'

/** The four AntelopeJS Cloud steps of a publish, after the git steps. */
export type CloudStepId = 'provision' | 'build' | 'health' | 'switch'

interface CloudStep {
	id: CloudStepId
	status: StepState
}

/**
 * The Cloud steps of one publish, as the Deployments page's
 * `publish-steps` route answers them.
 */
export type PublishSteps =
	| {
			state: 'unavailable'
			reason: 'not_connected' | 'no_project' | 'untracked' | 'unreachable'
			message: string
	  }
	| { state: 'waiting'; steps: CloudStep[] }
	| {
			state: 'following'
			deploymentId: string
			deploymentUrl: string
			steps: CloudStep[]
			outcome: 'running' | 'live' | 'failed'
			failure: {
				title: string
				visitors: string
				/** Opens the failed build's log on the deployment's page; null when no build failed. */
				buildLogUrl: string | null
			} | null
	  }

/** What the next version adds to an environment, as the Resources page's `publish-note` route answers it. */
export interface PublishNote {
	tone?: string
	title?: string
	description?: string
	icon?: string
	actions?: { label: string; to?: string }[]
}

/** One environment and what it serves, for the "What's live" widget. */
export interface EnvironmentLive {
	id: string
	name: string
	label: string
	version: string | null
	state: 'live' | 'building' | 'sleeping' | 'failed' | 'waiting' | 'unknown'
	url: string | null
	logsUrl: string
}

/** What the "What's live" widget's route answers. */
export type EnvironmentsLive =
	| { state: 'unavailable'; message: string }
	| { state: 'ok'; environments: EnvironmentLive[] }
