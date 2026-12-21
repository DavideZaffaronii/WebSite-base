/**
 * Dimensione massima compressa del Worker, in KiB. Il piano gratuito ne ammette 3072 (3 MB): il
 * controllo scatta prima, così un progetto che cresce se ne accorge quando può ancora rimediare.
 */
export const MAX_WORKER_KIB = 2500

/** Legge la dimensione compressa dall'output di `wrangler deploy --dry-run`. */
export function readGzipSize(output: string): number | null {
  const [, size] = /gzip:\s*([\d.]+)\s*KiB/i.exec(output) ?? []
  return size ? Number(size) : null
}
