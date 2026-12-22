import { defineLogEvents } from '../../../shared/site/log-events-schema.ts'

/** Nomi fissi, che nessun codice usa: provano l'estensione anche se il progetto non ne dichiara. */
export const logEvents = defineLogEvents(['example_service_down', 'example_cleanup_done'])
