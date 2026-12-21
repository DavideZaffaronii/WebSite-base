import { mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it } from 'vitest'
import MediaImage from '~/components/MediaImage.vue'
import { media } from '#site-public'

const { esempio } = media
const base = `/_media/img/esempio.${esempio!.hash}`

describe('MediaImage', () => {
  beforeEach(() => useNuxtApp().$i18n.setLocale('it'))

  it('scrive alt, dimensioni, formati e varianti dal manifest', async () => {
    const wrapper = await mountSuspended(MediaImage, {
      props: { name: 'esempio', sizes: '50vw' },
      attrs: { class: 'mia-classe' },
    })
    const img = wrapper.get('img')
    expect(img.attributes()).toMatchObject({
      alt: esempio!.alt.it,
      width: '1600',
      height: '1000',
      sizes: '50vw',
      loading: 'lazy',
      class: 'mia-classe',
      src: `${base}/960.webp`,
    })
    expect(img.attributes('srcset')?.split(', ')).toEqual(
      esempio!.widths.map((width) => `${base}/${width}.webp ${width}w`),
    )
    expect(img.attributes('fetchpriority')).toBeUndefined()
    expect(wrapper.get('source').attributes('srcset')).toContain(`${base}/320.avif 320w`)
    // Vietato dalla CSP
    expect(wrapper.html()).not.toContain('onerror')
  })

  it('segue la lingua corrente', async () => {
    const wrapper = await mountSuspended(MediaImage, { props: { name: 'esempio' } })
    expect(wrapper.get('img').attributes('alt')).toBe(esempio!.alt.it)
    await useNuxtApp().$i18n.setLocale('en')
    expect(wrapper.get('img').attributes('alt')).toBe(esempio!.alt.en)
  })

  it('carica subito, con priorità alta, solo l’immagine principale', async () => {
    const wrapper = await mountSuspended(MediaImage, { props: { name: 'esempio', priority: true } })
    expect(wrapper.get('img').attributes()).toMatchObject({
      loading: 'eager',
      fetchpriority: 'high',
    })
  })

  it('un nome sconosciuto è un errore chiaro', async () => {
    await expect(mountSuspended(MediaImage, { props: { name: 'inesistente' } })).rejects.toThrow(
      /inesistente/,
    )
  })
})
