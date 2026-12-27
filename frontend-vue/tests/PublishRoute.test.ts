import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import PublishRoute from '../app/components/PublishRoute.vue'
import type { PublishSteps, StepState } from '../app/types/publishing'
import { installDms, job, step } from './helpers/dms'

function stepNode(wrapper: ReturnType<typeof mount>, id: string) {
	return wrapper.find(`[data-testid="route-step-${id}"]`)
}

const PUSHED = job({
	status: 'succeeded',
	commit: '4be81a2'.padEnd(40, '0'),
	steps: [
		step('commit', 'done'),
		step('tag', 'done'),
		step('move', 'done'),
		step('push', 'done'),
	],
})

const CLOUD_IDS = ['provision', 'build', 'health', 'switch'] as const

function following(
	outcome: 'running' | 'live' | 'failed',
	states: StepState[],
): PublishSteps {
	return {
		state: 'following',
		deploymentId: 'dep-preview-6',
		deploymentUrl: '/modules/antelope-cloud/deployment/dep-preview-6',
		steps: CLOUD_IDS.map((id, index) => ({
			id,
			status: states[index] ?? 'todo',
		})),
		outcome,
		failure: null,
	}
}

/** Each Cloud step as `id state title detail`. */
function cloudSteps(wrapper: ReturnType<typeof mount>): string[] {
	return wrapper
		.find('[data-testid="route-cloud-group"]')
		.findAll('li')
		.map((item) =>
			[
				item.attributes('data-testid')?.replace('route-cloud-', ''),
				item.attributes('data-state'),
				item.find('b').text(),
				item.find('small').text(),
			].join(' '),
		)
}

describe('PublishRoute', () => {
	it('draws each git step by its state: icon, spinner, check, x and dash', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
				cloud: null,
				job: job({
					steps: [
						step('commit', 'done'),
						step('tag', 'running'),
						step('move', 'skipped'),
						step('push', 'failed'),
					],
				}),
			},
		})
		expect(stepNode(wrapper, 'commit').find('i').attributes('data-icon')).toBe(
			'i-ph-check-light',
		)
		expect(
			stepNode(wrapper, 'tag').find('[data-testid="route-spinner"]').exists(),
		).toBe(true)
		expect(stepNode(wrapper, 'move').find('i').attributes('data-icon')).toBe(
			'i-ph-minus-light',
		)
		expect(stepNode(wrapper, 'push').find('i').attributes('data-icon')).toBe(
			'i-ph-x-light',
		)
		expect(wrapper.findAll('[data-testid="route-spinner"]')).toHaveLength(1)
	})

	it('shows the icon of its own step for a step that has not run', () => {
		installDms()
		const wrapper = mount(PublishRoute, { props: { cloud: null, job: job() } })
		const icons = ['commit', 'tag', 'move', 'push'].map((id) =>
			stepNode(wrapper, id).find('i').attributes('data-icon'),
		)
		expect(icons).toEqual([
			'i-ph-git-commit-light',
			'i-ph-tag-light',
			'i-ph-git-branch-light',
			'i-ph-cloud-arrow-up-light',
		])
	})

	it('shows the detail of a skipped step', () => {
		installDms()
		const skipped = {
			...step('commit', 'skipped'),
			detail: 'nothing to commit',
		}
		const wrapper = mount(PublishRoute, {
			props: {
				cloud: null,
				job: job({
					steps: [
						skipped,
						step('tag', 'todo'),
						step('move', 'todo'),
						step('push', 'todo'),
					],
				}),
			},
		})
		expect(stepNode(wrapper, 'commit').text()).toContain('nothing to commit')
	})

	it('waits for the push, then for AntelopeJS Cloud, before the Cloud reports a deployment', () => {
		installDms()
		const pushing = mount(PublishRoute, {
			props: { cloud: null, job: job() },
		})
		const pushed = mount(PublishRoute, {
			props: { cloud: { state: 'waiting', steps: [] }, job: PUSHED },
		})
		expect(cloudSteps(pushing)).toEqual([
			'provision todo Provision resources After the push',
			'build todo Build image After the push',
			'health todo Health check After the push',
			'switch todo Switch traffic After the push',
		])
		expect(cloudSteps(pushed)).toEqual([
			'provision todo Provision resources Waiting for AntelopeJS Cloud',
			'build todo Build image Waiting for AntelopeJS Cloud',
			'health todo Health check Waiting for AntelopeJS Cloud',
			'switch todo Switch traffic Waiting for AntelopeJS Cloud',
		])
	})

	it('draws each Cloud step as the Cloud reports it, with the spinner on the running one', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
				job: PUSHED,
				cloud: following('running', ['skipped', 'done', 'running', 'todo']),
			},
		})
		expect(cloudSteps(wrapper)).toEqual([
			'provision skipped Provision resources Skipped',
			'build done Build image Done',
			'health running Health check In progress',
			'switch todo Switch traffic Waiting',
		])
		const health = wrapper.find('[data-testid="route-cloud-health"]')
		expect(health.find('[data-testid="route-cloud-spinner"]').exists()).toBe(
			true,
		)
		expect(
			wrapper
				.find('[data-testid="route-cloud-build"] i')
				.attributes('data-icon'),
		).toBe('i-ph-check-light')
		expect(wrapper.find('[data-testid="route-cloud-failure"]').exists()).toBe(
			false,
		)
	})

	it('says what visitors see and links the deployment when the Cloud deployment failed', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
				job: PUSHED,
				cloud: {
					...following('failed', ['skipped', 'done', 'failed', 'skipped']),
					failure: {
						title: 'Failed at the health check',
						visitors:
							'Visitors still see v15 on Preview: AntelopeJS Cloud kept it serving.',
						buildLogUrl: null,
					},
				},
			},
		})
		const failure = wrapper.find('[data-testid="route-cloud-failure"]')
		expect(failure.find('[data-testid="route-cloud-build-log"]').exists()).toBe(
			false,
		)
		expect(failure.find('b').text()).toBe('Failed at the health check')
		expect(failure.text()).toContain(
			'Visitors still see v15 on Preview: AntelopeJS Cloud kept it serving.',
		)
		expect(
			failure.find('[data-testid="route-cloud-deployment"]').attributes('href'),
		).toBe('/modules/antelope-cloud/deployment/dep-preview-6')
		expect(
			wrapper
				.find('[data-testid="route-cloud-health"] i')
				.attributes('data-icon'),
		).toBe('i-ph-x-light')
	})

	it('links the log of the failed build next to the deployment when a build failed', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
				job: PUSHED,
				cloud: {
					...following('failed', ['skipped', 'failed', 'skipped', 'skipped']),
					failure: {
						title: 'Failed at the build: tsc found 3 errors',
						visitors: 'Visitors get no site on Preview yet.',
						buildLogUrl:
							'/modules/antelope-cloud/deployment/dep-preview-6?log=build',
					},
				},
			},
		})
		const failure = wrapper.find('[data-testid="route-cloud-failure"]')
		expect(
			failure.find('[data-testid="route-cloud-build-log"]').attributes('href'),
		).toBe('/modules/antelope-cloud/deployment/dep-preview-6?log=build')
		expect(
			failure.find('[data-testid="route-cloud-deployment"]').attributes('href'),
		).toBe('/modules/antelope-cloud/deployment/dep-preview-6')
	})

	it('says why the Cloud steps are not followed, under the group, and leaves them to do', () => {
		installDms()
		const message =
			'No AntelopeJS Cloud environment builds env/qa, so nothing deploys this version.'
		const wrapper = mount(PublishRoute, {
			props: {
				job: PUSHED,
				cloud: { state: 'unavailable', reason: 'untracked', message },
			},
		})
		expect(wrapper.find('[data-testid="route-cloud-unavailable"]').text()).toBe(
			message,
		)
		expect(cloudSteps(wrapper)[0]).toBe(
			'provision todo Provision resources Not followed here',
		)
	})

	it('shows the log of the running step', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
				cloud: null,
				job: job({
					steps: [
						step('commit', 'done', '$ git commit'),
						step('tag', 'running', '$ git tag -a release/v16'),
						step('move', 'todo', '$ never'),
						step('push', 'todo'),
					],
				}),
			},
		})
		expect(wrapper.find('[data-testid="route-log"]').text()).toBe(
			'$ git tag -a release/v16',
		)
	})

	it('shows the log of the last step that ran when none is running', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
				cloud: null,
				job: job({
					status: 'succeeded',
					steps: [
						step('commit', 'done', '$ git commit'),
						step('tag', 'done', '$ git tag'),
						step('move', 'done', '$ git branch -f'),
						step('push', 'done', '$ git push'),
					],
				}),
			},
		})
		expect(wrapper.find('[data-testid="route-log"]').text()).toBe('$ git push')
	})

	it('titles a failure "Nothing reached origin" when no ref reached it, and says the version is saved locally', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
				cloud: null,
				job: job({
					status: 'failed',
					steps: [
						step('commit', 'done'),
						step('tag', 'done'),
						step('move', 'done'),
						step('push', 'failed', '! [rejected]'),
					],
					failure: {
						step: 'push',
						message: 'Push rejected by origin',
						origin: [
							{ ref: 'refs/heads/develop', reached: false },
							{ ref: 'refs/tags/release/v16', reached: false },
						],
					},
				}),
			},
		})
		const alert = wrapper.find('[data-testid="route-failure"]')
		expect(alert.find('b').text()).toBe('Nothing reached origin')
		expect(alert.text()).toContain('Push rejected by origin')
		expect(alert.find('[data-testid="route-reached"]').exists()).toBe(false)
		expect(alert.find('[data-testid="route-saved-locally"]').text()).toBe(
			'Your version is saved locally',
		)
	})

	it('titles a failure "Part of the version reached origin" and lists the refs that did', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
				cloud: null,
				job: job({
					status: 'failed',
					steps: [
						step('commit', 'done'),
						step('tag', 'done'),
						step('move', 'done'),
						step('push', 'failed'),
					],
					failure: {
						step: 'push',
						message: 'Connection reset',
						origin: [
							{ ref: 'refs/heads/develop', reached: true },
							{ ref: 'refs/tags/release/v16', reached: false },
						],
					},
				}),
			},
		})
		const alert = wrapper.find('[data-testid="route-failure"]')
		expect(alert.find('b').text()).toBe('Part of the version reached origin')
		expect(
			alert
				.findAll('[data-testid="route-reached"] li')
				.map((item) => item.text()),
		).toEqual(['refs/heads/develop'])
	})

	it.each([
		[
			'The version reached origin',
			[
				{ ref: 'refs/heads/develop', reached: true },
				{ ref: 'refs/tags/release/v16', reached: true },
			],
		],
		['Could not confirm what reached origin', []],
	])('titles a push that lost its connection "%s"', (title, origin) => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
				cloud: null,
				job: job({
					status: 'failed',
					steps: [
						step('commit', 'done'),
						step('tag', 'done'),
						step('move', 'done'),
						step('push', 'failed'),
					],
					failure: { step: 'push', message: 'Connection reset', origin },
				}),
			},
		})
		expect(wrapper.find('[data-testid="route-failure"] b').text()).toBe(title)
	})

	it('does not claim the version is saved locally when neither commit nor tag is done', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
				cloud: null,
				job: job({
					status: 'failed',
					steps: [
						step('commit', 'failed'),
						step('tag', 'todo'),
						step('move', 'todo'),
						step('push', 'todo'),
					],
					failure: { step: 'commit', message: 'Commit failed', origin: [] },
				}),
			},
		})
		const alert = wrapper.find('[data-testid="route-failure"]')
		expect(alert.find('b').text()).toBe('Nothing reached origin')
		expect(alert.find('[data-testid="route-saved-locally"]').exists()).toBe(
			false,
		)
	})

	it('puts the failure alert above the log, so a long log never pushes it out of view', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
				cloud: null,
				job: job({
					status: 'failed',
					steps: [
						step('commit', 'done'),
						step('tag', 'done'),
						step('move', 'done'),
						step('push', 'failed', '! [rejected] (fetch first)'),
					],
					failure: { step: 'push', message: 'Pull them', origin: [] },
				}),
			},
		})
		const alert = wrapper.find('[data-testid="route-failure"]').element
		const log = wrapper.find('[data-testid="route-log"]').element
		expect(
			alert.compareDocumentPosition(log) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
	})

	it('draws no failure alert for a running job', () => {
		installDms()
		const wrapper = mount(PublishRoute, { props: { cloud: null, job: job() } })
		expect(wrapper.find('[data-testid="route-failure"]').exists()).toBe(false)
	})
})
