import { useMemo } from 'react';

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
}

export function ChartLegend({ series }: { series: ChartSeries[] }) {
  return (
    <div className="chart-legend">
      {series.map((s) => (
        <span key={s.key}><span className="legend-dot" style={{ background: s.color }} />{s.label}</span>
      ))}
    </div>
  );
}

function niceMax(v: number): number {
  if (v <= 4) return 4;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * pow;
}

/** Stacked vertical bar chart, responsive via viewBox. */
export function StackedBarChart({
  data,
  series,
  height = 190,
}: {
  data: { label: string; values: Record<string, number> }[];
  series: ChartSeries[];
  height?: number;
}) {
  const W = 640;
  const H = height;
  const padL = 30;
  const padR = 8;
  const padT = 10;
  const padB = 24;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const max = useMemo(() => {
    const m = Math.max(1, ...data.map((d) => series.reduce((sum, s) => sum + (d.values[s.key] ?? 0), 0)));
    return niceMax(m);
  }, [data, series]);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f));
  const slot = innerW / Math.max(1, data.length);
  const barW = Math.min(34, slot * 0.52);

  if (data.length === 0) return null;
  return (
    <div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Stacked bar chart">
        {ticks.map((t, i) => {
          const y = padT + innerH - (t / max) * innerH;
          return (
            <g key={i}>
              <line className="chart-grid" x1={padL} x2={W - padR} y1={y} y2={y} />
              <text className="chart-tip" x={padL - 6} y={y + 3.5} textAnchor="end">{t}</text>
            </g>
          );
        })}
        {data.map((d, i) => {
          const cx = padL + slot * i + slot / 2;
          let acc = 0;
          return (
            <g key={i}>
              {series.map((s) => {
                const v = d.values[s.key] ?? 0;
                if (v <= 0) return null;
                const h = (v / max) * innerH;
                const y = padT + innerH - (acc / max) * innerH - h;
                acc += v;
                return (
                  <rect key={s.key} x={cx - barW / 2} y={y} width={barW} height={Math.max(1, h)} rx={2} fill={s.color} opacity={0.92}>
                    <title>{`${d.label} · ${s.label}: ${v}`}</title>
                  </rect>
                );
              })}
              <text className="chart-tip" x={cx} y={H - 7} textAnchor="middle">{d.label}</text>
            </g>
          );
        })}
        <line className="chart-axis" x1={padL} x2={W - padR} y1={padT + innerH} y2={padT + innerH} />
      </svg>
      <ChartLegend series={series} />
    </div>
  );
}

/** Multi-series line chart with light area fill for the first series. */
export function LineChart({
  data,
  series,
  height = 170,
}: {
  data: { label: string; values: Record<string, number> }[];
  series: ChartSeries[];
  height?: number;
}) {
  const W = 640;
  const H = height;
  const padL = 30;
  const padR = 10;
  const padT = 10;
  const padB = 24;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const max = useMemo(() => {
    const m = Math.max(1, ...data.flatMap((d) => series.map((s) => d.values[s.key] ?? 0)));
    return niceMax(m);
  }, [data, series]);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f));
  const n = data.length;
  const xAt = (i: number) => padL + (n <= 1 ? innerW / 2 : (innerW * i) / (n - 1));
  const yAt = (v: number) => padT + innerH - (v / max) * innerH;

  if (n === 0) return null;
  return (
    <div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Line chart">
        <defs>
          {series.map((s, i) => (
            <linearGradient key={s.key} id={`grad-${i}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity="0.22" />
              <stop offset="100%" stopColor={s.color} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        {ticks.map((t, i) => (
          <g key={i}>
            <line className="chart-grid" x1={padL} x2={W - padR} y1={yAt(t)} y2={yAt(t)} />
            <text className="chart-tip" x={padL - 6} y={yAt(t) + 3.5} textAnchor="end">{t}</text>
          </g>
        ))}
        {series.map((s, si) => {
          const pts = data.map((d, i) => [xAt(i), yAt(d.values[s.key] ?? 0)] as const);
          const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
          const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${padT + innerH} L${pts[0][0].toFixed(1)},${padT + innerH} Z`;
          return (
            <g key={s.key}>
              {si === 0 ? <path d={area} fill={`url(#grad-${si}-${s.key})`} /> : null}
              <path d={line} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {pts.map(([x, y], i) => (
                <circle key={i} cx={x} cy={y} r={2.6} fill={s.color}>
                  <title>{`${data[i].label} · ${s.label}: ${data[i].values[s.key] ?? 0}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
        {data.map((d, i) => (
          <text key={i} className="chart-tip" x={xAt(i)} y={H - 7} textAnchor="middle">{d.label}</text>
        ))}
        <line className="chart-axis" x1={padL} x2={W - padR} y1={padT + innerH} y2={padT + innerH} />
      </svg>
      <ChartLegend series={series} />
    </div>
  );
}

export function HBarList({ items, color = 'var(--accent)' }: { items: { label: string; value: number; hint?: string }[]; color?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (items.length === 0) return <div className="faint small">No data yet.</div>;
  return (
    <div className="hbar">
      {items.map((it) => (
        <div className="hbar-row" key={it.label} title={it.hint}>
          <span className="truncate" style={{ color: 'var(--text-dim)' }}>{it.label}</span>
          <div className="hbar-track"><div className="hbar-fill" style={{ width: `${Math.max(3, (it.value / max) * 100)}%`, background: color }} /></div>
          <span className="right strong callout-num">{it.value}</span>
        </div>
      ))}
    </div>
  );
}

/** Minimal donut for severity distribution. */
export function Donut({ segments, size = 132 }: { segments: { label: string; value: number; color: string }[]; size?: number }) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const r = 50;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="row" style={{ gap: 18 }}>
      <svg width={size} height={size} viewBox="0 0 120 120" role="img" aria-label="Severity distribution">
        <circle cx="60" cy="60" r={r} fill="none" stroke="var(--bg-elev-3)" strokeWidth="14" />
        {total > 0 &&
          segments.map((s) => {
            if (s.value <= 0) return null;
            const len = (s.value / total) * c;
            const el = (
              <circle
                key={s.label}
                cx="60"
                cy="60"
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth="14"
                strokeDasharray={`${len} ${c - len}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 60 60)"
                strokeLinecap="butt"
              >
                <title>{`${s.label}: ${s.value}`}</title>
              </circle>
            );
            offset += len;
            return el;
          })}
        <text x="60" y="56" textAnchor="middle" fill="var(--text)" fontSize="20" fontWeight="650">{total}</text>
        <text x="60" y="72" textAnchor="middle" fill="var(--text-faint)" fontSize="9.5">events</text>
      </svg>
      <div className="stack" style={{ gap: 8 }}>
        {segments.map((s) => (
          <div key={s.label} className="row small" style={{ gap: 8 }}>
            <span className="legend-dot" style={{ background: s.color, marginRight: 0 }} />
            <span style={{ color: 'var(--text-dim)', minWidth: 64 }}>{s.label}</span>
            <span className="strong callout-num">{s.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
