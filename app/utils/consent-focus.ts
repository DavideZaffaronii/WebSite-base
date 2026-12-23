/**
 * Rende il banner dei cookie una parte della pagina e non una finestra che la blocca, anche per chi usa
 * la tastiera. vanilla-cookieconsent 3 non ha un'opzione per farlo e, da sola:
 * - sposta il focus sul banner appena compare: chi sta scrivendo perde le lettere che seguono;
 * - fa girare Tab dentro il banner: senza mouse il resto del sito non è raggiungibile finché non si
 *   sceglie (WCAG 2.1.2, e contrario a "il sito resta usabile" delle Linee guida del Garante);
 * - alla chiusura rimette il focus dov'era quando il banner è comparso, non dov'era prima di usarlo.
 *
 * La finestra delle preferenze invece è modale: lì il giro di Tab è giusto e resta.
 */
const isInConsentUi = (element: Element) => element.closest('#cc-main') !== null

/** Da chiamare una volta, quando il banner è stato creato. Restituisce cosa fare quando si chiude. */
export function releaseBannerFocus(banner: HTMLElement): () => void {
  let previous: HTMLElement | null = null

  // La libreria chiama questo metodo quando mostra il banner. Se nessuno sta usando la pagina va bene:
  // gli screen reader lo annunciano, e con Tab si arriva subito ai pulsanti
  banner.focus = (options) => {
    const active = document.activeElement
    const isInUse = active && active !== document.body && !isInConsentUi(active)
    if (!isInUse) HTMLElement.prototype.focus.call(banner, options)
  }

  // Il giro di Tab è un ascoltatore della libreria più in alto, su #cc-main: qui l'evento non ci arriva
  // e il browser passa all'elemento successivo, come nel resto della pagina
  banner.addEventListener('keydown', (event) => {
    const arePreferencesOpen = document.documentElement.classList.contains('show--preferences')
    if (event.key === 'Tab' && !arePreferencesOpen) event.stopPropagation()
  })

  banner.addEventListener('focusin', ({ relatedTarget }) => {
    if (relatedTarget instanceof HTMLElement && !isInConsentUi(relatedTarget)) {
      previous = relatedTarget
    }
  })

  return () => {
    if (previous?.isConnected) previous.focus({ preventScroll: true })
    previous = null
  }
}
