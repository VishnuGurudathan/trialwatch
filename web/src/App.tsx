import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { Layout } from "./ui/components/Layout";
import { Spinner } from "./ui/components/Bits";
import Overview from "./ui/pages/Overview";

// Heavier pages load on demand (the SQL editor pulls in CodeMirror, charts pull in ECharts).
const TrialExplorer = lazy(() => import("./ui/pages/TrialExplorer"));
const Insights = lazy(() => import("./ui/pages/Insights"));
const DataQuality = lazy(() => import("./ui/pages/DataQuality"));
const SQLPlayground = lazy(() => import("./ui/pages/SQLPlayground"));
const DataPage = lazy(() => import("./ui/pages/DataPage"));

export default function App() {
  return (
    <Suspense fallback={<div className="p-8"><Spinner text="Loading page" /></div>}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Overview />} />
          <Route path="explorer" element={<TrialExplorer />} />
          <Route path="insights" element={<Insights />} />
          <Route path="quality" element={<DataQuality />} />
          <Route path="sql" element={<SQLPlayground />} />
          <Route path="data" element={<DataPage />} />
          <Route path="*" element={<p className="p-8 text-slate-600">Page not found.</p>} />
        </Route>
      </Routes>
    </Suspense>
  );
}
