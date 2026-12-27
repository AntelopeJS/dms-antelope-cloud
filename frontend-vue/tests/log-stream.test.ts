import { describe, expect, it } from 'vitest'
import {
	followLogs,
	INITIAL_LOG_STATE,
	type LogAction,
	type LogEntry,
	type LogState,
	DROP_BATCH_LINES,
	MAX_LINES,
	reduceLog,
	type SseRequest,
	visibleLines,
} from '../app/utils/log-stream'

function entry(
	cursor: string,
	message = `line ${cursor}`,
	level = 'info',
): LogEntry {
	return {
		cursor,
		at: '2026-11-10T10:00:00.000Z',
		level,
		message,
		instance: null,
	}
}

function receive(state: LogState, ...entries: LogEntry[]): LogState {
	return entries.reduce(
		(next, one) => reduceLog(next, { type: 'line', entry: one }),
		state,
	)
}

function fakeStreams() {
	const requests: SseRequest[] = []
	return {
		requests,
		open: (request: SseRequest) => {
			requests.push(request)
			return { close: () => request.onClose?.('aborted') }
		},
	}
}

function follower(open: (request: SseRequest) => { close(): void }) {
	let state = INITIAL_LOG_STATE
	const actions: LogAction[] = []
	const waits: number[] = []
	const stop = followLogs({
		url: 'http://api.test/stream',
		open,
		dispatch: (action) => {
			actions.push(action)
			state = reduceLog(state, action)
		},
		cursor: () => state.cursor,
		wait: (ms) => {
			waits.push(ms)
			return Promise.resolve()
		},
		renewSession: () => Promise.resolve(false),
		random: () => 0,
	})
	return { actions, waits, stop, state: () => state }
}

describe('reduceLog', () => {
	it('drops a line whose cursor is the last one, as a replay after a resume would send it', () => {
		const state = receive(INITIAL_LOG_STATE, entry('1'), entry('2'), entry('2'))

		expect(state.lines.map(({ cursor }) => cursor)).toEqual(['1', '2'])
	})

	it(`drops old lines ${DROP_BATCH_LINES} at a time, down to the newest ${MAX_LINES}, and resumes from the newest`, () => {
		const most = MAX_LINES + DROP_BATCH_LINES
		const entries = Array.from({ length: most }, (_, index) =>
			entry(String(index + 1)),
		)

		const full = receive(INITIAL_LOG_STATE, ...entries)
		const dropped = receive(full, entry(String(most + 1)))

		expect([full.lines.length, full.lines[0]?.cursor]).toEqual([most, '1'])
		expect([
			dropped.lines.length,
			dropped.lines[0]?.cursor,
			dropped.cursor,
		]).toEqual([MAX_LINES, String(DROP_BATCH_LINES + 2), String(most + 1)])
	})

	it('keeps the time of the first drop while reconnecting, and a line puts the stream back to live', () => {
		const first = new Date(2026, 10, 10, 10, 15, 30)
		const second = new Date(2026, 10, 10, 10, 15, 31)

		const dropped = [first, second].reduce(
			(next, now) => reduceLog(next, { type: 'dropped', now }),
			receive(INITIAL_LOG_STATE, entry('1')),
		)
		const resumed = receive(dropped, entry('2'))

		expect(dropped.connection).toEqual({
			kind: 'reconnecting',
			droppedAt: first,
		})
		expect(resumed.connection).toEqual({ kind: 'live' })
	})

	it('keeps saying the environment sleeps while the lines it printed before arrive', () => {
		const sleeping = reduceLog(INITIAL_LOG_STATE, {
			type: 'status',
			status: 'sleeping',
			now: new Date(2026, 10, 10, 10, 15, 30),
			retryMs: null,
		})

		const replayed = receive(receive(sleeping, entry('1')), entry('2'))

		expect(replayed.connection).toEqual({ kind: 'sleeping' })
		expect(replayed.lines).toHaveLength(2)
	})
})

describe('visibleLines', () => {
	it('says no-lines before the first line, and no-match only once lines arrived and the filters hide them', () => {
		const empty = reduceLog(INITIAL_LOG_STATE, {
			type: 'filter',
			search: 'zzz',
		})
		const filled = receive(empty, entry('1', 'Listening'))

		expect(visibleLines(empty).empty).toBe('no-lines')
		expect(visibleLines(filled)).toEqual({ lines: [], empty: 'no-match' })
	})

	it('keeps errors under Warn+ and leaves out warnings under Error', () => {
		const state = receive(
			INITIAL_LOG_STATE,
			entry('1', 'started', 'info'),
			entry('2', 'slow', 'warn'),
			entry('3', 'failed', 'error'),
		)

		const shown = (level: 'warn' | 'error') =>
			visibleLines(reduceLog(state, { type: 'filter', level })).lines.map(
				({ message }) => message,
			)

		expect([shown('warn'), shown('error')]).toEqual([
			['slow', 'failed'],
			['failed'],
		])
	})
})

describe('followLogs', () => {
	it('opens again after a drop, sending the cursor of the last line it received', async () => {
		const streams = fakeStreams()
		const viewer = follower(streams.open)

		const [first] = streams.requests
		first?.onEvent('status', { status: 'live', retryMs: null }, null)
		first?.onEvent('line', entry('7'), '7')
		first?.onEvent('line', entry('8'), '8')
		first?.onClose?.('eof')
		await Promise.resolve()

		expect(viewer.waits).toEqual([250])
		expect(streams.requests.map(({ url }) => url)).toEqual([
			'http://api.test/stream',
			'http://api.test/stream?after=8',
		])
		expect(viewer.state().connection.kind).toBe('reconnecting')
	})

	it('opens no more once the relay says the stream ended', async () => {
		const streams = fakeStreams()
		const viewer = follower(streams.open)

		streams.requests[0]?.onEvent(
			'status',
			{ status: 'ended', retryMs: null },
			null,
		)
		streams.requests[0]?.onClose?.('eof')
		await Promise.resolve()

		expect(streams.requests).toHaveLength(1)
		expect(viewer.state().connection).toEqual({
			kind: 'closed',
			reason: 'ended',
		})
	})

	it('waits at least the relay retry after busy, without saying the stream dropped', async () => {
		const streams = fakeStreams()
		const viewer = follower(streams.open)

		streams.requests[0]?.onEvent(
			'status',
			{ status: 'busy', retryMs: 1200 },
			null,
		)
		streams.requests[0]?.onClose?.('eof')
		await Promise.resolve()

		expect(viewer.waits).toEqual([1200])
		expect(streams.requests).toHaveLength(2)
		expect(viewer.actions.some(({ type }) => type === 'dropped')).toBe(false)
	})

	it('waits no longer than the busy ceiling, whatever retry the relay names', async () => {
		const streams = fakeStreams()
		const viewer = follower(streams.open)

		streams.requests[0]?.onEvent(
			'status',
			{ status: 'busy', retryMs: 3_600_000 },
			null,
		)
		streams.requests[0]?.onClose?.('eof')
		await Promise.resolve()

		expect(viewer.waits).toEqual([30_000])
	})

	it('gives up on an HTTP refusal instead of retrying it', async () => {
		const streams = fakeStreams()
		const viewer = follower(streams.open)

		streams.requests[0]?.onError?.({ status: 404 })
		streams.requests[0]?.onClose?.('error')
		await Promise.resolve()

		expect(streams.requests).toHaveLength(1)
		expect(viewer.state().connection).toEqual({
			kind: 'closed',
			reason: 'refused',
		})
	})

	it('stops reading when stopped', () => {
		const streams = fakeStreams()
		const viewer = follower(streams.open)

		viewer.stop()

		expect(streams.requests).toHaveLength(1)
		expect(viewer.waits).toEqual([])
	})
})
