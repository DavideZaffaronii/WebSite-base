/**
 * Rende il banner dei cookie una parte della pagina e non una finestra che la blocca, anche per chi usa
 * la tastiera. vanilla-cookieconsent 3 non ha un'opzione per farlo e, da sola:
 * - sposta il focus sul banner appena compare: chi sta scrivendo perde le lettere che seguono;
 * - fa girare Tab dentro il banner: senza mouse il resto del sito non è raggiungibile finché non si
 *   sceglie (WCAG 2.1.2, e contrario a "il sito resta usabile" delle Linee guida del Garante);
 * - alla chiusura rimette il focus dov'era quando il banner è comparso, non dov'era prima di usarlo; e
 *   se allora non era su nulla lo lascia su un pezzo nascosto del banner, in fondo alla pagina: il Tab
 *   successivo esce dal documento, verso la barra del browser.
 *
 * La finestra delle preferenze invece è modale: lì il giro di Tab è giusto e resta.
 */
import type { CookieConsentConfig } from 'vanilla-cookieconsent'

type ModalCallbacks = Required<
  Pick<CookieConsentConfig, 'onModalReady' | 'onModalShow' | 'onModalHide'>
>

const isInConsentUi = (element: Element) => element.closest('#cc-main') !== null

/**
 * Come a pagina appena aperta: nessun elemento attivo, e il prossimo Tab porta al primo. Il browser
 * riparte dall'ultimo elemento che ha avuto il focus, anche se poi non può più riceverlo.
 */
function focusPageStart() {
  const { body } = document
  const tabindex = body.getAttribute('tabindex')
  body.tabIndex = -1
  body.focus({ preventScroll: true })
  if (tabindex === null) body.removeAttribute('tabindex')
  else body.setAttribute('tabindex', tabindex)
}

/** Da passare a `run()` della libreria, una volta sola. */
export function keepConsentFocusUsable(): ModalCallbacks {
  /** Dov'era il focus prima di entrare nel banner o nella finestra delle preferenze */
  let previous: HTMLElement | null = null
  let isTracking = false
  /** Banner e finestra delle preferenze possono essere aperti insieme */
  const open = new Set<string>()

  /** Vero se il focus non è su un elemento che si vede: su nulla, o su una finestra ormai chiusa */
  function isFocusLost(): boolean {
    const active = document.activeElement
    return !active || active === document.body || (open.size === 0 && isInConsentUi(active))
  }

  function releaseBanner(banner: HTMLElement) {
    // La libreria chiama questo metodo quando mostra il banner. Se nessuno sta usando la pagina va
    // bene: gli screen reader lo annunciano, e con Tab si arriva subito ai pulsanti
    banner.focus = (options) => {
      // Lo fa poco dopo, non subito: chi ha già scelto non deve ritrovarsi il focus su un banner chiuso
      if (!open.has('consentModal')) return
      const active = document.activeElement
      const isInUse = active && active !== document.body && !isInConsentUi(active)
      if (!isInUse) HTMLElement.prototype.focus.call(banner, options)
    }

    // Il giro di Tab è un ascoltatore della libreria più in alto, su #cc-main: qui l'evento non ci
    // arriva e il browser passa all'elemento successivo, come nel resto della pagina
    banner.addEventListener('keydown', (event) => {
      if (event.key === 'Tab' && !open.has('preferencesModal')) event.stopPropagation()
    })
  }

  /** Su tutto il documento: il banner entra nella pagina solo dopo `onModalReady` */
  function trackPrevious({ target, relatedTarget }: FocusEvent) {
    if (!(target instanceof Element) || !isInConsentUi(target)) return
    if (relatedTarget instanceof HTMLElement && !isInConsentUi(relatedTarget)) {
      previous = relatedTarget
    }
  }

  return {
    onModalReady: ({ modalName, modal }) => {
      if (modalName === 'consentModal') releaseBanner(modal)
    },
    onModalShow: ({ modalName }) => {
      open.add(modalName)
      if (!isTracking) document.addEventListener('focusin', trackPrevious)
      isTracking = true
    },
    onModalHide: ({ modalName }) => {
      open.delete(modalName)
      // Finché ne resta una aperta il focus è lì, e ce lo mette la libreria
      if (open.size > 0) return
      if (previous?.isConnected) previous.focus({ preventScroll: true })
      previous = null
      // Nessun posto a cui tornare (il banner aveva preso il focus all'apertura della pagina), o
      // quell'elemento non può più riceverlo
      if (isFocusLost()) focusPageStart()
    },
  }
}
