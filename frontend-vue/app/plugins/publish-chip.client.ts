import { defineDmsPlugin } from '#dms/frontend-module'
import {
	nextPollDelay,
	usePublishSummary,
} from '../composables/usePublishSummary'

const PUBLISH_ACTION_ID = 'antelope-cloud-publish'

/**
 * Puts the publish chip in the dashboard header and the popover behind it in a
 * side panel. The chip shows once the summary route answers for the signed-in
 * user, and goes away for a user it refuses. The plugin keeps the summary
 * fresh for the whole app, skipping reads while the tab is hidden.
 */
export default defineDmsPlugin(() => {
	const { summary, error, isHidden, refresh } = usePublishSummary()

	const poll = (): void => {
		setTimeout(
			async () => {
				if (document.visibilityState !== 'hidden') await refresh()
				poll()
			},
			nextPollDelay(summary.value, error.value),
		)
	}
	poll()

	registerSidePanel({
		id: PUBLISH_ACTION_ID,
		component: 'AntelopeCloudPublishPopover',
		ariaLabel: 'Publish',
		defaultWidth: 380,
	})
	registerHeaderAction({
		id: PUBLISH_ACTION_ID,
		icon: 'i-ph-rocket-launch-light',
		iconComponent: 'AntelopeCloudPublishChipIcon',
		label: 'Publish',
		sidePanelId: PUBLISH_ACTION_ID,
		order: 50,
		isVisible: () => !isHidden.value,
	})
})
