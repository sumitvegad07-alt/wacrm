"use client";

import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { useState, useEffect, useMemo } from "react";
import { matchesColumnFilters } from "@/lib/table/match-filters";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { usePermissionGate } from "@/hooks/use-permission-gate";
import { readOutstandingConfig } from "@/lib/payments/outstanding-config";
import { PageLayout, PageHeader, PageLoader } from "@/components/shared";
import { DataTable } from "@/components/ui/data-table/data-table";
import { useTableView } from "@/hooks/use-table-view";
import { ColumnDef } from "@/components/ui/data-table/data-table-types";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArrowLeft, WalletCards, Users } from "lucide-react";
import { useRouter } from "@/lib/navigation";
import { formatCurrency } from "@/lib/currency";
import { Badge } from "@/components/ui/badge";
import { ReportViewer } from "@/components/reports/report-viewer";
import { paymentReportConfig } from "@/lib/reports/paymentReportConfig";

export default function PaymentReportPage() {
  const router = useRouter();
  const { accountId, hasPermission, defaultCurrency, account } = useAuth();
  const supabase = createClient();
  
  // Tab 2: Customer Financials Data
  const tableView = useTableView("financial-report-table");
  const [financialsData, setFinancialsData] = useState<any[]>([]);
  const [isLoadingFinancials, setIsLoadingFinancials] = useState(true);

  useEffect(() => {
    if (accountId && hasPermission("view_payment_reports")) {
      fetchFinancials();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);

  const fetchFinancials = async () => {
    setIsLoadingFinancials(true);
    // Which orders count as owed and which payments as received is the account's
    // rule — see outstanding-config. `account` is already in the auth context.
    const config = readOutstandingConfig(account?.settings);

    const [contactsRes, ordersRes, paymentsRes] = await Promise.all([
      fetchAllRows<any>((from, to) => supabase.from("contacts").select("id, company, name, credit_limit, credit_days, opening_balance, outstanding_balance").eq("account_id", accountId).order("id").range(from, to)),
      fetchAllRows<any>((from, to) => supabase.from("orders").select("contact_id, total_amount, created_at").eq("account_id", accountId).in("status", config.orderStatuses).order("id").range(from, to)),
      fetchAllRows<any>((from, to) => supabase.from("payments").select("contact_id, amount, verified_amount").eq("account_id", accountId).in("status", config.paymentStatuses).order("id").range(from, to)),
    ]);

    if (!contactsRes.error) {
      const orders = ordersRes.rows;
      const payments = paymentsRes.rows;

      // Group by contact
      const ordersByContact = orders.reduce((acc: any, o: any) => {
        if (!acc[o.contact_id]) acc[o.contact_id] = [];
        acc[o.contact_id].push(o);
        return acc;
      }, {});

      const paymentsByContact = payments.reduce((acc: any, p: any) => {
        if (!acc[p.contact_id]) acc[p.contact_id] = [];
        acc[p.contact_id].push(p);
        return acc;
      }, {});

      const computed = contactsRes.rows.map(contact => {
        const contactOrders = ordersByContact[contact.id] || [];
        const contactPayments = paymentsByContact[contact.id] || [];

        const totalOrders = contactOrders.reduce((sum: number, o: any) => sum + o.total_amount, 0);
        const totalPaid = contactPayments.reduce((sum: number, p: any) => sum + (p.verified_amount ?? p.amount), 0);
        const opening = contact.opening_balance || 0;
        
        // The balance the database keeps, the same one every other screen shows.
        const outstanding = contact.outstanding_balance ?? totalOrders - totalPaid + opening;
        const available = contact.credit_limit ? contact.credit_limit - outstanding : null;

        let isOverdue = false;
        let maxOverdueDays = 0;

        if (contact.credit_days) {
          let paidAmount = totalPaid;
          let currentOutstanding = opening;
          
          if (paidAmount >= currentOutstanding) {
            paidAmount -= currentOutstanding;
          } else {
            paidAmount = 0;
          }
          
          // Sort orders oldest first to apply payments
          const sortedOrders = [...contactOrders].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
          
          for (const o of sortedOrders) {
            if (paidAmount >= o.total_amount) {
              paidAmount -= o.total_amount;
            } else {
              paidAmount = 0;
              const daysOld = Math.floor((new Date().getTime() - new Date(o.created_at).getTime()) / (1000 * 3600 * 24));
              if (daysOld > contact.credit_days) {
                isOverdue = true;
                maxOverdueDays = Math.max(maxOverdueDays, daysOld - contact.credit_days);
              }
            }
          }
        }

        return {
          ...contact,
          customer_name: contact.company || contact.name || "Unnamed",
          total_orders: totalOrders,
          total_paid: totalPaid,
          outstanding_amount: outstanding,
          available_credit: available,
          is_overdue: isOverdue,
          overdue_days: maxOverdueDays,
        };
      });

      // Filter out those with 0 outstanding and 0 limits to keep the report clean
      const relevant = computed.filter(c => c.outstanding_amount > 0 || c.credit_limit > 0 || c.is_overdue);
      setFinancialsData(relevant);
    }
    setIsLoadingFinancials(false);
  };

  const currencyCode = defaultCurrency || "USD";

  // Tab 2 Columns
  // The money and status columns carry no filter. A contains match on an
  // amount misleads — searching 100 matches 1,100 — and these want a range
  // filter, which the filter row does not offer yet. They were offered as
  // filters before and never reached the query, so nothing is lost.
  const financialColumns: ColumnDef<any>[] = [
    { id: "customer", label: "Customer", type: "text", filterValue: (r: any) => r.customer_name, render: (r: any) => <span className="font-medium">{r.customer_name}</span> },
    { id: "credit_limit", label: "Credit Limit", render: (r: any) => <span>{r.credit_limit ? formatCurrency(r.credit_limit, currencyCode) : "-"}</span> },
    { id: "credit_days", label: "Credit Days", render: (r: any) => <span>{r.credit_days ? `${r.credit_days} days` : "-"}</span> },
    { id: "outstanding_amount", label: "Outstanding", render: (r: any) => (
      <span className={`font-medium ${r.outstanding_amount > 0 ? "text-amber-600 dark:text-amber-500" : ""}`}>
        {formatCurrency(r.outstanding_amount, currencyCode)}
      </span>
    )},
    { id: "available_credit", label: "Available Credit", render: (r: any) => <span>{r.available_credit != null ? formatCurrency(r.available_credit, currencyCode) : "-"}</span> },
    { id: "overdue", label: "Overdue Status", render: (r: any) => {
        if (!r.is_overdue) return <Badge variant="outline" className="bg-green-100 text-green-800">Good Standing</Badge>;
        return <Badge variant="outline" className="bg-red-100 text-red-800">Overdue ({r.overdue_days} days)</Badge>;
    }},
  ];

  // The Customer filter was offered and never applied. Driven by the column
  // definitions, so a column cannot be given a filter nobody wired again.
  const visibleFinancials = useMemo(
    () =>
      (financialsData ?? []).filter((r: any) =>
        matchesColumnFilters(r, tableView.filterState, financialColumns),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [financialsData, tableView.filterState],
  );

  // Wait for the profile before refusing — permissions read false for everyone
  // until it lands.
  const gate = usePermissionGate(hasPermission("view_payment_reports"));
  if (gate === "loading") return <PageLoader text="Checking your access…" />;
  if (gate === "denied") {
    return <div className="p-8">You do not have permission to view payment reports.</div>;
  }

  return (
    <PageLayout fill spacing="tight">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" onClick={() => router.back()}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="text-2xl font-bold tracking-tight">Payment Reports</h1>
        </div>
        {/* Hosts the table's controls, which used to sit on a line of their
            own below this one. */}
        <PageHeader title="Payment Reports" className="py-0" />
      </div>

      <Tabs defaultValue="collections" className="w-full space-y-2 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
        <TabsList className="shrink-0">
          <TabsTrigger value="collections" className="gap-2">
            <WalletCards className="h-4 w-4" />
            Collections
          </TabsTrigger>
          <TabsTrigger value="financials" className="gap-2">
            <Users className="h-4 w-4" />
            Customer Financials
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Collections */}
        <TabsContent value="collections" className="space-y-4 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
          <ReportViewer config={paymentReportConfig} />
        </TabsContent>

        {/* Tab 2: Customer Financials */}
        <TabsContent value="financials" className="space-y-2 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
          <h3 className="shrink-0 text-sm font-medium text-foreground">
            Customer Credit &amp; Overdue Summary
          </h3>
          <DataTable
            fill
            columns={financialColumns}
            data={visibleFinancials}
            tableView={tableView}
            isLoading={isLoadingFinancials}
            rowKey={(r) => r.id}
          />
        </TabsContent>

      </Tabs>
    </PageLayout>
  );
}
