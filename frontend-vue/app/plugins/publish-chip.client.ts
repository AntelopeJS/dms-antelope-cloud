import { watch } from 'vue'
import { defineDmsPlugin } from '#dms/frontend-module'
import {
	nextPollDelay,
	PUBLISH_PANEL_ID,
	usePublishSummary,
} from '../composables/usePublishSummary'

/**
 * Puts the publish chip in the dashboard header and the popover behind it in a
 * side panel. The chip shows once the summary route answers for the signed-in
 * user, and goes away for a user it refuses. While a user is signed in the
 * plugin keeps the summary fresh for the whole app: it polls, skipping reads
 * while the tab is hidden, and reads at once when an action of the user
 * refreshes the page, such as a publish that ends, or opens the panel, whose
 * environments the polls leave out while it is closed. With no session it never
 * reads the route: a 401 sends DMS to the sign-in page, which breaks the
 * onboarding of a new instance. Signing out stops the polling and clears the
 * summary.
 */
export default defineDmsPlugin(() => {
	const { summary, error, isHidden, refresh, clear } = usePublishSummary()
	const { isOpen } = useSidePanel(PUBLISH_PANEL_ID)
	const { loggedIn } = useDmsUserSession()

	let timer: ReturnType<typeof setTimeout> | undefined
	let session = 0

	const poll = (id: number): void => {
		timer = setTimeout(
			async () => {
				if (document.visibilityState !== 'hidden') await refresh()
				if (id === session) poll(id)
			},
			nextPollDelay(summary.value, error.value),
		)
	}

	watch(
		() => loggedIn.value,
		(isLoggedIn) => {
			session += 1
			clearTimeout(timer)
			if (!isLoggedIn) {
				clear()
				return
			}
			const id = session
			void refresh().finally(() => {
				if (id === session) poll(id)
			})
		},
		{ immediate: true, flush: 'post' },
	)

	const refreshSignedIn = (): void => {
		if (loggedIn.value) void refresh()
	}
	onPageBlocksRefresh(refreshSignedIn)
	watch(isOpen, (opened) => {
		if (opened) refreshSignedIn()
	})

	registerSidePanel({
		id: PUBLISH_PANEL_ID,
		component: 'AntelopeCloudPublishPopover',
		ariaLabel: 'Publish',
		defaultWidth: 380,
	})
	registerHeaderAction({
		id: PUBLISH_PANEL_ID,
		icon: 'i-ph-rocket-launch-light',
		iconComponent: 'AntelopeCloudPublishChipIcon',
		label: 'Publish',
		sidePanelId: PUBLISH_PANEL_ID,
		order: 50,
		isVisible: () => !isHidden.value,
	})
})
