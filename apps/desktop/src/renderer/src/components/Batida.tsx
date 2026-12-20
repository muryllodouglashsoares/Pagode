export type Beat = 'ok' | 'slow' | 'fail' | 'empty';

/** Alturas e estados são classes (a CSP não permite `style` inline). */
const PATTERN: ReadonlyArray<readonly [Beat, 1 | 2 | 3 | 4 | 5]> = [
  ['ok', 3],
  ['ok', 4],
  ['ok', 3],
  ['ok', 5],
  ['ok', 4],
  ['ok', 3],
  ['slow', 5],
  ['ok', 4],
  ['ok', 3],
  ['ok', 4],
  ['fail', 2],
  ['ok', 4],
  ['ok', 3],
  ['ok', 5],
  ['ok', 4],
  ['ok', 3],
  ['ok', 4],
  ['slow', 5],
  ['ok', 3],
  ['ok', 4],
  ['ok', 3],
  ['ok', 4],
  ['ok', 5],
  ['ok', 3],
];

/**
 * A "batida": faixa de barras verticais, uma por verificação (identidade do Pagode).
 * Decorativa na Fase 1 (ainda não há verificações), por isso escondida de leitores de tela.
 */
export function Batida({
  variant = 'brand',
  emptyCount,
}: {
  variant?: 'brand' | 'empty' | 'loading';
  emptyCount?: number;
}) {
  if (variant === 'empty') {
    return (
      <div className="batida batida-empty" aria-hidden="true">
        {Array.from({ length: emptyCount ?? 24 }, (_, i) => (
          <span key={i} className="beat beat-empty" data-h={(i % 3) + 3} />
        ))}
      </div>
    );
  }
  return (
    <div className={`batida batida-${variant}`} aria-hidden="true">
      {PATTERN.map(([kind, h], i) => (
        <span key={i} className={`beat beat-${kind}`} data-h={h} />
      ))}
    </div>
  );
}
