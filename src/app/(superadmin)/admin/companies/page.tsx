"use client";

import { useEffect, useState } from "react";
import { Link } from "@/components/ui/link";
import { Users } from "lucide-react";
import { Button } from "@/components/ui/button";

interface CompanyRow {
  id: string;
  customer_id: string | null;
  name: string;
  industry: string | null;
  subscription_status: string | null;
  subscription_plan: string | null;
  owner_name: string | null;
  owner_email: string | null;
  /** Sign-up phone of the main admin. Was in the database but on no screen. */
  owner_phone: string | null;
  user_count: number;
  /** Users holding a paid seat; deactivated people are not counted. */
  billable_user_count: number;
  /** Seats the company is billed for (accounts.user_count). */
  seat_count: number;
}

export default function CompaniesListPage() {
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadCompanies() {
      // Goes through the service-role superadmin route so counts and owner are
      // correct across every tenant, and soft-deleted accounts are excluded.
      // One account == one Customer ID; team members show as the user count,
      // not as their own rows.
      const res = await fetch("/api/admin/companies");
      const payload = await res.json().catch(() => ({}));
      if (res.ok) setCompanies(payload.companies || []);
      setLoading(false);
    }
    loadCompanies();
  }, []);

  if (loading) {
    return <p className="text-muted-foreground">Loading companies...</p>;
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Registered Companies</h1>
        <span className="text-sm text-muted-foreground">
          {companies.length} accounts
        </span>
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted border-b border-border">
            <tr>
              <th className="px-4 py-3 font-medium text-foreground">Customer ID</th>
              <th className="px-4 py-3 font-medium text-foreground">Company Name</th>
              {/* The person who signed the company up. They are an Admin
                  like any other — "Owner" is not a role in this product. */}
              <th className="px-4 py-3 font-medium text-foreground">Main Admin</th>
              <th className="px-4 py-3 font-medium text-foreground">Industry</th>
              <th className="px-4 py-3 font-medium text-foreground">Plan</th>
              <th className="px-4 py-3 font-medium text-foreground">Users / Seats</th>
              <th className="px-4 py-3 font-medium text-foreground">Status</th>
              <th className="px-4 py-3 font-medium text-foreground">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {companies.map((c) => (
              <tr key={c.id} className="hover:bg-muted/50">
                <td className="px-4 py-3 font-mono text-xs font-semibold text-primary">{c.customer_id || "-"}</td>
                {/* The name is the link. "Manage" has always opened the same
                    screen, but nobody clicks a button in the last column to
                    look somebody up — the founder reported he could not see a
                    new sign-up's phone number or e-mail at all, and the detail
                    screen that holds them was one unlabelled button away. */}
                <td className="px-4 py-3">
                  <Link
                    href={`/admin/companies/${c.id}`}
                    className="text-foreground font-medium hover:text-primary hover:underline"
                    title="Open company details"
                  >
                    {c.name}
                  </Link>
                </td>
                <td className="px-4 py-3 text-muted-foreground">
                  {c.owner_name || "Unknown"} <br />
                  {/* E-mail and phone, both from the sign-up form, so the list
                      itself answers "how do I contact this new sign-up". */}
                  {c.owner_email ? (
                    <a href={`mailto:${c.owner_email}`} className="text-xs hover:text-primary hover:underline">
                      {c.owner_email}
                    </a>
                  ) : (
                    <span className="text-xs">No email</span>
                  )}
                  <br />
                  {c.owner_phone ? (
                    <a href={`tel:${c.owner_phone}`} className="text-xs font-medium text-foreground hover:text-primary hover:underline">
                      {c.owner_phone}
                    </a>
                  ) : (
                    <span className="text-xs italic">No phone</span>
                  )}
                </td>
                <td className="px-4 py-3 text-muted-foreground">{c.industry || "-"}</td>
                <td className="px-4 py-3 text-foreground">{c.subscription_plan}</td>
                <td className="px-4 py-3">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Users className="h-3.5 w-3.5" />
                    {c.billable_user_count ?? c.user_count} / {c.seat_count}
                  </span>
                  {c.user_count > (c.billable_user_count ?? c.user_count) && (
                    <span className="block text-xs text-muted-foreground">
                      +{c.user_count - c.billable_user_count} inactive
                    </span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold text-white shadow-sm ${c.subscription_status === 'active' ? 'bg-emerald-600' : 'bg-red-600'}`}>
                    {c.subscription_status}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <Link href={`/admin/companies/${c.id}`}>
                    <Button variant="outline" size="sm">View / Manage</Button>
                  </Link>
                </td>
              </tr>
            ))}
            {companies.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                  No companies found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
