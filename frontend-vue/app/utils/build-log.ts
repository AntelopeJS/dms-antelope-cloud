import type { LogLineView } from './log-line'

/**
 * What the Deployment page's `build-log` route answers: the end of the
 * failed build's log, or why there is none to show.
 */
export type BuildLogAnswer =
	| {
			readonly state: 'lines'
			readonly lines: readonly LogLineView[]
			/** The read reached its bound: the log may hold older lines. */
			readonly truncated: boolean
	  }
	| { readonly state: 'none' | 'gone' | 'unreachable' }

/** What the viewer says above the lines, or in place of them. */
export interface BuildLogNotice {
	readonly color: 'info' | 'warning' | 'neutral'
	readonly icon: string
	readonly title: string
	readonly description: string
}

const UNREACHABLE: BuildLogNotice = {
	color: 'warning',
	icon: 'i-ph-plugs',
	title: 'AntelopeJS Cloud did not answer',
	description: 'The build log could not be read. Reload to try again.',
}

const REFUSED: Omit<BuildLogNotice, 'description'> = {
	color: 'warning',
	icon: 'i-ph-prohibit',
	title: 'The build log could not be read',
}

const NOTICES: Readonly<
	Record<Exclude<BuildLogAnswer['state'], 'lines'>, BuildLogNotice>
> = {
	none: {
		color: 'neutral',
		icon: 'i-ph-check-circle',
		title: 'No build of this deployment failed',
		description: 'There is no failed build whose log to show.',
	},
	gone: {
		color: 'neutral',
		icon: 'i-ph-cloud-slash',
		title: 'This build log is no longer available',
		description:
			'AntelopeJS Cloud no longer serves it: the service that ran the build was removed.',
	},
	unreachable: UNREACHABLE,
}

const NO_LINES: BuildLogNotice = {
	color: 'neutral',
	icon: 'i-ph-file-dashed',
	title: 'AntelopeJS Cloud holds no line of this build log',
	description: 'It keeps the logs of a build for a limited time.',
}

const OLDER_LINES: BuildLogNotice = {
	color: 'info',
	icon: 'i-ph-arrow-line-up',
	title: 'Only the end of the log is shown',
	description:
		'The build wrote more lines before these. The failure is usually among the last ones.',
}

/**
 * Whether the page's query asks for the build log: every `key=value` of
 * `openQuery` is in it.
 */
export function isOpenedBy(
	query: Readonly<Record<string, unknown>>,
	openQuery: string,
): boolean {
	const wanted = [...new URLSearchParams(openQuery)]
	return (
		wanted.length > 0 &&
		wanted.every(
			([key, value]) => Object.hasOwn(query, key) && query[key] === value,
		)
	)
}

/**
 * What the viewer says for an answer: nothing for a whole log, that older
 * lines exist, that no line is kept, or why there is no log to show. A read
 * that failed says the `refusal` the DMS answered, or without one that the
 * Cloud did not answer; one still running says nothing.
 */
export function noticeOf(
	answer: BuildLogAnswer | null,
	failed: boolean,
	refusal: string | null,
): BuildLogNotice | null {
	if (refusal !== null) return { ...REFUSED, description: refusal }
	if (failed) return UNREACHABLE
	if (answer === null) return null
	if (answer.state !== 'lines') return NOTICES[answer.state]
	if (answer.lines.length === 0) return NO_LINES
	return answer.truncated ? OLDER_LINES : null
}
