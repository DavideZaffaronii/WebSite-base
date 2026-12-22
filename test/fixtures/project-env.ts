/**
 * Valori finti, per i test unitari, delle variabili dichiarate dal progetto in site/env.ts. Una
 * obbligatoria va aggiunta qui, altrimenti i test si fermano subito e dicono quale manca.
 *
 * Mai un segreto vero: questo file è nel repository. Un testo ripetuto basta a superare lo schema e
 * non sembra un segreto a gitleaks.
 *
 * Esempio:
 *   export const projectTestEnv: Record<string, string> = {
 *     BETTER_AUTH_SECRET: 'valore-finto-'.repeat(3),
 *   }
 */
export const projectTestEnv: Record<string, string> = {}
