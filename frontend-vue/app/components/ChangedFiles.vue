<script setup lang="ts">
import { computed } from 'vue'
import { useDmsRoute } from '#dms/frontend-module'
import type { ChangedFile } from '../types/publishing'
import {
	groupChangedFiles,
	fillPageParams,
	matchRouteParams,
	KIND_PRESENTATION,
	readFilesField,
	splitPath,
	sumLines,
} from '../utils/changed-files'

/**
 * The files of the working copy that the last published version does not have,
 * grouped as Added, Modified and Deleted. It reads `fetchUrl` and takes the
 * array at `field`, or shows the `files` it is given without any request.
 * `{{params.X}}` tokens of `fetchUrl` take the parameters of the page path,
 * matched against `routePattern`, the page's own slug pattern. The path is
 * read rather than `route.params`, which another caller of `useDmsRoute`
 * without a pattern empties.
 */
const props = withDefaults(
	defineProps<{
		fetchUrl?: string
		field?: string
		limit?: number
		reviewHref?: string
		routePattern?: string
		files?: ChangedFile[]
	}>(),
	{
		fetchUrl: undefined,
		field: 'files',
		limit: undefined,
		reviewHref: undefined,
		routePattern: undefined,
		files: undefined,
	},
)

const route = props.routePattern ? useDmsRoute(props.routePattern) : null
const url = computed(() => {
	if (props.files || !props.fetchUrl) return null
	if (!route || !props.routePattern) return props.fetchUrl
	const params = matchRouteParams(props.routePattern, route.path)
	return params ? fillPageParams(props.fetchUrl, params) : null
})

const { data, error } = useApiData<unknown>(() => url.value, {
	server: false,
	lazy: true,
})

const allFiles = computed<ChangedFile[]>(
	() => props.files ?? readFilesField(data.value, props.field),
)
const groups = computed(() => groupChangedFiles(allFiles.value, props.limit))
const hiddenCount = computed(() =>
	props.limit === undefined
		? 0
		: Math.max(0, allFiles.value.length - props.limit),
)
const lines = computed(() => sumLines(allFiles.value))
const isLoaded = computed(
	() => props.files !== undefined || data.value !== undefined,
)
const fileCountLabel = computed(
	() =>
		`${allFiles.value.length} ${allFiles.value.length === 1 ? 'file' : 'files'}`,
)
</script>

<template>
	<div class="flex min-w-0 flex-col gap-3 text-sm">
		<p v-if="error && !props.files" class="text-error" role="alert">
			Could not load the changed files.
		</p>
		<div
			v-else-if="isLoaded && allFiles.length === 0"
			class="text-muted flex items-center gap-2"
			data-testid="changed-files-empty"
		>
			<UIcon
				name="i-ph-check-circle-light"
				class="text-success size-4 shrink-0"
			/>
			<span>Everything is published</span>
		</div>
		<template v-else-if="isLoaded">
			<div class="flex items-center gap-2" data-testid="changed-files-header">
				<UIcon
					name="i-ph-file-code-light"
					class="text-warning size-4 shrink-0"
				/>
				<b class="text-highlighted font-semibold">{{ fileCountLabel }}</b>
				<span
					class="ml-auto flex shrink-0 gap-2 font-mono text-[11.5px] font-semibold"
				>
					<span class="text-success">+{{ lines.additions }}</span>
					<span class="text-error">−{{ lines.deletions }}</span>
				</span>
			</div>
			<section
				v-for="group in groups"
				:key="group.kind"
				:data-testid="`changed-files-group-${group.kind}`"
			>
				<h4 class="text-muted mb-1 flex items-center gap-2 text-xs font-medium">
					{{ KIND_PRESENTATION[group.kind].title }}
					<UBadge
						color="neutral"
						variant="subtle"
						size="sm"
						:label="String(group.files.length)"
					/>
				</h4>
				<ul class="m-0 list-none p-0">
					<li
						v-for="file in group.files"
						:key="`${file.kind}:${file.path}`"
						class="border-default not-first:border-t flex h-[30px] min-w-0 items-center gap-2.5"
					>
						<span
							class="grid size-[18px] shrink-0 place-items-center rounded font-mono text-[10px] font-bold ring-1 ring-inset"
							:class="KIND_PRESENTATION[file.kind].badge"
							:title="KIND_PRESENTATION[file.kind].title"
						>
							{{ KIND_PRESENTATION[file.kind].letter }}
						</span>
						<span
							class="text-highlighted min-w-0 truncate font-mono text-[12.5px] font-medium"
						>
							<span class="text-dimmed">{{ splitPath(file.path).dir }}</span>
							{{ splitPath(file.path).base }}
						</span>
						<span
							v-if="file.additions === null || file.deletions === null"
							class="text-dimmed ml-auto shrink-0 font-mono text-[11.5px]"
						>
							binary
						</span>
						<span
							v-else
							class="ml-auto flex shrink-0 gap-2 font-mono text-[11.5px] font-semibold"
						>
							<span class="text-success">+{{ file.additions }}</span>
							<span class="text-error">−{{ file.deletions }}</span>
						</span>
					</li>
				</ul>
			</section>
			<DmsLink
				v-if="hiddenCount > 0 && props.reviewHref"
				:to="props.reviewHref"
				class="text-primary inline-flex items-center gap-1 text-[12.5px] font-medium"
				data-testid="changed-files-more"
			>
				{{ hiddenCount }} more {{ hiddenCount === 1 ? 'file' : 'files' }}
				<UIcon name="i-ph-arrow-right-light" class="size-3.5" />
			</DmsLink>
		</template>
	</div>
</template>
