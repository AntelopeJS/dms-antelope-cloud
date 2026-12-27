import type { ChangeKind, ChangedFile } from '../types/publishing'

const CHANGE_KINDS: readonly ChangeKind[] = ['added', 'modified', 'deleted']

/** The letter, tone and group title the list draws for each kind. */
export const KIND_PRESENTATION: Record<
	ChangeKind,
	{ letter: string; title: string; badge: string }
> = {
	added: {
		letter: 'A',
		title: 'Added',
		badge: 'bg-success/10 text-success ring-success/30',
	},
	modified: {
		letter: 'M',
		title: 'Modified',
		badge: 'bg-primary/10 text-primary ring-primary/30',
	},
	deleted: {
		letter: 'D',
		title: 'Deleted',
		badge: 'bg-error/10 text-error ring-error/30',
	},
}

export interface ChangedFileGroup {
	kind: ChangeKind
	files: ChangedFile[]
}

function isCount(value: unknown): value is number | null {
	return value === null || (typeof value === 'number' && Number.isFinite(value))
}

function isChangedFile(value: unknown): value is ChangedFile {
	if (typeof value !== 'object' || value === null) return false
	return (
		'kind' in value &&
		'path' in value &&
		'additions' in value &&
		'deletions' in value &&
		(value.kind === 'added' ||
			value.kind === 'modified' ||
			value.kind === 'deleted') &&
		typeof value.path === 'string' &&
		isCount(value.additions) &&
		isCount(value.deletions)
	)
}

/** The well-formed files of an answer's array, in order; anything else is dropped. */
function parseChangedFiles(value: unknown): ChangedFile[] {
	return Array.isArray(value) ? value.filter(isChangedFile) : []
}

/** The files of one named field of a route's answer. */
export function readFilesField(answer: unknown, field: string): ChangedFile[] {
	if (typeof answer !== 'object' || answer === null) return []
	return parseChangedFiles(
		Object.hasOwn(answer, field) ? Reflect.get(answer, field) : undefined,
	)
}

/** The code of the refusal a changes summary carries, `null` for none. */
function refusalCode(answer: unknown): unknown {
	if (typeof answer !== 'object' || answer === null) return null
	const refusal: unknown = 'refusal' in answer ? answer.refusal : null
	return typeof refusal === 'object' && refusal !== null && 'code' in refusal
		? refusal.code
		: null
}

/** Whether a changes summary says that nothing is left to publish. */
export function isAllPublished(answer: unknown): boolean {
	return refusalCode(answer) === 'nothing_to_publish'
}

/** Whether a route's answer says that git could not read the files, which its empty list alone does not. */
export function areFilesUnread(answer: unknown): boolean {
	return refusalCode(answer) === 'unreadable_working_copy'
}

/** `+N` and `−M` sums of a list; a binary file counts for neither. */
export function sumLines(files: readonly ChangedFile[]): {
	additions: number
	deletions: number
} {
	let additions = 0
	let deletions = 0
	for (const file of files) {
		additions += file.additions ?? 0
		deletions += file.deletions ?? 0
	}
	return { additions, deletions }
}

/**
 * Splits the files into the Added, Modified and Deleted groups, in that order,
 * skipping empty groups and keeping the order of the list inside each one. At
 * most `limit` files are kept in all.
 */
export function groupChangedFiles(
	files: readonly ChangedFile[],
	limit?: number,
): ChangedFileGroup[] {
	const kept = limit === undefined ? files : files.slice(0, Math.max(0, limit))
	return CHANGE_KINDS.map((kind) => ({
		kind,
		files: kept.filter((file) => file.kind === kind),
	})).filter((group) => group.files.length > 0)
}

/** A repo-relative path split into its dimmed directory (with trailing slash) and its basename. */
export function splitPath(path: string): { dir: string; base: string } {
	const index = path.lastIndexOf('/')
	return { dir: path.slice(0, index + 1), base: path.slice(index + 1) }
}

const PAGE_PARAM_TOKEN = /\{\{\s*params\.([^{}\s]+)\s*\}\}/g

/**
 * Fills the `{{params.X}}` tokens of a URL with the page's route parameters,
 * encoded. Answers `null` while a token names a parameter the page lacks, so
 * nothing is read from a half-filled URL.
 */
export function fillPageParams(
	url: string,
	params: Readonly<Record<string, string>>,
): string | null {
	let missing = false
	const filled = url.replace(PAGE_PARAM_TOKEN, (_, name: string) => {
		const value = Object.hasOwn(params, name) ? params[name] : ''
		if (value === '') missing = true
		return encodeURIComponent(value)
	})
	return missing ? null : filled
}

/**
 * The parameters a path gives a route pattern such as `/version/:number`, or
 * `null` when the path does not match it.
 */
export function matchRouteParams(
	pattern: string,
	path: string,
): Record<string, string> | null {
	const patternSegments = pattern.split('/').filter(Boolean)
	const pathSegments = path.split('/').filter(Boolean)
	if (patternSegments.length !== pathSegments.length) return null
	const params: Record<string, string> = {}
	for (const [index, segment] of patternSegments.entries()) {
		const value = pathSegments[index] ?? ''
		if (segment.startsWith(':')) {
			params[segment.slice(1)] = decodeURIComponent(value)
		} else if (segment !== value) {
			return null
		}
	}
	return params
}
