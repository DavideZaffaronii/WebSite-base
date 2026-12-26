# File del template

A chi appartiene ogni file che **un template aggiunge alla base**, visto da un'app o da un sito nati da quel template. I file che arrivano da `web-base` sono in [BASE-COMUNE.md](BASE-COMUNE.md#a-chi-appartiene-ogni-file); questo documento lo compila il template e la base non lo modifica più, così a ogni `git merge` resta quello del template.

Nella base non c'è nulla da elencare. Un template sostituisce questa riga con tre tabelle, le stesse categorie di BASE-COMUNE.md:

- **(a) File del template che un'app non tocca**: se serve cambiarli, la modifica va fatta nel template. Colonne: percorso, contenuto.
- **(b) File che un'app riscrive**: pagine e testi di esempio. Colonne: percorso, cosa ci si mette.
- **(c) File che un'app estende**: per ognuno **dove** aggiungere, così gli aggiornamenti del template si uniscono senza conflitti. Colonne: file, dove aggiungere.

Vanno elencate anche le cartelle intere che il template crea (per esempio quella di un database) e i suoi file dentro le cartelle che BASE-COMUNE.md mette in (a), come `server/api/` o `server/utils/`: lì "file esistenti" vuol dire i file della base, non quelli del template.
