import { describe, expect, it } from 'vitest'
import type { PublishSteps } from '../app/types/publishing'
import {
	cloudStepViews,
	isCloudSettled,
	publishHeading,
} from '../app/utils/publish-state'
import { job, step } from './helpers/dms'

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

function following(outcome: 'running' | 'live' | 'failed'): PublishSteps {
	return {
		state: 'following',
		deploymentId: 'dep-preview-6',
		deploymentUrl: '/modules/antelope-cloud/deployment/dep-preview-6',
		steps: [
			{ id: 'provision', status: 'skipped' },
			{ id: 'build', status: outcome === 'running' ? 'running' : 'done' },
			{ id: 'health', status: outcome === 'failed' ? 'failed' : 'todo' },
			{ id: 'switch', status: 'todo' },
		],
		outcome,
		failure: null,
	}
}

function heading(cloud: PublishSteps | null, isFollowing: boolean): string {
	const { title, description } = publishHeading(PUSHED, cloud, isFollowing)
	return `${title} | ${description}`
}

describe('publish state', () => {
	it('places each Cloud step where the Cloud reports it, in route order, whatever order it answers in', () => {
		const cloud = following('running')
		const reversed: PublishSteps = {
			...cloud,
			steps: [...cloud.steps].reverse(),
		}
		expect(
			cloudStepViews(PUSHED, reversed).map(
				({ id, state, detail }) => `${id} ${state} ${detail}`,
			),
		).toEqual([
			'provision skipped Skipped',
			'build running In progress',
			'health todo Waiting',
			'switch todo Waiting',
		])
	})

	it('heads the dialog Publishing while the Cloud runs, then live or failed, and published when nothing follows it', () => {
		expect(heading(null, true)).toBe('Publishing | v16 → Preview')
		expect(heading({ state: 'waiting', steps: [] }, true)).toBe(
			'Publishing | v16 → Preview',
		)
		expect(heading(following('live'), false)).toBe(
			'v16 is live on Preview | Tagged release/v16',
		)
		expect(heading(following('failed'), false)).toBe(
			'v16 failed on Preview | Tagged release/v16',
		)
		expect(heading(null, false)).toBe(
			'v16 is published to Preview | Tagged release/v16',
		)
	})

	it('keeps the git heading while the git steps run or after they failed', () => {
		const running = job()
		expect(publishHeading(running, following('live'), true).title).toBe(
			'Publishing',
		)
		expect(publishHeading(running, following('live'), true).description).toBe(
			'Version 16 → Preview',
		)
	})

	it('settles once the deployment is live or failed, or cannot be followed, and not while it runs or waits or the Cloud did not answer', () => {
		expect(
			[
				following('running'),
				{ state: 'waiting', steps: [] } satisfies PublishSteps,
				following('live'),
				following('failed'),
				{
					state: 'unavailable',
					reason: 'not_connected',
					message: 'Connect this DMS.',
				} satisfies PublishSteps,
				{
					state: 'unavailable',
					reason: 'untracked',
					message: 'No AntelopeJS Cloud environment builds env/qa.',
				} satisfies PublishSteps,
				{
					state: 'unavailable',
					reason: 'no_project',
					message: 'The AntelopeJS Cloud project no longer exists.',
				} satisfies PublishSteps,
				{
					state: 'unavailable',
					reason: 'unreachable',
					message: 'AntelopeJS Cloud did not answer.',
				} satisfies PublishSteps,
			].map(isCloudSettled),
		).toEqual([false, false, true, true, true, true, true, false])
	})
})
