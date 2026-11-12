import { describe, expect, it, vi } from 'vitest'
import frontendModule from '../dms.frontend'
import publishChip from '../app/plugins/publish-chip.client'

describe('the frontend module', () => {
	it('registers the components under the names the backend refers to, the log viewer included, and the chip plugin on the client only', () => {
		const sdk: Parameters<typeof frontendModule.setup>[0] = {
			options: { public: {} },
			registerComponent: vi.fn(),
			registerPage: vi.fn(),
			registerDynamicPage: vi.fn(),
			registerLayout: vi.fn(),
			registerErrorPage: vi.fn(),
			registerPlugin: vi.fn(),
			registerMiddleware: vi.fn(),
			registerAccessRedirect: vi.fn(),
			provide: vi.fn(),
			use: vi.fn(),
		}
		frontendModule.setup(sdk)
		expect(frontendModule.componentPrefix).toBe('AntelopeCloud')
		expect(
			vi
				.mocked(sdk.registerComponent)
				.mock.calls.map(([name]) => name)
				.sort(),
		).toEqual([
			'BuildLog',
			'ChangedFiles',
			'DashboardEnvironments',
			'LogLine',
			'LogViewer',
			'PublishChipIcon',
			'PublishForm',
			'PublishPopover',
			'PublishRoute',
		])
		expect(vi.mocked(sdk.registerPlugin)).toHaveBeenCalledExactlyOnceWith(
			publishChip,
			{
				clientOnly: true,
			},
		)
	})
})
