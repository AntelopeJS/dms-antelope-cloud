import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ChangedFiles from '../app/components/ChangedFiles.vue'
import { dms, file, installDms } from './helpers/dms'
import { setRoutePath } from './helpers/frontend-module'

const MIXED = [
	file('deleted', 'pages/legacy/rfq.ts', 0, 212),
	file('modified', 'pages/orders/list.ts', 24, 6),
	file('added', 'pages/quotes/detail.ts', 148, 0),
	file('added', 'README.md', 3, 0),
]

describe('ChangedFiles', () => {
	it('groups by kind in the order Added, Modified, Deleted with each count', () => {
		installDms()
		const wrapper = mount(ChangedFiles, { props: { files: MIXED } })
		const groups = wrapper.findAll('[data-testid^="changed-files-group-"]')
		expect(groups.map((group) => group.attributes('data-testid'))).toEqual([
			'changed-files-group-added',
			'changed-files-group-modified',
			'changed-files-group-deleted',
		])
		expect(groups[0]?.find('h4').text()).toBe('Added 2')
		expect(groups[1]?.find('h4').text()).toBe('Modified 1')
		expect(groups[2]?.find('h4').text()).toBe('Deleted 1')
	})

	it('writes the letter, the dimmed directory, the basename and the line counts of a file', () => {
		installDms()
		const wrapper = mount(ChangedFiles, {
			props: { files: [file('modified', 'pages/orders/list.ts', 24, 6)] },
		})
		const row = wrapper.find('li')
		expect(row.find('span[title="Modified"]').text()).toBe('M')
		expect(row.find('.text-dimmed').text()).toBe('pages/orders/')
		expect(row.find('.text-highlighted').text()).toBe('pages/orders/list.ts')
		expect(row.text()).toContain('+24')
		expect(row.text()).toContain('−6')
	})

	it('shows "binary" instead of counts when a file has none, and leaves it out of the totals', () => {
		installDms()
		const wrapper = mount(ChangedFiles, {
			props: {
				files: [
					file('added', 'logo.png', null, null),
					file('added', 'a.ts', 5, 2),
				],
			},
		})
		const rows = wrapper.findAll('li')
		expect(rows[0]?.text()).toContain('binary')
		expect(rows[0]?.text()).not.toContain('+')
		expect(wrapper.find('[data-testid="changed-files-header"]').text()).toBe(
			'2 files+5−2',
		)
	})

	it('writes the header as "N files +A −D" and singular for one file', () => {
		installDms()
		const many = mount(ChangedFiles, { props: { files: MIXED } })
		expect(many.find('[data-testid="changed-files-header"]').text()).toBe(
			'4 files+175−218',
		)
		const one = mount(ChangedFiles, {
			props: { files: [file('added', 'a.ts', 1, 0)] },
		})
		expect(one.find('[data-testid="changed-files-header"]').text()).toBe(
			'1 file+1−0',
		)
	})

	it('says everything is published when there are no files', () => {
		installDms()
		const wrapper = mount(ChangedFiles, { props: { files: [] } })
		expect(wrapper.find('[data-testid="changed-files-empty"]').text()).toBe(
			'Everything is published',
		)
		expect(wrapper.find('[data-testid="changed-files-header"]').exists()).toBe(
			false,
		)
	})

	it.each([
		[
			'the summary says nothing is left to publish',
			{ files: [], refusal: { code: 'nothing_to_publish', message: 'x' } },
			'Everything is published',
		],
		[
			'the folder is not a repository',
			{ files: [], refusal: { code: 'not_a_repository', message: 'x' } },
			'No changed files to show',
		],
		[
			'a version changed no file',
			{ number: 16, files: [] },
			'No changed files to show',
		],
	])('says of an empty list, when %s, only what is known', (_, data, text) => {
		installDms({ data })
		const wrapper = mount(ChangedFiles, { props: { fetchUrl: '/api/files' } })
		expect(wrapper.find('[data-testid="changed-files-empty"]').text()).toBe(
			text,
		)
	})

	it('does not say everything is published when git could not read the working copy', () => {
		installDms({
			data: {
				files: [],
				refusal: { code: 'unreadable_working_copy', message: 'Unreadable.' },
			},
		})
		const wrapper = mount(ChangedFiles, { props: { fetchUrl: '/api/files' } })
		expect(wrapper.find('[data-testid="changed-files-empty"]').exists()).toBe(
			false,
		)
		expect(wrapper.find('[role="alert"]').text()).toBe(
			'Could not load the changed files.',
		)
	})

	it('shows only `limit` files and links the rest to the review page', () => {
		installDms()
		const wrapper = mount(ChangedFiles, {
			props: {
				files: MIXED,
				limit: 3,
				reviewHref: '/modules/antelope-cloud/changes',
			},
		})
		expect(wrapper.findAll('li')).toHaveLength(3)
		const more = wrapper.find('[data-testid="changed-files-more"]')
		expect(more.text()).toBe('1 more file')
		expect(more.attributes('href')).toBe('/modules/antelope-cloud/changes')
	})

	it('draws no link when every file fits or no review page is given', () => {
		installDms()
		const fits = mount(ChangedFiles, {
			props: { files: MIXED, limit: 4, reviewHref: '/review' },
		})
		expect(fits.find('[data-testid="changed-files-more"]').exists()).toBe(false)
		const noHref = mount(ChangedFiles, { props: { files: MIXED, limit: 1 } })
		expect(noHref.find('[data-testid="changed-files-more"]').exists()).toBe(
			false,
		)
	})

	it('reads the array at `field` of what `fetchUrl` answers and ignores malformed entries', () => {
		installDms({
			data: {
				files: [file('added', 'wrong.ts')],
				changes: [
					file('modified', 'right.ts', 1, 1),
					{ kind: 'moved', path: 'x' },
					'text',
				],
			},
		})
		const wrapper = mount(ChangedFiles, {
			props: { fetchUrl: '/api/files', field: 'changes' },
		})
		const source = dms.useApiData.mock.calls[0]?.[0]
		expect(source()).toBe('/api/files')
		expect(wrapper.findAll('li')).toHaveLength(1)
		expect(wrapper.find('li').text()).toContain('right.ts')
	})

	it('fills `{{params.X}}` of `fetchUrl` from the page path, even when the route params were emptied', () => {
		installDms()
		setRoutePath('/version/2%20b')
		mount(ChangedFiles, {
			props: {
				fetchUrl: '/dms/pages/version/{{params.number}}/details',
				routePattern: '/version/:number',
			},
		})
		expect(dms.useApiData.mock.calls[0]?.[0]()).toBe(
			'/dms/pages/version/2%20b/details',
		)
	})

	it('reads nothing while the page path does not match the pattern', () => {
		installDms()
		setRoutePath('/versions')
		mount(ChangedFiles, {
			props: {
				fetchUrl: '/dms/pages/version/{{params.number}}/details',
				routePattern: '/version/:number',
			},
		})
		expect(dms.useApiData.mock.calls[0]?.[0]()).toBeNull()
	})

	it('makes no request when it is given the files', () => {
		installDms()
		mount(ChangedFiles, { props: { files: MIXED, fetchUrl: '/api/files' } })
		expect(dms.useApiData.mock.calls[0]?.[0]()).toBeNull()
	})

	it('shows nothing until the first answer arrives', () => {
		const stub = installDms()
		stub.data.value = null
		const wrapper = mount(ChangedFiles, { props: { fetchUrl: '/api/files' } })
		expect(wrapper.find('[data-testid="changed-files-empty"]').exists()).toBe(
			false,
		)
		expect(wrapper.find('[data-testid="changed-files-header"]').exists()).toBe(
			false,
		)
	})
})
