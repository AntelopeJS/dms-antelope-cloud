import { reactive } from 'vue'

/** The slice of `#dms/frontend-module` the module imports, as the plugin helper returns its setup. */
export function defineDmsPlugin<T extends () => void>(setup: T): T {
	return setup
}

/** A page route as `useDmsRoute` answers it. */
interface DmsRoute {
	path: string
	params: Record<string, string>
	query: Record<string, string>
}

/**
 * The page route a test sets with {@link setRoutePath} and
 * {@link setRouteQuery}, as `useDmsRoute` answers it: reactive, as the
 * route of the DMS is.
 */
const route: DmsRoute = reactive({ path: '/', params: {}, query: {} })

/**
 * Sets the path of the page that `useDmsRoute` answers. Its `params` stay
 * empty, as they are once another caller of `useDmsRoute` gave no pattern.
 */
export function setRoutePath(path: string): void {
	route.path = path
}

/** Sets the query of the page that `useDmsRoute` answers. */
export function setRouteQuery(query: Record<string, string>): void {
	route.query = query
}

/** The page route, whatever pattern is given. */
export function useDmsRoute(): DmsRoute {
	return route
}
