import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart, HeatmapChart } from "echarts/charts";
import { GridComponent, TooltipComponent, VisualMapComponent, LegendComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";

echarts.use([BarChart, LineChart, HeatmapChart, GridComponent, TooltipComponent, VisualMapComponent, LegendComponent, CanvasRenderer]);

export type EOption = echarts.EChartsCoreOption;
export const BLUE = "#2563eb";
const AXIS = "#64748b";

export function Chart({ option, height = 280, ariaLabel }: { option: EOption; height?: number; ariaLabel: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const inst = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const c = echarts.init(ref.current, undefined, { renderer: "canvas" });
    inst.current = c;
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(ref.current);
    return () => { ro.disconnect(); c.dispose(); inst.current = null; };
  }, []);
  useEffect(() => { inst.current?.setOption(option, true); }, [option]);

  return <div ref={ref} role="img" aria-label={ariaLabel} style={{ height }} className="w-full" />;
}

/** Horizontal bar chart for category -> count (labels read better than vertical columns). */
export function hbarOption(rows: { label: string; value: number }[]): EOption {
  const data = [...rows].reverse(); // echarts draws the first category at the bottom
  return {
    animation: false,
    grid: { left: 8, right: 56, top: 4, bottom: 4, containLabel: true },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v: number) => v.toLocaleString() },
    xAxis: { type: "value", show: false },
    yAxis: { type: "category", data: data.map((d) => d.label), axisTick: { show: false }, axisLine: { lineStyle: { color: "#cbd5e1" } },
      axisLabel: { color: AXIS, width: 150, overflow: "truncate" } },
    series: [{ type: "bar", data: data.map((d) => d.value), itemStyle: { color: BLUE, borderRadius: [0, 3, 3, 0] }, barMaxWidth: 18,
      label: { show: true, position: "right", color: "#334155", formatter: (p: { value: number }) => p.value.toLocaleString() } }],
  };
}
