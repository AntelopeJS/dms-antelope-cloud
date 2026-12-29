import type { VueWrapper } from '@vue/test-utils'
import type {
	PublishEnvironment,
	PublishSteps,
	StepState,
} from '../../app/types/publishing'
import { job, step } from './dms'

/** The props the Unpublished changes page gives the publish form. */
export const PROPS = {
	summaryUrl: '/dms/pages/modules/antelope-cloud/changes/summary',
	publishUrl: '/dms/pages/modules/antelope-cloud/changes/publish',
	statusUrl: '/dms/pages/modules/antelope-cloud/changes/publish',
	publishNoteUrl: '/dms/pages/modules/antelope-cloud/resources/publish-note',
	cloudStepsUrl: '/dms/pages/modules/antelope-cloud/deployments/publish-steps',
	deploymentsUrl: '/modules/antelope-cloud/deployments',
}

/** Preview, which runs v15, and a QA branch not created yet. */
export const ENVIRONMENTS: PublishEnvironment[] = [
	{
		name: 'preview',
		branch: 'env/preview',
		commit: 'a'.repeat(40),
		version: 15,
	},
	{ name: 'qa', branch: 'env/qa', commit: null, version: null },
]

/** The four git steps of a publish that pushed. */
export const DONE_STEPS = [
	step('commit', 'done'),
	step('tag', 'done'),
	step('move', 'done'),
	step('push', 'done'),
]

/** The commit SHA pushed by deployment-following tests. */
export const COMMIT = '4be81a2'.padEnd(40, '0')

/** A publish job whose four git steps pushed {@link COMMIT}. */
export const PUSHED = job({
	status: 'succeeded',
	steps: DONE_STEPS,
	commit: COMMIT,
})

const CLOUD_IDS = ['provision', 'build', 'health', 'switch'] as const

/** A `following` Cloud-steps answer with the four steps in `states`. */
export function following(
	outcome: 'running' | 'live' | 'failed',
	states: readonly StepState[],
	failure: {
		title: string
		visitors: string
		buildLogUrl: string | null
	} | null = null,
): PublishSteps {
	return {
		state: 'following',
		deploymentUrl: '/modules/antelope-cloud/deployment/dep-preview-6',
		steps: CLOUD_IDS.map((id, index) => ({
			id,
			status: states[index] ?? 'todo',
		})),
		outcome,
		failure,
	}
}

/** The fields of the mounted form. */
export function form(wrapper: VueWrapper) {
	return {
		message: wrapper.find('[data-testid="publish-message"]'),
		versionName: wrapper.find('[data-testid="publish-version-name"]'),
		notes: wrapper.find('[data-testid="publish-release-notes"]'),
		submit: wrapper.find('[data-testid="publish-submit"]'),
	}
}
