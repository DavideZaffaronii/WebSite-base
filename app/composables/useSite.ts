import { site } from '#build/site-public'

/** Parte pubblica di `site/site.ts`. Il resto (es. destinatario del form) resta sul server. */
export function useSite() {
  return site
}
