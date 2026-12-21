# Linee guida mobile

Si disegna **prima per il telefono**, poi si allarga: classi Tailwind senza prefisso per lo schermo piccolo, `md:` e `lg:` per aggiungere. I breakpoint sono quelli di default di Tailwind.

## Tocco e testo

- Pulsanti, link del menu e campi alti e larghi almeno **44 px** (`min-h-11`), con spazio tra uno e l'altro.
- Testo di almeno **16 px** (`text-base`). Nei campi dei form è obbligatorio: sotto, iPhone ingrandisce la pagina quando si tocca il campo.
- Righe di 45–75 caratteri, interlinea ampia (`leading-relaxed`).
- Niente informazioni visibili solo al passaggio del mouse.
- Contrasto almeno 4,5:1 per il testo, 3:1 per icone e bordi dei campi.
- Focus sempre visibile per chi usa la tastiera.
- La pagina non deve scorrere in orizzontale, anche a 320 px e con lo zoom al 200%.

## Contatti

- Telefono: `<a :href="`tel:${company.telefono.e164}`">{{ company.telefono.display }}</a>`
- Email: `<a :href="`mailto:${company.email}`">`
- Indirizzo: link alle mappe, invece di una mappa incorporata.

## Form

La tastiera giusta fa risparmiare tempo ed errori:

| Campo          | `type`     | `inputmode` | `autocomplete`     |
| -------------- | ---------- | ----------- | ------------------ |
| Nome           | `text`     | —           | `name`             |
| Email          | `email`    | `email`     | `email`            |
| Telefono       | `tel`      | `tel`       | `tel`              |
| CAP            | `text`     | `numeric`   | `postal-code`      |
| Codice via SMS | `text`     | `numeric`   | `one-time-code`    |
| Password nuova | `password` | —           | `new-password`     |
| Password       | `password` | —           | `current-password` |

Etichetta sempre visibile sopra il campo; una sola colonna; errore sotto il campo, non solo in rosso.

## Peso

- Immagini solo con `<MediaImage>` e `sizes` corretto; `priority` solo per la principale ([IMMAGINI.md](IMMAGINI.md)).
- Niente video, mappe o social incorporati al caricamento: un'anteprima che si apre al tocco.
- Un solo font, massimo due pesi, formato `.woff2`, in `public/fonts/`.
- Animazioni brevi, spente con `motion-reduce:`.

## Schermi particolari

- Barre fisse: tieni conto dei bordi arrotondati con `env(safe-area-inset-bottom)`.
- Altezze a tutto schermo con `dvh` (`min-h-dvh`), non `vh`: la barra del browser cambia altezza.

## Obiettivi

Lighthouse, modalità mobile, su `yarn build` + `yarn preview` (mai su `yarn dev`):

| Misura                            | Obiettivo    |
| --------------------------------- | ------------ |
| Prestazioni                       | almeno 90    |
| Accessibilità, Best practice, SEO | almeno 95    |
| LCP (contenuto principale)        | sotto 2,5 s  |
| CLS (spostamenti della pagina)    | sotto 0,1    |
| INP (risposta al tocco)           | sotto 200 ms |

Prima di consegnare, prova su un **telefono vero** con la rete mobile.
