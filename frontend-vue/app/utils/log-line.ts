/** A log line as a list shows it: when, how loud, where from, what. */
export interface LogLineView {
	readonly at: string
	readonly level: string
	readonly message: string
	readonly instance: string | null
}

/** `HH:MM:SS` on a 24-hour clock, in the reader's time zone. */
export const LOG_TIME = new Intl.DateTimeFormat(undefined, {
	hour: '2-digit',
	minute: '2-digit',
	second: '2-digit',
	hourCycle: 'h23',
})
