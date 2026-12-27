import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PublishForm from '../app/components/PublishForm.vue'
import { dms, installDms, job, step, summary } from './helpers/dms'
import { DONE_STEPS, ENVIRONMENTS, form, PROPS } from './helpers/publish-form'

function fetchError(status: number, body: unknown) {
	return Object.assign(new Error(`status ${status}`), {
		statusCode: status,
		data: body,
	})
}

describe('PublishForm', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	it('keeps the button disabled until the commit message has text', async () => {
		installDms({ data: summary() })
		const wrapper = mount(PublishForm, { props: PROPS })
		expect(form(wrapper).submit.attributes('disabled')).toBeDefined()
		await form(wrapper).message.setValue('   ')
		expect(form(wrapper).submit.attributes('disabled')).toBeDefined()
		await form(wrapper).message.setValue('Add the quote page')
		expect(form(wrapper).submit.attributes('disabled')).toBeUndefined()
	})

	it('names the environment on the button and describes each one by its versions', async () => {
		installDms({ data: summary({ environments: ENVIRONMENTS }) })
		const wrapper = mount(PublishForm, { props: PROPS })
		expect(form(wrapper).submit.text()).toBe('Publish to Preview')
		expect(wrapper.find('[data-testid="env-preview"]').text()).toBe(
			'env/previewv15 → v16',
		)
		expect(wrapper.find('[data-testid="env-qa"]').text()).toBe(
			'env/qanew branch → v16',
		)
		await wrapper.find('[data-testid="env-qa"] input').setValue(true)
		expect(form(wrapper).submit.text()).toBe('Publish to Qa')
	})

	it('hints at the tag and the default name of the next version', () => {
		installDms({
			data: summary({ nextVersion: { number: 16, tag: 'release/v16' } }),
		})
		const wrapper = mount(PublishForm, { props: PROPS })
		expect(wrapper.text()).toContain(
			'Tagged as release/v16. Leave empty for “Version 16”.',
		)
	})

	it('posts the trimmed input to the publish url, and leaves out the optional fields it was not given', async () => {
		installDms({ data: summary({ environments: ENVIRONMENTS }) })
		dms.authFetch.mockResolvedValue({
			job: job({ steps: DONE_STEPS, status: 'succeeded' }),
		})
		const wrapper = mount(PublishForm, { props: PROPS })
		await form(wrapper).message.setValue('  Add the quote page ')
		await wrapper.find('[data-testid="env-qa"] input').setValue(true)
		await wrapper.find('form').trigger('submit')
		await flushPromises()
		expect(dms.authFetch).toHaveBeenCalledExactlyOnceWith(PROPS.publishUrl, {
			method: 'POST',
			body: { message: 'Add the quote page', environment: 'qa' },
		})

		dms.authFetch.mockClear()
		await form(wrapper).message.setValue('Second')
		await form(wrapper).versionName.setValue('Quotes')
		await form(wrapper).notes.setValue('Customers can follow a quote')
		await wrapper.find('form').trigger('submit')
		await flushPromises()
		expect(dms.authFetch).toHaveBeenCalledExactlyOnceWith(PROPS.publishUrl, {
			method: 'POST',
			body: {
				message: 'Second',
				environment: 'qa',
				versionName: 'Quotes',
				releaseNotes: 'Customers can follow a quote',
			},
		})
	})

	it('shows the message of a 409 refusal inline and opens no dialog', async () => {
		installDms({ data: summary() })
		dms.authFetch.mockRejectedValue(
			fetchError(409, {
				refusal: {
					code: 'publish_running',
					message: 'A publish is already running.',
				},
			}),
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await form(wrapper).message.setValue('Go')
		await wrapper.find('form').trigger('submit')
		await flushPromises()
		expect(wrapper.find('[data-testid="publish-refusal"]').text()).toBe(
			'A publish is already running.',
		)
		expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
		expect(form(wrapper).submit.attributes('disabled')).toBeUndefined()
	})

	it('links to the page that fills what an environment lacks when the refusal names it', async () => {
		installDms({ data: summary() })
		dms.authFetch.mockRejectedValue(
			fetchError(409, {
				refusal: {
					code: 'environment_incomplete',
					message: 'Production cannot start yet: it lacks the app service.',
					environment: 'production',
					lacks: ['the app service'],
					fix: {
						label: 'First-run setup',
						to: '/modules/antelope-cloud/setup',
					},
				},
			}),
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await form(wrapper).message.setValue('Go')
		await wrapper.find('form').trigger('submit')
		await flushPromises()

		const fix = wrapper.find('[data-testid="publish-refusal-fix"]')
		expect(fix.text()).toBe('First-run setup')
		expect(fix.attributes('href')).toBe('/modules/antelope-cloud/setup')
	})

	it('shows the message of a 400 refusal inline', async () => {
		installDms({ data: summary() })
		dms.authFetch.mockRejectedValue(
			fetchError(400, {
				refusal: {
					code: 'invalid_input',
					field: 'message',
					message: 'The commit message is too long.',
				},
			}),
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await form(wrapper).message.setValue('Go')
		await wrapper.find('form').trigger('submit')
		await flushPromises()
		expect(wrapper.find('[data-testid="publish-refusal"]').text()).toBe(
			'The commit message is too long.',
		)
	})

	it('shows a generic message when the failed request carries no refusal', async () => {
		installDms({ data: summary() })
		dms.authFetch.mockRejectedValue(new Error('network down'))
		const wrapper = mount(PublishForm, { props: PROPS })
		await form(wrapper).message.setValue('Go')
		await wrapper.find('form').trigger('submit')
		await flushPromises()
		expect(wrapper.find('[data-testid="publish-refusal"]').text()).toBe(
			'The publish request failed. Try again.',
		)
	})

	it('says a version origin lacks is saved locally, and that publishing again pushes it', () => {
		installDms({
			data: summary({
				pending: { number: 16, tag: 'release/v16', name: 'Version 16' },
				nextVersion: { number: 16, tag: 'release/v16' },
			}),
		})
		const notice = mount(PublishForm, { props: PROPS }).find(
			'[data-testid="publish-pending"]',
		)
		expect(notice.find('b').text()).toBe(
			'release/v16 is saved locally and has not reached origin',
		)
		expect(notice.attributes('description')).toBe('Publish again to push it.')
	})

	it('says the next publish makes a new version once the branch moved past the one origin lacks', () => {
		installDms({
			data: summary({
				pending: { number: 16, tag: 'release/v16', name: 'Version 16' },
				nextVersion: { number: 17, tag: 'release/v17' },
			}),
		})
		const notice = mount(PublishForm, { props: PROPS }).find(
			'[data-testid="publish-pending"]',
		)
		expect(notice.attributes('description')).toBe(
			'Your branch moved on since, so the next publish makes release/v17 and leaves release/v16 local.',
		)
	})

	it('says nothing of a pending version when origin holds every version', () => {
		installDms({ data: summary({ pending: null }) })
		const wrapper = mount(PublishForm, { props: PROPS })
		expect(wrapper.find('[data-testid="publish-pending"]').exists()).toBe(false)
	})

	it('shows the refusal of an unusable repository instead of the form', () => {
		installDms({
			data: summary({
				ready: false,
				refusal: {
					code: 'no_origin',
					message: 'This repository has no origin remote.',
				},
			}),
		})
		const wrapper = mount(PublishForm, { props: PROPS })
		expect(wrapper.find('[data-testid="publish-not-ready"]').text()).toBe(
			'This repository has no origin remote.',
		)
		expect(wrapper.find('form').exists()).toBe(false)
	})

	it('says the form could not be loaded when the first read of the changes fails', () => {
		installDms({ error: new Error('502') })
		const wrapper = mount(PublishForm, { props: PROPS })
		expect(wrapper.find('[data-testid="publish-unread"]').text()).toBe(
			'Could not load the publish form. Reload the page to try again.',
		)
	})

	it('keeps the form when a later read of the changes fails', () => {
		installDms({ data: summary(), error: new Error('502') })
		const wrapper = mount(PublishForm, { props: PROPS })
		expect(form(wrapper).message.exists()).toBe(true)
		expect(wrapper.find('[data-testid="publish-unread"]').exists()).toBe(false)
	})

	it('opens the dialog on 202, reads the status every 750 ms while it runs, and refreshes the page when it succeeds', async () => {
		installDms({ data: summary() })
		const running = job({
			steps: [
				step('commit', 'running'),
				step('tag', 'todo'),
				step('move', 'todo'),
				step('push', 'todo'),
			],
		})
		const stillRunning = job({
			steps: [
				step('commit', 'done'),
				step('tag', 'running'),
				step('move', 'todo'),
				step('push', 'todo'),
			],
		})
		const succeeded = job({
			status: 'succeeded',
			steps: DONE_STEPS,
			finishedAt: '2026-11-05T10:00:05.000Z',
		})
		dms.authFetch
			.mockResolvedValueOnce({ job: running })
			.mockResolvedValueOnce({ job: stillRunning })
			.mockResolvedValueOnce({ job: succeeded })
		const wrapper = mount(PublishForm, { props: PROPS })
		await form(wrapper).message.setValue('Go')
		await wrapper.find('form').trigger('submit')
		await flushPromises()

		expect(wrapper.find('[role="dialog"] h3').text()).toBe('Publishing')
		expect(dms.authFetch).toHaveBeenCalledTimes(1)

		await vi.advanceTimersByTimeAsync(749)
		expect(dms.authFetch).toHaveBeenCalledTimes(1)
		await vi.advanceTimersByTimeAsync(1)
		expect(dms.authFetch).toHaveBeenCalledTimes(2)
		expect(dms.authFetch).toHaveBeenLastCalledWith(PROPS.statusUrl)
		expect(
			wrapper
				.find('[data-testid="route-step-commit"]')
				.attributes('data-state'),
		).toBe('done')
		expect(dms.refreshPageBlocks).not.toHaveBeenCalled()

		await vi.advanceTimersByTimeAsync(750)
		expect(dms.authFetch).toHaveBeenCalledTimes(3)
		expect(wrapper.find('[role="dialog"] h3').text()).toBe(
			'v16 is published to Preview',
		)
		expect(dms.refreshPageBlocks).toHaveBeenCalledTimes(1)

		await vi.advanceTimersByTimeAsync(5000)
		expect(dms.authFetch).toHaveBeenCalledTimes(3)
	})

	it('empties the form once the version is published', async () => {
		installDms({ data: summary() })
		dms.authFetch.mockResolvedValue({
			job: job({ status: 'succeeded', steps: DONE_STEPS }),
		})
		const wrapper = mount(PublishForm, { props: PROPS })
		await form(wrapper).message.setValue('Go')
		await wrapper.find('form').trigger('submit')
		await flushPromises()
		expect(form(wrapper).message.element).toHaveProperty('value', '')
		expect(form(wrapper).submit.attributes('disabled')).toBeDefined()
	})

	it('shows the failed state and refreshes the page when the job fails', async () => {
		installDms({ data: summary() })
		const failed = job({
			status: 'failed',
			steps: [
				step('commit', 'done'),
				step('tag', 'done'),
				step('move', 'done'),
				step('push', 'failed'),
			],
			failure: {
				step: 'push',
				message: 'Push rejected by origin',
				origin: [{ ref: 'refs/heads/develop', reached: false }],
			},
		})
		dms.authFetch
			.mockResolvedValueOnce({ job: job() })
			.mockResolvedValueOnce({ job: failed })
		const wrapper = mount(PublishForm, { props: PROPS })
		await form(wrapper).message.setValue('Go')
		await wrapper.find('form').trigger('submit')
		await flushPromises()
		await vi.advanceTimersByTimeAsync(750)

		expect(wrapper.find('[role="dialog"] h3').text()).toBe('Publish failed')
		expect(wrapper.find('[role="dialog"] > p').text()).toBe('title push failed')
		expect(wrapper.find('[data-testid="route-failure"] b').text()).toBe(
			'Nothing reached origin',
		)
		expect(dms.refreshPageBlocks).toHaveBeenCalledTimes(1)
		expect(form(wrapper).submit.attributes('disabled')).toBeUndefined()
	})

	it('follows a publish that runs when the page opens until it ends, then refreshes the page', async () => {
		installDms({
			data: summary({
				ready: false,
				refusal: {
					code: 'publish_running',
					message: 'A publish is running. Wait for it to finish.',
				},
				job: job(),
			}),
		})
		dms.authFetch.mockResolvedValueOnce({ job: job() }).mockResolvedValueOnce({
			job: job({ status: 'succeeded', steps: DONE_STEPS }),
		})
		mount(PublishForm, { props: PROPS })
		await flushPromises()

		await vi.advanceTimersByTimeAsync(750)
		expect(dms.authFetch).toHaveBeenCalledExactlyOnceWith(PROPS.statusUrl)
		expect(dms.refreshPageBlocks).not.toHaveBeenCalled()

		await vi.advanceTimersByTimeAsync(750)
		expect(dms.authFetch).toHaveBeenCalledTimes(2)
		expect(dms.refreshPageBlocks).toHaveBeenCalledTimes(1)
	})

	it('keeps the draft and drops the refusal once the publish of someone else, which refused this one, succeeded', async () => {
		const stub = installDms({ data: summary() })
		const theirs = job({ id: 'job-theirs' })
		stub.refresh.mockImplementation(async () => {
			stub.data.value = summary({ job: theirs })
		})
		dms.authFetch.mockImplementation(
			async (_url: string, options?: { method?: string }) => {
				if (options?.method !== 'POST')
					return { job: { ...theirs, status: 'succeeded', steps: DONE_STEPS } }
				throw fetchError(409, {
					refusal: {
						code: 'publish_running',
						message: 'A publish is running. Wait for it to finish.',
					},
				})
			},
		)
		const wrapper = mount(PublishForm, { props: PROPS })
		await form(wrapper).message.setValue('My own draft')
		await form(wrapper).versionName.setValue('Quotes')
		await form(wrapper).notes.setValue('Long notes')
		await wrapper.find('form').trigger('submit')
		await flushPromises()
		await vi.advanceTimersByTimeAsync(750)

		expect(wrapper.find('[role="dialog"] h3').text()).toBe(
			'v16 is published to Preview',
		)
		expect(wrapper.find('[data-testid="publish-refusal"]').exists()).toBe(false)
		expect(form(wrapper).message.element).toHaveProperty(
			'value',
			'My own draft',
		)
		expect(form(wrapper).versionName.element).toHaveProperty('value', 'Quotes')
		expect(form(wrapper).notes.element).toHaveProperty('value', 'Long notes')
	})

	it('says the publish was interrupted when the status route no longer knows it, and lets the owner publish again', async () => {
		installDms({ data: summary() })
		dms.authFetch
			.mockResolvedValueOnce({ job: job() })
			.mockResolvedValueOnce({ job: null })
		const wrapper = mount(PublishForm, { props: PROPS })
		await form(wrapper).message.setValue('Go')
		await wrapper.find('form').trigger('submit')
		await flushPromises()

		await vi.advanceTimersByTimeAsync(750)
		await vi.advanceTimersByTimeAsync(5000)

		expect(wrapper.find('[data-testid="publish-interrupted"]').text()).toBe(
			'The publish was interrupted. Check Versions before publishing again.',
		)
		expect(dms.authFetch).toHaveBeenCalledTimes(2)
		expect(dms.refreshPageBlocks).toHaveBeenCalledTimes(1)
		expect(form(wrapper).submit.attributes('disabled')).toBeUndefined()
	})

	it('pushes the version origin lacks again as it was made, asking for no message, name or notes', async () => {
		installDms({
			data: summary({
				pending: { number: 16, tag: 'release/v16', name: 'Version 16' },
				nextVersion: { number: 16, tag: 'release/v16' },
			}),
		})
		dms.authFetch.mockResolvedValue({
			job: job({ status: 'succeeded', steps: DONE_STEPS }),
		})
		const wrapper = mount(PublishForm, { props: PROPS })

		expect(
			[
				form(wrapper).message,
				form(wrapper).versionName,
				form(wrapper).notes,
			].map((field) => field.exists()),
		).toEqual([false, false, false])
		expect(wrapper.find('[data-testid="publish-retry"]').text()).toBe(
			'Publishing again pushes release/v16 as it was made.',
		)
		expect(form(wrapper).submit.text()).toBe('Push release/v16 to Preview')

		await wrapper.find('form').trigger('submit')
		await flushPromises()
		expect(dms.authFetch).toHaveBeenCalledExactlyOnceWith(PROPS.publishUrl, {
			method: 'POST',
			body: { environment: 'preview' },
		})
	})

	it('reads the summary again after a refusal, so a retry form that went stale asks for the message', async () => {
		const stub = installDms({
			data: summary({
				pending: { number: 16, tag: 'release/v16', name: 'Version 16' },
				nextVersion: { number: 16, tag: 'release/v16' },
			}),
		})
		stub.refresh.mockImplementation(async () => {
			stub.data.value = summary({
				pending: { number: 16, tag: 'release/v16', name: 'Version 16' },
				nextVersion: { number: 17, tag: 'release/v17' },
			})
		})
		dms.authFetch.mockRejectedValue(
			fetchError(400, {
				refusal: {
					code: 'invalid_input',
					field: 'message',
					message: 'Write a commit message.',
				},
			}),
		)
		const wrapper = mount(PublishForm, { props: PROPS })

		await wrapper.find('form').trigger('submit')
		await flushPromises()

		expect(stub.refresh).toHaveBeenCalledOnce()
		expect(form(wrapper).message.exists()).toBe(true)
		expect(wrapper.find('[data-testid="publish-refusal"]').text()).toBe(
			'Write a commit message.',
		)
	})

	it('asks for a commit message once the branch moved past the version origin lacks', () => {
		installDms({
			data: summary({
				pending: { number: 16, tag: 'release/v16', name: 'Version 16' },
				nextVersion: { number: 17, tag: 'release/v17' },
			}),
		})
		const wrapper = mount(PublishForm, { props: PROPS })
		expect(form(wrapper).message.exists()).toBe(true)
		expect(wrapper.find('[data-testid="publish-retry"]').exists()).toBe(false)
		expect(form(wrapper).submit.text()).toBe('Publish to Preview')
	})

	it('says in a neutral line, not a warning, that everything is published', () => {
		installDms({
			data: summary({
				ready: false,
				refusal: {
					code: 'nothing_to_publish',
					message:
						'Everything is published: the working copy is the latest version.',
				},
				files: [],
			}),
		})
		const wrapper = mount(PublishForm, { props: PROPS })
		expect(wrapper.find('[data-testid="publish-up-to-date"]').text()).toBe(
			'Everything is published. Edits you make appear here.',
		)
		expect(wrapper.find('[role="alert"]').exists()).toBe(false)
		expect(wrapper.find('form').exists()).toBe(false)
	})

	it('stops reading the status once the form is gone', async () => {
		installDms({ data: summary() })
		dms.authFetch.mockResolvedValue({ job: job() })
		const wrapper = mount(PublishForm, { props: PROPS })
		await form(wrapper).message.setValue('Go')
		await wrapper.find('form').trigger('submit')
		await flushPromises()
		wrapper.unmount()
		await vi.advanceTimersByTimeAsync(3000)
		expect(dms.authFetch).toHaveBeenCalledTimes(1)
	})
})
