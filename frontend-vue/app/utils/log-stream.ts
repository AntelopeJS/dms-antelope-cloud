/** A line as the relay sends it, with the Cloud cursor it came with. */
export interface LogEntry {
	readonly cursor: string
	readonly at: string
	readonly level: string
	readonly message: string
	readonly instance: string | null
}

/** The relay's stream statuses, as `src/logs/relay.ts` sends them. */
type RelayStatus =
	'live' | 'sleeping' | 'busy' | 'not-deployed' | 'ended' | 'refused'

/** Why a stream closed for good. */
type ClosedReason = 'not-deployed' | 'ended' | 'refused'

/**
 * What the viewer shows above the lines. `reconnecting` keeps when the
 * stream dropped, for "Stream dropped at HH:MM:SS".
 */
type Connection =
	| { readonly kind: 'connecting' }
	| { readonly kind: 'live' }
	| { readonly kind: 'sleeping' }
	| { readonly kind: 'reconnecting'; readonly droppedAt: Date }
	| { readonly kind: 'busy'; readonly retryAt: Date }
	| { readonly kind: 'closed'; readonly reason: ClosedReason }

/** All, Warn+ or Error. */
export type LevelFilter = 'all' | 'warn' | 'error'

/** The viewer's whole state. */
export interface LogState {
	/** Oldest first, at most {@link MAX_LINES} and {@link DROP_BATCH_LINES} more. */
	readonly lines: readonly LogEntry[]
	/** The cursor to resume from: the last line's, kept when old lines drop out. */
	readonly cursor: string | null
	readonly connection: Connection
	readonly level: LevelFilter
	readonly search: string
}

/** Each kind of change to the viewer's state, and what it carries. */
export interface LogActions {
	readonly line: { readonly entry: LogEntry }
	readonly status: {
		readonly status: RelayStatus
		readonly now: Date
		/** How long the viewer waits before it tries again after `busy`. */
		readonly retryMs: number | null
	}
	readonly dropped: { readonly now: Date }
	readonly filter: {
		readonly level?: LevelFilter
		readonly search?: string
	}
	readonly 'clear-filters': Record<never, never>
	readonly 'source-changed': Record<never, never>
}

/** One change of a given kind. */
export type LogActionOf<K extends keyof LogActions> = {
	readonly type: K
} & LogActions[K]

/** What changes the viewer's state. */
export type LogAction = {
	[K in keyof LogActions]: LogActionOf<K>
}[keyof LogActions]

/** The newest lines the viewer always keeps. */
export const MAX_LINES = 2000

/** How many older lines drop out together. */
export const DROP_BATCH_LINES = 200

/** A viewer that has not connected yet. */
export const INITIAL_LOG_STATE: LogState = {
	lines: [],
	cursor: null,
	connection: { kind: 'connecting' },
	level: 'all',
	search: '',
}

const CLOSED_STATUSES = new Set<RelayStatus>([
	'not-deployed',
	'ended',
	'refused',
])

const LEVELS_SHOWN: Readonly<Record<LevelFilter, ReadonlySet<string> | null>> =
	{
		all: null,
		warn: new Set(['warn', 'warning', 'error', 'fatal']),
		error: new Set(['error', 'fatal']),
	}

function withLine(
	lines: readonly LogEntry[],
	entry: LogEntry,
): readonly LogEntry[] {
	const next = [...lines, entry]
	return next.length > MAX_LINES + DROP_BATCH_LINES
		? next.slice(-MAX_LINES)
		: next
}

function isClosedReason(status: RelayStatus): status is ClosedReason {
	return CLOSED_STATUSES.has(status)
}

function connectionOf(
	status: RelayStatus,
	now: Date,
	retryMs: number | null,
): Connection {
	if (isClosedReason(status)) return { kind: 'closed', reason: status }
	if (status === 'busy') {
		return { kind: 'busy', retryAt: new Date(now.getTime() + (retryMs ?? 0)) }
	}
	return { kind: status }
}

type Handlers = {
	readonly [K in keyof LogActions]: (
		state: LogState,
		action: LogActionOf<K>,
	) => LogState
}

const HANDLERS: Handlers = {
	line: (state, { entry }) => {
		if (entry.cursor === state.cursor) return state
		return {
			...state,
			lines: withLine(state.lines, entry),
			cursor: entry.cursor,
			connection:
				state.connection.kind === 'sleeping'
					? state.connection
					: { kind: 'live' },
		}
	},
	status: (state, { status, now, retryMs }) => ({
		...state,
		connection: connectionOf(status, now, retryMs),
	}),
	dropped: (state, { now }) => {
		if (state.connection.kind === 'closed') return state
		const droppedAt =
			state.connection.kind === 'reconnecting'
				? state.connection.droppedAt
				: now
		return { ...state, connection: { kind: 'reconnecting', droppedAt } }
	},
	filter: (state, { level, search }) => ({
		...state,
		level: level ?? state.level,
		search: search ?? state.search,
	}),
	'clear-filters': (state) => ({ ...state, level: 'all', search: '' }),
	'source-changed': (state) => ({
		...INITIAL_LOG_STATE,
		level: state.level,
		search: state.search,
	}),
}

/**
 * The next state. A line puts the stream back to live, unless the relay said
 * the service sleeps: the lines it printed before still arrive then. A line
 * whose cursor is the last one is a replay and changes nothing. A drop keeps
 * the time of the first drop until a line arrives.
 */
export function reduceLog<K extends keyof LogActions>(
	state: LogState,
	action: LogActionOf<K>,
): LogState {
	return HANDLERS[action.type](state, action)
}

function passes(
	entry: LogEntry,
	levels: ReadonlySet<string> | null,
	search: string,
): boolean {
	if (levels && !levels.has(entry.level.toLowerCase())) return false
	return search === '' || entry.message.toLowerCase().includes(search)
}

/**
 * The lines the filters keep, and why there are none when there are none:
 * `no-lines` before the first line, `no-match` once lines arrived and the
 * filters hide them all.
 */
export function visibleLines(state: LogState): {
	readonly lines: readonly LogEntry[]
	readonly empty: 'no-lines' | 'no-match' | null
} {
	if (state.lines.length === 0) return { lines: [], empty: 'no-lines' }
	const search = state.search.trim().toLowerCase()
	const lines = state.lines.filter((entry) =>
		passes(entry, LEVELS_SHOWN[state.level], search),
	)
	return { lines, empty: lines.length === 0 ? 'no-match' : null }
}

/** One SSE request, as the DMS's `openSseStream` opens it. */
export interface SseRequest {
	url: string
	onEvent: (eventName: string, data: unknown, id: string | null) => void
	onError?: (error: unknown) => void
	onClose?: (reason: 'eof' | 'error' | 'aborted') => void
}

/** What {@link followLogs} needs; `open` is `openSseStream` in the app. */
export interface FollowOptions {
	readonly url: string
	readonly open: (request: SseRequest) => { close(): void }
	readonly dispatch: (action: LogAction) => void
	/** The cursor to resume from, read at each attempt and sent as `after`. */
	readonly cursor: () => string | null
	readonly wait: (ms: number) => Promise<void>
	/** Renews the DMS session after a 401; answers whether the stream may open again. */
	readonly renewSession: () => Promise<boolean>
	readonly random?: () => number
}

const DROP_DELAY_MS = 250
const MAX_DROP_DELAY_MS = 5000
const BUSY_DELAY_MS = 1000
const MAX_BUSY_DELAY_MS = 30_000
const HTTP_CLIENT_ERROR = 400
const HTTP_UNAUTHORIZED = 401
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_SERVER_ERROR = 500

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null
}

function entryOf(data: unknown, cursor: string | null): LogEntry | null {
	if (!isRecord(data) || cursor === null) return null
	const { at, level, message, instance } = data
	if (
		typeof at !== 'string' ||
		typeof level !== 'string' ||
		typeof message !== 'string'
	) {
		return null
	}
	return {
		cursor,
		at,
		level,
		message,
		instance: typeof instance === 'string' ? instance : null,
	}
}

const RELAY_STATUSES = new Set<string>([
	'live',
	'sleeping',
	'busy',
	...CLOSED_STATUSES,
])

function isRelayStatus(value: unknown): value is RelayStatus {
	return typeof value === 'string' && RELAY_STATUSES.has(value)
}

function statusOf(
	data: unknown,
): { status: RelayStatus; retryMs: number | null } | null {
	if (!isRecord(data) || !isRelayStatus(data.status)) return null
	return {
		status: data.status,
		retryMs: typeof data.retryMs === 'number' ? data.retryMs : null,
	}
}

function withCursor(url: string, cursor: string | null): string {
	if (cursor === null) return url
	const separator = url.includes('?') ? '&' : '?'
	return `${url}${separator}after=${encodeURIComponent(cursor)}`
}

function isSessionOver(error: unknown): boolean {
	return isRecord(error) && error.status === HTTP_UNAUTHORIZED
}

function isRefusal(error: unknown): boolean {
	if (!isRecord(error) || typeof error.status !== 'number') return false
	return (
		error.status >= HTTP_CLIENT_ERROR &&
		error.status < HTTP_SERVER_ERROR &&
		error.status !== HTTP_TOO_MANY_REQUESTS
	)
}

/**
 * Opens the stream and keeps it open: each attempt sends the last cursor as
 * `after`, so the relay replays what was missed. After a drop it
 * waits 250 ms, doubling to 5 s; after `busy` it waits the relay's
 * `retryMs` at least, and a jittered 1 s to 30 s backoff, the CLI's policy.
 * After a 401, which is the DMS's own, it goes on once `renewSession` did. A
 * closing status or another HTTP refusal ends it for good. Returns `stop`.
 */
export function followLogs(options: FollowOptions): () => void {
	const random = options.random ?? Math.random
	let stopped = false
	let handle: { close(): void } | null = null
	let dropDelay = DROP_DELAY_MS
	let busyDelay: number | null = null

	const later = (ms: number) => {
		void options.wait(ms).then(connect)
	}

	const busyWait = (retryMs: number | null): number => {
		busyDelay =
			busyDelay === null
				? BUSY_DELAY_MS
				: Math.min(busyDelay * 2, MAX_BUSY_DELAY_MS)
		return Math.max(
			Math.min(retryMs ?? 0, MAX_BUSY_DELAY_MS),
			busyDelay / 2 + (random() * busyDelay) / 2,
		)
	}

	const afterDrop = () => {
		options.dispatch({ type: 'dropped', now: new Date() })
		later(dropDelay)
		dropDelay = Math.min(dropDelay * 2, MAX_DROP_DELAY_MS)
	}

	const afterSessionOver = async () => {
		if ((await options.renewSession()) && !stopped) afterDrop()
	}

	function connect(): void {
		if (stopped) return
		let sessionOver = false
		let last: { status: RelayStatus; retryMs: number | null } | null = null
		handle = options.open({
			url: withCursor(options.url, options.cursor()),
			onEvent: (eventName, data, id) => {
				if (eventName === 'line') {
					const entry = entryOf(data, id)
					if (!entry) return
					dropDelay = DROP_DELAY_MS
					busyDelay = null
					options.dispatch({ type: 'line', entry })
					return
				}
				const status = eventName === 'status' ? statusOf(data) : null
				if (!status) return
				last =
					status.status === 'busy'
						? { ...status, retryMs: busyWait(status.retryMs) }
						: status
				options.dispatch({ type: 'status', now: new Date(), ...last })
			},
			onError: (error) => {
				sessionOver = isSessionOver(error)
				if (sessionOver || !isRefusal(error)) return
				last = { status: 'refused', retryMs: null }
				options.dispatch({
					type: 'status',
					status: 'refused',
					now: new Date(),
					retryMs: null,
				})
			},
			onClose: (reason) => {
				if (stopped || reason === 'aborted') return
				if (last && isClosedReason(last.status)) return
				if (sessionOver) void afterSessionOver()
				else if (last?.status === 'busy') later(last.retryMs ?? 0)
				else afterDrop()
			},
		})
	}

	connect()
	return () => {
		stopped = true
		handle?.close()
	}
}
