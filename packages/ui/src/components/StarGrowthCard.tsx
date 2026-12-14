import type { StarGrowthDay, StarGrowthResponse, StarGrowthWindow } from "../types";
import { formatLocalDateTime, formatRelativeTime } from "../utils";

interface StarGrowthCardProps {
  growth: StarGrowthResponse | null;
  loading: boolean;
  error: boolean;
  now?: Date;
}

function formatDeltaDisplay(delta: number | null): { text: string; toneClass: string } {
  if (delta === null) {
    return { text: "—", toneClass: "text-muted" };
  }
  if (delta > 0) {
    return { text: `+${delta.toLocaleString("en-US")}`, toneClass: "text-up" };
  }
  if (delta < 0) {
    return { text: `-${Math.abs(delta).toLocaleString("en-US")}`, toneClass: "text-muted" };
  }
  return { text: "0", toneClass: "text-muted" };
}

function sourceDisplay(
  growth: StarGrowthResponse | null,
  loading: boolean,
  error: boolean,
  now?: Date
): { label: string; title: string } {
  if (loading && !growth) {
    return { label: "Loading…", title: "Loading Star Growth" };
  }
  if (error && !growth) {
    return { label: "Unavailable", title: "Unable to load Star Growth" };
  }
  if (!growth || growth.source === "unavailable") {
    return { label: "Unavailable", title: "No Star Growth history available yet" };
  }
  if (growth.source === "github_history") {
    const suffix = growth.as_of_date ? ` through ${growth.as_of_date} UTC` : "";
    return { label: "GitHub history", title: `GitHub star history${suffix}` };
  }
  if (growth.source === "github_history_cached") {
    const age = formatRelativeTime(growth.fetched_at, now);
    const exact = growth.fetched_at ? formatLocalDateTime(growth.fetched_at) : "";
    return {
      label: `Cached · ${age}`,
      title: exact ? `Cached GitHub star history (${exact})` : "Cached GitHub star history",
    };
  }
  return { label: "Local snapshots", title: "Computed from local Star Snapshots" };
}

function windowTooltip(
  label: string,
  requiredDuration: string,
  win: StarGrowthWindow | undefined,
  growth: StarGrowthResponse | null,
  error: boolean
): string {
  if (error && !growth) {
    return "Unable to load Star Growth right now";
  }
  if (!growth || !win || win.delta === null) {
    if (growth?.earliest_snapshot_at) {
      return `Needs ${requiredDuration} of snapshots (tracking since ${formatLocalDateTime(growth.earliest_snapshot_at)})`;
    }
    return "No Star Growth history available yet";
  }

  const deltaText = formatDeltaDisplay(win.delta).text;
  const pctText =
    win.percent !== null && win.percent !== undefined
      ? ` (${win.percent > 0 ? "+" : ""}${win.percent.toFixed(1)}%)`
      : "";

  if (growth.source === "local_snapshots") {
    const since = win.baseline_at ? formatLocalDateTime(win.baseline_at) : "baseline";
    return `${label}: ${deltaText}${pctText} · Since ${since} · Local snapshots`;
  }

  const sourceName = growth.source === "github_history_cached" ? "Cached GitHub history" : "GitHub history";
  if (label === "24h" && growth.as_of_date) {
    return `${label}: ${deltaText}${pctText} · Latest populated UTC day (${growth.as_of_date}) · ${sourceName}`;
  }
  if (growth.as_of_date) {
    return `${label}: ${deltaText}${pctText} · Through ${growth.as_of_date} UTC · ${sourceName}`;
  }
  return `${label}: ${deltaText}${pctText} · ${sourceName}`;
}

function Sparkline({ series }: { series: StarGrowthDay[] }) {
  if (series.length < 2) return null;

  const width = 240;
  const height = 40;
  const padX = 2;
  const padY = 4;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const values = series.map((d) => d.delta);
  const minVal = Math.min(0, ...values);
  const maxVal = Math.max(0, ...values);
  const span = maxVal - minVal;

  const toX = (idx: number) => padX + (idx / (series.length - 1)) * plotW;
  const toY = (v: number) => (span === 0 ? padY + plotH / 2 : padY + ((maxVal - v) / span) * plotH);

  const points = series.map((d, i) => `${toX(i).toFixed(1)},${toY(d.delta).toFixed(1)}`);
  const zeroY = toY(0);
  const areaPoints = [
    `${toX(0).toFixed(1)},${zeroY.toFixed(1)}`,
    ...points,
    `${toX(series.length - 1).toFixed(1)},${zeroY.toFixed(1)}`,
  ].join(" ");

  const netSum = values.reduce((acc, v) => acc + v, 0);
  const toneClass = netSum > 0 ? "text-up" : "text-muted";

  return (
    <div className="space-y-1">
      <svg
        data-testid="star-growth-sparkline"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="30-day daily Star Growth"
        className={`block h-10 w-full overflow-visible ${toneClass}`}
      >
        {minVal < 0 && (
          <line
            x1={padX}
            y1={zeroY}
            x2={width - padX}
            y2={zeroY}
            stroke="var(--color-line-strong)"
            strokeDasharray="2 2"
            strokeWidth={1}
          />
        )}
        <polygon points={areaPoints} fill="currentColor" fillOpacity={0.1} />
        <polyline
          points={points.join(" ")}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <div className="tnum flex items-center justify-between text-[10px] text-muted">
        <span>{series[0]?.date}</span>
        <span>{series[series.length - 1]?.date}</span>
      </div>
    </div>
  );
}

export function StarGrowthCard({ growth, loading, error, now }: StarGrowthCardProps) {
  const src = sourceDisplay(growth, loading, error, now);
  const tiles: Array<{ key: "d1" | "d7" | "d30"; label: string; required: string; testId: string }> = [
    { key: "d1", label: "24h", required: "24 hours", testId: "star-growth-24h" },
    { key: "d7", label: "7d", required: "7 days", testId: "star-growth-7d" },
    { key: "d30", label: "30d", required: "30 days", testId: "star-growth-30d" },
  ];

  return (
    <section
      data-testid="drawer-star-growth"
      aria-label="Star Growth"
      className="space-y-2.5 rounded-xl border border-line bg-page p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[12px] font-semibold text-ink">Star Growth</h3>
        <span
          data-testid="star-growth-source"
          title={src.title}
          className="tnum truncate text-[11px] text-muted"
        >
          {src.label}
        </span>
      </div>

      <div className="grid grid-cols-3 divide-x divide-line rounded-lg border border-line bg-card">
        {tiles.map((tile) => {
          const win = growth?.windows?.[tile.key];
          const delta = loading && !growth ? null : (win?.delta ?? null);
          const formatted = formatDeltaDisplay(delta);
          const tooltip = loading && !growth ? "Loading Star Growth" : windowTooltip(tile.label, tile.required, win, growth, error);
          return (
            <div
              key={tile.key}
              data-testid={tile.testId}
              title={tooltip}
              className="flex flex-col gap-0.5 px-2.5 py-2"
            >
              <span className="text-[11px] text-muted">{tile.label}</span>
              <span className={`tnum text-[14px] font-semibold ${formatted.toneClass}`}>
                {formatted.text}
              </span>
            </div>
          );
        })}
      </div>

      {growth && growth.daily_series.length >= 2 && <Sparkline series={growth.daily_series} />}
    </section>
  );
}
