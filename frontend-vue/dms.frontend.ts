import { type Component, defineAsyncComponent } from 'vue'
import type { DmsFrontendModule } from '#dms/frontend-module'
import publishChip from './app/plugins/publish-chip.client'

interface VueModule {
	default: Component
}

const components = import.meta.glob<VueModule>('./app/components/**/*.vue')

export default {
	componentPrefix: 'AntelopeCloud',
	setup(sdk) {
		for (const [path, load] of Object.entries(components).sort()) {
			const name = path
				.split('/')
				.at(-1)
				?.replace(/\.vue$/, '')
			if (name === undefined) continue
			sdk.registerComponent(
				name,
				defineAsyncComponent(async () => (await load()).default),
			)
		}
		sdk.registerPlugin(publishChip, { clientOnly: true })
	},
} satisfies DmsFrontendModule
