'use client';

import { useState, useEffect, useMemo } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { MapPin, AlertTriangle } from 'lucide-react';
import { PageLayout, PageHeader, PageLoader } from '@/components/shared';
import { DataTable } from '@/components/ui/data-table/data-table';
import { useTableView } from '@/hooks/use-table-view';
import {
  ColumnDef,
  FilterState,
} from '@/components/ui/data-table/data-table-types';
import { isDateInFilter } from '@/lib/date-filters';
import {
  PING_SOURCE_OPTIONS,
  pingSourceLabel,
} from '@/lib/location/ping-source';
import { explainGap } from '@/lib/location/tracking-health';
import { ISSUE_CATALOG, type IssueCode } from '@/lib/location/tracking-issues';
import { normalizeTrackingSettings } from '@/lib/location/tracking-window';
import { useAuth } from '@/hooks/use-auth';
import { usePermissionGate } from '@/hooks/use-permission-gate';
import {
  PointMapDialog,
  formatLatLng,
} from '@/components/location-tracking/point-map-dialog';
import { ScreenAccessDenied } from '@/components/location-tracking/screen-access-denied';
import { isLiveStaff } from '@/lib/team/live-staff';

export default function AllLocationsPage() {
  const { accountId, hasPermission } = useAuth();
  const [mapRow, setMapRow] = useState<any | null>(null);
  const [issueRow, setIssueRow] = useState<any | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  // No default date: opens on recent activity across days. Picking a date
  // narrows to that day; clearing returns to the recent window.
  const [selectedDate, setSelectedDate] = useState('');
  const [pingsData, setPingsData] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // Bumped to _v2: column visibility is cached per browser, so an admin who had already
  // opened this page would never see the new coordinate and tracking-gap columns appear.
  const tableView = useTableView("wacrm_all_locations_table_columns_v2", {});
  const { filterState } = tableView;

  const supabase = createClient();

  useEffect(() => {
    fetchLocations();
    const interval = setInterval(fetchLocations, 30000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, accountId]);

  const fetchLocations = async () => {
    if (!accountId) return;
    setIsLoading(true);

    // Date is an optional filter. When set, bound to that day. When empty, load a
    // rolling recent window instead of the whole ping history — pings are the highest-
    // volume table in the product and this view auto-refreshes every 30s, so an
    // unbounded load would be a genuine performance problem. (Proper server-side
    // pagination is the follow-up that lets this show truly "all" cheaply.)
    const hasDate = !!selectedDate;
    let isoStart = '';
    let isoEnd = '';
    if (hasDate) {
      const startOfDay = new Date(selectedDate);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(selectedDate);
      endOfDay.setHours(23, 59, 59, 999);
      isoStart = startOfDay.toISOString();
      isoEnd = endOfDay.toISOString();
    }
    const recentSince = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const applyWindow = (q: any): any =>
      hasDate ? q.gte('recorded_at', isoStart).lte('recorded_at', isoEnd) : q.gte('recorded_at', recentSince);

    let pingsQuery = supabase
      .from('location_pings')
      .select(
        `
        id,
        user_id,
        lat,
        lng,
        battery_pct,
        recorded_at,
        source,
        profiles ( full_name, employee_roles ( name ), status )
      `
      )
      // Trace rows exist only to make distance accurate — one every 15 seconds. They are
      // machine data, not something an admin should scroll through, so this stays the
      // human-readable set.
      .neq('source', 'trace')
      .order('recorded_at', { ascending: false });
    pingsQuery = applyWindow(pingsQuery);
    if (!hasDate) pingsQuery = pingsQuery.limit(500);

    const [{ data: pingsRaw }, { data: events }, { data: snaps }, { data: acct }] =
      await Promise.all([
        pingsQuery,
        // Both feed the "why was there no ping" explanation on each row.
        applyWindow(supabase.from('tracking_events').select('user_id, event_type, recorded_at')),
        applyWindow(
          supabase
            .from('device_health_snapshots')
            .select(
              'user_id, recorded_at, bg_location_permission, battery_optimization_on, low_power_mode, location_services_on, app_version',
            ),
        ),
        supabase.from('accounts').select('settings').eq('id', accountId).maybeSingle(),
      ]);

    // Points belonging to a deactivated person are dropped. Switching someone to
    // Inactive in Team > Employees takes away their login, so from that moment they
    // are not field staff — but the pings they sent earlier are still in the table and
    // kept them on this live list with a live-looking "last seen". Their orders,
    // payments and expenses are untouched. See lib/team/live-staff.ts.
    //
    // Kept as null when the query itself failed, so the screen still reads "no data"
    // rather than clearing the table.
    const pings = pingsRaw
      ? pingsRaw.filter((p: any) => isLiveStaff((p.profiles as any)?.status))
      : pingsRaw;

    const intervalMinutes = normalizeTrackingSettings(
      (acct as any)?.settings?.tracking_settings,
    ).interval_minutes;

    const byUser = (list: any[] | null) => {
      const m: Record<string, any[]> = {};
      (list || []).forEach((r: any) => (m[r.user_id] ||= []).push(r));
      return m;
    };
    const eventsByUser = byUser(events as any);
    const snapsByUser = byUser(snaps as any);

    const getDistanceFromLatLonInKm = (
      lat1: number,
      lon1: number,
      lat2: number,
      lon2: number
    ) => {
      const R = 6371;
      const dLat = (lat2 - lat1) * (Math.PI / 180);
      const dLon = (lon2 - lon1) * (Math.PI / 180);
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * (Math.PI / 180)) *
          Math.cos(lat2 * (Math.PI / 180)) *
          Math.sin(dLon / 2) *
          Math.sin(dLon / 2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      const d = R * c;
      return d;
    };

    if (pings) {
      const pingsByUser: Record<string, any[]> = {};
      const ascPings = [...pings].sort(
        (a, b) =>
          new Date(a.recorded_at).getTime() - new Date(b.recorded_at).getTime()
      );

      ascPings.forEach((p) => {
        if (!pingsByUser[p.user_id]) pingsByUser[p.user_id] = [];
        pingsByUser[p.user_id].push(p);
      });

      const formatted = pings.map((p) => {
        const userPings = pingsByUser[p.user_id];
        const index = userPings.findIndex((up) => up.id === p.id);

        let durationStr = '0min';
        let distanceKm = 0;
        let gap: { issueCode: IssueCode; minutes: number } | null = null;

        if (index > 0) {
          const prevPing = userPings[index - 1];
          const diffMs =
            new Date(p.recorded_at).getTime() -
            new Date(prevPing.recorded_at).getTime();
          const diffMins = Math.round(diffMs / 60000);
          if (diffMins > 60) {
            const hrs = Math.floor(diffMins / 60);
            const mins = diffMins % 60;
            durationStr = `${hrs}hr ${mins}min`;
          } else {
            durationStr = `${diffMins}min`;
          }

          if (prevPing.lat && prevPing.lng && p.lat && p.lng) {
            distanceKm = getDistanceFromLatLonInKm(
              prevPing.lat,
              prevPing.lng,
              p.lat,
              p.lng
            );
          }

          // Why was the phone silent between the previous ping and this one? Answered on the
          // row itself, so nobody has to open Tracking Health and infer it.
          gap = explainGap({
            fromIso: prevPing.recorded_at,
            toIso: p.recorded_at,
            events: eventsByUser[p.user_id] || [],
            snapshots: snapsByUser[p.user_id] || [],
            batteryBeforeGap: prevPing.battery_pct ?? null,
            intervalMinutes,
          });
        }

        return {
          id: p.id,
          name: (p.profiles as any)?.full_name || 'Unknown',
          // The admin-created role, not the internal account_role.
          role: (p.profiles as any)?.employee_roles?.name || 'No role assigned',
          rawDate: p.recorded_at,
          date: new Date(p.recorded_at).toLocaleString('en-IN', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
          }),
          distance: distanceKm.toFixed(2),
          duration: durationStr,
          battery: p.battery_pct !== null ? `${p.battery_pct}%` : '-',
          // What produced this point. Rows written before `source` existed read as 'auto'.
          source: (p as any).source ?? 'auto',
          // Raw coordinates, so an admin can verify or paste a point anywhere. Every capture
          // type carries them — automatic, visit check-in/out, punch, first and last.
          lat: p.lat,
          lng: p.lng,
          latLng: formatLatLng(p.lat, p.lng),
          gapIssue: gap ? ISSUE_CATALOG[gap.issueCode].title : null,
          gapCause: gap ? ISSUE_CATALOG[gap.issueCode].cause : null,
          gapFix: gap ? ISSUE_CATALOG[gap.issueCode].fix : null,
          gapSeverity: gap ? ISSUE_CATALOG[gap.issueCode].severity : null,
          gapMinutes: gap?.minutes ?? null,
        };
      });

      setPingsData(formatted);
    } else {
      setPingsData([]);
    }

    setIsLoading(false);
  };

  const columns: ColumnDef<any>[] = [
    {
      id: 'name',
      label: 'User',
      type: 'text',
      render: (row) => <span className="font-medium">{row.name}</span>,
    },
    {
      id: 'role',
      label: 'User role',
      type: 'text',
      render: (row) => (
        <span className="text-muted-foreground">{row.role}</span>
      ),
    },
    {
      id: 'date',
      label: 'Date',
      type: 'date',
      render: (row) => <span>{row.date}</span>,
    },
    {
      id: 'distance',
      label: 'Distance (in km)',
      type: 'text',
      visibleByDefault: true,
      render: (row) => <span>{row.distance}</span>,
    },
    {
      id: 'duration',
      label: 'Duration',
      type: 'text',
      render: (row) => <span>{row.duration}</span>,
    },
    {
      id: 'battery',
      label: 'Battery level',
      type: 'text',
      visibleByDefault: true,
      render: (row) => <span>{row.battery}</span>,
    },
    {
      id: 'source',
      label: 'Type',
      type: 'select',
      visibleByDefault: true,
      options: PING_SOURCE_OPTIONS,
      render: (row) => {
        const { label, tone } = pingSourceLabel(row.source);
        return <Badge variant={tone}>{label}</Badge>;
      },
    },
    {
      id: 'latLng',
      label: 'Latitude, Longitude',
      type: 'text',
      visibleByDefault: true,
      render: (row) => (
        <span className="font-mono text-xs whitespace-nowrap">{row.latLng}</span>
      ),
    },
    {
      id: 'gapIssue',
      label: 'Tracking gap',
      type: 'text',
      visibleByDefault: true,
      render: (row) =>
        row.gapIssue ? (
          // The row's own answer to "why is there no ping for 51 minutes". Clicking opens the
          // same cause-and-fix wording Tracking Health uses, so both screens say one thing.
          <button
            onClick={() => setIssueRow(row)}
            className="inline-flex items-center gap-1 text-left text-xs font-medium text-destructive hover:underline"
          >
            <AlertTriangle className="size-3.5 shrink-0" />
            {row.gapIssue}
            <span className="text-muted-foreground font-normal">
              ({row.gapMinutes}m)
            </span>
          </button>
        ) : (
          <span className="text-muted-foreground text-xs">—</span>
        ),
    },
    {
      id: 'actions',
      label: 'View Map',
      visibleByDefault: true,
      render: (row) => (
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1 text-xs whitespace-nowrap"
          // Opens THIS point, which is what the button promises. It used to navigate to the
          // Live Feed, which showed whichever rep and day that page happened to be on.
          onClick={() => setMapRow(row)}
          disabled={row.lat == null || row.lng == null}
        >
          <MapPin className="h-3 w-3" /> VIEW MAP
        </Button>
      ),
    },
  ];

  const filteredPings = useMemo(() => {
    return pingsData.filter((row) => {
      // Coordinates are searchable too — pasting a lat/lng from a dispute finds the row.
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matches =
          row.name.toLowerCase().includes(q) ||
          (row.latLng || '').toLowerCase().includes(q);
        if (!matches) return false;
      }
      for (const [colId, val] of Object.entries(filterState)) {
        if (
          val === null ||
          val === undefined ||
          val === '' ||
          (Array.isArray(val) && val.length === 0)
        )
          continue;
        if (colId === 'name') {
          if (!row.name.toLowerCase().includes((val as string).toLowerCase()))
            return false;
        } else if (colId === 'role') {
          if (!row.role.toLowerCase().includes((val as string).toLowerCase()))
            return false;
        } else if (colId === 'source') {
          if (!(val as string[]).includes(row.source)) return false;
        } else if (colId === 'latLng') {
          if (!(row.latLng || '').toLowerCase().includes((val as string).toLowerCase()))
            return false;
        } else if (colId === 'gapIssue') {
          if (
            !(row.gapIssue || '').toLowerCase().includes((val as string).toLowerCase())
          )
            return false;
        } else if (colId === 'date') {
          if (!isDateInFilter(row.rawDate, val as string | string[]))
            return false;
        }
      }
      return true;
    });
  }, [searchQuery, pingsData, filterState]);

  // Direct-URL guard: the sidebar hides this link without view_live_feed, but a bookmark would
  // still render it. Owner/admin pass inside hasPermission.
  // ...but only once the profile has landed: until then hasPermission is false
  // for everyone, so refusing here flashed this screen at the owner.
  const gate = usePermissionGate(hasPermission("view_live_feed"));
  if (gate === "loading") return <PageLoader text="Checking your access…" />;
  if (gate === "denied") {
    return <ScreenAccessDenied title="No access to All Locations" rightLabel="View live feed" />;
  }

  return (
    <PageLayout fill>
      <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <h1 className="text-2xl font-bold tracking-tight">All Locations</h1>
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground whitespace-nowrap text-xs">Filter by date</span>
          <Input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="h-9 w-auto"
          />
          {selectedDate && (
            <Button variant="ghost" size="sm" className="h-9 text-xs" onClick={() => setSelectedDate('')}>
              Recent
            </Button>
          )}
          {/* Hosts the table's controls, which used to sit on a line of their
              own below this one. */}
          <PageHeader title="All Locations" className="py-0" />
        </div>
      </div>

      <DataTable
        fill
        search={{
          value: searchQuery,
          onChange: setSearchQuery,
          placeholder: "Search by user or coordinates...",
        }}
        columns={columns}
        data={filteredPings}
        tableView={tableView}
        isLoading={isLoading}
        rowKey={(row) => row.id}
      />

      {/* This exact point, on its own map. */}
      <PointMapDialog
        point={
          mapRow
            ? {
                lat: mapRow.lat,
                lng: mapRow.lng,
                title: mapRow.name,
                when: mapRow.date,
                label: pingSourceLabel(mapRow.source).label,
                battery:
                  mapRow.battery === '-' ? null : parseInt(mapRow.battery, 10),
              }
            : null
        }
        onClose={() => setMapRow(null)}
      />

      {/* Why the phone went quiet before this point — same wording as Tracking Health. */}
      <Dialog open={!!issueRow} onOpenChange={(open) => !open && setIssueRow(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-destructive" />
              {issueRow?.gapIssue}
            </DialogTitle>
          </DialogHeader>
          {issueRow && (
            <div className="space-y-4 text-sm">
              <p className="text-muted-foreground">
                No location was recorded for{' '}
                <span className="text-foreground font-semibold">
                  {issueRow.gapMinutes} minutes
                </span>{' '}
                before {issueRow.date}.
              </p>
              <div>
                <p className="mb-1 text-xs font-semibold tracking-wider uppercase text-muted-foreground">
                  What happened
                </p>
                <p>{issueRow.gapCause}</p>
              </div>
              <div>
                <p className="mb-1 text-xs font-semibold tracking-wider uppercase text-muted-foreground">
                  Send this to {issueRow.name}
                </p>
                <p className="rounded-md border border-border bg-muted/40 p-3">
                  {issueRow.gapFix}
                </p>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </PageLayout>
  );
}
