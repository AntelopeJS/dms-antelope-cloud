import { mount } from '@vue/test-utils'
import { toValue } from 'vue'
import { describe, expect, it } from 'vitest'
import DashboardEnvironments from '../app/components/DashboardEnvironments.vue'
import type { EnvironmentsLive } from '../app/types/publishing'
import { dms, installDms } from './helpers/dms'

const PROPS = {
	fetchUrl: '/dms/pages/modules/antelope-cloud/deployments/environments',
	deploymentsUrl: '/modules/antelope-cloud/deployments',
}

const LIVE: EnvironmentsLive = {
	state: 'ok',
	environments: [
		{
			id: 'env-preview',
			name: 'preview',
			label: 'Preview',
			version: 'v15',
			state: 'sleeping',
			url: 'https://preview.acme-shop.example.test',
			logsUrl: '/modules/antelope-cloud/logs?environment=env-preview',
		},
		{
			id: 'env-production',
			name: 'production',
			label: 'Production',
			version: null,
			state: 'live',
			url: null,
			logsUrl: '/modules/antelope-cloud/logs?environment=env-production',
		},
	],
}

function columns(wrapper: ReturnType<typeof mount>): string[][] {
	return wrapper
		.findAll('li')
		.map((column) => [
			column.find('span').text(),
			column.find('[data-testid="whats-live-version"]').text(),
			column.find('[data-testid="whats-live-state"]').text(),
			column.find('[data-testid="whats-live-url"]').exists()
				? column.find('[data-testid="whats-live-url"]').text()
				: 'none',
		])
}

describe('DashboardEnvironments', () => {
	it('draws one column per environment: its name, the version it serves, its state and its address', () => {
		installDms({ data: LIVE })
		const wrapper = mount(DashboardEnvironments, { props: PROPS })
		expect(columns(wrapper)).toEqual([
			['Preview', 'v15', 'Sleeping', 'preview.acme-shop.example.test'],
			['Production', 'Nothing live yet', 'Live', 'none'],
		])
		expect(
			wrapper.find('[data-testid="whats-live-version"]').element.tagName,
		).toBe('B')
		expect(
			wrapper.find('[data-testid="whats-live-deployments"]').attributes('href'),
		).toBe(PROPS.deploymentsUrl)
		expect(
			wrapper.find('[data-testid="whats-live-url"]').attributes(),
		).toMatchObject({
			href: 'https://preview.acme-shop.example.test',
			target: '_blank',
		})
	})

	it('reads its route again every 15 seconds', () => {
		installDms({ data: LIVE })
		mount(DashboardEnvironments, { props: PROPS })
		const [source, options] = dms.useApiData.mock.calls[0] ?? []
		expect(toValue(source)).toBe(PROPS.fetchUrl)
		expect(options).toMatchObject({ refreshInterval: 15_000 })
	})

	it('says why it shows no environment when the project cannot be read', () => {
		installDms({
			data: {
				state: 'unavailable',
				message:
					'Connect this DMS to an AntelopeJS Cloud project to see what each environment serves.',
			},
		})
		const wrapper = mount(DashboardEnvironments, { props: PROPS })
		expect(wrapper.find('[data-testid="whats-live-empty"]').text()).toBe(
			'Connect this DMS to an AntelopeJS Cloud project to see what each environment serves.',
		)
		expect(wrapper.findAll('li')).toHaveLength(0)
	})

	it('says so when the project has no environment, and when the read fails', () => {
		installDms({ data: { state: 'ok', environments: [] } })
		const empty = mount(DashboardEnvironments, { props: PROPS })
		installDms({ error: new Error('502') })
		const failed = mount(DashboardEnvironments, { props: PROPS })
		expect(empty.find('[data-testid="whats-live-empty"]').text()).toBe(
			'This AntelopeJS Cloud project has no environment yet.',
		)
		expect(failed.find('[data-testid="whats-live-empty"]').text()).toBe(
			'What each environment serves could not be read.',
		)
	})
})
