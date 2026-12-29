import { describe, expect, it } from 'vitest'
import type { PublishSteps } from '../app/types/publishing'
import {
	cloudStepViews,
	isCloudSettled,
	publishHeading,
} from '../app/utils/publish-state'
import { job } from './helpers/dms'
import { following, PUSHED } from './helpers/publish-form'

function followed(outcome: 'running' | 'live' | 'failed'): PublishSteps {
	return following(outcome, [
		'skipped',
		outcome === 'running' ? 'running' : 'done',
		outcome === 'failed' ? 'failed' : 'todo',
		'todo',
	])
}

function heading(cloud: PublishSteps | null, isFollowing: boolean): string {
	const { title, description } = publishHeading(PUSHED, cloud, isFollowing)
	return `${title} | ${description}`
}

describe('publish state', () => {
	it('places each Cloud step where the Cloud reports it, in route order, whatever order it answers in', () => {
		const cloud = followed('running')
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
		expect(heading(followed('live'), false)).toBe(
			'v16 is live on Preview | Tagged release/v16',
		)
		expect(heading(followed('failed'), false)).toBe(
			'v16 failed on Preview | Tagged release/v16',
		)
		expect(heading(null, false)).toBe(
			'v16 is published to Preview | Tagged release/v16',
		)
	})

	it('keeps the git heading while the git steps run', () => {
		const running = job()
		expect(publishHeading(running, followed('live'), true).title).toBe(
			'Publishing',
		)
		expect(publishHeading(running, followed('live'), true).description).toBe(
			'Version 16 → Preview',
		)
	})

	it('settles once the deployment is live or failed, or cannot be followed, and not while it runs or waits or the Cloud did not answer', () => {
		expect(
			[
				followed('running'),
				{ state: 'waiting', steps: [] } satisfies PublishSteps,
				followed('live'),
				followed('failed'),
				{
					state: 'unavailable',
					reason: 'not_connected',
					message: 'Connect this DMS.',
				} satisfies PublishSteps,
				{
					state: 'unavailable',
					reason: 'unreachable',
					message: 'AntelopeJS Cloud did not answer.',
				} satisfies PublishSteps,
			].map(isCloudSettled),
		).toEqual([false, false, true, true, true, false])
	})
})
