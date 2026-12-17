import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3, Table2 } from 'lucide-react';
import { fmtDate, fmtMoney, fmtNumber } from '../lib/format';
import { cn } from '../lib/cn';

// Validated categorical pair (dataviz validate_palette.js, light, #fff): blue/orange pass CVD + normal-vision;
// orange is under 3:1 vs surface, so the legend, tooltip values and the table view carry the reading.
const SERIES = [
  { key: 'revenue', color: '#257de0' },
  { key: 'collections', color: '#f47230' },
] as const;

export interface TrendPoint {
  date: string;
  revenue: string;
  collections: string;
}

const W = 640;
const H = 220;
const PAD = { l: 52, r: 12, t: 12, b: 28 };

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/** Revenue vs collections over time — one MRU axis, crosshair tooltip, table view. */
export function TrendChart({ points, labels }: { points: TrendPoint[]; labels: { revenue: string; collections: string } }) {
  const { t } = useTranslation();
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const data = useMemo(() => points.map((p) => ({ date: p.date, revenue: Number(p.revenue), collections: Number(p.collections) })), [points]);
  const max = niceMax(Math.max(0, ...data.flatMap((d) => [d.revenue, d.collections])));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const x = (i: number) => PAD.l + (data.length <= 1 ? iw / 2 : (i * iw) / (data.length - 1));
  const y = (v: number) => PAD.t + ih - (v / max) * ih;
  const ticks = [0, max / 2, max];
  const labelEvery = Math.max(1, Math.ceil(data.length / 6));

  const pick = (clientX: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || !data.length) return;
    const px = ((clientX - r.left) / r.width) * W;
    const i = Math.round(((px - PAD.l) / iw) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  };

  const legend = (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {SERIES.map((s) => (
        <li key={s.key} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4 rounded" style={{ background: s.color }} aria-hidden />
          {labels[s.key]}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        {legend}
        <div role="group" className="flex rounded-[var(--radius-input)] border border-line">
          {(['chart', 'table'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              aria-label={v === 'chart' ? 'chart' : 'table'}
              className={cn('tap inline-flex cursor-pointer items-center justify-center px-2', view === v ? 'bg-primary-pale text-primary' : 'text-muted')}
            >
              {v === 'chart' ? <BarChart3 className="size-4" aria-hidden /> : <Table2 className="size-4" aria-hidden />}
            </button>
          ))}
        </div>
      </div>

      {data.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">{t('common.noResults')}</p>
      ) : view === 'table' ? (
        <div className="max-h-72 overflow-auto rounded-[var(--radius-input)] border border-line">
          <table className="num w-full text-sm">
            <thead className="sticky top-0 bg-bg text-xs text-muted">
              <tr>
                <th className="px-2 py-1.5 text-start font-medium">{t('common.date')}</th>
                <th className="px-2 py-1.5 text-end font-medium">{labels.revenue}</th>
                <th className="px-2 py-1.5 text-end font-medium">{labels.collections}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.date} className="border-t border-line">
                  <td className="px-2 py-1.5">{fmtDate(d.date)}</td>
                  <td className="px-2 py-1.5 text-end">{fmtMoney(d.revenue)}</td>
                  <td className="px-2 py-1.5 text-end">{fmtMoney(d.collections)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative" dir="ltr">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            className="h-auto w-full touch-pan-y select-none"
            role="img"
            aria-label={`${labels.revenue} / ${labels.collections}`}
            onPointerMove={(e) => pick(e.clientX)}
            onPointerDown={(e) => pick(e.clientX)}
            onPointerLeave={() => setHover(null)}
          >
            {ticks.map((tk) => (
              <g key={tk}>
                <line x1={PAD.l} x2={W - PAD.r} y1={y(tk)} y2={y(tk)} stroke="var(--color-line)" strokeWidth={1} />
                <text x={PAD.l - 6} y={y(tk)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="var(--color-muted)">{fmtNumber(tk)}</text>
              </g>
            ))}
            {data.map((d, i) =>
              i % labelEvery === 0 || i === data.length - 1 ? (
                <text key={d.date} x={x(i)} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--color-muted)">{d.date.slice(5)}</text>
              ) : null,
            )}
            {SERIES.map((s) => (
              <polyline key={s.key} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={data.map((d, i) => `${x(i)},${y(d[s.key])}`).join(' ')} />
            ))}
            {data.length === 1
              ? SERIES.map((s) => <circle key={s.key} cx={x(0)} cy={y(data[0]![s.key])} r={4} fill={s.color} stroke="var(--color-surface)" strokeWidth={2} />)
              : null}
            {hover !== null ? (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + ih} stroke="var(--color-muted)" strokeWidth={1} strokeDasharray="3 3" />
                {SERIES.map((s) => <circle key={s.key} cx={x(hover)} cy={y(data[hover]![s.key])} r={4.5} fill={s.color} stroke="var(--color-surface)" strokeWidth={2} />)}
              </g>
            ) : null}
          </svg>
          {hover !== null ? (
            <div
              role="status"
              className="pointer-events-none absolute top-1 z-10 rounded-[var(--radius-input)] border border-line bg-surface px-2 py-1 text-xs shadow-sm"
              style={{ left: `${Math.min(70, Math.max(0, (x(hover) / W) * 100 - 15))}%` }}
            >
              <div className="num font-medium">{fmtDate(data[hover]!.date)}</div>
              {SERIES.map((s) => (
                <div key={s.key} className="num flex items-center gap-1.5 whitespace-nowrap">
                  <span className="inline-block size-2 rounded-full" style={{ background: s.color }} aria-hidden />
                  {labels[s.key]}: {fmtMoney(data[hover]![s.key])}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
