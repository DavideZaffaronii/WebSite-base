import { describe, expect, it } from 'vitest'
import { openDevQuotas } from '../../../server/utils/abuse/dev-quotas.ts'
import {
  QuotaStore,
  QuotaUnavailableError,
  openDurableQuotas,
} from '../../../server/utils/abuse/quota-store.ts'
import { limits } from '../../fixtures/site-example/limits.ts'
import { fakeNamespace } from '../../helpers/worker.ts'

describe('giurisdizione dei Durable Object', () => {
  const settings = limits.quotaStore

  it.each(['production', 'preview'] as const)('in %s i contatori restano nella UE', (appEnv) => {
    const { namespace, calls } = fakeNamespace()
    void openDurableQuotas(namespace, appEnv, settings)('soggetto')
    expect(calls.jurisdiction).toEqual(['eu'])
    expect(calls.names).toEqual(['soggetto'])
  })

  it('in locale la salta, perché workerd non la supporta', () => {
    const { namespace, calls } = fakeNamespace()
    void openDurableQuotas(namespace, 'development', settings)('soggetto')
    expect(calls.jurisdiction).toEqual([])
  })

  it('in alternativa usa un suggerimento di posizione', () => {
    const { namespace, calls } = fakeNamespace()
    const alternative = { ...settings, jurisdiction: null, locationHint: 'weur' as const }
    void openDurableQuotas(namespace, 'production', alternative)('soggetto')
    expect(calls.jurisdiction).toEqual([])
    expect(calls.options).toEqual([{ locationHint: 'weur' }])
  })

  it('se non è disponibile la richiesta si ferma: nessun ripiego fuori dalla UE', async () => {
    const { namespace, calls } = fakeNamespace()
    namespace.jurisdiction = () => {
      throw new Error('non disponibile')
    }
    const open = openDurableQuotas(namespace, 'production', settings)
    const store = new QuotaStore({ open, timeoutMs: 1000 })
    await expect(store.run('soggetto', () => Promise.resolve(1))).rejects.toThrow(
      QuotaUnavailableError,
    )
    expect(calls.names).toEqual([])
  })
})

describe('archivio non raggiungibile', () => {
  const windows = [{ limit: 1, seconds: 60 }]
  const consume = (store: QuotaStore) =>
    store.run('soggetto', (quotas) => quotas.consume('q', windows, 0))

  it('un errore o un’attesa oltre il massimo diventano QuotaUnavailableError', async () => {
    const failing = new QuotaStore({
      timeoutMs: 1000,
      open: () => {
        throw new TypeError('rete')
      },
    })
    await expect(consume(failing)).rejects.toThrow(QuotaUnavailableError)

    const slow = new QuotaStore({ timeoutMs: 20, open: () => new Promise(() => {}) })
    await expect(consume(slow)).rejects.toThrow('timeout')
  })

  it('un guasto simulato si comporta allo stesso modo', async () => {
    const options = { timeoutMs: 20, open: openDevQuotas }
    await expect(consume(new QuotaStore({ ...options, fault: 'quota-store' }))).rejects.toThrow(
      QuotaUnavailableError,
    )
    await expect(consume(new QuotaStore({ ...options, fault: 'quota-timeout' }))).rejects.toThrow(
      'timeout',
    )
  })
})
