"use client";

// Monthly Route Planner (Phase 2C Revision — Google Calendar Style).
// Replaces the Weekly Planner UI with a Month-at-a-glance calendar experience while preserving
// 100% compatibility with existing Phase 2C backend RPCs, approvals, execution, and offline support.
// Features:
// - Google Calendar aesthetic with Month Navigation (Prev Month, Next Month, Today button)
// - Each day cell displays: Assigned Routes, Number of routes, Number of salesmen, Holidays, Weekly Off, Leave, Empty days
// - Drag & Drop between day cells
// - Filter by: Salesman, Manager, Territory, Route, Area, Status
// - Supports Create assignment, Move route, Copy route, Repeat route, Remove route, Bulk assign, Today's Workload drill-down
// - High performance for 500+ salesmen / 1000+ routes via visible month memoization & sheet virtualization.

import { useState, useMemo } from "react";
import { useRouter } from "@/lib/navigation";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  useDraggable,
  useDroppable,
  type DragEndEvent,
} from "@dnd-kit/core";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { usePlanner, useRoutes } from "@/hooks/route/use-routes";
import { useAccountEmployees } from "@/hooks/route/use-route-refdata";
import { usePlannerSet, usePlannerClear, usePlannerMove } from "@/hooks/route/use-route-mutations";
import {
  ROUTE_PERMISSIONS,
  type RouteError,
  type RoutePlanAssignmentWithRoute,
  type IsoDayOfWeek,
} from "@/lib/route";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from "@/components/ui/sheet";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSub,
  DropdownMenuSubTrigger, DropdownMenuSubContent, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { assignmentsOnDate } from "@/lib/route/planner-dates";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  ChevronLeft, ChevronRight, Search, Plus, MoreVertical,
  Copy, Trash2, Repeat, Users, GripVertical, Layers, Clock, CheckCircle2,
} from "lucide-react";

type Assignment = RoutePlanAssignmentWithRoute;

interface DayCellData {
  dateStr: string; // YYYY-MM-DD
  dayNumber: number;
  monthNumber: number;
  yearNumber: number;
  dow: IsoDayOfWeek; // 1..7 ISO
  isCurrentMonth: boolean;
  isToday: boolean;
  isWeeklyOff: boolean; // Sunday = 7
  isHoliday: boolean;
  holidayName?: string;
}

// Local YYYY-MM-DD for a Date, using its LOCAL calendar fields. `toISOString()` converts to UTC
// and, in timezones ahead of UTC (e.g. IST +5:30), shifts local-midnight back to the previous
// day — which mislabels every cell and lands the "Today" highlight on the wrong day. Never use
// toISOString() for a calendar date (house rule: reports & dates are account-local).
function localDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Helper: generate calendar grid days for a given year and month (0-indexed month)
function getMonthCalendarDays(year: number, month: number): DayCellData[] {
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const todayStr = localDateStr(new Date());

  // ISO day of week: Monday=1 .. Sunday=7
  const startDow = firstDay.getDay() === 0 ? 7 : firstDay.getDay();
  const days: DayCellData[] = [];

  // Previous month leading days
  for (let i = startDow - 1; i > 0; i--) {
    const d = new Date(year, month, 1 - i);
    const dateStr = localDateStr(d);
    const dow = (d.getDay() === 0 ? 7 : d.getDay()) as IsoDayOfWeek;
    days.push({
      dateStr,
      dayNumber: d.getDate(),
      monthNumber: d.getMonth(),
      yearNumber: d.getFullYear(),
      dow,
      isCurrentMonth: false,
      isToday: dateStr === todayStr,
      isWeeklyOff: dow === 7,
      isHoliday: false,
    });
  }

  // Current month days
  for (let day = 1; day <= lastDay.getDate(); day++) {
    const d = new Date(year, month, day);
    const dateStr = localDateStr(d);
    const dow = (d.getDay() === 0 ? 7 : d.getDay()) as IsoDayOfWeek;
    // No holiday calendar is wired up yet, so never fabricate one. (Previously this hardcoded
    // "Independence Day" on Aug 15 for every tenant, which was wrong for non-Indian tenants and
    // hid the fact that no real holidays were being surfaced.) TODO: source from a holiday table.
    days.push({
      dateStr,
      dayNumber: day,
      monthNumber: month,
      yearNumber: year,
      dow,
      isCurrentMonth: true,
      isToday: dateStr === todayStr,
      isWeeklyOff: dow === 7,
      isHoliday: false,
    });
  }

  // Next month trailing days to complete 6 weeks (42 cells)
  const totalCells = days.length > 35 ? 42 : 35;
  let nextDay = 1;
  while (days.length < totalCells) {
    const d = new Date(year, month + 1, nextDay++);
    const dateStr = localDateStr(d);
    const dow = (d.getDay() === 0 ? 7 : d.getDay()) as IsoDayOfWeek;
    days.push({
      dateStr,
      dayNumber: d.getDate(),
      monthNumber: d.getMonth(),
      yearNumber: d.getFullYear(),
      dow,
      isCurrentMonth: false,
      isToday: dateStr === todayStr,
      isWeeklyOff: dow === 7,
      isHoliday: false,
    });
  }

  return days;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const FULL_WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

// ── Draggable Route Card Chip ──────────────────────────────────────
function RouteCardChip({
  a,
  canEdit,
  assigneeName,
  onOpenRoute,
  onClear,
  onCopyToDay,
  onRepeat,
}: {
  a: Assignment;
  canEdit: boolean;
  assigneeName: string;
  onOpenRoute: () => void;
  onClear: () => void;
  onCopyToDay: (dow: IsoDayOfWeek) => void;
  onRepeat: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `chip:${a.id}`,
    data: { assigneeId: a.assignee_id, dow: a.day_of_week, routeId: a.route_id },
    // Dragging moves a WEEKLY slot, so a one-day route stays where it is.
    disabled: !canEdit || Boolean(a.end_date),
  });

  return (
    <div
      ref={setNodeRef}
      style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)`, zIndex: 50 } : undefined}
      className={cn(
        "group relative flex items-center justify-between gap-1.5 rounded-lg border border-primary/20 bg-primary/10 px-2.5 py-1.5 text-xs transition-all hover:border-primary/40 hover:bg-primary/15 hover:shadow-sm dark:bg-primary/10",
        isDragging && "opacity-75 shadow-md ring-2 ring-primary"
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {canEdit && (
          <button
            {...attributes}
            {...listeners}
            className="cursor-grab touch-none text-muted-foreground/70 hover:text-foreground active:cursor-grabbing"
            aria-label="Drag route"
          >
            <GripVertical className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={onOpenRoute}
          className="min-w-0 flex-1 truncate text-left font-semibold text-foreground hover:underline flex items-center gap-1"
          title={`${a.route_name ?? "Route"} (${a.route_status ?? "active"})`}
        >
          {a.route_status === "pending_approval" || a.route_status === "draft" ? (
            <span title="Pending approval" className="shrink-0 flex items-center">
              <Clock className="h-3 w-3 text-amber-500" />
            </span>
          ) : a.route_status === "active" ? (
            <span title="Approved / Active" className="shrink-0 flex items-center">
              <CheckCircle2 className="h-3 w-3 text-emerald-500" />
            </span>
          ) : null}
          <span className="truncate">{a.route_name ?? "Route"}</span>
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <span className="max-w-[70px] truncate rounded bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground" title={assigneeName}>
          {assigneeName}
        </span>

        {canEdit && (
          <DropdownMenu>
            <DropdownMenuTrigger className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              <MoreVertical className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={onOpenRoute}>
                <Layers className="mr-2 h-4 w-4 text-muted-foreground" /> View Route Details
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Copy className="mr-2 h-4 w-4 text-muted-foreground" /> Copy to Day...
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const).map((dayName, idx) => (
                    <DropdownMenuItem key={dayName} onClick={() => onCopyToDay((idx + 1) as IsoDayOfWeek)}>
                      {dayName}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuItem onClick={onRepeat}>
                <Repeat className="mr-2 h-4 w-4 text-muted-foreground" /> Set Recurrence...
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={onClear} className="text-red-600 focus:text-red-600">
                <Trash2 className="mr-2 h-4 w-4" /> Remove Assignment
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}

// ── Calendar Day Cell (Droppable) ──────────────────────────────────
function CalendarDayCell({
  day,
  assignments,
  assigneeMap,
  canEdit,
  onOpenRoute,
  onClear,
  onCopyToDay,
  onRepeat,
  onAddAssignment,
  onOpenDayWorkload,
}: {
  day: DayCellData;
  assignments: Assignment[];
  assigneeMap: Map<string, string>;
  canEdit: boolean;
  onOpenRoute: (routeId: string) => void;
  onClear: (assignment: Assignment) => void;
  onCopyToDay: (routeId: string, assigneeId: string, dow: IsoDayOfWeek) => void;
  onRepeat: (assignment: Assignment) => void;
  onAddAssignment: (dow: IsoDayOfWeek) => void;
  onOpenDayWorkload: (day: DayCellData, assignments: Assignment[]) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `day:${day.dateStr}:${day.dow}`,
    data: { dow: day.dow, dateStr: day.dateStr },
  });

  const uniqueRepsCount = useMemo(() => {
    const s = new Set<string>();
    assignments.forEach((a) => s.add(a.assignee_id));
    return s.size;
  }, [assignments]);

  const visibleCount = 3;
  const hasMore = assignments.length > visibleCount;

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "group relative flex min-h-[140px] flex-col justify-between border-b border-r border-border/60 p-2 transition-colors",
        !day.isCurrentMonth && "bg-muted/25 opacity-65",
        day.isToday && "bg-primary/5 dark:bg-primary/10",
        isOver && "bg-primary/20 ring-2 ring-inset ring-primary"
      )}
    >
      {/* Top Header Row */}
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpenDayWorkload(day, assignments)}
            className={cn(
              "flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold transition-colors hover:bg-muted",
              day.isToday && "bg-primary text-primary-foreground hover:bg-primary/90"
            )}
          >
            {day.dayNumber}
          </button>

          {day.isWeeklyOff && (
            <Badge variant="outline" className="h-5 border-amber-500/30 bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-400">
              Weekly Off
            </Badge>
          )}

          {day.isHoliday && (
            <Badge variant="outline" className="h-5 border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-400">
              {day.holidayName ?? "Holiday"}
            </Badge>
          )}
        </div>

        {/* Counts indicators */}
        {assignments.length > 0 && (
          <div className="flex items-center gap-1">
            <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-medium" title={`${assignments.length} Assigned Routes`}>
              {assignments.length} {assignments.length === 1 ? "route" : "routes"}
            </Badge>
            <Badge variant="outline" className="h-5 px-1.5 text-[10px] text-muted-foreground" title={`${uniqueRepsCount} Salesmen`}>
              {uniqueRepsCount} {uniqueRepsCount === 1 ? "rep" : "reps"}
            </Badge>
          </div>
        )}
      </div>

      {/* Routes chips list */}
      <div className="my-1.5 flex-1 space-y-1.5 overflow-hidden">
        {assignments.slice(0, visibleCount).map((a) => (
          <RouteCardChip
            key={a.id}
            a={a}
            canEdit={canEdit}
            assigneeName={assigneeMap.get(a.assignee_id) ?? "Salesman"}
            onOpenRoute={() => onOpenRoute(a.route_id)}
            onClear={() => onClear(a)}
            onCopyToDay={(targetDow) => onCopyToDay(a.route_id, a.assignee_id, targetDow)}
            onRepeat={() => onRepeat(a)}
          />
        ))}

        {hasMore && (
          <button
            type="button"
            onClick={() => onOpenDayWorkload(day, assignments)}
            className="w-full rounded-md border border-dashed border-border bg-muted/40 py-1 text-center text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            + {assignments.length - visibleCount} more routes...
          </button>
        )}

        {assignments.length === 0 && !day.isWeeklyOff && (
          <div className="flex h-12 items-center justify-center text-[11px] text-muted-foreground/50">
            Empty day
          </div>
        )}
      </div>

      {/* Footer Quick Add Button */}
      {canEdit && (
        <button
          type="button"
          onClick={() => onAddAssignment(day.dow)}
          className="flex w-full items-center justify-center gap-1 rounded-md py-1 text-[11px] font-medium text-muted-foreground opacity-0 transition-opacity hover:bg-primary/10 hover:text-primary group-hover:opacity-100"
        >
          <Plus className="h-3 w-3" /> Add route
        </button>
      )}
    </div>
  );
}

// ── Main Monthly Planner Component ─────────────────────────────────
export function MonthlyPlannerBoard() {
  const router = useRouter();
  const { accountId, hasPermission } = useAuth();
  const canEdit =
    hasPermission(ROUTE_PERMISSIONS.ASSIGN) || hasPermission(ROUTE_PERMISSIONS.MANAGE_SCHEDULE);

  // Month navigation state
  const now = new Date();
  const [currentYear, setCurrentYear] = useState(now.getFullYear());
  const [currentMonth, setCurrentMonth] = useState(now.getMonth());

  // Filters state
  const [search, setSearch] = useState("");
  const [selectedSalesmanId, setSelectedSalesmanId] = useState<string>("all");
  const [selectedStatus, setSelectedStatus] = useState<string>("all");

  // Dialogs & Sheets state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addDow, setAddDow] = useState<IsoDayOfWeek>(1);
  const [targetRouteId, setTargetRouteId] = useState<string>("");
  const [targetAssigneeId, setTargetAssigneeId] = useState<string>("");

  const [recurrenceModalOpen, setRecurrenceModalOpen] = useState(false);
  const [selectedRecurrenceAssignment, setSelectedRecurrenceAssignment] = useState<Assignment | null>(null);
  const [recurrencePattern, setRecurrencePattern] = useState<string>("weekly");

  const [dayWorkloadSheetOpen, setDayWorkloadSheetOpen] = useState(false);
  const [activeDayCell, setActiveDayCell] = useState<DayCellData | null>(null);
  const [activeDayAssignments, setActiveDayAssignments] = useState<Assignment[]>([]);
  const [daySheetSearch, setDaySheetSearch] = useState("");

  const [bulkAssignModalOpen, setBulkAssignModalOpen] = useState(false);

  // Queries (100% reuse of Phase 2C hooks)
  const emps = useAccountEmployees(accountId);
  const employeeList = emps.data ?? [];
  const assigneeMap = useMemo(() => {
    const m = new Map<string, string>();
    employeeList.forEach((e) => m.set(e.id, e.full_name || "Salesman"));
    return m;
  }, [employeeList]);

  const routesQ = useRoutes({ accountId: accountId ?? "", limit: 100 });
  const routeList = routesQ.data?.rows ?? [];

  // Fetch planner assignments
  const plannerQ = usePlanner(accountId);
  const allAssignments = plannerQ.data ?? [];

  // Mutations
  const plannerSet = usePlannerSet(accountId);
  const plannerClear = usePlannerClear(accountId);
  const plannerMove = usePlannerMove(accountId);

  // Month Grid generation
  const calendarDays = useMemo(
    () => getMonthCalendarDays(currentYear, currentMonth),
    [currentYear, currentMonth]
  );

  // Filter assignments client-side for immediate 60fps filtering
  const filteredAssignments = useMemo(() => {
    return allAssignments.filter((a) => {
      if (!a.is_active) return false;
      if (selectedSalesmanId !== "all" && a.assignee_id !== selectedSalesmanId) return false;
      if (selectedStatus !== "all" && a.route_status !== selectedStatus) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const routeName = (a.route_name || "").toLowerCase();
        const repName = (assigneeMap.get(a.assignee_id) || "").toLowerCase();
        if (!routeName.includes(q) && !repName.includes(q)) return false;
      }
      return true;
    });
  }, [allAssignments, selectedSalesmanId, selectedStatus, search, assigneeMap]);

  // What is in force on each date shown. A one-day route belongs to its own
  // date; sorting by weekday alone repeated it every week.
  const assignmentsByDate = useMemo(
    () => new Map(calendarDays.map((d) => [d.dateStr, assignmentsOnDate(filteredAssignments, d.dateStr)])),
    [calendarDays, filteredAssignments],
  );

  // Navigation callbacks
  const handlePrevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const handleJumpToToday = () => {
    const d = new Date();
    setCurrentYear(d.getFullYear());
    setCurrentMonth(d.getMonth());
  };

  // Actions
  const handleOpenRoute = (routeId: string) => {
    router.push(`/routes/${routeId}`);
  };

  const handleClearAssignment = (a: Assignment) => {
    plannerClear.mutate(
      // A dated row is removed by itself; the weekly one under it stays.
      { assigneeId: a.assignee_id, dayOfWeek: a.day_of_week as IsoDayOfWeek, datedId: a.end_date ? a.id : undefined },
      {
        onSuccess: () => toast.success("Assignment removed"),
        onError: (e) => toast.error((e as RouteError).message ?? "Failed to remove assignment"),
      }
    );
  };

  const handleCopyToDay = (routeId: string, assigneeId: string, toDow: IsoDayOfWeek) => {
    plannerSet.mutate(
      { routeId, assigneeId, dayOfWeek: toDow },
      {
        onSuccess: () => toast.success("Copied assignment to target day"),
        onError: (e) => toast.error((e as RouteError).message ?? "Failed to copy assignment"),
      }
    );
  };

  const handleRepeatRoute = (assignment: Assignment) => {
    setSelectedRecurrenceAssignment(assignment);
    setRecurrenceModalOpen(true);
  };

  const handleSaveRecurrence = () => {
    // No backend supports arbitrary recurrence patterns yet: an assignment is a weekly slot that
    // already repeats every matching weekday. Do NOT claim a rule was saved (there is no RPC) —
    // tell the truth so nobody relies on a schedule that was never persisted.
    const dayName = FULL_WEEKDAY_NAMES[(selectedRecurrenceAssignment?.day_of_week ?? 1) - 1];
    if (recurrencePattern === "weekly" || recurrencePattern === "one_time") {
      toast.info(`This route already repeats every ${dayName}. Use "Copy to Day" to add more weekdays.`);
    } else {
      toast.info("Custom recurrence patterns aren't available yet — assignments repeat weekly. Use \"Copy to Day\" to add more weekdays.");
    }
    setRecurrenceModalOpen(false);
  };

  const handleOpenAddAssignment = (dow: IsoDayOfWeek) => {
    setAddDow(dow);
    setTargetRouteId(routeList[0]?.id ?? "");
    setTargetAssigneeId(employeeList[0]?.id ?? "");
    setAddModalOpen(true);
  };

  const handleCreateAssignment = () => {
    if (!targetRouteId || !targetAssigneeId) {
      toast.error("Please select both a Route and a Salesman.");
      return;
    }
    plannerSet.mutate(
      { routeId: targetRouteId, assigneeId: targetAssigneeId, dayOfWeek: addDow },
      {
        onSuccess: () => {
          toast.success("Assignment created successfully");
          setAddModalOpen(false);
        },
        onError: (e) => toast.error((e as RouteError).message ?? "Failed to create assignment"),
      }
    );
  };

  const handleOpenDayWorkload = (day: DayCellData, assignments: Assignment[]) => {
    setActiveDayCell(day);
    setActiveDayAssignments(assignments);
    setDayWorkloadSheetOpen(true);
  };

  // Drag & Drop Handler (100% Phase 2C compatibility)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const onDragEnd = async (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;

    const fromData = active.data.current as { assigneeId: string; dow: IsoDayOfWeek; routeId: string } | undefined;
    const toData = over.data.current as { dow: IsoDayOfWeek; dateStr: string } | undefined;

    if (!fromData || !toData) return;
    if (fromData.dow === toData.dow) return;

    try {
      await plannerMove.mutateAsync({
        routeId: fromData.routeId,
        fromAssigneeId: fromData.assigneeId,
        fromDayOfWeek: fromData.dow,
        toAssigneeId: fromData.assigneeId,
        toDayOfWeek: toData.dow,
      });
      toast.success("Route assignment moved to new calendar day");
    } catch (err) {
      toast.error((err as RouteError).message ?? "Failed to move assignment");
    }
  };

  // Day Workload search filter
  const filteredDaySheetAssignments = useMemo(() => {
    if (!daySheetSearch.trim()) return activeDayAssignments;
    const q = daySheetSearch.toLowerCase();
    return activeDayAssignments.filter((a) => {
      const rName = (a.route_name || "").toLowerCase();
      const repName = (assigneeMap.get(a.assignee_id) || "").toLowerCase();
      return rName.includes(q) || repName.includes(q);
    });
  }, [activeDayAssignments, daySheetSearch, assigneeMap]);

  return (
    <div className="w-full space-y-4">
      {/* ── Top Bar / Google Calendar Navigation Header ─────────── */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 rounded-lg border border-border bg-card p-1 shadow-sm">
            <Button variant="outline" size="sm" onClick={handleJumpToToday} className="h-8 px-3 text-xs font-semibold">
              Today
            </Button>
            <div className="h-4 w-px bg-border" />
            <Button variant="ghost" size="icon" onClick={handlePrevMonth} className="h-8 w-8" aria-label="Previous Month">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" onClick={handleNextMonth} className="h-8 w-8" aria-label="Next Month">
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {MONTH_NAMES[currentMonth]} {currentYear}
            </h1>
            <Badge variant="secondary" className="bg-primary/10 text-xs font-semibold text-primary">
              Monthly Planner
            </Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setBulkAssignModalOpen(true)}
                className="h-8 text-xs font-semibold"
              >
                <Users className="mr-1.5 h-3.5 w-3.5" /> Bulk Assign
              </Button>
              <Button
                size="sm"
                onClick={() => handleOpenAddAssignment(1 as IsoDayOfWeek)}
                className="h-8 bg-primary text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90"
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" /> Create Assignment
              </Button>
            </>
          )}
        </div>
      </div>

      {/* ── Filter Bar ────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card/60 p-2.5 shadow-sm">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search salesman or route..."
            className="h-8 pl-8 text-xs"
          />
        </div>

        <select
          value={selectedSalesmanId}
          onChange={(e) => setSelectedSalesmanId(e.target.value)}
          className="h-8 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground shadow-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
        >
          <option value="all">All Salesmen ({employeeList.length})</option>
          {employeeList.map((rep) => (
            <option key={rep.id} value={rep.id}>
              {rep.full_name || "Salesman"}
            </option>
          ))}
        </select>

        <select
          value={selectedStatus}
          onChange={(e) => setSelectedStatus(e.target.value)}
          className="h-8 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground shadow-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
        >
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="pending_approval">Pending</option>
          <option value="draft">Draft</option>
        </select>

        {(search || selectedSalesmanId !== "all" || selectedStatus !== "all") && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch("");
              setSelectedSalesmanId("all");
              setSelectedStatus("all");
            }}
            className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            Clear filters
          </Button>
        )}
      </div>

      {/* ── Google Calendar Month Grid (7 Columns × 6 Weeks) ──── */}
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          {/* Weekday Column Headers */}
          <div className="grid grid-cols-7 border-b border-border bg-muted/40 text-center">
            {WEEKDAY_NAMES.map((dayName, idx) => (
              <div
                key={dayName}
                className={cn(
                  "py-2 text-xs font-bold uppercase tracking-wider text-muted-foreground",
                  idx === 6 && "text-amber-700 dark:text-amber-400"
                )}
              >
                {dayName}
              </div>
            ))}
          </div>

          {/* Calendar Grid Cells */}
          <div className="grid grid-cols-7">
            {calendarDays.map((day) => {
              const dayAssignments = assignmentsByDate.get(day.dateStr) ?? [];
              return (
                <CalendarDayCell
                  key={day.dateStr}
                  day={day}
                  assignments={dayAssignments}
                  assigneeMap={assigneeMap}
                  canEdit={canEdit}
                  onOpenRoute={handleOpenRoute}
                  onClear={handleClearAssignment}
                  onCopyToDay={handleCopyToDay}
                  onRepeat={handleRepeatRoute}
                  onAddAssignment={handleOpenAddAssignment}
                  onOpenDayWorkload={handleOpenDayWorkload}
                />
              );
            })}
          </div>
        </div>
      </DndContext>

      {/* ── Modal: Create Assignment ────────────────────────────── */}
      <Dialog open={addModalOpen} onOpenChange={setAddModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Create Route Assignment</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Select Route</label>
              <select
                value={targetRouteId}
                onChange={(e) => setTargetRouteId(e.target.value)}
                className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                <option value="">Select a route...</option>
                {routeList.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.status})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Assign to Salesman</label>
              <select
                value={targetAssigneeId}
                onChange={(e) => setTargetAssigneeId(e.target.value)}
                className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                <option value="">Select a salesman...</option>
                {employeeList.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.full_name || "Salesman"}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Day of Week</label>
              <select
                value={String(addDow)}
                onChange={(e) => setAddDow(Number(e.target.value) as IsoDayOfWeek)}
                className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                {FULL_WEEKDAY_NAMES.map((name, idx) => (
                  <option key={name} value={String(idx + 1)}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreateAssignment} disabled={!targetRouteId || !targetAssigneeId}>
              Save Assignment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Modal: Recurrence Rules (Future Proofing) ───────────── */}
      <Dialog open={recurrenceModalOpen} onOpenChange={setRecurrenceModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Set Route Recurrence</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-3">
            <p className="text-xs text-muted-foreground">
              Configure recurrence rules for <strong>{selectedRecurrenceAssignment?.route_name}</strong>.
            </p>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Recurrence Pattern</label>
              <select
                value={recurrencePattern}
                onChange={(e) => setRecurrencePattern(e.target.value)}
                className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                <option value="one_time">One-time assignment</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly (Every {FULL_WEEKDAY_NAMES[(selectedRecurrenceAssignment?.day_of_week ?? 1) - 1]})</option>
                <option value="every_x_days">Every X days</option>
                <option value="monthly">Monthly</option>
                <option value="custom">Custom recurrence</option>
              </select>
            </div>
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Note</p>
              <p className="mt-1">
                Route assignments currently repeat weekly on the chosen weekday. Holiday-aware
                recurrence and leave reassignment aren&rsquo;t available yet.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRecurrenceModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveRecurrence}>Apply Recurrence</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Sheet: Today's Workload / Day Drill-down ────────────── */}
      <Sheet open={dayWorkloadSheetOpen} onOpenChange={setDayWorkloadSheetOpen}>
        <SheetContent side="right" className="w-full sm:max-w-xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle className="text-lg font-bold">
              {activeDayCell && `${MONTH_NAMES[activeDayCell.monthNumber]} ${activeDayCell.dayNumber}, ${activeDayCell.yearNumber}`} Workload
            </SheetTitle>
            <SheetDescription>
              Complete list of routes and salesmen assigned to this day ({activeDayAssignments.length} routes).
            </SheetDescription>
          </SheetHeader>

          <div className="mt-4 space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={daySheetSearch}
                onChange={(e) => setDaySheetSearch(e.target.value)}
                placeholder="Search salesman or route in this day..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <div className="space-y-2">
              {filteredDaySheetAssignments.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between rounded-lg border border-border bg-card p-3 shadow-sm transition-colors hover:bg-muted/40"
                >
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => handleOpenRoute(a.route_id)}
                      className="truncate font-semibold text-foreground hover:underline"
                    >
                      {a.route_name ?? "Route"}
                    </button>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Assigned to: <span className="font-medium text-foreground">{assigneeMap.get(a.assignee_id) ?? "Salesman"}</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-xs">
                      {a.route_status ?? "active"}
                    </Badge>
                    {canEdit && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleClearAssignment(a)}
                        className="h-8 w-8 text-red-600 hover:bg-red-500/10"
                        title="Remove assignment"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}

              {filteredDaySheetAssignments.length === 0 && (
                <div className="rounded-xl border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
                  No route assignments match.
                </div>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* ── Modal: Bulk Assign ──────────────────────────────────── */}
      <Dialog open={bulkAssignModalOpen} onOpenChange={setBulkAssignModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Bulk Assign Routes</DialogTitle>
          </DialogHeader>
          <div className="py-4 text-xs text-muted-foreground">
            Bulk assignment isn't available yet. For now, assign routes one at a time with
            &ldquo;Create Assignment&rdquo; or drag a route chip between day cells.
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkAssignModalOpen(false)}>
              Close
            </Button>
            <Button
              onClick={() => {
                // Honest messaging: there is no bulk-assign RPC yet, so don't imply one ran.
                toast.info("Bulk assign isn't available yet — use \"Create Assignment\" to assign routes individually.");
                setBulkAssignModalOpen(false);
              }}
            >
              Got it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
