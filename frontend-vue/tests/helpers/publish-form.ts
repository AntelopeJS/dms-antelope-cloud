import type { VueWrapper } from '@vue/test-utils'
import type { PublishEnvironment } from '../../app/types/publishing'
import { step } from './dms'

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

/** The fields of the mounted form. */
export function form(wrapper: VueWrapper) {
	return {
		message: wrapper.find('[data-testid="publish-message"]'),
		versionName: wrapper.find('[data-testid="publish-version-name"]'),
		notes: wrapper.find('[data-testid="publish-release-notes"]'),
		submit: wrapper.find('[data-testid="publish-submit"]'),
	}
}
