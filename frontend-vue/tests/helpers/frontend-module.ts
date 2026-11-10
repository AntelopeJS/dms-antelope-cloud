/** The slice of `#dms/frontend-module` the module imports, as the plugin helper returns its setup. */
export function defineDmsPlugin<T extends () => void>(setup: T): T {
	return setup
}

/** A page route as `useDmsRoute` answers it. */
interface DmsRoute {
	path: string
	params: Record<string, string>
}

/** The page route a test sets with {@link setRoutePath}, as `useDmsRoute` answers it. */
const route: DmsRoute = { path: '/', params: {} }

/**
 * Sets the path of the page that `useDmsRoute` answers. Its `params` stay
 * empty, as they are once another caller of `useDmsRoute` gave no pattern.
 */
export function setRoutePath(path: string): void {
	route.path = path
}

/** The page route, whatever pattern is given. */
export function useDmsRoute(): DmsRoute {
	return route
}
