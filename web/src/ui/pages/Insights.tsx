import { INSIGHTS } from "../../application/queries";
import { Chart, BLUE, hbarOption, type EOption } from "../components/Chart";
import { QueryPanel } from "../components/QueryPanel";
import { RangeBars } from "../components/RangeBars";
import { DataTable } from "../components/DataTable";
import { PageHeader, fmt, label } from "../components/Bits";

const q = (id: string) => INSIGHTS.find((x) => x.id === id)!;

export default function Insights() {
  return (
    <>
      <PageHeader title="Insights" subtitle="Deeper analytics on the sample: trends, distributions, concentration and results reporting. Each panel is one DuckDB SQL query (open Show SQL to read it, or send it to the Playground to change it)." />
      <div className="space-y-4">
        <QueryPanel q={q("per-year")}>
          {(r) => {
            const option: EOption = {
              animation: false, grid: { left: 8, right: 8, top: 28, bottom: 4, containLabel: true },
              legend: { top: 0, right: 0, textStyle: { color: "#64748b" } },
              tooltip: { trigger: "axis" },
              xAxis: { type: "category", data: r.rows.map((x) => String(x.year)), axisLabel: { color: "#64748b" } },
              yAxis: [{ type: "value", name: "Started", axisLabel: { color: "#64748b" }, splitLine: { lineStyle: { color: "#eef2f7" } } },
                      { type: "value", name: "Running total", axisLabel: { color: "#64748b" }, splitLine: { show: false } }],
              series: [{ name: "Trials started", type: "bar", data: r.rows.map((x) => Number(x.trials)), itemStyle: { color: BLUE }, barMaxWidth: 16 },
                       { name: "Running total", type: "line", yAxisIndex: 1, data: r.rows.map((x) => Number(x.running_total)), itemStyle: { color: "#0f172a" }, symbol: "none", lineStyle: { width: 2 } }],
            };
            return <Chart option={option} ariaLabel="Trials started per year with running total" height={300} />;
          }}
        </QueryPanel>

        <div className="grid gap-4 lg:grid-cols-2">
          <QueryPanel q={q("duration")}>
            {(r) => <RangeBars unit="months" rows={r.rows.map((x) => ({ label: String(x.phase), trials: Number(x.trials), p10: Number(x.p10), median: Number(x.median), p90: Number(x.p90) }))} />}
          </QueryPanel>
          <QueryPanel q={q("enrollment")}>
            {(r) => <RangeBars unit="participants" rows={r.rows.map((x) => ({ label: String(x.phase), trials: Number(x.trials), p10: Number(x.p10), median: Number(x.median), p90: Number(x.p90) }))} />}
          </QueryPanel>
        </div>
        <p className="-mt-2 text-xs text-slate-500">Range bars: bar = 10th to 90th percentile, dark marker = median, numbers read 10th · median · 90th. Scales differ between the two panels.</p>

        <div className="grid gap-4 lg:grid-cols-2">
          <QueryPanel q={q("sponsor-concentration")}>
            {(r) => <Chart ariaLabel="Sponsor concentration" height={r.rows.length * 24 + 16} option={hbarOption(r.rows.map((x) => ({ label: `${String(x.lead_sponsor)} (${fmt(x.cumulative_pct)}% cum.)`, value: Number(x.trials) })))} />}
          </QueryPanel>
          <QueryPanel q={q("results-by-class")}>
            {(r) => <Chart ariaLabel="Results posted by sponsor class" height={Math.max(160, r.rows.length * 28 + 16)} option={hbarOption(r.rows.map((x) => ({ label: `${String(x.label)} (n=${fmt(x.completed)})`, value: Number(x.pct_with_results) })))} />}
          </QueryPanel>
        </div>

        <QueryPanel q={q("status-phase")}>
          {(r) => {
            const statuses = [...new Set(r.rows.map((x) => String(x.status)))];
            const phases = [...new Set(r.rows.map((x) => String(x.phase)))];
            const max = Math.max(...r.rows.map((x) => Number(x.trials)));
            const option: EOption = {
              animation: false, grid: { left: 8, right: 8, top: 8, bottom: 48, containLabel: true },
              tooltip: { formatter: (p: { value: [number, number, number] }) => `${label(statuses[p.value[1]])} / ${phases[p.value[0]]}: ${p.value[2].toLocaleString()}` },
              xAxis: { type: "category", data: phases, axisLabel: { color: "#64748b", interval: 0, rotate: 30 }, splitArea: { show: false } },
              yAxis: { type: "category", data: statuses.map(label), axisLabel: { color: "#64748b" } },
              visualMap: { min: 0, max, calculable: false, orient: "horizontal", left: "center", bottom: 0, inRange: { color: ["#eff6ff", "#2563eb"] }, textStyle: { color: "#64748b" } },
              series: [{ type: "heatmap", data: r.rows.map((x) => [phases.indexOf(String(x.phase)), statuses.indexOf(String(x.status)), Number(x.trials)]), label: { show: true, color: "#0f172a", formatter: (p: { value: number[] }) => (p.value[2] ?? 0) > 0 ? String(p.value[2]) : "" }, itemStyle: { borderColor: "#fff", borderWidth: 1 } }],
            };
            return <Chart option={option} ariaLabel="Heatmap of trials by status and phase" height={Math.max(300, statuses.length * 30 + 100)} />;
          }}
        </QueryPanel>

        <QueryPanel q={q("sites")}>
          {(r) => <DataTable rows={r.rows} cols={[{ key: "phase", header: "Phase" }, { key: "trials", header: "Trials", className: "text-right tabular" }, { key: "median_sites", header: "Median sites", className: "text-right tabular" }, { key: "max_sites", header: "Max sites", className: "text-right tabular" }]} />}
        </QueryPanel>
      </div>
    </>
  );
}
