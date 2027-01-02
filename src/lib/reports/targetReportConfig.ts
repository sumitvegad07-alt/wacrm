import type { ReportDefinition } from './types';

/**
 * Target Report — target vs achievement, on the generic report engine.
 *
 * The grain is ONE TARGET: one person, one measure, one period. Grouping by
 * Employee therefore sums every target that person holds, which is what an
 * admin wants from a per-person view, as long as they are the same measure.
 * `achievement_pct` is then computed from the GROUP's totals in SQL. When a
 * group mixes measures (rupees and visits) there is no honest sum: Target and
 * Achieved print a dash and the percent is the average of each target's own.
 *
 * `achieved_value` comes from target_achieved(), which re-enters execute_report
 * with the target's own module, measure and filters. So this report, the
 * settings screen and the rep's phone all read the same number from the same
 * place, and none of them can drift from the Order and Sales reports either.
 *
 * Every column is a plain number rather than currency, because one report can
 * hold a rupee target and a visit-count target in the same table; a currency
 * symbol would be wrong on half the rows.
 */
export const targetReportConfig: ReportDefinition = {
  moduleName: 'target',
  label: 'Target Reports',
  // NO requiredModule here on purpose. It is @deprecated and read by NOTHING
  // (see docs/engineering/WORKING-AGREEMENT.md §7): a field that looks like a
  // gate and gates nothing is worse than no field, because nobody re-checks
  // protection that appears to exist. The real refusal for this page is the
  // /reports/targets entry in src/lib/plans/surface-gates.ts.

  dimensions: [
    { key: 'employee', label: 'Employee', category: 'user' },
    { key: 'role', label: 'Role', category: 'user' },
    { key: 'target', label: 'Target' },
    { key: 'period', label: 'Period', category: 'time' },
    { key: 'period_type', label: 'Period Type', category: 'time' },
    { key: 'measure', label: 'Measured' },
  ],

  measures: [
    { key: 'target_value', label: 'Target', type: 'number', nullMeansUnmeasured: true },
    // nullMeansUnmeasured on BOTH achievement measures. The SQL behind them
    // propagates NULL deliberately -- target_achieved() answers NULL when the
    // nested report could not run, which is a different answer from zero --
    // and without this flag the KPI card printed a bold 0 for it, which is
    // the exact failure the SQL was written to expose.
    { key: 'achieved_value', label: 'Achieved', type: 'number', nullMeansUnmeasured: true },
    // percent measures are non-additive automatically, so the table footer
    // will not try to add 62% to 140%.
    { key: 'achievement_pct', label: 'Achievement %', type: 'percent', nullMeansUnmeasured: true },
    { key: 'target_count', label: '# Targets', type: 'number' },
    { key: 'achieved_count', label: '# Achieved', type: 'number' },
  ],

  kpis: ['target_value', 'achieved_value', 'achievement_pct'],

  filters: [
    // The period a target COVERS, not when it was typed in.
    { key: 'date_range', label: 'Period', type: 'date_range', section: 'PERIOD' },
    { key: 'period_type', label: 'Period Type', type: 'select', section: 'PERIOD', options: [
      { label: 'Monthly', value: 'month' },
      { label: 'Quarterly', value: 'quarter' },
      { label: 'Yearly', value: 'year' },
    ]},
    { key: 'user', label: 'Employee', type: 'user', section: 'PEOPLE' },
    { key: 'report_module', label: 'Measured Module', type: 'select', section: 'TARGET', options: [
      { label: 'Orders', value: 'order' },
      { label: 'Sales (delivered)', value: 'sales' },
      { label: 'Visits', value: 'visit' },
    ]},
  ],

  // Employee first: "how is each person doing" is the question this report
  // exists to answer. Achievement % is the chart's default because a pie of
  // raw target values just shows who was given the biggest number.
  defaultChartMeasure: 'achievement_pct',

  tabConfigs: [
    {
      key: 'employee',
      label: 'Employee',
      dimension: 'employee',
      defaultMeasures: ['target_value', 'achieved_value', 'achievement_pct'],
      hiddenMeasures: ['target_count', 'achieved_count'],
    },
    {
      key: 'role',
      label: 'Role',
      dimension: 'role',
      defaultMeasures: ['target_value', 'achieved_value', 'achievement_pct', 'target_count'],
      hiddenMeasures: ['achieved_count'],
    },
    {
      key: 'target',
      label: 'Every Target',
      dimension: 'target',
      // The employee alongside each target, because one target label is set
      // for several people and the row is unreadable without the name.
      extraDimensions: ['employee'],
      defaultMeasures: ['target_value', 'achieved_value', 'achievement_pct'],
      hiddenMeasures: ['target_count', 'achieved_count'],
      // Two dimension columns and the employee genuinely repeats across rows,
      // which is exactly the case subtotals are for.
      showSubtotals: true,
    },
    {
      key: 'period',
      label: 'Period',
      dimension: 'period',
      defaultMeasures: ['target_value', 'achieved_value', 'achievement_pct', 'target_count'],
      hiddenMeasures: ['achieved_count'],
    },
  ],
  defaultTab: 'employee',
};
