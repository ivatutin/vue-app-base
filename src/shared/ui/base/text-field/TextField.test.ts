import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import TextField from './TextField.vue'

describe('TextField', () => {
  it('эмитит update:modelValue при вводе (v-model режим без name)', async () => {
    const wrapper = mount(TextField, { props: { modelValue: '' } })
    await wrapper.find('input').setValue('hello')
    expect(wrapper.emitted('update:modelValue')![0]).toEqual(['hello'])
  })

  it('label связан с input через id', () => {
    const wrapper = mount(TextField, { props: { modelValue: '', label: 'E-mail' } })
    const label = wrapper.find('label')
    const input = wrapper.find('input')
    expect(label.text()).toBe('E-mail')
    expect(input.attributes('id')).toBe(label.attributes('for'))
  })

  it(':error → aria-invalid + aria-describedby на текст ошибки', () => {
    const wrapper = mount(TextField, { props: { modelValue: 'x', error: 'Неверно' } })
    const input = wrapper.find('input')
    expect(input.attributes('aria-invalid')).toBe('true')
    const describedBy = input.attributes('aria-describedby')
    expect(describedBy).toBeTruthy()
    const errorEl = wrapper.find(`#${describedBy}`)
    expect(errorEl.text()).toBe('Неверно')
  })

  it('без ошибки aria-invalid отсутствует', () => {
    const wrapper = mount(TextField, { props: { modelValue: 'ok' } })
    expect(wrapper.find('input').attributes('aria-invalid')).toBeUndefined()
  })

  it('hint рендерится и попадает в aria-describedby', () => {
    const wrapper = mount(TextField, { props: { modelValue: '', hint: 'Минимум 10 символов' } })
    const input = wrapper.find('input')
    const describedBy = input.attributes('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(wrapper.find(`#${describedBy}`).text()).toBe('Минимум 10 символов')
  })

  it('hint и error объединяются в одном aria-describedby', () => {
    const wrapper = mount(TextField, {
      props: { modelValue: '', hint: 'Подсказка', error: 'Ошибка' },
    })
    const describedBy = wrapper.find('input').attributes('aria-describedby')!
    const ids = describedBy.split(' ')
    expect(ids).toHaveLength(2)
    expect(wrapper.find(`#${ids[0]}`).text()).toBe('Ошибка')
    expect(wrapper.find(`#${ids[1]}`).text()).toBe('Подсказка')
  })

  it('readonly пробрасывается в input', () => {
    const wrapper = mount(TextField, { props: { modelValue: 'x', readonly: true } })
    expect(wrapper.find('input').attributes('readonly')).toBeDefined()
  })

  it('inputmode, maxlength, min пробрасываются в input', () => {
    const wrapper = mount(TextField, {
      props: { modelValue: '', inputmode: 'tel', maxlength: 16, min: 3 },
    })
    const input = wrapper.find('input')
    expect(input.attributes('inputmode')).toBe('tel')
    expect(input.attributes('maxlength')).toBe('16')
    expect(input.attributes('min')).toBe('3')
  })

  it('ariaLabel становится aria-label (без видимой подписи)', () => {
    const wrapper = mount(TextField, { props: { modelValue: '', ariaLabel: 'Новый телефон' } })
    expect(wrapper.find('input').attributes('aria-label')).toBe('Новый телефон')
  })

  it('эмитит blur и focus', async () => {
    const wrapper = mount(TextField, { props: { modelValue: '' } })
    await wrapper.find('input').trigger('focus')
    expect(wrapper.emitted('focus')).toBeTruthy()
    await wrapper.find('input').trigger('blur')
    expect(wrapper.emitted('blur')).toBeTruthy()
  })
})
