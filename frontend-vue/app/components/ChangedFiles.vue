<script setup lang="ts">
import { computed } from 'vue'
import { useDmsRoute } from '#dms/frontend-module'
import type { ChangedFile } from '../types/publishing'
import {
	areFilesUnread,
	groupChangedFiles,
	fillPageParams,
	isAllPublished,
	matchRouteParams,
	KIND_PRESENTATION,
	readFilesField,
	splitPath,
	sumLines,
} from '../utils/changed-files'

/**
 * The files of the working copy that the last published version does not have,
 * grouped as Added, Modified and Deleted. It reads `fetchUrl` and takes the
 * array at `field`, or shows the `files` it is given without any request. An
 * empty list reads as everything published only when the answer says so, or
 * when the list was given.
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

const isUnread = computed(
	() => !props.files && (Boolean(error.value) || areFilesUnread(data.value)),
)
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
	() => props.files !== undefined || data.value !== null,
)
const isPublished = computed(
	() => props.files !== undefined || isAllPublished(data.value),
)
const fileCountLabel = computed(
	() =>
		`${allFiles.value.length} ${allFiles.value.length === 1 ? 'file' : 'files'}`,
)
</script>

<template>
	<div class="flex min-w-0 flex-col gap-3 text-sm">
		<p v-if="isUnread" class="text-error" role="alert">
			Could not load the changed files.
		</p>
		<div
			v-else-if="isLoaded && allFiles.length === 0"
			class="text-muted flex items-center gap-2"
			data-testid="changed-files-empty"
		>
			<UIcon
				v-if="isPublished"
				name="i-ph-check-circle-light"
				class="text-success size-4 shrink-0"
			/>
			<span>
				{{
					isPublished ? 'Everything is published' : 'No changed files to show'
				}}
			</span>
		</div>
		<template v-else-if="isLoaded">
			<div class="flex items-center gap-2" data-testid="changed-files-header">
				<UIcon
					name="i-ph-file-code-light"
					class="text-warning size-4 shrink-0"
				/>
				<b class="text-highlighted font-semibold">{{ fileCountLabel }}</b>
				<span
					class="font-label ml-auto flex shrink-0 gap-2 text-xs font-semibold"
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
						class="border-default not-first:border-t-thin flex h-7.5 min-w-0 items-center gap-2.5"
					>
						<span
							class="text-3xs font-label grid size-4.5 shrink-0 place-items-center rounded font-bold ring-1 ring-inset"
							:class="KIND_PRESENTATION[file.kind].badge"
							:title="KIND_PRESENTATION[file.kind].title"
						>
							{{ KIND_PRESENTATION[file.kind].letter }}
						</span>
						<span
							class="text-highlighted font-label min-w-0 truncate text-xs font-medium"
						>
							<span class="text-dimmed">{{ splitPath(file.path).dir }}</span>
							<span>{{ splitPath(file.path).base }}</span>
						</span>
						<span
							v-if="file.additions === null || file.deletions === null"
							class="text-dimmed font-label ml-auto shrink-0 text-xs"
						>
							binary
						</span>
						<span
							v-else
							class="font-label ml-auto flex shrink-0 gap-2 text-xs font-semibold"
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
				class="text-primary inline-flex items-center gap-1 text-xs font-medium"
				data-testid="changed-files-more"
			>
				{{ hiddenCount }} more {{ hiddenCount === 1 ? 'file' : 'files' }}
				<UIcon name="i-ph-arrow-right-light" class="size-3.5" />
			</DmsLink>
		</template>
	</div>
</template>
