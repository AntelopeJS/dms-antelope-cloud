<script setup lang="ts">
import { LOG_TIME, type LogLineView } from '../utils/log-line'

/**
 * One log line of a list: its time, its level in the colour of its
 * severity, the instance that wrote it when one is known, and its message.
 * It is the row of the Logs page and of a build's log.
 */
defineProps<{ line: LogLineView }>()
</script>

<template>
	<li class="flex gap-3 py-0.5" data-testid="log-line" :data-level="line.level">
		<time class="text-dimmed shrink-0" :datetime="line.at">
			{{ LOG_TIME.format(new Date(line.at)) }}
		</time>
		<span
			class="w-12 shrink-0 uppercase"
			:class="{
				'text-error': line.level === 'error' || line.level === 'fatal',
				'text-warning': line.level === 'warn' || line.level === 'warning',
			}"
		>
			{{ line.level }}
		</span>
		<span v-if="line.instance" class="text-muted shrink-0">
			{{ line.instance }}
		</span>
		<span class="text-highlighted min-w-0 break-words">
			{{ line.message }}
		</span>
	</li>
</template>
