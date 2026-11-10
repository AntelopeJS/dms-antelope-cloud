import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

export default defineConfig({
	plugins: [vue()],
	resolve: {
		alias: {
			'#dms/frontend-module': fileURLToPath(
				new URL('./tests/helpers/frontend-module.ts', import.meta.url),
			),
		},
	},
	test: {
		environment: 'jsdom',
		include: ['tests/**/*.test.ts'],
		setupFiles: ['./tests/helpers/setup.ts'],
		passWithNoTests: true,
		unstubGlobals: true,
		restoreMocks: true,
	},
})
