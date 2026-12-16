import React, { useId, useState } from 'react';

export interface ChartSeries {
  label: string;
  color: string;
  unit: string;
  values: number[];
}

interface TelemetryLineChartProps {
  title: string;
  provenanceLabel: string;
  timestamps: string[];
  series: ChartSeries[];
  thresholdValue?: number;
  thresholdLabel?: string;
  height?: number;
}

// Map legacy cyan/amber/rose hexes seamlessly into the cohesive FieldFix AI palette
function harmonizeSeriesColor(rawColor: string, index: number): string {
  const lower = rawColor.toLowerCase();
  if (lower === '#42c7f5' || lower === '#7dd3fc' || lower === '#60a5fa') {
    return '#A9927D';
  }
  if (lower === '#f5b942' || lower === '#fbbf24') {
    return '#F2F4F3';
  }
  if (lower === '#fb7185') {
    return '#C84B59';
  }
  if (lower === '#34d399') {
    return '#6B9E78';
  }
  if (rawColor) return rawColor;
  return ['#A9927D', '#F2F4F3', '#C84B59'][index % 3];
}

export const TelemetryLineChart: React.FC<TelemetryLineChartProps> = ({
  title,
  provenanceLabel,
  timestamps,
  series,
  thresholdValue,
  thresholdLabel,
  height = 220,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradPrefix = useId().replace(/:/g, '');

  const harmonizedSeries = series.map((s, idx) => ({
    ...s,
    color: harmonizeSeriesColor(s.color, idx),
  }));

  if (timestamps.length === 0 || harmonizedSeries.every((s) => s.values.length === 0)) {
    return (
      <div className="ff-panel rounded-lg p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <div>
            <h4 className="font-display text-sm font-semibold text-[#F2F4F3]">{title}</h4>
            <p className="text-xs text-[#8A7A68] mt-0.5">{provenanceLabel}</p>
          </div>
        </div>
        <div className="py-10 text-center rounded border border-dashed border-[#5E503F]/60 text-xs text-[#A9927D]">
          No telemetry samples available for this time window.
        </div>
      </div>
    );
  }

  const isSinglePoint = timestamps.length === 1;
  const count = Math.max(2, timestamps.length);
  const allValues = [
    ...harmonizedSeries.flatMap((s) => s.values.filter((v) => Number.isFinite(v))),
    ...(thresholdValue !== undefined ? [thresholdValue] : []),
  ];
  const rawMin = allValues.length > 0 ? Math.min(...allValues) : 0;
  const rawMax = allValues.length > 0 ? Math.max(...allValues) : 100;
  const pad = Math.max(2, (rawMax - rawMin) * 0.16);
  const yMin = Math.floor(rawMin - pad);
  const yMax = Math.ceil(rawMax + pad);
  const ySpan = Math.max(1, yMax - yMin);

  const vw = 680;
  const vh = height;
  const left = 50;
  const right = 18;
  const top = 16;
  const bottom = 28;
  const plotW = vw - left - right;
  const plotH = vh - top - bottom;

  const xOf = (i: number) =>
    isSinglePoint ? left + plotW / 2 : left + (i / Math.max(1, count - 1)) * plotW;
  const yOf = (val: number) => top + plotH - ((val - yMin) / ySpan) * plotH;

  const yTicks = [0, 0.33, 0.66, 1].map((t) => Math.round((yMin + t * ySpan) * 10) / 10);

  const spanMs = (() => {
    const first = Date.parse(timestamps[0] || '');
    const last = Date.parse(timestamps[timestamps.length - 1] || '');
    return Number.isFinite(first) && Number.isFinite(last) ? Math.abs(last - first) : 0;
  })();
  const isMultiDay = spanMs > 24 * 3_600_000;

  const formatTime = (iso?: string) => {
    if (!iso) return '--:--:--';
    try {
      const d = new Date(iso);
      if (isMultiDay) {
        return (
          d.toLocaleDateString([], { month: 'short', day: 'numeric' }) +
          ' ' +
          d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit' })
        );
      }
      return d.toLocaleTimeString([], {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return iso.slice(11, 19);
    }
  };

  const xAxisIndices = isSinglePoint
    ? [0]
    : Array.from(new Set([0, Math.floor((timestamps.length - 1) / 2), timestamps.length - 1]));

  const hoverLeftPct =
    hoverIdx !== null ? Math.min(80, Math.max(12, (xOf(hoverIdx) / vw) * 100)) : 50;

  return (
    <div className="ff-panel rounded-lg p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h4 className="font-display text-sm font-semibold text-[#F2F4F3]">{title}</h4>
          <p className="text-[11px] text-[#8A7A68] mt-0.5">{provenanceLabel}</p>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs">
          {harmonizedSeries.map((s) => {
            const latestVal = s.values[s.values.length - 1];
            return (
              <span key={s.label} className="flex items-center gap-2 font-mono-tabular text-[#F2F4F3]">
                <span className="inline-block w-3 h-0.5 rounded-full" style={{ backgroundColor: s.color }} />
                <span className="text-[#A9927D]">{s.label}</span>
                <span className="font-semibold">
                  {latestVal !== undefined ? latestVal.toFixed(1) : '—'} {s.unit}
                </span>
              </span>
            );
          })}
        </div>
      </div>

      <div className="relative w-full">
        <svg
          viewBox={`0 0 ${vw} ${vh}`}
          className="w-full h-auto overflow-visible select-none"
          role="img"
          aria-label={title}
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            {harmonizedSeries.map((s, idx) => (
              <linearGradient
                key={s.label}
                id={`${gradPrefix}-area-${idx}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={s.color} stopOpacity={idx === 0 ? 0.24 : 0.12} />
                <stop offset="100%" stopColor={s.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>

          {/* Horizontal dashed gridlines & Y-axis labels */}
          {yTicks.map((tick, idx) => {
            const y = yOf(tick);
            return (
              <g key={idx}>
                <line
                  x1={left}
                  x2={vw - right}
                  y1={y}
                  y2={y}
                  stroke="#5E503F"
                  strokeOpacity="0.38"
                  strokeDasharray="3 4"
                  strokeWidth="1"
                />
                <text
                  x={left - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill="#8A7A68"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Reference / OEM Threshold Line */}
          {thresholdValue !== undefined && thresholdValue >= yMin && thresholdValue <= yMax && (
            <g>
              <line
                x1={left}
                x2={vw - right}
                y1={yOf(thresholdValue)}
                y2={yOf(thresholdValue)}
                stroke="#C84B59"
                strokeWidth="1.25"
                strokeDasharray="5 4"
              />
              {thresholdLabel && (
                <text
                  x={vw - right - 4}
                  y={yOf(thresholdValue) - 5}
                  textAnchor="end"
                  fill="#E07A86"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {thresholdLabel}
                </text>
              )}
            </g>
          )}

          {/* Area fills + crisp data polylines */}
          {harmonizedSeries.map((s, idx) => {
            const pts = s.values.map((v, i) => `${xOf(i)},${yOf(v)}`).join(' ');
            const showMarkers = s.values.length <= 18;
            const areaPath =
              s.values.length >= 2
                ? `M ${xOf(0)},${top + plotH} L ${s.values
                    .map((v, i) => `${xOf(i)},${yOf(v)}`)
                    .join(' L ')} L ${xOf(s.values.length - 1)},${top + plotH} Z`
                : '';

            return (
              <g key={s.label}>
                {areaPath && <path d={areaPath} fill={`url(#${gradPrefix}-area-${idx})`} />}
                {s.values.length >= 2 && (
                  <polyline
                    fill="none"
                    stroke={s.color}
                    strokeWidth="2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={pts}
                  />
                )}
                {showMarkers &&
                  s.values.map((v, i) => (
                    <circle
                      key={i}
                      cx={xOf(i)}
                      cy={yOf(v)}
                      r={isSinglePoint ? '4.5' : '2.4'}
                      fill={s.color}
                      stroke="#0A0908"
                      strokeWidth="1"
                    />
                  ))}
              </g>
            );
          })}

          {/* Interactive hover vertical crosshair & active point markers */}
          {hoverIdx !== null && hoverIdx < timestamps.length && (
            <g>
              <line
                x1={xOf(hoverIdx)}
                x2={xOf(hoverIdx)}
                y1={top}
                y2={vh - bottom}
                stroke="#A9927D"
                strokeOpacity="0.65"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              {harmonizedSeries.map((s) => {
                const val = s.values[hoverIdx];
                if (val === undefined) return null;
                return (
                  <circle
                    key={s.label}
                    cx={xOf(hoverIdx)}
                    cy={yOf(val)}
                    r="4"
                    fill={s.color}
                    stroke="#0A0908"
                    strokeWidth="1.5"
                  />
                );
              })}
            </g>
          )}

          {/* X-axis timestamps */}
          {xAxisIndices.map((idx) => (
            <text
              key={idx}
              x={xOf(idx)}
              y={vh - 6}
              textAnchor={
                isSinglePoint
                  ? 'middle'
                  : idx === 0
                    ? 'start'
                    : idx === timestamps.length - 1
                      ? 'end'
                      : 'middle'
              }
              fill="#8A7A68"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {formatTime(timestamps[idx])}
            </text>
          ))}

          {/* Invisible hover capture strips */}
          {timestamps.map((_, idx) => {
            const stepW = isSinglePoint ? plotW : plotW / Math.max(1, count - 1);
            return (
              <rect
                key={idx}
                x={isSinglePoint ? left : Math.max(left, xOf(idx) - stepW / 2)}
                y={top}
                width={stepW}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
              />
            );
          })}
        </svg>

        {/* Mobbin-style Floating Dark Inspection Card */}
        {hoverIdx !== null && hoverIdx < timestamps.length && (
          <div
            style={{ left: `${hoverLeftPct}%` }}
            className="hidden sm:block pointer-events-none absolute top-2 -translate-x-1/2 bg-[#0A0908]/95 border border-[#5E503F] rounded-md px-3 py-2 shadow-xl shadow-black/70 text-[11px] font-mono-tabular z-10 min-w-[168px]"
          >
            <div className="text-[#F2F4F3] font-semibold pb-1 mb-1 border-b border-[#5E503F]/45">
              {formatTime(timestamps[hoverIdx])}
            </div>
            <div className="space-y-1">
              {harmonizedSeries.map((s) => (
                <div key={s.label} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-1.5 text-[#A9927D]">
                    <span className="w-2 h-0.5 inline-block" style={{ backgroundColor: s.color }} />
                    {s.label}
                  </span>
                  <span className="text-[#F2F4F3] font-semibold">
                    {s.values[hoverIdx]?.toFixed(1)} {s.unit}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
