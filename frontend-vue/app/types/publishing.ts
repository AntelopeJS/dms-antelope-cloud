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
	startedAt: string
	finishedAt: string | null
}

export interface ChangesSummary {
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
	environments: PublishEnvironment[]
	job: PublishJob | null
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
