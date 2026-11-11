import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import PublishRoute from '../app/components/PublishRoute.vue'
import { installDms, job, step } from './helpers/dms'

function stepNode(wrapper: ReturnType<typeof mount>, id: string) {
	return wrapper.find(`[data-testid="route-step-${id}"]`)
}

describe('PublishRoute', () => {
	it('draws each git step by its state: icon, spinner, check, x and dash', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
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
		const wrapper = mount(PublishRoute, { props: { job: job() } })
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

	it('keeps the four AntelopeJS Cloud steps muted and marked "Not connected yet"', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
				job: job({
					steps: [
						step('commit', 'done'),
						step('tag', 'done'),
						step('move', 'done'),
						step('push', 'done'),
					],
					status: 'succeeded',
				}),
			},
		})
		const cloud = wrapper.find('[data-testid="route-cloud-group"]')
		const titles = cloud.findAll('li').map((item) => item.find('b').text())
		expect(titles).toEqual([
			'Provision resources',
			'Build image',
			'Health check',
			'Switch traffic',
		])
		for (const item of cloud.findAll('li')) {
			expect(item.text()).toContain('Not connected yet')
			expect(item.classes()).toContain('opacity-50')
		}
		expect(cloud.find('[data-testid="route-spinner"]').exists()).toBe(false)
	})

	it('shows the log of the running step', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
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

	it('does not claim the version is saved locally when neither commit nor tag is done', () => {
		installDms()
		const wrapper = mount(PublishRoute, {
			props: {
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
		const wrapper = mount(PublishRoute, { props: { job: job() } })
		expect(wrapper.find('[data-testid="route-failure"]').exists()).toBe(false)
	})
})
