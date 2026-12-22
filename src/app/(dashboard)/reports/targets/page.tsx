import { ReportViewer } from "@/components/reports/report-viewer";
import { ReportPageLayout } from "@/components/shared";
import { targetReportConfig } from "@/lib/reports/targetReportConfig";

export const metadata = {
  title: "Target Reports",
};

export default function TargetReportsPage() {
  return (
    <ReportPageLayout>
      <ReportViewer config={targetReportConfig} />
    </ReportPageLayout>
  );
}
