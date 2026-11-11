import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import PublishForm from '../app/components/PublishForm.vue'
import type { PublishNote } from '../app/types/publishing'
import { installDms, routedReads, summary } from './helpers/dms'
import { ENVIRONMENTS, PROPS } from './helpers/publish-form'

describe('PublishForm resource note', () => {
	const REDIS: PublishNote = {
		tone: 'info',
		icon: 'i-ph-cube',
		title: 'This version adds a dependency: Redis',
		description:
			'Detected from @antelopejs/redis in antelope.config.ts. Created on preview before the build.',
		actions: [
			{
				label: 'Review plan',
				to: '/modules/antelope-cloud/resources?environment=preview',
			},
		],
	}

	function noteFor(notes: Record<string, PublishNote | null>) {
		return {
			[PROPS.publishNoteUrl]: (url: URL) =>
				notes[url.searchParams.get('environment') ?? ''] ?? null,
		}
	}

	it('shows what the version adds to the chosen environment above Deploy to, with a link to review the plan', () => {
		installDms({
			data: summary({ environments: ENVIRONMENTS }),
			routes: noteFor({ preview: REDIS }),
		})
		const wrapper = mount(PublishForm, { props: PROPS })
		const note = wrapper.find('[data-testid="publish-note"]')
		expect(note.find('b').text()).toBe('This version adds a dependency: Redis')
		expect(note.text()).toContain('Detected from @antelopejs/redis')
		expect(
			note.find('[data-testid="publish-note-action"]').attributes('href'),
		).toBe('/modules/antelope-cloud/resources?environment=preview')
		expect(wrapper.html().indexOf('data-testid="publish-note"')).toBeLessThan(
			wrapper.html().indexOf('data-testid="env-preview"'),
		)
	})

	it('reads the note again for the environment the owner picks, and shows none when it adds nothing there', async () => {
		installDms({
			data: summary({ environments: ENVIRONMENTS }),
			routes: noteFor({ preview: REDIS, qa: null }),
		})
		const wrapper = mount(PublishForm, { props: PROPS })
		await wrapper.find('[data-testid="env-qa"] input').setValue(true)
		expect(routedReads).toEqual([
			`${PROPS.publishNoteUrl}?environment=preview`,
			`${PROPS.publishNoteUrl}?environment=qa`,
		])
		expect(wrapper.find('[data-testid="publish-note"]').exists()).toBe(false)
	})

	it('shows no note when the read fails', () => {
		installDms({
			data: summary(),
			routes: {
				[PROPS.publishNoteUrl]: () => {
					throw new Error('502')
				},
			},
		})
		const wrapper = mount(PublishForm, { props: PROPS })
		expect(wrapper.find('[data-testid="publish-note"]').exists()).toBe(false)
		expect(wrapper.find('form').exists()).toBe(true)
	})

	it('keeps the note when the next publish pushes the pending version again', () => {
		installDms({
			data: summary({
				pending: { number: 16, tag: 'release/v16', name: 'Version 16' },
				nextVersion: { number: 16, tag: 'release/v16' },
			}),
			routes: noteFor({ preview: REDIS }),
		})
		const wrapper = mount(PublishForm, { props: PROPS })
		expect(wrapper.find('[data-testid="publish-retry"]').exists()).toBe(true)
		expect(wrapper.find('[data-testid="publish-note"]').exists()).toBe(true)
	})
})
