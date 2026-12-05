import { config } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

const UIcon = defineComponent({
	props: { name: { type: String, default: '' } },
	setup: (props) => () => h('i', { 'data-icon': props.name }),
})

const UBadge = defineComponent({
	props: { label: { type: String, default: '' } },
	setup: (props) => () => h('span', props.label),
})

const UButton = defineComponent({
	props: {
		label: { type: String, default: '' },
		type: { type: String, default: 'button' },
		disabled: { type: Boolean, default: false },
		loading: { type: Boolean, default: false },
	},
	setup: (props) => () =>
		h(
			'button',
			{ type: props.type, disabled: props.disabled || props.loading },
			props.label,
		),
})

const UAlert = defineComponent({
	props: { title: { type: String, default: '' } },
	setup:
		(props, { attrs, slots }) =>
		() =>
			h('div', { role: 'alert' }, [
				h('b', props.title),
				typeof attrs.description === 'string'
					? h('p', attrs.description)
					: null,
				slots.description?.(),
			]),
})

const UFormField = defineComponent({
	props: {
		label: { type: String, default: '' },
		hint: { type: String, default: '' },
	},
	setup:
		(props, { slots }) =>
		() =>
			h('label', [
				h('span', props.label),
				h('small', props.hint),
				slots.default?.(),
			]),
})

function textField(tag: 'input' | 'textarea') {
	return defineComponent({
		inheritAttrs: false,
		props: { modelValue: { type: String, default: '' } },
		emits: ['update:modelValue'],
		setup:
			(props, { attrs, emit }) =>
			() =>
				h(tag, {
					...attrs,
					value: props.modelValue,
					onInput: (event: Event) => {
						const target = event.target
						if (
							target instanceof HTMLInputElement ||
							target instanceof HTMLTextAreaElement
						)
							emit('update:modelValue', target.value)
					},
				}),
	})
}

interface RadioItem {
	value: string
	label: string
	description: string
}

const URadioGroup = defineComponent({
	props: {
		modelValue: { type: String, default: null },
		items: { type: Array<RadioItem>, default: () => [] },
	},
	emits: ['update:modelValue'],
	setup:
		(props, { emit }) =>
		() =>
			h(
				'div',
				props.items.map((item) =>
					h('label', { 'data-testid': `env-${item.value}` }, [
						h('input', {
							type: 'radio',
							checked: props.modelValue === item.value,
							onChange: () => emit('update:modelValue', item.value),
						}),
						h('span', item.label),
						h('small', item.description),
					]),
				),
			),
})

const UModal = defineComponent({
	props: {
		open: { type: Boolean, default: false },
		title: { type: String, default: '' },
		description: { type: String, default: '' },
	},
	setup:
		(props, { slots }) =>
		() =>
			props.open
				? h('div', { role: 'dialog' }, [
						h('h3', props.title),
						h('p', props.description),
						slots.body?.(),
						slots.footer?.(),
					])
				: null,
})

const DmsLink = defineComponent({
	props: { to: { type: String, default: '' } },
	setup:
		(props, { slots }) =>
		() =>
			h('a', { href: props.to }, slots.default?.()),
})

const ULink = defineComponent({
	props: { to: { type: String, default: '' } },
	setup:
		(props, { slots }) =>
		() =>
			h('a', { href: props.to }, slots.default?.()),
})

config.global.components = {
	UIcon,
	UBadge,
	UButton,
	UAlert,
	UFormField,
	UInput: textField('input'),
	UTextarea: textField('textarea'),
	URadioGroup,
	UModal,
	DmsLink,
	ULink,
}
