"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { toast } from "sonner";
// No static `import * as XLSX` here on purpose. SheetJS is ~430 KB and every
// one of the fourteen report routes carried it in the chunk the browser has to
// download and parse before the report can paint — for a library used only when
// someone clicks Export → Excel. `handleExport` imports it at that click.
import { type ReportDefinition, type ReportConfig, type TabConfig } from "@/lib/reports/types";
import { executeReport, openReport } from "@/app/actions/reports";
import { resolveSavedView, querySignature } from "@/lib/reports/open-view";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { 
  Loader2, Download, Save, Table as TableIcon, BarChart3, PieChart, 
  Columns, Printer, CalendarDays, Filter, X
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ReportTable } from "./report-table";
import { ReportBarChart } from "./report-bar-chart";
import { ReportDonutChart } from "./report-donut-chart";
import { ReportFilterDrawer, PERIOD_PRESETS, getDatesForPeriod, toReportDate } from "./report-filter-drawer";
import { ReportKpiCards } from "./report-kpi-cards";
import { ReportDefaultViewDialog } from "./report-default-view-dialog";
import { ActiveFilterSummary } from "./ActiveFilterSummary";
import { useAuth } from "@/hooks/use-auth";
import { gatePasses, type GateContext } from "@/lib/plans/surface-gates";
import { allowedMeasureKeys, allowedMeasures, narrowSelection } from "@/lib/reports/measure-gates";
import { createClient } from "@/lib/supabase/client";
import { isBuyingStatusEnabled } from "@/lib/customers/buying-status";

interface ReportViewerProps {
  config: ReportDefinition;
}

/** Product-hierarchy dimensions and the `levels_count` they require, mirroring
 *  TabConfig.requiresProductSettings for extra columns rather than whole tabs. */
const PRODUCT_LEVEL_DIMENSIONS: Record<string, number> = {
  product_category: 1,
  product_subcategory: 2,
};

export function ReportViewer({ config }: ReportViewerProps) {
  const {
    defaultCurrency,
    accountId,
    hasCRM,
    hasWFA,
    hasSFA,
    hasFSM,
    hasDMS,
    isModuleEnabled,
    moduleSettingsLoaded,
  } = useAuth();

  /** What the account's plan allows, in the one vocabulary every other gated
   *  surface uses. Until module settings have loaded, `owns` is all-false, so
   *  this is held back rather than briefly hiding every column: see
   *  `planAllowedMeasures` below. */
  const gateCtx: GateContext = useMemo(
    () => ({
      owns: { crm: hasCRM, wfa: hasWFA, sfa: hasSFA, fsm: hasFSM, dms: hasDMS },
      isModuleEnabled,
    }),
    [hasCRM, hasWFA, hasSFA, hasFSM, hasDMS, isModuleEnabled],
  );

  /** The report's columns minus the ones this plan cannot produce. A measure is
   *  a subquery over one module's table, so an SFA-only account has no `leads`
   *  to count and must not be offered "New Leads". While the plan is still
   *  loading every measure is kept — hiding them and putting them back makes the
   *  column list flicker on every report open. */
  const planAllowedMeasures = useMemo(
    () => (moduleSettingsLoaded ? allowedMeasures(config.measures, gateCtx) : config.measures),
    [config.measures, gateCtx, moduleSettingsLoaded],
  );
  const supabase = createClient();
  
  // Product settings state (to control category/subcategory tab visibility)
  const [productLevelsCount, setProductLevelsCount] = useState<number>(0);
  // Buying Status is opt-in. Its dimension and measure are registered in the
  // database for every tenant, so the gate has to be here or a tenant that has
  // never switched the module on would be offered both.
  const [buyingStatusOn, setBuyingStatusOn] = useState(false);

  // Fetch product settings on mount
  useEffect(() => {
    async function fetchProductSettings() {
      if (!accountId) return;
      const { data } = await supabase
        .from('accounts')
        .select('settings')
        .eq('id', accountId)
        .single();
      
      if (data?.settings?.product_settings) {
        setProductLevelsCount(data.settings.product_settings.levels_count || 0);
      }
      setBuyingStatusOn(isBuyingStatusEnabled(data?.settings));
    }
    fetchProductSettings();
  }, [accountId]);

  // Compute visible tabs based on product settings and the account's plan.
  //
  // `tab.gate` is the plan entitlement, read with the same gatePasses as the
  // columns below. A tab that GROUPS BY another line's records can only ever be
  // empty without that line — the Visit report's Lead tab reads `leads`, so a
  // WFA-only account was given a Lead tab that no query could ever fill. Tabs
  // are left alone until the plan has loaded, so none flickers away.
  const visibleTabs = useMemo(() => {
    if (!config.tabConfigs) return [];
    return config.tabConfigs.filter(tab => {
      if (tab.requiresProductSettings === 'category') {
        return productLevelsCount >= 1;
      }
      if (tab.requiresProductSettings === 'subcategory') {
        return productLevelsCount >= 2;
      }
      if (tab.requiresFeature === 'buying_status') {
        return buyingStatusOn;
      }
      if (tab.gate && moduleSettingsLoaded && !gatePasses(tab.gate, gateCtx)) {
        return false;
      }
      return true;
    });
  }, [config.tabConfigs, productLevelsCount, buyingStatusOn, gateCtx, moduleSettingsLoaded]);

  // Active tab key
  // The report's own first tab, not a hardcoded 'customer' — the Lead report has
  // no customer tab at all, and defaulting to a tab a module doesn't define left
  // the viewer asking the engine for a dimension that doesn't exist.
  const initialTabKey =
    config.tabConfigs?.find((t) => t.key === config.defaultTab)?.key
    ?? config.tabConfigs?.[0]?.key
    ?? 'customer';
  const [activeTab, setActiveTab] = useState<string>(initialTabKey);

  // The period the report opens on. 'this_month' suits every cumulative report;
  // the DSR overrides it to 'today', because a *daily* report opening on a month
  // answers a different question than its name.
  const initialPeriod = config.defaultPeriod ?? 'this_month';

  // Compute initial date range for the report's opening period
  const computeInitialDateFilter = useCallback(() => {
    const range = getDatesForPeriod(initialPeriod);
    if (range?.from && range?.to) {
      return {
        start_date: toReportDate(range.from),
        end_date: toReportDate(range.to),
      };
    }
    return undefined;
  }, [initialPeriod]);

  const initialDateRange = useMemo(() => computeInitialDateFilter(), [computeInitialDateFilter]);

  // Get default measures for the active tab
  const getDefaultMeasures = (tabKey: string) => {
    const tab = config.tabConfigs?.find(t => t.key === tabKey);
    const defaults =
      tab?.defaultMeasures || ['gross_amount', 'net_amount', 'order_count', 'product_quantity'];
    // A tab's defaultMeasures lists every column the report has — the DSR's
    // lists all eighteen — so the plan filter has to run here too, or an
    // SFA-only account opens the DSR with the Lead and Quotation columns
    // already selected and only Manage Column hiding them.
    return moduleSettingsLoaded ? narrowSelection(defaults, config.measures, gateCtx) : defaults;
  };

  /** Every dimension column a tab shows: its primary one, then any extras
   *  (e.g. Product also showing Product Category).
   *
   *  Extra product-hierarchy columns respect the account's configured depth, the
   *  same rule that shows or hides the Category / Sub-Category tabs — so a Product
   *  tab does not sprout a Sub-Category column on an account that has no
   *  sub-categories. */
  const getTabDimensions = useCallback((tabKey: string) => {
    const tab = config.tabConfigs?.find(t => t.key === tabKey);
    if (!tab) return [tabKey];
    const extras = (tab.extraDimensions ?? []).filter(dim => {
      const requiredLevel = PRODUCT_LEVEL_DIMENSIONS[dim];
      return requiredLevel === undefined || productLevelsCount >= requiredLevel;
    });
    return [tab.dimension, ...extras];
  }, [config.tabConfigs, productLevelsCount]);

  const [reportState, setReportState] = useState<ReportConfig>({
    dimensions: getTabDimensions(initialTabKey),
    measures: getDefaultMeasures(initialTabKey),
    filters: initialDateRange ? { date_range: initialDateRange } : {},
    view: 'table',
    period: initialPeriod,
    sortColumn: undefined,
    sortDirection: 'asc',
    topN: 10
  });

  /**
   * Drop any selected column the plan does not allow, once the plan is known.
   *
   * Three things can put a forbidden column into the selection: the initial
   * state above is built before `moduleSettingsLoaded` turns true, a saved view
   * can carry a column chosen before a line was removed from the account, and a
   * shared URL can name one. Filtering only the Manage Column list would leave
   * all three rendering a column whose module the account no longer has.
   */
  useEffect(() => {
    if (!moduleSettingsLoaded) return;
    setReportState((s) => {
      const kept = narrowSelection(s.measures, config.measures, gateCtx);
      if (kept.length === s.measures.length) return s;
      const chartStillShown = s.chartMeasure && kept.includes(s.chartMeasure);
      return { ...s, measures: kept, chartMeasure: chartStillShown ? s.chartMeasure : undefined };
    });
  }, [moduleSettingsLoaded, config.measures, gateCtx]);


  /** The registry module the ACTIVE TAB queries. Almost always the report's own,
   *  but Ageing's product tabs read a different base table (see
   *  TabConfig.moduleOverride), so the engine has to be told which. The saved
   *  default view deliberately keeps using config.moduleName — there is one saved
   *  view per report, not one per tab. */
  const activeModule = useMemo(() => {
    const tab = config.tabConfigs?.find((t) => t.key === activeTab);
    return tab?.moduleOverride ?? config.moduleName;
  }, [config.tabConfigs, config.moduleName, activeTab]);

  /** KPI cards follow the active tab's module, since a tab on another base table
   *  measures different things (# customer vs # product). */
  const activeKpis = useMemo(() => {
    const tab = config.tabConfigs?.find((t) => t.key === activeTab);
    const picked = tab?.kpis ?? config.kpis;
    if (!picked || !moduleSettingsLoaded) return picked;
    // The same plan filter as the columns. The DSR's KPI row is Total Visits,
    // Productive Visits, Order Amount and Payment Collected — not one of which
    // a CRM-only account can produce, and asking for them returns a row of
    // zeros that reads as "you sold nothing" rather than "you did not buy this".
    // An empty list is fine: ReportKpiCards renders nothing.
    const allowed = allowedMeasureKeys(config.measures, gateCtx);
    return picked.filter((key) => allowed.has(key));
  }, [config.tabConfigs, config.kpis, config.measures, activeTab, gateCtx, moduleSettingsLoaded]);

  const [data, setData] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const LIMIT = 50;

  // The user's saved default view. `hydrated` gates the first data fetch so we
  // don't query with the built-in layout and then immediately re-query with the
  // saved one.
  const [hydrated, setHydrated] = useState(false);
  const [defaultViewName, setDefaultViewName] = useState<string | null>(null);

  /**
   * The first page of rows, volunteered by `openReport` along with the saved
   * view, keyed by the exact query that produced them.
   *
   * `fetchReport` consumes this instead of making its own request when the
   * query it is about to run matches — which is the normal case, and removes a
   * whole server round trip from opening a report. It is consumed once and
   * never refilled: every later query goes over the wire as before.
   */
  const preloaded = useRef<{ signature: string; rows: Record<string, unknown>[] } | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadDefaultView() {
      try {
        // The viewer's own opening layout, which the server needs in order to
        // answer for a user who has saved no view. `reportState` still holds it
        // here: nothing has changed it yet on this first pass.
        const opened = await openReport(config.moduleName, {
          dimensions: reportState.dimensions,
          measures: reportState.measures,
          filters: reportState.filters ?? {},
          sortColumn: reportState.sortColumn ?? null,
          sortDirection: reportState.sortDirection ?? "asc",
          limit: LIMIT + 1,
        });
        if (cancelled) return;

        if (opened.ran && opened.rows) {
          preloaded.current = {
            signature: querySignature(opened.ran),
            rows: opened.rows as Record<string, unknown>[],
          };
        }

        const saved = opened.view;
        if (saved?.config) {
          const cfg = saved.config as Partial<ReportConfig>;
          setDefaultViewName(saved.name);
          setReportState((s) => {
            // Same two guards as ever, now in one place so the server resolves a
            // saved view exactly as this does — see lib/reports/open-view.ts for
            // why each exists.
            const resolved = resolveSavedView(config, cfg, {
              dimensions: s.dimensions,
              measures: s.measures,
            });
            return {
              ...s,
              ...cfg,
              dimensions: resolved.dimensions,
              measures: resolved.measures,
            };
          });

          // Keep the tab highlight in step with the restored dimension.
          const restoredDimension = cfg.dimensions?.[0];
          const matchingTab = config.tabConfigs?.find((t) => t.dimension === restoredDimension);
          if (matchingTab) setActiveTab(matchingTab.key);
        }
      } catch (e) {
        // A broken saved view must never block the report — fall back to the
        // built-in layout.
        console.error("Failed to load default report view", e);
      } finally {
        if (!cancelled) setHydrated(true);
      }
    }

    loadDefaultView();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.moduleName]);

  // Handle tab change
  const handleTabChange = (tabKey: string) => {
    setActiveTab(tabKey);
    const dimensions = getTabDimensions(tabKey);
    const measures = getDefaultMeasures(tabKey);

    setReportState(s => {
      let newPeriod = s.period;
      let newFilters = { ...s.filters };

      // If switching to time (month-on-month) tab and period is single-month 'this_month', expand to last_180_days
      if (tabKey === 'time' && s.period === initialPeriod) {
        newPeriod = 'last_180_days';
        const range = getDatesForPeriod('last_180_days');
        if (range?.from && range?.to) {
          newFilters.date_range = {
            start_date: toReportDate(range.from),
            end_date: toReportDate(range.to),
          };
        }
      }

      return {
        ...s,
        dimensions,
        measures,
        period: newPeriod,
        filters: newFilters,
        sortColumn: undefined,
        sortDirection: 'asc',
      };
    });
    setPage(1);
  };

  /**
   * Move off a tab the plan has since hidden — the same three reasons as the
   * columns above: the opening tab is chosen before the plan is known, and a
   * saved view or a shared URL can name one. Goes through handleTabChange so
   * the dimensions and default columns move with it; setting the key alone
   * would leave the table grouping by a dimension the account cannot query.
   */
  useEffect(() => {
    if (!moduleSettingsLoaded || visibleTabs.length === 0) return;
    if (visibleTabs.some((t) => t.key === activeTab)) return;
    handleTabChange(visibleTabs[0].key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleSettingsLoaded, visibleTabs, activeTab]);

  const fetchReport = useCallback(async () => {
    // Wait for the saved default view so the first query uses the right layout.
    if (!hydrated) return;
    try {
      setLoading(true);
      const offset = (page - 1) * LIMIT;

      // Did `openReport` already answer this exact query? Only ever true for
      // the first query after opening, and only when the layout it resolved
      // server-side is the one this component settled on — which is why the
      // rows are keyed by signature rather than simply taken on trust.
      const wanted = querySignature({
        module: activeModule,
        dimensions: reportState.dimensions,
        measures: reportState.measures,
        filters: (reportState.filters ?? {}) as Record<string, unknown>,
        sortColumn: reportState.sortColumn ?? null,
        sortDirection: reportState.sortDirection ?? "asc",
        limit: LIMIT + 1,
        offset,
      });
      const ready = preloaded.current;
      // Consumed either way: a miss means the layout moved, so those rows are
      // for a query nobody is going to ask for again.
      preloaded.current = null;

      const result =
        ready && ready.signature === wanted
          ? ready.rows
          : await executeReport(
              activeModule,
              reportState.dimensions,
              reportState.measures,
              reportState.filters,
              reportState.sortColumn,
              reportState.sortDirection,
              LIMIT + 1,
              offset
            );

      if (result && result.length > LIMIT) {
        setHasMore(true);
        setData(result.slice(0, LIMIT));
      } else {
        setHasMore(false);
        setData(result || []);
      }
    } catch (e) {
      console.error(e);
      setData([]);
    } finally {
      setLoading(false);
    }
  }, [
    activeModule,
    reportState.dimensions,
    reportState.measures, 
    reportState.filters, 
    reportState.sortColumn, 
    reportState.sortDirection,
    page,
    hydrated
  ]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const handleExport = async (format: 'csv' | 'xlsx') => {
    try {
      const exportData = await executeReport(
        activeModule,
        reportState.dimensions,
        reportState.measures,
        reportState.filters,
        reportState.sortColumn,
        reportState.sortDirection,
        50000,
        0
      );

      if (!exportData || exportData.length === 0) {
        toast.error("No data available to export.");
        return;
      }

      if (exportData.length >= 50000) {
        toast.error("Dataset too large. Apply more filters before exporting.");
        return;
      }

      const formattedExportData = exportData.map((row: any) => {
        const newRow: any = { ...row };
        Object.keys(newRow).forEach(k => {
          const measureDef = config.measures.find(m => m.key === k || m.label === k);
          if (measureDef) {
            const val = Number(newRow[k]) || 0;
            if (measureDef.type === 'currency') {
              // format currency for export
              newRow[k] = new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency: defaultCurrency || 'INR',
                currencyDisplay: 'symbol',
              }).format(val);
            } else if (measureDef.type === 'percent') {
              newRow[k] = `${val.toFixed(2)}%`;
            }
          }
        });
        return newRow;
      });

      // Calculate and append Totals row
      const totalsRow: any = {};
      const keys = Object.keys(formattedExportData[0] || {});
      keys.forEach((k, index) => {
        if (index === 0) {
          totalsRow[k] = "Total";
        } else {
          const measureDef = config.measures.find(m => m.key === k || m.label === k);
          if (measureDef) {
            const sum = exportData.reduce((acc: number, row: any) => acc + (Number(row[k]) || 0), 0);
            if (measureDef.type === 'currency') {
              totalsRow[k] = new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency: defaultCurrency || 'INR',
                currencyDisplay: 'symbol',
              }).format(sum);
            } else if (measureDef.type === 'percent') {
              totalsRow[k] = `${sum.toFixed(2)}%`; // naive sum of percents
            } else {
              totalsRow[k] = sum.toString();
            }
          } else {
            totalsRow[k] = "";
          }
        }
      });
      formattedExportData.push(totalsRow);

      if (format === 'csv') {
        const keys = Object.keys(formattedExportData[0]);
        const csvContent = [
          keys.join(","),
          ...formattedExportData.map((row: any) => keys.map(k => {
            let val = row[k] === null || row[k] === undefined ? "" : String(row[k]);
            if (val.includes(",") || val.includes('"')) {
              val = `"${val.replace(/"/g, '""')}"`;
            }
            return val;
          }).join(","))
        ].join("\n");

        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.setAttribute("href", url);
        link.setAttribute("download", `${config.label}_export.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } else if (format === 'xlsx') {
        // Loaded on the click, not with the page — see the note at the imports.
        const XLSX = await import("xlsx");
        const worksheet = XLSX.utils.json_to_sheet(formattedExportData);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Report Data");
        XLSX.writeFile(workbook, `${config.label}_export.xlsx`);
      }
    } catch (e) {
      console.error(e);
      toast.error("Could not generate the export.");
    }
  };

  /**
   * Print through /print/report rather than window.print().
   *
   * window.print() printed the screen — toolbar, scrollbars, whatever happened
   * to be scrolled into view, and only the rows the current page had loaded.
   * The print route re-runs the same report through the same RPC (so it is
   * scoped to the signed-in user identically) and lays it out as a document:
   * account name, report and tab, the period, which filters were applied, and
   * the KPI figures.
   *
   * `module` is the report's own name because that is what the registry resolves
   * for labels; `exec` carries the tab's moduleOverride when it has one, since
   * Ageing's product tabs query a different base table and `ageing_product` has
   * no ReportDefinition of its own to look up.
   */
  const openPrintView = (size: 'a4' | 'a5') => {
    const tab = config.tabConfigs?.find(t => t.key === activeTab);
    const params = new URLSearchParams({
      module: config.moduleName,
      dims: reportState.dimensions.join(','),
      measures: reportState.measures.join(','),
      period: periodLabel,
      size,
    });
    if (tab?.label) params.set('tab', tab.label);
    if (activeModule !== config.moduleName) params.set('exec', activeModule);
    if (tab?.showSubtotals) params.set('subtotals', '1');
    if (reportState.sortColumn) {
      params.set('sort', reportState.sortColumn);
      params.set('dir', reportState.sortDirection ?? 'asc');
    }
    if (Object.keys(reportState.filters ?? {}).length > 0) {
      // Plain JSON, URL-encoded by URLSearchParams. The route still accepts the
      // base64 form its doc comment describes, but base64 via btoa throws on any
      // non-Latin1 character — and customer and product names here are routinely
      // not Latin1.
      params.set('filters', JSON.stringify(reportState.filters));
    }
    window.open(`/print/report?${params.toString()}`, '_blank', 'noopener');
  };

  const toggleMeasure = (mKey: string) => {
    setReportState(s => {
      const isSelected = s.measures.includes(mKey);
      if (isSelected && s.measures.length === 1) return s;
      
      const newMeasures = isSelected 
        ? s.measures.filter(k => k !== mKey)
        : [...s.measures, mKey];
        
      return { ...s, measures: newMeasures };
    });
  };

  // Manage Column offers every measure unless the active tab narrows the list.
  // Quotations register record-level and item-level measures under the same label
  // (e.g. two "Quantity" columns computed differently); only one is valid per tab.
  const manageableMeasures = useMemo(() => {
    const allowed = config.tabConfigs?.find(t => t.key === activeTab)?.availableMeasures;
    // A measure behind an opt-in module is hidden until that module is on,
    // whatever the tab allows.
    const gated = planAllowedMeasures.filter(
      (m) => m.requiresFeature !== 'buying_status' || buyingStatusOn,
    );
    if (!allowed) return gated;
    return gated.filter(m => allowed.includes(m.key));
  }, [planAllowedMeasures, config.tabConfigs, activeTab, buyingStatusOn]);

  // Get the period label for display
  const periodLabel = PERIOD_PRESETS.find(p => p.value === reportState.period)?.label ?? 'This Month';

  /** Measure the charts plot. Falls back to the first selected column, and again
   *  whenever a stored pick is no longer on screen — switching tabs replaces the
   *  measure list, so a pick made on one tab is often meaningless on the next. */
  const chartMeasureKey = (() => {
    const picked = reportState.chartMeasure;
    if (picked && reportState.measures.includes(picked)) return picked;
    const preferred = config.defaultChartMeasure;
    if (preferred && reportState.measures.includes(preferred)) return preferred;
    return reportState.measures[0];
  })();

  // Count active non-date filters
  const activeFilterCount = Object.keys(reportState.filters).filter(k => k !== 'date_range').length;

  return (
    <div className="flex flex-col h-full space-y-4 pb-8 print:space-y-0 print:block">
      {/* Print Header */}
      <div className="hidden print:block mb-8">
        <h1 className="text-3xl font-bold">{config.label}</h1>
        <p className="text-sm text-gray-500 mt-2">Generated On: {new Date().toLocaleString()}</p>
        <p className="text-sm text-gray-500">Period: {periodLabel}</p>
        <hr className="my-4" />
      </div>

      {/* Top Header */}
      <div className="flex items-center justify-between print:hidden">
        <div className="flex items-center space-x-2">
          {config.icon && <config.icon className="h-6 w-6 text-muted-foreground" />}
          <h1 className="text-2xl font-semibold tracking-tight">{config.label}</h1>
        </div>
        
        <div className="flex items-center space-x-2">
          <ReportFilterDrawer 
            config={config}
            filters={reportState.filters}
            period={reportState.period}
            onApplyFilters={(filters, period) => {
              setReportState(s => ({ ...s, filters, period }));
              setPage(1);
            }}
          />
          
          <ReportDefaultViewDialog
            moduleName={config.moduleName}
            reportState={reportState}
            savedName={defaultViewName}
            onChanged={setDefaultViewName}
          />

          <DropdownMenu>
            <DropdownMenuTrigger 
              render={
                <Button variant="outline" size="sm">
                  <Download className="mr-2 h-4 w-4" />
                  Export
                </Button>
              }
            />
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => handleExport('csv')}>
                Download as CSV
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExport('xlsx')}>
                Download as Excel
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Print is its own button. It used to be the third item inside the
              Export menu, behind a Download icon, which is a reasonable place
              for nobody to find it. */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="outline" size="sm">
                  <Printer className="mr-2 h-4 w-4" />
                  Print
                </Button>
              }
            />
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => openPrintView('a4')}>
                Print on A4
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openPrintView('a5')}>
                Print on A5
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <ActiveFilterSummary 
        config={config} 
        filters={reportState.filters} 
        period={reportState.period} 
        onRemoveFilter={(key) => {
          if (key === 'period') {
            const range = getDatesForPeriod('this_month');
            setReportState(s => {
              const nextFilters = { ...s.filters };
              if (range?.from && range?.to) {
                nextFilters.date_range = {
                  start_date: toReportDate(range.from),
                  end_date: toReportDate(range.to),
                };
              } else {
                delete nextFilters.date_range;
              }
              return { ...s, period: 'this_month', filters: nextFilters };
            });
          } else {
            setReportState(s => {
              const nextFilters = { ...s.filters };
              delete nextFilters[key];
              return { ...s, filters: nextFilters };
            });
          }
          setPage(1);
        }}
        onClearAll={() => {
          const range = getDatesForPeriod("this_month");
          const resetFilters: Record<string, any> = {};
          if (range?.from && range?.to) {
            resetFilters.date_range = {
              start_date: toReportDate(range.from),
              end_date: toReportDate(range.to),
            };
          }
          setReportState(s => ({
            ...s,
            period: 'this_month',
            filters: resetFilters
          }));
          setPage(1);
        }}
      />

      {hydrated && (
        <ReportKpiCards
          config={config}
          moduleName={activeModule}
          kpis={activeKpis}
          filters={reportState.filters}
          defaultCurrency={defaultCurrency}
        />
      )}

      {/* Tab Navigation + View Toggles */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/40 p-3 print:hidden">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          {/* Left: Period badge + Horizontal Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Period Select Dropdown */}
            <Select 
              value={reportState.period} 
              onValueChange={(val) => {
                if (!val) return;
                const newPeriod = val;
                const range = getDatesForPeriod(newPeriod);
                setReportState(s => {
                  const nextFilters = { ...s.filters };
                  if (range?.from && range?.to) {
                    nextFilters.date_range = {
                      start_date: toReportDate(range.from),
                      end_date: toReportDate(range.to),
                    };
                  } else {
                    delete nextFilters.date_range;
                  }
                  return {
                    ...s,
                    period: newPeriod,
                    filters: nextFilters
                  };
                });
                setPage(1);
              }}
            >
              <SelectTrigger className="h-8 min-w-[135px] text-xs bg-background gap-1.5 font-semibold">
                <CalendarDays className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                {/* base-ui's Select.Value renders the raw VALUE unless given
                    children, so this trigger read "this_month" rather than
                    "This Month" on every report. */}
                <SelectValue placeholder="Select Period">{periodLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent align="start" className="w-48">
                {PERIOD_PRESETS.map((preset) => (
                  <SelectItem key={preset.value} value={preset.value} className="text-xs">
                    {preset.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* A donut plots exactly ONE measure, and that used to be whichever
                column happened to be first — "Assigned Customers" on the DSR.
                Let the user say which. */}
            {reportState.view === 'donut' && (
              <>
                <div className="h-4 w-px bg-border hidden sm:block mx-1" />
                <Select
                  value={chartMeasureKey}
                  onValueChange={(val) => {
                    if (!val) return;
                    setReportState(s => ({ ...s, chartMeasure: val }));
                  }}
                >
                  <SelectTrigger className="h-8 min-w-[150px] text-xs bg-background gap-1.5 font-semibold">
                    <PieChart className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <SelectValue placeholder="Chart measure">
                      {config.measures.find(m => m.key === chartMeasureKey)?.label ?? 'Chart measure'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent align="start" className="w-56">
                    {reportState.measures.map((mKey) => {
                      const def = config.measures.find(m => m.key === mKey);
                      return (
                        <SelectItem key={mKey} value={mKey} className="text-xs">
                          {def?.label ?? mKey}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </>
            )}

            <div className="h-4 w-px bg-border hidden sm:block mx-1" />

            {/* Horizontal Tab Bar */}
            <div className="flex flex-wrap items-center gap-1">
              {visibleTabs.map(tab => {
                const isActive = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    onClick={() => handleTabChange(tab.key)}
                    className={`
                      px-3 py-1.5 text-xs font-medium rounded-md transition-all duration-150
                      ${isActive 
                        ? 'bg-primary text-primary-foreground shadow-sm' 
                        : 'text-muted-foreground hover:bg-background hover:text-foreground border border-transparent hover:border-border'
                      }
                    `}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: TopN (charts only) + View toggles */}
          <div className="flex items-center gap-1.5">
            {reportState.view !== 'table' && (
              <Select 
                value={reportState.topN?.toString()} 
                onValueChange={(val) => setReportState(s => ({...s, topN: val === 'all' ? 'all' : parseInt(val || '10')}))}
              >
                <SelectTrigger className="h-8 w-[90px] text-sm bg-background mr-1">
                  <SelectValue placeholder="Top N" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="10">Top 10</SelectItem>
                  <SelectItem value="20">Top 20</SelectItem>
                  <SelectItem value="50">Top 50</SelectItem>
                  <SelectItem value="all">All</SelectItem>
                </SelectContent>
              </Select>
            )}

            <div className="flex items-center rounded-lg border border-border bg-background p-0.5 gap-0.5">
              <Button 
                variant={reportState.view === 'table' ? 'default' : 'ghost'} 
                size="sm"
                className="h-7 w-7 p-0"
                onClick={() => setReportState(s => ({...s, view: 'table'}))}
              >
                <TableIcon className="h-3.5 w-3.5" />
              </Button>
              <Button 
                variant={reportState.view === 'bar' ? 'default' : 'ghost'} 
                size="sm"
                className="h-7 w-7 p-0"
                onClick={() => setReportState(s => ({...s, view: 'bar'}))}
              >
                <BarChart3 className="h-3.5 w-3.5" />
              </Button>
              <Button 
                variant={reportState.view === 'donut' ? 'default' : 'ghost'} 
                size="sm"
                className="h-7 w-7 p-0"
                onClick={() => setReportState(s => ({...s, view: 'donut'}))}
              >
                <PieChart className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Content Area */}
      <Card className="flex-1 min-h-[450px] max-h-[680px] p-4 pb-6 flex flex-col relative print:border-none print:shadow-none print:p-0">
        {loading && (
          <div className="absolute inset-0 bg-background/50 flex items-center justify-center z-20 print:hidden">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        )}
        
        <div className="flex-1 flex flex-col overflow-hidden">
          {reportState.view === 'table' && (
            <>
              <div className="flex-1 overflow-auto min-h-0">
                <ReportTable 
                  data={data} 
                  config={config} 
                  reportState={reportState} 
                  defaultCurrency={defaultCurrency}
                  showSubtotals={config.tabConfigs?.find(t => t.key === activeTab)?.showSubtotals}
                  onSort={(column, direction) => {
                    setReportState(s => ({ ...s, sortColumn: column, sortDirection: direction }));
                    setPage(1);
                  }}
                />
              </div>
              {data.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between pt-3 pb-1 border-t mt-2 print:hidden bg-background gap-3">
                  {/* Left: Show X Rows per page | Manage Columns */}
                  <div className="flex items-center space-x-3 text-xs text-muted-foreground">
                    <div className="flex items-center space-x-1.5">
                      <span>Show</span>
                      <Select 
                        value={LIMIT.toString()} 
                        onValueChange={(val) => {
                          setPage(1);
                        }}
                      >
                        <SelectTrigger className="h-7 w-[60px] text-xs bg-background">
                          <SelectValue placeholder="20" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="20">20</SelectItem>
                          <SelectItem value="50">50</SelectItem>
                          <SelectItem value="100">100</SelectItem>
                        </SelectContent>
                      </Select>
                      <span>Rows per page</span>
                    </div>

                    <div className="h-4 w-px bg-border" />

                    <DropdownMenu>
                      <DropdownMenuTrigger 
                        render={
                          <Button variant="outline" size="sm" className="h-7 text-xs uppercase font-semibold tracking-wider">
                            Manage Column
                          </Button>
                        } 
                      />
                      <DropdownMenuContent align="start" className="w-56">
                        {manageableMeasures.map(m => (
                          <DropdownMenuCheckboxItem
                            key={m.key}
                            checked={reportState.measures.includes(m.key)}
                            onCheckedChange={() => toggleMeasure(m.key)}
                          >
                            {m.label}
                          </DropdownMenuCheckboxItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  {/* Right: Pagination */}
                  <div className="flex items-center space-x-3">
                    <span className="text-xs text-muted-foreground">
                      {(page - 1) * LIMIT + 1}–{Math.min(page * LIMIT, (page - 1) * LIMIT + data.length)}
                    </span>
                    <div className="flex items-center space-x-1">
                      <Button 
                        variant="outline" 
                        size="icon-sm" 
                        onClick={() => setPage(p => Math.max(1, p - 1))}
                        disabled={page === 1}
                        className="h-7 w-7 p-0 cursor-pointer"
                      >
                        ‹
                      </Button>
                      <Button 
                        variant="outline" 
                        size="icon-sm" 
                        onClick={() => setPage(p => p + 1)}
                        disabled={!hasMore}
                        className="h-7 w-7 p-0 cursor-pointer"
                      >
                        ›
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
          {reportState.view === 'bar' && (
            <ReportBarChart data={data} config={config} reportState={reportState} defaultCurrency={defaultCurrency} measureKey={chartMeasureKey} />
          )}
          {reportState.view === 'donut' && (
            <ReportDonutChart data={data} config={config} reportState={reportState} defaultCurrency={defaultCurrency} measureKey={chartMeasureKey} />
          )}
        </div>
      </Card>
    </div>
  );
}
