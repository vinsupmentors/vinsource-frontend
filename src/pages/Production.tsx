import React, { Fragment, useEffect, useState, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { RootState } from '@/store';
import api, { BASE_URL } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { useModuleAccess } from '@/hooks/useModuleAccess';
import * as XLSX from 'xlsx';
import AdvancedFilter, { evalFilter, countConditions, emptyTree, type FilterField, type FilterGroup } from '@/components/AdvancedFilter';
import {
  Lock, Plus, X, Users, BookOpen, CalendarRange, ChevronDown, ChevronRight,
  GraduationCap, PlayCircle, CalendarClock, Search, Upload, Pencil, ChevronLeft, Download, Trash2, UserPlus,
  FileText, ClipboardList, ListChecks, Star, Type as TypeIcon, CheckSquare, BarChart3, Mail, NotebookPen,
  BadgeCheck, CheckCircle2, XCircle, QrCode, ExternalLink, Loader2, ShieldAlert, Rocket, Smartphone,
} from 'lucide-react';

// Files uploaded by the backend (project submissions, student photos/aadhar) come back as
// relative paths like "/uploads/...". A bare <a href> resolves those against the frontend's
// own origin, not the API, which is why the link re-opens the app instead of the file.
// Absolute URLs (e.g. a pasted link submission) are left untouched.
const fileUrl = (path: string) => (/^https?:\/\//i.test(path) ? path : `${BASE_URL}${path}`);

// Proctoring violation types recorded during an online test attempt — face
// presence/count/orientation checks (not literal gaze tracking), plus the
// original tab-switch check. See OnlineTestViolationSnapshot on the backend.
const VIOLATION_TYPE_LABEL: Record<'TAB_SWITCH' | 'NO_FACE' | 'MULTIPLE_FACES' | 'LOOKING_AWAY', string> = {
  TAB_SWITCH: 'Tab switch',
  NO_FACE: 'Face not visible',
  MULTIPLE_FACES: 'Multiple people',
  LOOKING_AWAY: 'Looking away',
};

// ── Types (mirrors backend production.controller.ts) ───────────────────────
type EmployeeLite = { id: string; firstName: string; lastName: string; employeeCode?: string; department?: { name: string } | null; status?: string };

type AcademyModule = {
  id: string; courseId: string; order: number; title: string;
  hours?: number | null; dayRange?: string | null; topics?: string | null; curriculum?: string;
};
type AcademyCourse = {
  id: string; name: string; description?: string | null; totalHours?: number | null;
  isCustom: boolean; isActive: boolean; modules: AcademyModule[]; _count?: { schedules: number };
};

type BatchStatus = 'UPCOMING' | 'ONGOING' | 'COMPLETED' | 'CANCELLED';
type BatchTiming = 'MORNING' | 'AFTERNOON' | 'EVENING';
type DayPattern = 'MON_SAT' | 'MON_FRI' | 'SAT_SUN' | 'SUNDAY_ONLY';
type DeliveryMode = 'ONLINE' | 'OFFLINE' | 'HYBRID';

type TrainerAssignment = { id: string; trainerId: string; trainer: EmployeeLite };
type BatchCourseSchedule = {
  id: string; code?: string | null; batchId: string; courseId: string; timing: BatchTiming; dayPattern: DayPattern;
  mode: DeliveryMode; startDate: string; endDate?: string | null; capacity?: number | null;
  onlineCapacity?: number | null; offlineCapacity?: number | null; status: BatchStatus;
  startTime?: string | null; endTime?: string | null; openForOnboarding?: boolean;
  course: { id: string; name: string }; trainers: TrainerAssignment[]; _count?: { enrollments: number };
};
type Batch = {
  id: string; code: string; status: BatchStatus; startDate: string; endDate?: string | null;
  createdBy?: EmployeeLite | null; schedules: BatchCourseSchedule[];
};

type StudentTrack = 'JRP' | 'IOP' | 'PAP' | 'PT';
type StudentStatus = 'ENROLLED' | 'ONBOARDED' | 'ACTIVE' | 'INACTIVE' | 'COMPLETED' | 'IN_PLACEMENT' | 'PLACED' | 'BATCH_TRANSFER';
type EnrollmentStatus = 'ACTIVE' | 'COMPLETED' | 'DROPPED';
type StudentBatchEnrollment = {
  id: string; studentId: string; scheduleId: string; status: EnrollmentStatus;
  schedule: { id: string; course: { name: string }; batch: { code: string } };
};
// Internal trainer opinion per course — certificate eligibility, placement
// readiness, JRP→IOP recommendation. Previously visible only in the Trainer
// Portal; now surfaced to the Production Manager.
type TrainerFeedback = {
  id: string; courseId: string;
  performanceRating?: number | null; placementReadinessNote?: string | null;
  jrpToIopRecommended?: boolean | null; certificateEligible: boolean;
  course: { id: string; name: string };
  trainer?: { id: string; firstName: string; lastName: string } | null;
  updatedAt: string;
};
// Student-visible module-wise feedback (already shown on the Rank Card) —
// surfaced here too so the PM doesn't have to drill into the Student Report.
type ModuleFeedbackLite = {
  id: string; moduleId: string; rating?: number | null; comments: string;
  module: { id: string; title: string };
  trainer?: { id: string; firstName: string; lastName: string } | null;
  updatedAt: string;
};
type Student = {
  id: string; studentCode: string; firstName: string; lastName: string; email?: string | null;
  phone: string; track: StudentTrack; status: StudentStatus; movedToPlacementAt?: string | null;
  enrollments: StudentBatchEnrollment[];
  trainerFeedbacks?: TrainerFeedback[];
  moduleFeedbacks?: ModuleFeedbackLite[];
  deletionRequestedAt?: string | null;
  deletionReason?: string | null;
  deletionRequestedBy?: { id: string; firstName: string; lastName: string; employeeCode?: string } | null;
  skillAdvisor?: { id: string; firstName: string; lastName: string; employeeCode?: string } | null;
};

type Stats = { ongoingBatches: number; upcomingBatches: number; totalStudents: number; activeStudents: number };

const BATCH_STATUSES: BatchStatus[] = ['UPCOMING', 'ONGOING', 'COMPLETED', 'CANCELLED'];
const BATCH_STATUS_COLOR: Record<BatchStatus, string> = {
  UPCOMING: 'bg-blue-100 text-blue-700', ONGOING: 'bg-green-100 text-green-700',
  COMPLETED: 'bg-gray-100 text-gray-700', CANCELLED: 'bg-red-100 text-red-700',
};
const TIMINGS: BatchTiming[] = ['MORNING', 'AFTERNOON', 'EVENING'];
const DAY_PATTERNS: { value: DayPattern; label: string }[] = [
  { value: 'MON_SAT', label: 'Mon – Sat' }, { value: 'MON_FRI', label: 'Mon – Fri' }, { value: 'SAT_SUN', label: 'Sat – Sun' }, { value: 'SUNDAY_ONLY', label: 'Sunday only' },
];
const MODES: DeliveryMode[] = ['ONLINE', 'OFFLINE', 'HYBRID'];
const TRACKS: StudentTrack[] = ['JRP', 'IOP', 'PAP', 'PT'];
const TRACK_LABEL: Record<StudentTrack, string> = {
  JRP: 'JRP — Job Readiness', IOP: 'IOP — Interview Opportunities', PAP: 'PAP — Placement Assurance',
  PT: 'PT — Placement Training (direct)',
};
const STUDENT_STATUSES: StudentStatus[] = ['ENROLLED', 'ONBOARDED', 'ACTIVE', 'INACTIVE', 'COMPLETED', 'IN_PLACEMENT', 'PLACED', 'BATCH_TRANSFER'];
const STUDENT_STATUS_LABEL: Record<StudentStatus, string> = {
  ENROLLED: 'Enrolled', ONBOARDED: 'Onboarded', ACTIVE: 'Active', INACTIVE: 'Inactive',
  COMPLETED: 'Completed', IN_PLACEMENT: 'In Placement Pool', PLACED: 'Placed', BATCH_TRANSFER: 'Batch Transfer',
};
const STUDENT_STATUS_COLOR: Record<StudentStatus, string> = {
  ENROLLED: 'bg-sky-100 text-sky-700', ONBOARDED: 'bg-blue-100 text-blue-700', ACTIVE: 'bg-green-100 text-green-700',
  INACTIVE: 'bg-red-100 text-red-700',
  COMPLETED: 'bg-amber-100 text-amber-700', IN_PLACEMENT: 'bg-indigo-100 text-indigo-700',
  PLACED: 'bg-purple-100 text-purple-700', BATCH_TRANSFER: 'bg-orange-100 text-orange-700',
};
const ENROLLMENT_STATUSES: EnrollmentStatus[] = ['ACTIVE', 'COMPLETED', 'DROPPED'];

// ── Projects / Feedback Forms / Online Tests (PM authoring) ────────────────
type ModuleLite = { id: string; title: string; order: number; courseId: string };
type Project = {
  id: string; moduleId: string; title: string; description?: string | null; resourceUrl: string; createdAt: string;
  isCapstone: boolean;
  module: ModuleLite;
  createdBy?: { id: string; firstName: string; lastName: string } | null;
  _count?: { releases: number };
};
type FeedbackQuestionType = 'RATING' | 'TEXT' | 'MCQ';
const FEEDBACK_TYPES: { value: FeedbackQuestionType; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { value: 'RATING', label: 'Rating', icon: Star },
  { value: 'TEXT', label: 'Text', icon: TypeIcon },
  { value: 'MCQ', label: 'Multiple Choice', icon: CheckSquare },
];
type FeedbackFormQuestion = {
  id?: string; order: number; type: FeedbackQuestionType; prompt: string; options?: string[] | null; required: boolean;
};
type FeedbackForm = {
  id: string; moduleId: string; title: string; createdAt: string;
  module: ModuleLite; questions: FeedbackFormQuestion[]; _count?: { releases: number };
};
type OnlineTestQuestion = {
  id: string; order: number; prompt: string; options: string[]; correctIndex: number; marks: number;
};
type OnlineTest = {
  id: string; moduleId: string; title: string; durationMinutes: number; createdAt: string;
  module: ModuleLite;
  createdBy?: { id: string; firstName: string; lastName: string } | null;
  _count?: { questions: number; releases: number };
  questions?: OnlineTestQuestion[];
};

// Placement Training — standalone content, not tied to any course/module.
type PlacementProject = {
  id: string; title: string; description?: string | null; resourceUrl: string; createdAt: string;
  createdBy?: { id: string; firstName: string; lastName: string } | null;
  _count?: { releases: number };
};
type PlacementTest = {
  id: string; title: string; durationMinutes: number; createdAt: string;
  createdBy?: { id: string; firstName: string; lastName: string } | null;
  _count?: { questions: number; releases: number };
  questions?: OnlineTestQuestion[];
};

function flattenModules(courses: AcademyCourse[]): (ModuleLite & { courseName: string })[] {
  return courses.flatMap((c) => c.modules.map((m) => ({ ...m, courseId: c.id, courseName: c.name })));
}

// Buckets a flat list (projects / feedback forms / online tests — anything
// with a moduleId) into one section per module of the given (course-scoped)
// module list, in module order. Every module is included even with zero
// items, so gaps ("this module has no project yet") are visible rather than
// the module silently disappearing from the list.
function groupByModule<T extends { moduleId: string }>(
  items: T[],
  modules: (ModuleLite & { courseName: string })[],
): { module: ModuleLite & { courseName: string }; items: T[] }[] {
  return [...modules]
    .sort((a, b) => a.order - b.order)
    .map((m) => ({ module: m, items: items.filter((i) => i.moduleId === m.id) }));
}

function errMsg(err: unknown, fallback: string) {
  const e = err as { response?: { data?: { message?: string } } };
  return e.response?.data?.message || fallback;
}

type Tab = 'courses' | 'batches' | 'students' | 'content' | 'placement-training' | 'portfolios' | 'reports' | 'deletion-requests' | 'device-requests' | 'double-enrollments';
const VALID_TABS: Tab[] = ['courses', 'batches', 'students', 'content', 'placement-training', 'portfolios', 'reports', 'deletion-requests', 'device-requests', 'double-enrollments'];
const TABS: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'courses', label: 'Courses', icon: BookOpen },
  { id: 'batches', label: 'Batches & Schedules', icon: CalendarRange },
  { id: 'students', label: 'Students', icon: GraduationCap },
  { id: 'content', label: 'Projects / Feedback / Tests', icon: FileText },
  { id: 'placement-training', label: 'Placement Training', icon: Rocket },
  { id: 'portfolios', label: 'Portfolio Approvals', icon: BadgeCheck },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
];
// Admin/Super Admin/Manager only — appended conditionally at render time,
// not part of the base TABS array so other roles never even see it exists.
const DELETION_REQUESTS_TAB: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> } =
  { id: 'deletion-requests', label: 'Deletion Requests', icon: ShieldAlert };
// Same audience: approving a student's switch to a new login device.
const DEVICE_REQUESTS_TAB: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> } =
  { id: 'device-requests', label: 'Device Requests', icon: Smartphone };

const DOUBLE_ENROLL_TAB: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> } =
  { id: 'double-enrollments', label: 'Double Enrollments', icon: Users };

export default function ProductionPage() {
  const { modules, loaded, hasModule } = useModuleAccess();
  const level = modules.PRODUCTION_TRAINING;
  const canEdit = hasModule('PRODUCTION_TRAINING', 'EDIT');
  const role = useSelector((s: RootState) => s.auth.user?.role);
  // Who can approve/reject student deletion requests — kept in sync with the
  // requireRole(...) list on the approve-delete/cancel-delete-request routes.
  const canApproveDeletions = role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'MANAGER';
  const visibleTabs = canApproveDeletions ? [...TABS, DOUBLE_ENROLL_TAB, DELETION_REQUESTS_TAB, DEVICE_REQUESTS_TAB] : TABS;

  const [searchParams, setSearchParams] = useSearchParams();
  const tabFromUrl = searchParams.get('tab') as Tab | null;
  const [tab, setTabState] = useState<Tab>(tabFromUrl && VALID_TABS.includes(tabFromUrl) ? tabFromUrl : 'courses');
  const setTab = (t: Tab) => { setTabState(t); setSearchParams({ tab: t }, { replace: true }); };
  useEffect(() => {
    if (tabFromUrl && VALID_TABS.includes(tabFromUrl) && tabFromUrl !== tab) setTabState(tabFromUrl);
  }, [tabFromUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const [stats, setStats] = useState<Stats | null>(null);
  const [employees, setEmployees] = useState<EmployeeLite[]>([]);
  const [error, setError] = useState('');

  const [courses, setCourses] = useState<AcademyCourse[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loading, setLoading] = useState(true);
  const [studentsRefreshKey, setStudentsRefreshKey] = useState(0);
  const bumpStudents = () => setStudentsRefreshKey((k) => k + 1);

  const [showAddCourse, setShowAddCourse] = useState(false);
  const [showAddBatch, setShowAddBatch] = useState(false);
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [showEnroll, setShowEnroll] = useState(false);
  const [showBulkEnroll, setShowBulkEnroll] = useState(false);

  const fetchStats = useCallback(async () => {
    try { const res = await api.get('/api/production/stats'); setStats(res.data.data); } catch { /* ignore */ }
  }, []);

  const fetchTab = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (tab === 'courses' || tab === 'content') {
        const res = await api.get('/api/production/courses');
        setCourses(res.data.data);
      } else if (tab === 'batches') {
        const res = await api.get('/api/production/batches');
        setBatches(res.data.data);
      }
      // Students tab fetches its own paginated/filtered data internally.
    } catch (err) {
      setError(errMsg(err, 'Failed to load data'));
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => { if (level) { fetchTab(); fetchStats(); } }, [level, fetchTab, fetchStats]);
  useEffect(() => {
    if (!level) return;
    api
      .get('/api/employees', { params: { limit: 500 } })
      .then((res) => {
        const all: EmployeeLite[] = res.data.data;
        // Restrict trainer selection to the Production team only. There are
        // duplicate "Production" department rows in the DB, so match by name
        // rather than a single departmentId. Include everyone except
        // resigned/terminated staff — most of the Production team is still
        // ON_PROBATION, not ACTIVE, so don't filter on status.
        const productionOnly = all.filter(
          (e) =>
            e.department?.name?.toLowerCase().includes('production') &&
            e.status !== 'TERMINATED' &&
            e.status !== 'RESIGNED'
        );
        setEmployees(productionOnly);
      })
      .catch(() => setEmployees([]));
  }, [level]);

  if (loaded && !level) {
    return (
      <div className="flex flex-col items-center justify-center h-64 text-center gap-3">
        <Lock className="w-8 h-8 text-muted-foreground/40" />
        <div>
          <p className="font-semibold">No access to Production (Training)</p>
          <p className="text-sm text-muted-foreground">Ask someone with Master Control to grant you access to this module.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold">Production (Training)</h1>
          <p className="text-muted-foreground text-sm">Courses, batches, trainers, and student tracks (JRP / IOP / PAP)</p>
        </div>
        {canEdit && tab !== 'content' && tab !== 'placement-training' && tab !== 'reports' && tab !== 'portfolios' && tab !== 'deletion-requests' && tab !== 'double-enrollments' && tab !== 'device-requests' && (
          <button
            onClick={() => (tab === 'courses' ? setShowAddCourse(true) : tab === 'batches' ? setShowAddBatch(true) : setShowAddStudent(true))}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700"
          >
            <Plus className="w-4 h-4" /> {tab === 'courses' ? 'New Course' : tab === 'batches' ? 'New Batch' : 'New Student'}
          </button>
        )}
      </div>

      {error && <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-4 py-3">{error}</div>}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard icon={PlayCircle} label="Ongoing Batches" value={stats?.ongoingBatches ?? 0} />
        <StatCard icon={CalendarClock} label="Upcoming Batches" value={stats?.upcomingBatches ?? 0} />
        <StatCard icon={Users} label="Total Students" value={stats?.totalStudents ?? 0} />
        <StatCard icon={GraduationCap} label="Active Students" value={stats?.activeStudents ?? 0} />
      </div>

      <div className="flex items-center gap-1 border-b">
        {visibleTabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                tab === t.id ? 'border-blue-600 text-blue-600' : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="w-4 h-4" /> {t.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : tab === 'courses' ? (
        <CoursesTab courses={courses} canEdit={canEdit} setError={setError} refresh={fetchTab} />
      ) : tab === 'batches' ? (
        <BatchesTab batches={batches} employees={employees} canEdit={canEdit} setError={setError} refresh={() => { fetchTab(); fetchStats(); }} />
      ) : tab === 'content' ? (
        <ContentTab courses={courses} canEdit={canEdit} setError={setError} />
      ) : tab === 'placement-training' ? (
        <PlacementTrainingTab canEdit={canEdit} setError={setError} />
      ) : tab === 'portfolios' ? (
        <PortfoliosTab canEdit={canEdit} setError={setError} />
      ) : tab === 'reports' ? (
        <ReportsTab canEdit={canEdit} setError={setError} />
      ) : tab === 'deletion-requests' ? (
        <DeletionRequestsTab setError={setError} />
      ) : tab === 'device-requests' ? (
        <DeviceRequestsTab setError={setError} />
      ) : tab === 'double-enrollments' ? (
        <DoubleEnrollmentsTab setError={setError} />
      ) : (
        <StudentsTab
          canEdit={canEdit}
          setError={setError}
          refresh={() => { bumpStudents(); fetchStats(); }}
          refreshKey={studentsRefreshKey}
          batches={batches.length ? batches : undefined}
          onEnroll={() => setShowEnroll(true)}
          onBulkEnroll={() => setShowBulkEnroll(true)}
        />
      )}

      {showAddCourse && (
        <AddCourseModal onClose={() => setShowAddCourse(false)} setError={setError} onSaved={() => { setShowAddCourse(false); fetchTab(); }} />
      )}
      {showAddBatch && (
        <AddBatchModal onClose={() => setShowAddBatch(false)} setError={setError} onSaved={() => { setShowAddBatch(false); fetchTab(); fetchStats(); }} />
      )}
      {showAddStudent && (
        <AddStudentModal onClose={() => setShowAddStudent(false)} setError={setError} onSaved={() => { setShowAddStudent(false); bumpStudents(); fetchStats(); }} />
      )}
      {showEnroll && (
        <EnrollStudentModal
          onClose={() => setShowEnroll(false)}
          setError={setError}
          onSaved={() => { setShowEnroll(false); bumpStudents(); }}
        />
      )}
      {showBulkEnroll && (
        <BulkEnrollModal
          onClose={() => setShowBulkEnroll(false)}
          setError={setError}
          onSaved={() => { setShowBulkEnroll(false); bumpStudents(); }}
        />
      )}
    </div>
  );
}

function StatCard({ icon: Icon, label, value }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string | number }) {
  return (
    <div className="bg-card border rounded-xl p-4 flex items-center gap-3">
      <div className="w-9 h-9 rounded-lg bg-purple-100 flex items-center justify-center flex-shrink-0">
        <Icon className="w-4 h-4 text-purple-600" />
      </div>
      <div>
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="text-lg font-bold">{value}</p>
      </div>
    </div>
  );
}

// ── COURSES TAB ──────────────────────────────────────────────────────────────
function CoursesTab({ courses, canEdit, setError, refresh }: {
  courses: AcademyCourse[]; canEdit: boolean; setError: (s: string) => void; refresh: () => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showAddModule, setShowAddModule] = useState<string | null>(null);
  const [editingModule, setEditingModule] = useState<AcademyModule | null>(null);
  const [materialsFor, setMaterialsFor] = useState<AcademyCourse | null>(null);
  const [editingCourse, setEditingCourse] = useState<AcademyCourse | null>(null);

  const toggleActive = async (course: AcademyCourse) => {
    try {
      await api.put(`/api/production/courses/${course.id}`, { isActive: !course.isActive });
      refresh();
    } catch (err) { setError(errMsg(err, 'Failed to update course')); }
  };

  return (
    <div className="space-y-3">
      {courses.length === 0 && <div className="text-center text-muted-foreground py-8">No courses yet</div>}
      {courses.map((c) => (
        <div key={c.id} className="bg-card border rounded-xl overflow-hidden">
          <button
            onClick={() => setExpanded(expanded === c.id ? null : c.id)}
            className="w-full flex items-center justify-between px-4 py-3 hover:bg-muted/30"
          >
            <div className="flex items-center gap-3 text-left">
              {expanded === c.id ? <ChevronDown className="w-4 h-4 flex-shrink-0" /> : <ChevronRight className="w-4 h-4 flex-shrink-0" />}
              <div>
                <p className="font-medium flex items-center gap-2">
                  {c.name}
                  {c.isCustom && <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">Custom</span>}
                  {!c.isActive && <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">Inactive</span>}
                </p>
                {c.description && <p className="text-xs text-muted-foreground mt-0.5">{c.description}</p>}
              </div>
            </div>
            <div className="text-xs text-muted-foreground flex items-center gap-4 flex-shrink-0">
              <span>{c.modules.length} module{c.modules.length !== 1 ? 's' : ''}</span>
              {c.totalHours != null && <span>{c.totalHours}h</span>}
              <span>{c._count?.schedules ?? 0} schedule(s)</span>
            </div>
          </button>

          {expanded === c.id && (
            <div className="border-t px-4 py-3 space-y-2 bg-muted/10">
              {canEdit && (
                <div className="flex justify-end gap-2 pb-1">
                  <button onClick={() => setEditingCourse(c)} className="text-xs px-2 py-1 border rounded-lg hover:bg-muted/50 flex items-center gap-1">
                    <Pencil className="w-3 h-3" /> Edit Course
                  </button>
                  <button onClick={() => toggleActive(c)} className="text-xs px-2 py-1 border rounded-lg hover:bg-muted/50">
                    {c.isActive ? 'Mark Inactive' : 'Mark Active'}
                  </button>
                  <button onClick={() => setShowAddModule(c.id)} className="text-xs px-2 py-1 border rounded-lg hover:bg-muted/50 flex items-center gap-1">
                    <Plus className="w-3 h-3" /> Add Module
                  </button>
                  <button onClick={() => setMaterialsFor(c)} className="text-xs px-2 py-1 border rounded-lg hover:bg-muted/50 flex items-center gap-1">
                    <BookOpen className="w-3 h-3" /> Materials
                  </button>
                </div>
              )}
              {c.modules.length === 0 ? (
                <p className="text-sm text-muted-foreground py-2">No modules yet.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs uppercase text-muted-foreground">
                    <tr><th className="py-1 pr-2">#</th><th className="py-1 pr-2">Title</th><th className="py-1 pr-2">Hours</th><th className="py-1 pr-2">Days</th>{canEdit && <th className="py-1" />}</tr>
                  </thead>
                  <tbody className="divide-y">
                    {[...c.modules].sort((a, b) => (a.curriculum === b.curriculum ? a.order - b.order : a.curriculum === 'V2' ? -1 : 1)).map((m, i, arr) => (
                      <Fragment key={m.id}>
                        {(i === 0 || arr[i - 1].curriculum !== m.curriculum) && arr.some((x) => x.curriculum === 'V2') && arr.some((x) => x.curriculum !== 'V2') && (
                          <tr className="bg-muted/40">
                            <td colSpan={canEdit ? 5 : 4} className="py-1 px-2 text-xs font-semibold text-muted-foreground">
                              {m.curriculum === 'V2' ? 'Vinsup 2.0 curriculum — Batch 19 and later' : 'Original curriculum — batches before 19'}
                            </td>
                          </tr>
                        )}
                      <tr>
                        <td className="py-1.5 pr-2">{m.order}</td>
                        <td className="py-1.5 pr-2">{m.title}</td>
                        <td className="py-1.5 pr-2 text-muted-foreground">{m.hours ?? '—'}</td>
                        <td className="py-1.5 pr-2 text-muted-foreground">{m.dayRange ?? '—'}</td>
                        {canEdit && (
                          <td className="py-1.5">
                            <button onClick={() => setEditingModule(m)} className="text-xs text-blue-600 hover:underline">Edit</button>
                          </td>
                        )}
                      </tr>
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      ))}

      {showAddModule && (
        <AddModuleModal courseId={showAddModule} nextOrder={(courses.find((c) => c.id === showAddModule)?.modules.length ?? 0) + 1}
          onClose={() => setShowAddModule(null)} setError={setError} onSaved={() => { setShowAddModule(null); refresh(); }} />
      )}
      {editingModule && (
        <EditModuleModal module={editingModule} onClose={() => setEditingModule(null)} setError={setError} onSaved={() => { setEditingModule(null); refresh(); }} />
      )}
      {materialsFor && (
        <CourseMaterialsModal course={materialsFor} onClose={() => setMaterialsFor(null)} setError={setError} />
      )}
      {editingCourse && (
        <EditCourseModal course={editingCourse} onClose={() => setEditingCourse(null)} setError={setError} onSaved={() => { setEditingCourse(null); refresh(); }} />
      )}
    </div>
  );
}

// ── COURSE MATERIALS ─────────────────────────────────────────────────────────
type CourseMaterialRow = {
  id: string; moduleId?: string | null; title: string; type: 'FILE' | 'LINK' | 'VIDEO'; url: string; notes?: string | null;
  module?: { id: string; order: number; title: string } | null;
};

function CourseMaterialsModal({ course, onClose, setError }: {
  course: AcademyCourse; onClose: () => void; setError: (s: string) => void;
}) {
  const [materials, setMaterials] = useState<CourseMaterialRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState('');
  const [moduleId, setModuleId] = useState('');
  const [link, setLink] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const load = () => {
    api.get(`/api/production/courses/${course.id}/materials`)
      .then((r) => setMaterials(r.data.data || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  };
  useEffect(load, [course.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async () => {
    if (!title.trim()) { setError('Material title is required'); return; }
    if (!file && !link.trim()) { setError('Choose a file or paste a link'); return; }
    setSaving(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('title', title);
      if (moduleId) fd.append('moduleId', moduleId);
      if (file) fd.append('file', file);
      else {
        fd.append('url', link.trim());
        fd.append('type', /youtube\.com|youtu\.be|vimeo\.com|drive\.google\.com\/.*video/i.test(link) ? 'VIDEO' : 'LINK');
      }
      await api.post(`/api/production/courses/${course.id}/materials`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setTitle(''); setLink(''); setFile(null); setModuleId('');
      load();
    } catch (err) { setError(errMsg(err, 'Failed to add material')); } finally { setSaving(false); }
  };

  const remove = async (m: CourseMaterialRow) => {
    if (!confirm(`Remove "${m.title}"?`)) return;
    try { await api.delete(`/api/production/materials/${m.id}`); load(); }
    catch (err) { setError(errMsg(err, 'Failed to remove material')); }
  };

  return (
    <Modal title={`Study Materials — ${course.name}`} onClose={onClose}>
      <div className="space-y-4 max-h-[65vh] overflow-y-auto pr-1">
        <p className="text-xs text-muted-foreground">
          Everything added here is visible to enrolled students <b>from day one</b> in their Course Content page.
        </p>

        {/* Add form */}
        <div className="border rounded-lg p-3 space-y-2 bg-muted/10">
          <input className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Title * (e.g. Module 1 — Slides)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <select className="w-full px-3 py-2 border rounded-lg text-sm" value={moduleId} onChange={(e) => setModuleId(e.target.value)}>
            <option value="">General (whole course)</option>
            {course.modules.map((m) => <option key={m.id} value={m.id}>Module {m.order} — {m.title}</option>)}
          </select>
          <div className="flex items-center gap-2">
            <input type="file" className="text-xs flex-1"
              accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.md,.jpg,.jpeg,.png,.webp,.zip"
              onChange={(e) => { setFile(e.target.files?.[0] || null); if (e.target.files?.[0]) setLink(''); }} />
            <span className="text-[11px] text-muted-foreground">or</span>
            <input className="flex-1 px-3 py-2 border rounded-lg text-sm" placeholder="https:// link (doc / video)" value={link}
              onChange={(e) => { setLink(e.target.value); if (e.target.value) setFile(null); }} />
          </div>
          <button onClick={add} disabled={saving} className="w-full py-2 text-sm font-medium bg-primary text-primary-foreground rounded-lg hover:opacity-90 disabled:opacity-50">
            {saving ? 'Adding…' : 'Add Material'}
          </button>
        </div>

        {/* List */}
        {loading ? (
          <p className="text-sm text-muted-foreground text-center py-4">Loading…</p>
        ) : materials.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">No materials yet.</p>
        ) : (
          <div className="divide-y border rounded-lg">
            {materials.map((m) => (
              <div key={m.id} className="flex items-center gap-3 px-3 py-2">
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${m.type === 'FILE' ? 'bg-blue-100 text-blue-700' : m.type === 'VIDEO' ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}`}>
                  {m.type}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{m.title}</p>
                  <p className="text-[11px] text-muted-foreground">{m.module ? `Module ${m.module.order} — ${m.module.title}` : 'General'}</p>
                </div>
                <a href={fileUrl(m.url)} target="_blank" rel="noreferrer" className="text-xs text-blue-600 hover:underline">Open</a>
                <button onClick={() => remove(m)} className="text-xs text-red-500 hover:underline">Remove</button>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="flex justify-end pt-3">
        <button onClick={onClose} className="px-4 py-2 text-sm border rounded-lg hover:bg-muted/50">Close</button>
      </div>
    </Modal>
  );
}

function AddCourseModal({ onClose, setError, onSaved }: { onClose: () => void; setError: (s: string) => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: '', description: '', totalHours: '', isCustom: false });
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!form.name) { setError('Course name is required'); return; }
    setSaving(true);
    setError('');
    try {
      await api.post('/api/production/courses', { ...form, totalHours: form.totalHours || undefined });
      onSaved();
    } catch (err) { setError(errMsg(err, 'Failed to create course')); } finally { setSaving(false); }
  };

  return (
    <Modal title="New Course" onClose={onClose}>
      <div className="space-y-3">
        <input className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Course Name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <textarea className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Description" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <input type="number" className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Total Hours" value={form.totalHours} onChange={(e) => setForm({ ...form, totalHours: e.target.value })} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.isCustom} onChange={(e) => setForm({ ...form, isCustom: e.target.checked })} />
          Custom course (modules added later)
        </label>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Create" />
    </Modal>
  );
}

function EditCourseModal({ course, onClose, setError, onSaved }: {
  course: AcademyCourse; onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [form, setForm] = useState({
    name: course.name,
    description: course.description ?? '',
    totalHours: course.totalHours != null ? String(course.totalHours) : '',
    isCustom: course.isCustom,
  });
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!form.name) { setError('Course name is required'); return; }
    setSaving(true);
    setError('');
    try {
      await api.put(`/api/production/courses/${course.id}`, { ...form, totalHours: form.totalHours || undefined });
      onSaved();
    } catch (err) { setError(errMsg(err, 'Failed to update course')); } finally { setSaving(false); }
  };

  return (
    <Modal title="Edit Course" onClose={onClose}>
      <div className="space-y-3">
        <input className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Course Name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <textarea className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Description" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <input type="number" className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Total Hours" value={form.totalHours} onChange={(e) => setForm({ ...form, totalHours: e.target.value })} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.isCustom} onChange={(e) => setForm({ ...form, isCustom: e.target.checked })} />
          Custom course (modules added later)
        </label>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Save" />
    </Modal>
  );
}

function AddModuleModal({ courseId, nextOrder, onClose, setError, onSaved }: {
  courseId: string; nextOrder: number; onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [form, setForm] = useState({ order: String(nextOrder), title: '', hours: '', dayRange: '', topics: '' });
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!form.title) { setError('Module title is required'); return; }
    setSaving(true);
    setError('');
    try {
      await api.post(`/api/production/courses/${courseId}/modules`, { ...form, hours: form.hours || undefined });
      onSaved();
    } catch (err) { setError(errMsg(err, 'Failed to add module')); } finally { setSaving(false); }
  };

  return (
    <Modal title="Add Module" onClose={onClose}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <input type="number" className="w-24 px-3 py-2 border rounded-lg text-sm" placeholder="Order" value={form.order} onChange={(e) => setForm({ ...form, order: e.target.value })} />
          <input className="flex-1 px-3 py-2 border rounded-lg text-sm" placeholder="Module Title *" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </div>
        <div className="flex gap-2">
          <input type="number" className="w-1/2 px-3 py-2 border rounded-lg text-sm" placeholder="Hours" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} />
          <input className="w-1/2 px-3 py-2 border rounded-lg text-sm" placeholder="Day Range (e.g. Day 1-3)" value={form.dayRange} onChange={(e) => setForm({ ...form, dayRange: e.target.value })} />
        </div>
        <textarea className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Topics covered" rows={2} value={form.topics} onChange={(e) => setForm({ ...form, topics: e.target.value })} />
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Add" />
    </Modal>
  );
}

function EditModuleModal({ module, onClose, setError, onSaved }: { module: AcademyModule; onClose: () => void; setError: (s: string) => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    order: String(module.order), title: module.title, hours: module.hours != null ? String(module.hours) : '',
    dayRange: module.dayRange ?? '', topics: module.topics ?? '',
  });
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!form.title) { setError('Module title is required'); return; }
    setSaving(true);
    setError('');
    try {
      await api.put(`/api/production/modules/${module.id}`, { ...form, hours: form.hours || undefined });
      onSaved();
    } catch (err) { setError(errMsg(err, 'Failed to update module')); } finally { setSaving(false); }
  };

  return (
    <Modal title="Edit Module" onClose={onClose}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <input type="number" className="w-24 px-3 py-2 border rounded-lg text-sm" placeholder="Order" value={form.order} onChange={(e) => setForm({ ...form, order: e.target.value })} />
          <input className="flex-1 px-3 py-2 border rounded-lg text-sm" placeholder="Module Title *" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </div>
        <div className="flex gap-2">
          <input type="number" className="w-1/2 px-3 py-2 border rounded-lg text-sm" placeholder="Hours" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} />
          <input className="w-1/2 px-3 py-2 border rounded-lg text-sm" placeholder="Day Range" value={form.dayRange} onChange={(e) => setForm({ ...form, dayRange: e.target.value })} />
        </div>
        <textarea className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Topics covered" rows={2} value={form.topics} onChange={(e) => setForm({ ...form, topics: e.target.value })} />
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Save" />
    </Modal>
  );
}

// ── BATCHES TAB ──────────────────────────────────────────────────────────────
function BatchesTab({ batches, employees, canEdit, setError, refresh }: {
  batches: Batch[]; employees: EmployeeLite[]; canEdit: boolean; setError: (s: string) => void; refresh: () => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showAddSchedule, setShowAddSchedule] = useState<string | null>(null);
  const [assigningSchedule, setAssigningSchedule] = useState<string | null>(null);
  const [editingSchedule, setEditingSchedule] = useState<BatchCourseSchedule | null>(null);
  const [addingStudentsTo, setAddingStudentsTo] = useState<{ id: string; courseName: string } | null>(null);

  const updateStatus = async (id: string, status: BatchStatus) => {
    try { await api.put(`/api/production/batches/${id}`, { status }); refresh(); }
    catch (err) { setError(errMsg(err, 'Failed to update batch')); }
  };

  const updateScheduleStatus = async (scheduleId: string, status: BatchStatus) => {
    try { await api.put(`/api/production/schedules/${scheduleId}`, { status }); refresh(); }
    catch (err) { setError(errMsg(err, 'Failed to update sub-batch status')); }
  };

  // Production ticks this to let Sales pick the sub-batch when onboarding a lead.
  const setOpenForOnboarding = async (scheduleId: string, open: boolean) => {
    try { await api.put(`/api/production/schedules/${scheduleId}`, { openForOnboarding: open }); refresh(); }
    catch (err) { setError(errMsg(err, 'Failed to update onboarding availability')); }
  };

  const removeTrainer = async (scheduleId: string, trainerId: string) => {
    try { await api.delete(`/api/production/schedules/${scheduleId}/trainers/${trainerId}`); refresh(); }
    catch (err) { setError(errMsg(err, 'Failed to remove trainer')); }
  };

  const deleteSchedule = async (scheduleId: string, courseName: string) => {
    if (!window.confirm(`Delete sub-batch "${courseName}"? This cannot be undone.`)) return;
    try { await api.delete(`/api/production/schedules/${scheduleId}`); refresh(); }
    catch (err) { setError(errMsg(err, 'Failed to delete sub-batch')); }
  };

  return (
    <div className="space-y-3">
      {batches.length === 0 && <div className="text-center text-muted-foreground py-8">No batches yet</div>}
      {batches.map((b) => (
        <div key={b.id} className="bg-card border rounded-xl overflow-hidden">
          <button onClick={() => setExpanded(expanded === b.id ? null : b.id)} className="w-full flex items-center justify-between px-4 py-3 hover:bg-muted/30">
            <div className="flex items-center gap-3 text-left">
              {expanded === b.id ? <ChevronDown className="w-4 h-4 flex-shrink-0" /> : <ChevronRight className="w-4 h-4 flex-shrink-0" />}
              <div>
                <p className="font-medium">{b.code}</p>
                <p className="text-xs text-muted-foreground">
                  Created {new Date(b.startDate).toLocaleDateString()}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3 flex-shrink-0">
              <span className="text-xs text-muted-foreground">{b.schedules.length} course(s)</span>
              {canEdit ? (
                <select
                  value={b.status}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => updateStatus(b.id, e.target.value as BatchStatus)}
                  className={`text-xs font-medium px-2 py-1 rounded-full border-0 ${BATCH_STATUS_COLOR[b.status]}`}
                >
                  {BATCH_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              ) : (
                <span className={`text-xs font-medium px-2 py-1 rounded-full ${BATCH_STATUS_COLOR[b.status]}`}>{b.status}</span>
              )}
            </div>
          </button>

          {expanded === b.id && (
            <div className="border-t px-4 py-3 space-y-3 bg-muted/10">
              {canEdit && (
                <div className="flex justify-end">
                  <button onClick={() => setShowAddSchedule(b.id)} className="text-xs px-2 py-1 border rounded-lg hover:bg-muted/50 flex items-center gap-1">
                    <Plus className="w-3 h-3" /> Add Sub-Batch
                  </button>
                </div>
              )}
              {b.schedules.length === 0 ? (
                <p className="text-sm text-muted-foreground py-2">No course schedules yet.</p>
              ) : (
                b.schedules.map((s) => (
                  <div key={s.id} className="border rounded-lg p-3 bg-white space-y-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <p className="font-medium text-sm flex items-center gap-2">
                        {s.course.name}
                        {s.code && (
                          <span
                            title="Sub-batch code — use this when adding students"
                            className="font-mono text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded px-1.5 py-0.5 cursor-copy"
                            onClick={() => navigator.clipboard?.writeText(s.code!)}
                          >
                            {s.code}
                          </span>
                        )}
                      </p>
                      <div className="text-xs text-muted-foreground flex items-center gap-3">
                        <span>{s.timing}</span>
                        <span>{DAY_PATTERNS.find((d) => d.value === s.dayPattern)?.label}</span>
                        <span>{s.mode}</span>
                        <span>{s._count?.enrollments ?? 0}{s.capacity ? ` / ${s.capacity}` : ''} students</span>
                        {s.status !== 'COMPLETED' && s.status !== 'CANCELLED' && (
                          <label title="Tick to let Sales onboard leads into this sub-batch" className={`flex items-center gap-1 ${canEdit ? 'cursor-pointer' : ''}`}>
                            <input type="checkbox" disabled={!canEdit} checked={!!s.openForOnboarding} onChange={(e) => setOpenForOnboarding(s.id, e.target.checked)} />
                            <span className={s.openForOnboarding ? 'text-green-700 font-medium' : ''}>Open for onboarding</span>
                          </label>
                        )}
                        {canEdit ? (
                          <select
                            value={s.status}
                            onChange={(e) => updateScheduleStatus(s.id, e.target.value as BatchStatus)}
                            className={`text-xs font-medium px-2 py-1 rounded-full border-0 ${BATCH_STATUS_COLOR[s.status]}`}
                          >
                            {BATCH_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
                          </select>
                        ) : (
                          <span className={`text-xs font-medium px-2 py-1 rounded-full ${BATCH_STATUS_COLOR[s.status]}`}>{s.status}</span>
                        )}
                        {canEdit && (
                          <button
                            onClick={() => setEditingSchedule(s)}
                            title="Edit sub-batch"
                            className="text-muted-foreground hover:text-blue-600"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canEdit && (
                          <button
                            onClick={() => deleteSchedule(s.id, s.course.name)}
                            title="Delete sub-batch"
                            className="text-muted-foreground hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {s.trainers.map((t) => (
                        <span key={t.id} className="text-xs px-2 py-1 rounded-full bg-indigo-100 text-indigo-700 flex items-center gap-1">
                          {t.trainer.firstName} {t.trainer.lastName}
                          {canEdit && <button onClick={() => removeTrainer(s.id, t.trainerId)}><X className="w-3 h-3" /></button>}
                        </span>
                      ))}
                      {canEdit && (
                        <button onClick={() => setAssigningSchedule(s.id)} className="text-xs px-2 py-1 border rounded-full hover:bg-muted/50 flex items-center gap-1">
                          <Plus className="w-3 h-3" /> Assign Trainer
                        </button>
                      )}
                      {canEdit && (
                        <button onClick={() => setAddingStudentsTo({ id: s.id, courseName: s.course.name })} className="text-xs px-2 py-1 border rounded-full hover:bg-muted/50 flex items-center gap-1">
                          <UserPlus className="w-3 h-3" /> Add Students
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      ))}

      {showAddSchedule && (
        <AddScheduleModal batchId={showAddSchedule} employees={employees} onClose={() => setShowAddSchedule(null)} setError={setError} onSaved={() => { setShowAddSchedule(null); refresh(); }} />
      )}
      {assigningSchedule && (
        <AssignTrainerModal scheduleId={assigningSchedule} employees={employees} onClose={() => setAssigningSchedule(null)} setError={setError} onSaved={() => { setAssigningSchedule(null); refresh(); }} />
      )}
      {editingSchedule && (
        <EditScheduleModal schedule={editingSchedule} onClose={() => setEditingSchedule(null)} setError={setError} onSaved={() => { setEditingSchedule(null); refresh(); }} />
      )}
      {addingStudentsTo && (
        <AddStudentsToScheduleModal
          scheduleId={addingStudentsTo.id}
          courseName={addingStudentsTo.courseName}
          onClose={() => setAddingStudentsTo(null)}
          setError={setError}
          onSaved={() => { setAddingStudentsTo(null); refresh(); }}
        />
      )}
    </div>
  );
}

function AddBatchModal({ onClose, setError, onSaved }: { onClose: () => void; setError: (s: string) => void; onSaved: () => void }) {
  const [code, setCode] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!code.trim()) { setError('Batch name is required'); return; }
    setSaving(true);
    setError('');
    try {
      await api.post('/api/production/batches', { code: code.trim() });
      onSaved();
    } catch (err) { setError(errMsg(err, 'Failed to create batch')); } finally { setSaving(false); }
  };

  return (
    <Modal title="New Batch" onClose={onClose}>
      <div className="space-y-3">
        <input
          className="w-full px-3 py-2 border rounded-lg text-sm"
          placeholder="Batch name (e.g. Batch 14) *"
          value={code}
          autoFocus
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
        />
        <p className="text-xs text-muted-foreground">
          That's it — add courses, timing, trainers, and students inside the batch once it's created.
        </p>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Create" />
    </Modal>
  );
}

function AddScheduleModal({ batchId, employees, onClose, setError, onSaved }: {
  batchId: string; employees: EmployeeLite[]; onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [courses, setCourses] = useState<AcademyCourse[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [form, setForm] = useState({
    courseId: '', timing: 'MORNING' as BatchTiming, dayPattern: 'MON_SAT' as DayPattern, mode: 'OFFLINE' as DeliveryMode,
    startDate: '', endDate: '', capacity: '', startTime: '', endTime: '',
  });
  const [trainerIds, setTrainerIds] = useState<string[]>([]);
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get('/api/production/courses').then((res) => setCourses(res.data.data)).catch(() => setCourses([]));
    api.get('/api/production/students').then((res) => setStudents(res.data.data)).catch(() => setStudents([]));
  }, []);

  const toggle = (list: string[], setList: (v: string[]) => void, id: string) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const submit = async () => {
    if (!form.courseId) { setError('Select a course'); return; }
    setSaving(true);
    setError('');
    try {
      const res = await api.post(`/api/production/batches/${batchId}/schedules`, {
        ...form,
        endDate: form.endDate || undefined,
        capacity: form.capacity || undefined,
        startTime: form.startTime || undefined,
        endTime: form.endTime || undefined,
        trainerIds,
        studentIds,
      });
      if (res.data?.pendingApproval > 0) window.alert(`${res.data.pendingApproval} student(s) are already in another course and were NOT added yet — a double-enrollment request was sent to the Production Manager.`);
      onSaved();
    } catch (err) { setError(errMsg(err, 'Failed to add sub-batch')); } finally { setSaving(false); }
  };

  return (
    <Modal title="Add Sub-Batch" onClose={onClose}>
      <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
        <select className="w-full px-3 py-2 border rounded-lg text-sm" value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value })}>
          <option value="">Select Course *</option>
          {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="flex gap-2">
          <select className="w-1/2 px-3 py-2 border rounded-lg text-sm" value={form.timing} onChange={(e) => setForm({ ...form, timing: e.target.value as BatchTiming })}>
            {TIMINGS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select className="w-1/2 px-3 py-2 border rounded-lg text-sm" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as DeliveryMode })}>
            {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>

        <details className="border rounded-lg px-3 py-2">
          <summary className="text-xs text-muted-foreground cursor-pointer">More options (days, dates, capacity)</summary>
          <div className="space-y-2 mt-2">
            <select className="w-full px-3 py-2 border rounded-lg text-sm" value={form.dayPattern} onChange={(e) => setForm({ ...form, dayPattern: e.target.value as DayPattern })}>
              {DAY_PATTERNS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
            </select>
            <div className="flex gap-2">
              <input type="date" className="w-full px-3 py-2 border rounded-lg text-sm" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} placeholder="Start date" />
              <input type="date" className="w-full px-3 py-2 border rounded-lg text-sm" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} placeholder="End date" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1">Exact class time — shown in Live Classes and the Admission fee breakdown; leave blank if only the Morning/Afternoon/Evening slot above matters.</p>
              <div className="flex gap-2">
                <input type="time" className="w-full px-3 py-2 border rounded-lg text-sm" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} placeholder="Start time" />
                <input type="time" className="w-full px-3 py-2 border rounded-lg text-sm" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} placeholder="End time" />
              </div>
            </div>
            <input type="number" className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Capacity" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
          </div>
        </details>

        <div>
          <p className="text-xs font-medium text-muted-foreground mb-1">Trainer(s)</p>
          <div className="border rounded-lg max-h-32 overflow-y-auto divide-y">
            {employees.map((e) => (
              <label key={e.id} className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-muted/30 cursor-pointer">
                <input type="checkbox" checked={trainerIds.includes(e.id)} onChange={() => toggle(trainerIds, setTrainerIds, e.id)} />
                {e.firstName} {e.lastName}
              </label>
            ))}
          </div>
        </div>

        <div>
          <p className="text-xs font-medium text-muted-foreground mb-1">Students</p>
          <div className="border rounded-lg max-h-32 overflow-y-auto divide-y">
            {students.length === 0 && <p className="text-xs text-muted-foreground px-3 py-2">No students yet</p>}
            {students.map((s) => (
              <label key={s.id} className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-muted/30 cursor-pointer">
                <input type="checkbox" checked={studentIds.includes(s.id)} onChange={() => toggle(studentIds, setStudentIds, s.id)} />
                {s.firstName} {s.lastName} <span className="text-xs text-muted-foreground">({s.track})</span>
              </label>
            ))}
          </div>
        </div>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Add" />
    </Modal>
  );
}

function AssignTrainerModal({ scheduleId, employees, onClose, setError, onSaved }: {
  scheduleId: string; employees: EmployeeLite[]; onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [trainerId, setTrainerId] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!trainerId) { setError('Select a trainer'); return; }
    setSaving(true);
    setError('');
    try {
      await api.post(`/api/production/schedules/${scheduleId}/trainers`, { trainerId });
      onSaved();
    } catch (err) { setError(errMsg(err, 'Failed to assign trainer')); } finally { setSaving(false); }
  };

  return (
    <Modal title="Assign Trainer" onClose={onClose}>
      <select className="w-full px-3 py-2 border rounded-lg text-sm" value={trainerId} onChange={(e) => setTrainerId(e.target.value)}>
        <option value="">Select Employee *</option>
        {employees.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}
      </select>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Assign" />
    </Modal>
  );
}

function AddStudentsToScheduleModal({ scheduleId, courseName, onClose, setError, onSaved }: {
  scheduleId: string; courseName: string; onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [students, setStudents] = useState<Student[]>([]);
  const [enrolledIds, setEnrolledIds] = useState<Set<string>>(new Set());
  const [studentSearch, setStudentSearch] = useState('');
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ enrolled: number; alreadyEnrolled: number; pendingApproval?: number; total: number } | null>(null);

  useEffect(() => {
    api.get('/api/production/students', { params: { pageSize: 500 } }).then((res) => {
      const list: Student[] = res.data.data;
      setStudents(list);
      setEnrolledIds(new Set(list.filter((s) => s.enrollments.some((en) => en.scheduleId === scheduleId)).map((s) => s.id)));
    }).catch(() => setStudents([]));
  }, [scheduleId]);

  const q = studentSearch.trim().toLowerCase();
  const filteredStudents = (q
    ? students.filter((s) => `${s.firstName} ${s.lastName} ${s.studentCode} ${s.phone}`.toLowerCase().includes(q))
    : students
  ).filter((s) => !enrolledIds.has(s.id));

  const toggle = (id: string) => {
    setStudentIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectAllFiltered = () => {
    const ids = filteredStudents.map((s) => s.id);
    setStudentIds((prev) => Array.from(new Set([...prev, ...ids])));
  };

  const clearSelection = () => setStudentIds([]);

  const submit = async () => {
    if (!studentIds.length) { setError('Select at least one student'); return; }
    setSaving(true);
    setError('');
    try {
      const res = await api.post('/api/production/enrollments/bulk', { studentIds, scheduleId });
      setResult(res.data.data);
    } catch (err) { setError(errMsg(err, 'Failed to add students')); } finally { setSaving(false); }
  };

  if (result) {
    return (
      <Modal title="Students Added" onClose={() => onSaved()}>
        <div className="space-y-2 text-sm">
          <p>{result.enrolled} student(s) added to {courseName}.</p>
          {result.alreadyEnrolled > 0 && <p className="text-muted-foreground">{result.alreadyEnrolled} were already enrolled and were skipped.</p>}
          {!!result.pendingApproval && <p className="text-amber-700">{result.pendingApproval} already in another course — sent to the Production Manager for double-enrollment approval.</p>}
        </div>
        <div className="flex justify-end pt-2">
          <button onClick={() => onSaved()} className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white">Done</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={`Add Students — ${courseName}`} onClose={onClose}>
      <div className="space-y-3">
        <input
          className="w-full px-3 py-2 border rounded-lg text-sm"
          placeholder="Search students by name or phone..."
          value={studentSearch}
          onChange={(e) => setStudentSearch(e.target.value)}
        />

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{studentIds.length} selected</span>
          <div className="flex gap-2">
            <button type="button" onClick={selectAllFiltered} className="underline">Select all shown</button>
            <button type="button" onClick={clearSelection} className="underline">Clear</button>
          </div>
        </div>

        <div className="border rounded-lg max-h-64 overflow-y-auto divide-y">
          {filteredStudents.length === 0 && <p className="text-xs text-muted-foreground px-3 py-2">No students found (already-enrolled students are hidden)</p>}
          {filteredStudents.map((s) => (
            <label key={s.id} className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-muted/30 cursor-pointer">
              <input type="checkbox" checked={studentIds.includes(s.id)} onChange={() => toggle(s.id)} />
              {s.firstName} {s.lastName} ({s.studentCode}) · {s.phone}
            </label>
          ))}
        </div>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label={`Add ${studentIds.length || ''}`.trim()} />
    </Modal>
  );
}

function EditScheduleModal({ schedule, onClose, setError, onSaved }: {
  schedule: BatchCourseSchedule; onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [form, setForm] = useState({
    timing: schedule.timing, dayPattern: schedule.dayPattern, mode: schedule.mode, status: schedule.status,
    startDate: schedule.startDate ? schedule.startDate.slice(0, 10) : '',
    endDate: schedule.endDate ? schedule.endDate.slice(0, 10) : '',
    capacity: schedule.capacity != null ? String(schedule.capacity) : '',
    onlineCapacity: schedule.onlineCapacity != null ? String(schedule.onlineCapacity) : '',
    offlineCapacity: schedule.offlineCapacity != null ? String(schedule.offlineCapacity) : '',
    startTime: schedule.startTime || '',
    endTime: schedule.endTime || '',
  });
  const [saving, setSaving] = useState(false);
  const isHybrid = form.mode === 'HYBRID';

  const submit = async () => {
    setSaving(true);
    setError('');
    try {
      await api.put(`/api/production/schedules/${schedule.id}`, {
        ...form,
        capacity: !isHybrid ? form.capacity : undefined,
        onlineCapacity: isHybrid ? form.onlineCapacity : undefined,
        offlineCapacity: isHybrid ? form.offlineCapacity : undefined,
      });
      onSaved();
    } catch (err) { setError(errMsg(err, 'Failed to update sub-batch')); } finally { setSaving(false); }
  };

  return (
    <Modal title={`Edit Sub-Batch — ${schedule.course.name}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <select className="w-1/2 px-3 py-2 border rounded-lg text-sm" value={form.timing} onChange={(e) => setForm({ ...form, timing: e.target.value as BatchTiming })}>
            {TIMINGS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select className="w-1/2 px-3 py-2 border rounded-lg text-sm" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as DeliveryMode })}>
            {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
        <select className="w-full px-3 py-2 border rounded-lg text-sm" value={form.dayPattern} onChange={(e) => setForm({ ...form, dayPattern: e.target.value as DayPattern })}>
          {DAY_PATTERNS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
        </select>
        <div className="flex gap-2">
          <input type="date" className="w-full px-3 py-2 border rounded-lg text-sm" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} placeholder="Start date" />
          <input type="date" className="w-full px-3 py-2 border rounded-lg text-sm" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} placeholder="End date" />
        </div>
        <div>
          <p className="text-xs text-muted-foreground mb-1">Exact class time — shown in Live Classes and the Admission fee breakdown; leave blank to only use the Morning/Afternoon/Evening slot above.</p>
          <div className="flex gap-2">
            <input type="time" className="w-full px-3 py-2 border rounded-lg text-sm" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} placeholder="Start time" />
            <input type="time" className="w-full px-3 py-2 border rounded-lg text-sm" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} placeholder="End time" />
          </div>
        </div>
        {isHybrid ? (
          <div className="flex gap-2">
            <input type="number" min={0} className="w-1/2 px-3 py-2 border rounded-lg text-sm" placeholder="Offline Capacity" value={form.offlineCapacity} onChange={(e) => setForm({ ...form, offlineCapacity: e.target.value })} />
            <input type="number" min={0} className="w-1/2 px-3 py-2 border rounded-lg text-sm" placeholder="Online Capacity" value={form.onlineCapacity} onChange={(e) => setForm({ ...form, onlineCapacity: e.target.value })} />
          </div>
        ) : (
          <input type="number" min={0} className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Capacity" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
        )}
        <div>
          <label className="text-xs font-medium text-muted-foreground">Status</label>
          <select className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as BatchStatus })}>
            {BATCH_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Save" />
    </Modal>
  );
}

// ── STUDENTS TAB ─────────────────────────────────────────────────────────────
const PAGE_SIZE = 100;

function StudentsTab({ canEdit, setError, refresh, refreshKey, batches, onEnroll, onBulkEnroll }: {
  canEdit: boolean; setError: (s: string) => void; refresh: () => void; refreshKey: number;
  batches?: Batch[]; onEnroll: () => void; onBulkEnroll: () => void;
}) {
  const [students, setStudents] = useState<Student[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  const [trackFilter, setTrackFilter] = useState('');
  const [batchFilter, setBatchFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  const [courseOptions, setCourseOptions] = useState<{ id: string; name: string }[]>([]);
  const [batchOptions, setBatchOptions] = useState<Batch[]>(batches || []);

  const [editStudent, setEditStudent] = useState<Student | null>(null);
  const [showBulkUpload, setShowBulkUpload] = useState(false);
  const [showPush, setShowPush] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBulkStatus, setShowBulkStatus] = useState(false);

  // Debounce name/code/phone search input.
  useEffect(() => {
    const t = setTimeout(() => setSearchTerm(searchInput.trim()), 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Reset to page 1 whenever a filter changes.
  useEffect(() => { setPage(1); }, [trackFilter, batchFilter, courseFilter, statusFilter, searchTerm]);

  useEffect(() => {
    if (batches && batches.length) { setBatchOptions(batches); return; }
    api.get('/api/production/batches').then((res) => setBatchOptions(res.data.data)).catch(() => setBatchOptions([]));
  }, [batches]);

  useEffect(() => {
    api.get('/api/production/courses').then((res) => setCourseOptions(res.data.data.map((c: AcademyCourse) => ({ id: c.id, name: c.name })))).catch(() => setCourseOptions([]));
  }, []);

  const fetchStudents = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/api/production/students', {
        params: {
          page, pageSize: PAGE_SIZE,
          track: trackFilter || undefined,
          batchId: batchFilter || undefined,
          courseId: courseFilter || undefined,
          status: statusFilter || undefined,
          search: searchTerm || undefined,
        },
      });
      setStudents(res.data.data);
      setTotal(res.data.pagination?.total ?? res.data.data.length);
    } catch (err) {
      setError(errMsg(err, 'Failed to load students'));
    } finally {
      setLoading(false);
    }
  }, [page, trackFilter, batchFilter, courseFilter, statusFilter, searchTerm]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { fetchStudents(); }, [fetchStudents, refreshKey]);

  const updateField = async (id: string, data: Record<string, string>) => {
    try { await api.put(`/api/production/students/${id}`, data); fetchStudents(); refresh(); }
    catch (err) { setError(errMsg(err, 'Failed to update student')); }
  };

  const updateEnrollment = async (id: string, status: EnrollmentStatus) => {
    try {
      const res = await api.put(`/api/production/enrollments/${id}`, { status });
      if (res.data?.data?.pendingApproval) window.alert(res.data.message || 'Sent to the Production Manager for double-enrollment approval.');
      fetchStudents();
    }
    catch (err) { setError(errMsg(err, 'Failed to update enrollment')); }
  };

  const deleteStudent = async (id: string, name: string) => {
    const reason = window.prompt(
      `Request deletion of ${name}?\n\nThis does not delete them right away — it sends a request to the Deletion Requests tab, which an Admin must approve before anything is removed.\n\nOptional reason for the request:`
    );
    if (reason === null) return; // cancelled
    try {
      await api.delete(`/api/production/students/${id}`, { data: { reason } });
      fetchStudents();
    } catch (err) { setError(errMsg(err, 'Could not submit deletion request')); }
  };

  const totalPages = Math.max(Math.ceil(total / PAGE_SIZE), 1);

  // A "sub-batch" is a specific BatchCourseSchedule — only resolvable once
  // both a batch and a course are selected in the filter bar (matching the
  // same granularity KRAEntry uses for sub-batch). Track filter is optional
  // and, if set, narrows the push to just that track within the sub-batch.
  const selectedBatchObj = batchOptions.find((b) => b.id === batchFilter);
  const selectedSchedule = selectedBatchObj?.schedules.find((sc) => sc.courseId === courseFilter);

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const allVisibleSelected = students.length > 0 && students.every((s) => selectedIds.has(s.id));
  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      if (allVisibleSelected) {
        const next = new Set(prev);
        students.forEach((s) => next.delete(s.id));
        return next;
      }
      const next = new Set(prev);
      students.forEach((s) => next.add(s.id));
      return next;
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by name, code, or phone..."
              className="pl-8 pr-3 py-2 border rounded-lg text-sm w-56"
            />
          </div>
          <select value={trackFilter} onChange={(e) => setTrackFilter(e.target.value)} className="px-3 py-2 border rounded-lg text-sm">
            <option value="">All tracks</option>
            {TRACKS.map((t) => <option key={t} value={t}>{TRACK_LABEL[t]}</option>)}
          </select>
          <select value={batchFilter} onChange={(e) => setBatchFilter(e.target.value)} className="px-3 py-2 border rounded-lg text-sm">
            <option value="">All batches</option>
            {batchOptions.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}
          </select>
          <select value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)} className="px-3 py-2 border rounded-lg text-sm">
            <option value="">All courses</option>
            {courseOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-3 py-2 border rounded-lg text-sm">
            <option value="">All statuses</option>
            {STUDENT_STATUSES.map((st) => <option key={st} value={st}>{STUDENT_STATUS_LABEL[st]}</option>)}
          </select>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2">
            <button onClick={() => setShowBulkUpload(true)} className="text-xs px-3 py-2 border rounded-lg hover:bg-muted/50 flex items-center gap-1">
              <Upload className="w-3 h-3" /> Bulk Upload
            </button>
            <button onClick={onEnroll} className="text-xs px-3 py-2 border rounded-lg hover:bg-muted/50 flex items-center gap-1">
              <Plus className="w-3 h-3" /> Enroll Student
            </button>
            <button onClick={onBulkEnroll} className="text-xs px-3 py-2 border rounded-lg hover:bg-muted/50 flex items-center gap-1">
              <UserPlus className="w-3 h-3" /> Bulk Enroll
            </button>
            {selectedSchedule && (
              <button
                onClick={() => setShowPush(true)}
                className="text-xs px-3 py-2 border rounded-lg hover:bg-indigo-50 border-indigo-300 text-indigo-700 flex items-center gap-1"
                title="Push this sub-batch into the Placements pool"
              >
                <ExternalLink className="w-3 h-3" /> Push Sub-batch to Placements
              </button>
            )}
            {selectedIds.size > 0 && (
              <button
                onClick={() => setShowBulkStatus(true)}
                className="text-xs px-3 py-2 border rounded-lg hover:bg-blue-50 border-blue-300 text-blue-700 flex items-center gap-1"
                title="Change status for all checked students"
              >
                <CheckCircle2 className="w-3 h-3" /> Change Status ({selectedIds.size})
              </button>
            )}
          </div>
        )}
      </div>

      {canEdit && students.length > 0 && !loading && (
        <div className="flex items-center gap-2 px-1">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
            <input type="checkbox" checked={allVisibleSelected} onChange={toggleSelectAllVisible} className="rounded" />
            Select all on this page
          </label>
          {selectedIds.size > 0 && (
            <button onClick={() => setSelectedIds(new Set())} className="text-xs text-muted-foreground underline">
              Clear selection ({selectedIds.size})
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : students.length === 0 ? (
        <div className="text-center text-muted-foreground py-8">No students found</div>
      ) : (
        students.map((s) => (
          <div key={s.id} className="bg-card border rounded-xl overflow-hidden">
            <div className="w-full flex items-center justify-between px-4 py-3 hover:bg-muted/30">
              <button onClick={() => setExpanded(expanded === s.id ? null : s.id)} className="flex items-center gap-3 text-left flex-1 min-w-0">
                {canEdit && (
                  <input
                    type="checkbox"
                    checked={selectedIds.has(s.id)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleSelected(s.id)}
                    className="rounded flex-shrink-0"
                  />
                )}
                {expanded === s.id ? <ChevronDown className="w-4 h-4 flex-shrink-0" /> : <ChevronRight className="w-4 h-4 flex-shrink-0" />}
                <div>
                  <p className="font-medium">{s.firstName} {s.lastName} <span className="text-xs text-muted-foreground">({s.studentCode})</span></p>
                  <p className="text-xs text-muted-foreground">{s.phone}{s.email ? ` · ${s.email}` : ''}</p>
                </div>
              </button>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className="text-xs px-2 py-1 rounded-full bg-slate-100 text-slate-700">{s.track}</span>
                {canEdit ? (
                  <select
                    value={s.status}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateField(s.id, { status: e.target.value })}
                    className={`text-xs font-medium px-2 py-1 rounded-full border-0 ${STUDENT_STATUS_COLOR[s.status]}`}
                  >
                    {STUDENT_STATUSES.map((st) => <option key={st} value={st}>{STUDENT_STATUS_LABEL[st]}</option>)}
                  </select>
                ) : (
                  <span className={`text-xs font-medium px-2 py-1 rounded-full ${STUDENT_STATUS_COLOR[s.status]}`}>{STUDENT_STATUS_LABEL[s.status]}</span>
                )}
                {canEdit && (
                  <>
                    <button
                      onClick={(e) => { e.stopPropagation(); setEditStudent(s); }}
                      className="p-1.5 rounded-lg hover:bg-muted"
                      title="Edit student"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {s.deletionRequestedAt ? (
                      <span
                        className="text-xs px-2 py-1 rounded-full bg-amber-100 text-amber-700 whitespace-nowrap"
                        title="Awaiting admin approval in the Deletion Requests tab"
                      >
                        Deletion pending
                      </span>
                    ) : (
                      <button
                        onClick={(e) => { e.stopPropagation(); deleteStudent(s.id, `${s.firstName} ${s.lastName}`); }}
                        className="p-1.5 rounded-lg hover:bg-red-50 text-red-500"
                        title="Request deletion (requires admin approval)"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {expanded === s.id && (
              <div className="border-t px-4 py-3 space-y-2 bg-muted/10">
                {canEdit && (
                  <div className="flex items-center gap-2 pb-1">
                    <label className="text-xs text-muted-foreground">Track:</label>
                    <select value={s.track} onChange={(e) => updateField(s.id, { track: e.target.value })} className="text-xs px-2 py-1 border rounded-lg">
                      {TRACKS.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                    {s.movedToPlacementAt && (
                      <span className="text-xs text-amber-700 bg-amber-50 px-2 py-1 rounded-full">
                        Moved to placement {new Date(s.movedToPlacementAt).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                )}
                {((s.trainerFeedbacks && s.trainerFeedbacks.length > 0) || (s.moduleFeedbacks && s.moduleFeedbacks.length > 0)) && (
                  <div className="space-y-2 pb-2">
                    {s.trainerFeedbacks && s.trainerFeedbacks.length > 0 && (
                      <div>
                        <p className="text-xs font-medium text-muted-foreground uppercase mb-1">Trainer Feedback &amp; Eligibility</p>
                        <div className="space-y-1.5">
                          {s.trainerFeedbacks.map((tf) => (
                            <div key={tf.id} className="text-sm bg-white border rounded-lg px-3 py-2">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className="font-medium">{tf.course.name}</span>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {tf.performanceRating != null && (
                                    <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">Rating: {tf.performanceRating}/5</span>
                                  )}
                                  {tf.jrpToIopRecommended != null && (
                                    <span className="text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">
                                      JRP→IOP: {tf.jrpToIopRecommended ? 'Recommended' : 'Not recommended'}
                                    </span>
                                  )}
                                  <span className={`text-xs px-2 py-0.5 rounded-full flex items-center gap-1 ${tf.certificateEligible ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
                                    {tf.certificateEligible ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                                    {tf.certificateEligible ? 'Certificate eligible' : 'Not certificate eligible'}
                                  </span>
                                </div>
                              </div>
                              {tf.placementReadinessNote && (
                                <p className="text-xs text-muted-foreground mt-1">{tf.placementReadinessNote}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {s.moduleFeedbacks && s.moduleFeedbacks.length > 0 && (
                      <div>
                        <p className="text-xs font-medium text-muted-foreground uppercase mb-1">Module Feedback</p>
                        <div className="space-y-1.5">
                          {s.moduleFeedbacks.map((mf) => (
                            <div key={mf.id} className="text-sm bg-white border rounded-lg px-3 py-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium">{mf.module.title}</span>
                                {mf.rating != null && <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">{mf.rating}/5</span>}
                              </div>
                              <p className="text-xs text-muted-foreground mt-1">{mf.comments}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {s.enrollments.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-2">Not enrolled in any course schedule yet.</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs uppercase text-muted-foreground">
                      <tr><th className="py-1 pr-2">Batch</th><th className="py-1 pr-2">Course</th><th className="py-1 pr-2">Status</th></tr>
                    </thead>
                    <tbody className="divide-y">
                      {/* ACTIVE first, then history (COMPLETED/DROPPED) — and the
                          non-active rows are visibly muted so a dropped row from a
                          batch move doesn't read as "still enrolled here." */}
                      {[...s.enrollments].sort((a, b) => (a.status === 'ACTIVE' ? -1 : 0) - (b.status === 'ACTIVE' ? -1 : 0)).map((en) => (
                        <tr key={en.id} className={en.status !== 'ACTIVE' ? 'opacity-50' : ''}>
                          <td className="py-1.5 pr-2">{en.schedule.batch.code}</td>
                          <td className="py-1.5 pr-2">{en.schedule.course.name}</td>
                          <td className="py-1.5 pr-2">
                            {canEdit ? (
                              <select value={en.status} onChange={(e) => updateEnrollment(en.id, e.target.value as EnrollmentStatus)} className="text-xs px-2 py-1 border rounded-lg">
                                {ENROLLMENT_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
                              </select>
                            ) : en.status}
                            {en.status !== 'ACTIVE' && <span className="ml-1.5 text-[10px] text-muted-foreground">(history — not current)</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        ))
      )}

      {!loading && total > 0 && (
        <div className="flex items-center justify-between pt-2 text-sm text-muted-foreground">
          <span>{total} student{total === 1 ? '' : 's'} · page {page} of {totalPages}</span>
          <div className="flex items-center gap-2">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(p - 1, 1))}
              className="flex items-center gap-1 px-2 py-1.5 border rounded-lg disabled:opacity-40 hover:bg-muted/50"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(p + 1, totalPages))}
              className="flex items-center gap-1 px-2 py-1.5 border rounded-lg disabled:opacity-40 hover:bg-muted/50"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {editStudent && (
        <EditStudentModal
          student={editStudent}
          batches={batchOptions}
          onClose={() => setEditStudent(null)}
          setError={setError}
          onSaved={() => { setEditStudent(null); fetchStudents(); refresh(); }}
        />
      )}
      {showBulkUpload && (
        <BulkUploadStudentsModal
          batches={batchOptions}
          courses={courseOptions}
          onClose={() => setShowBulkUpload(false)}
          setError={setError}
          onSaved={() => { fetchStudents(); refresh(); }}
        />
      )}
      {showPush && selectedSchedule && selectedBatchObj && (
        <PushToPlacementsModal
          scheduleId={selectedSchedule.id}
          batchCode={selectedBatchObj.code}
          courseName={selectedSchedule.course.name}
          track={trackFilter as StudentTrack | ''}
          estimatedCount={total}
          onClose={() => setShowPush(false)}
          setError={setError}
          onPushed={() => { setShowPush(false); fetchStudents(); refresh(); }}
        />
      )}
      {showBulkStatus && (
        <BulkStatusModal
          studentIds={Array.from(selectedIds)}
          onClose={() => setShowBulkStatus(false)}
          setError={setError}
          onApplied={() => { setShowBulkStatus(false); setSelectedIds(new Set()); fetchStudents(); refresh(); }}
        />
      )}
    </div>
  );
}

// General-purpose bulk status change for an explicit, checkbox-picked list of
// students (gathered while filtered to a sub-batch in the parent). Lets the
// PM update an entire batch (e.g. 70 students) in one action instead of
// editing each student's status individually.
function BulkStatusModal({ studentIds, onClose, setError, onApplied }: {
  studentIds: string[]; onClose: () => void; setError: (s: string) => void; onApplied: () => void;
}) {
  const [status, setStatus] = useState<StudentStatus>('ACTIVE');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ updated: number; skippedJrp?: number } | null>(null);

  const submit = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await api.put('/api/production/students/bulk-status', { studentIds, status });
      setResult({ updated: res.data.data.updated, skippedJrp: res.data.data.skippedJrp });
    } catch (err) {
      setError(errMsg(err, 'Failed to update student status'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Change Status — Bulk" onClose={onClose}>
      {result ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-green-700 bg-green-50 rounded-lg px-3 py-3">
            <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
            <p className="text-sm">{result.updated} student{result.updated === 1 ? '' : 's'} updated to {STUDENT_STATUS_LABEL[status]}.</p>
          </div>
          {!!result.skippedJrp && (
            <p className="text-sm text-amber-700 bg-amber-50 rounded-lg px-3 py-3">
              {result.skippedJrp} JRP student{result.skippedJrp === 1 ? '' : 's'} skipped — JRP is course-only and never eligible for the Placement Pool.
            </p>
          )}
          <div className="flex justify-end">
            <button onClick={onApplied} className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white">Done</button>
          </div>
        </div>
      ) : (
        <>
          <div className="space-y-3 text-sm">
            <p>
              Set status to:
            </p>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as StudentStatus)}
              className="w-full px-3 py-2 border rounded-lg text-sm"
            >
              {STUDENT_STATUSES.map((st) => <option key={st} value={st}>{STUDENT_STATUS_LABEL[st]}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">
              This will apply to all {studentIds.length} checked student{studentIds.length === 1 ? '' : 's'}.
              {status === 'IN_PLACEMENT' && ' Their placement-clock start date will be recorded (preserved if already set), same as Push Sub-batch to Placements.'}
            </p>
          </div>
          <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label={`Apply to ${studentIds.length}`} />
        </>
      )}
    </Modal>
  );
}

// Sub-batch push confirmation — flag-only, no eligibility gate (PM's judgment
// call), no auto-created PlacementResult. Mirrors the write-once
// movedToPlacementAt pattern already used by updateStudent.
function PushToPlacementsModal({ scheduleId, batchCode, courseName, track, estimatedCount, onClose, setError, onPushed }: {
  scheduleId: string; batchCode: string; courseName: string; track: StudentTrack | '';
  estimatedCount: number; onClose: () => void; setError: (s: string) => void; onPushed: () => void;
}) {
  const [pushing, setPushing] = useState(false);
  const [result, setResult] = useState<{ pushed: number } | null>(null);

  const submit = async () => {
    setPushing(true);
    setError('');
    try {
      const res = await api.post('/api/production/students/push-to-placements', {
        scheduleId, track: track || undefined,
      });
      setResult({ pushed: res.data.data.pushed });
    } catch (err) {
      setError(errMsg(err, 'Failed to push sub-batch to Placements'));
    } finally {
      setPushing(false);
    }
  };

  if (track === 'JRP') {
    return (
      <Modal title="Push Sub-batch to Placements" onClose={onClose}>
        <div className="space-y-4">
          <p className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-3">
            JRP is course-only — JRP students are never eligible for the Placement Pool. Switch the track filter to IOP or PAP (or clear it) to push this sub-batch.
          </p>
          <div className="flex justify-end">
            <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg border">Close</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Push Sub-batch to Placements" onClose={onClose}>
      {result ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-green-700 bg-green-50 rounded-lg px-3 py-3">
            <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
            <p className="text-sm">{result.pushed} student{result.pushed === 1 ? '' : 's'} pushed into the Placements pool.</p>
          </div>
          <div className="flex justify-end">
            <button onClick={onPushed} className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white">Done</button>
          </div>
        </div>
      ) : (
        <>
          <div className="space-y-3 text-sm">
            <p>
              This pushes <span className="font-medium">{batchCode} · {courseName}</span>
              {track ? <> (<span className="font-medium">{track}</span> track only)</> : ' (all tracks)'} into the Placements pool.
            </p>
            <p className="text-muted-foreground">
              Students get flagged — status set to <span className="font-medium">In Placement Pool</span> and their placement-clock
              start date recorded (preserved if already set). No eligibility check is applied; this is your judgment call based on the
              trainer feedback shown above. No placement result is created automatically.
            </p>
            <p className="text-xs text-muted-foreground">
              ~{estimatedCount} student{estimatedCount === 1 ? '' : 's'} currently match this filter (already-placed/transferred students
              are skipped automatically{track ? '' : ', and JRP students are always excluded'}).
            </p>
          </div>
          <ModalFooter onClose={onClose} onSubmit={submit} saving={pushing} label="Push to Placements" />
        </>
      )}
    </Modal>
  );
}

function EditStudentModal({ student, batches, onClose, setError, onSaved }: {
  student: Student; batches: Batch[]; onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [form, setForm] = useState({
    firstName: student.firstName, lastName: student.lastName, phone: student.phone,
    email: student.email || '', track: student.track, status: student.status,
  });
  const [skillAdvisorCode, setSkillAdvisorCode] = useState(student.skillAdvisor?.employeeCode || '');
  const [saving, setSaving] = useState(false);

  // Current batch is whichever enrollment was created most recently — the
  // list isn't ordered by the API, so fall back to the last array entry.
  const currentEnrollment = student.enrollments[student.enrollments.length - 1];
  const [newScheduleId, setNewScheduleId] = useState('');
  const schedules = batches.flatMap((b) => b.schedules.map((s) => ({ ...s, batchCode: b.code })));

  const submit = async () => {
    if (!form.firstName.trim() || !form.phone.trim()) { setError('First name and phone are required'); return; }
    setSaving(true);
    setError('');
    try {
      await api.put(`/api/production/students/${student.id}`, {
        ...form, email: form.email || undefined, skillAdvisorCode: skillAdvisorCode.trim().toUpperCase(),
      });
      // Moving to a different batch/schedule is optional — only fires if the
      // admin actually picked something (and it's not just the current one).
      if (newScheduleId && newScheduleId !== currentEnrollment?.scheduleId) {
        // previousEnrollmentId tells the backend this is a *move*, not an
        // additional concurrent enrollment — it retires the old enrollment
        // (status -> DROPPED) in the same transaction, so the student portal
        // only ever shows the new batch/trainer, not both.
        const mv = await api.post('/api/production/enrollments', {
          studentId: student.id,
          scheduleId: newScheduleId,
          previousEnrollmentId: currentEnrollment?.status === 'ACTIVE' ? currentEnrollment.id : undefined,
        });
        if (mv.data?.data?.pendingApproval) window.alert(mv.data.message || 'Sent to the Production Manager for double-enrollment approval.');
      }
      onSaved();
    } catch (err) { setError(errMsg(err, 'Failed to update student')); } finally { setSaving(false); }
  };

  return (
    <Modal title={`Edit ${student.firstName} ${student.lastName}`} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">Student Code: <span className="font-medium text-foreground">{student.studentCode}</span> (not editable)</p>
        <div className="flex gap-2">
          <input className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="First Name *" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
          <input className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Last Name" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
        </div>
        <input className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Phone *" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        <input className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <div className="flex gap-2">
          <select className="w-full px-3 py-2 border rounded-lg text-sm" value={form.track} onChange={(e) => setForm({ ...form, track: e.target.value as StudentTrack })}>
            {TRACKS.map((t) => <option key={t} value={t}>{TRACK_LABEL[t]}</option>)}
          </select>
          <select className="w-full px-3 py-2 border rounded-lg text-sm" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as StudentStatus })}>
            {STUDENT_STATUSES.map((st) => <option key={st} value={st}>{STUDENT_STATUS_LABEL[st]}</option>)}
          </select>
        </div>
        <input
          className="w-full px-3 py-2 border rounded-lg text-sm font-mono"
          placeholder="Skill Advisor Employee Code (optional)"
          value={skillAdvisorCode}
          onChange={(e) => setSkillAdvisorCode(e.target.value.toUpperCase())}
        />
        <div className="pt-1 border-t">
          <p className="text-xs text-muted-foreground pt-2">
            Current batch: <span className="font-medium text-foreground">
              {currentEnrollment ? `${currentEnrollment.schedule.batch.code} — ${currentEnrollment.schedule.course.name}` : 'Not enrolled'}
            </span>
          </p>
          <select className="w-full px-3 py-2 border rounded-lg text-sm mt-1.5" value={newScheduleId} onChange={(e) => setNewScheduleId(e.target.value)}>
            <option value="">Move to a different batch/schedule (optional)</option>
            {[...schedules]
              .sort((a, b) => (a.code || '').localeCompare(b.code || '') || a.batchCode.localeCompare(b.batchCode) || a.course.name.localeCompare(b.course.name))
              .map((s) => <option key={s.id} value={s.id}>{s.code ? `${s.code} — ` : ''}{s.batchCode} — {s.course.name} ({s.timing})</option>)}
          </select>
        </div>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Save" />
    </Modal>
  );
}

// ── DELETION REQUESTS TAB (Admin / Super Admin only) ────────────────────────
type DeletionLogEntry = {
  id: string; studentId: string; studentCode: string; firstName: string; lastName: string;
  email?: string | null; phone: string; track: string; status: string;
  courseName?: string | null; batchCode?: string | null;
  deletionReason?: string | null;
  requestedAt: string; requestedBy?: { id: string; firstName: string; lastName: string; employeeCode?: string } | null;
  approvedAt: string; approvedBy?: { id: string; firstName: string; lastName: string; employeeCode?: string } | null;
  forced: boolean; attendanceCount: number; testAttemptCount: number; placementResultCount: number;
};

// ── DEVICE REQUESTS TAB ──────────────────────────────────────────────────────
// A student account is locked to one login device. A sign-in from any other
// device is refused and shows up here; approving re-points the account at the
// new device (and signs the old one out), rejecting leaves it untouched.
type DeviceRequest = {
  id: string; newDeviceLabel?: string | null; ipAddress?: string | null; status: 'PENDING' | 'APPROVED' | 'REJECTED';
  requestedAt: string; reviewedAt?: string | null; reviewNote?: string | null;
  user: {
    id: string; email: string; boundDeviceLabel?: string | null; boundDeviceAt?: string | null;
    student?: { id: string; studentCode: string; firstName: string; lastName: string; phone?: string | null } | null;
  };
};

function shortDevice(ua?: string | null) {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown OS';
  return `${browser} on ${os}`;
}

function DeviceRequestsTab({ setError }: { setError: (s: string) => void }) {
  const [pending, setPending] = useState<DeviceRequest[]>([]);
  const [history, setHistory] = useState<DeviceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/api/student-devices');
      setPending(res.data.data.pending);
      setHistory(res.data.data.history);
    } catch (err) {
      setError(errMsg(err, 'Failed to load device requests'));
    } finally {
      setLoading(false);
    }
  }, [setError]);

  useEffect(() => { load(); }, [load]);

  const act = async (r: DeviceRequest, action: 'approve' | 'reject') => {
    const who = r.user.student ? `${r.user.student.firstName} ${r.user.student.lastName}` : r.user.email;
    const msg = action === 'approve'
      ? `Move ${who}'s login to the new device (${shortDevice(r.newDeviceLabel)})?\n\nThe device they're using now will be signed out immediately.`
      : `Reject ${who}'s request to use a new device?`;
    if (!window.confirm(msg)) return;
    setBusyId(r.id);
    try {
      await api.post(`/api/student-devices/${r.id}/${action}`);
      load();
    } catch (err) { setError(errMsg(err, `Could not ${action} the request`)); }
    finally { setBusyId(null); }
  };

  if (loading) return <div className="text-center text-muted-foreground py-8">Loading...</div>;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Each student account can only be used on one device. When a student tries to sign in from a different one, they are
          blocked, told why, and a request appears here. Approving moves the account to the new device and signs the old one out.
        </p>
        {pending.length === 0 ? (
          <div className="text-center text-muted-foreground py-6 text-sm">No pending device requests.</div>
        ) : (
          pending.map((r) => (
            <div key={r.id} className="bg-card border rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <p className="font-medium">
                    {r.user.student ? `${r.user.student.firstName} ${r.user.student.lastName}` : r.user.email}
                    {r.user.student && <span className="text-xs text-muted-foreground"> ({r.user.student.studentCode})</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">{r.user.email}{r.user.student?.phone ? ` · ${r.user.student.phone}` : ''}</p>
                </div>
                <span className="text-xs px-2 py-1 rounded-full bg-amber-100 text-amber-700">Pending approval</span>
              </div>
              <div className="text-xs text-muted-foreground space-y-0.5">
                <p>Registered device: <span className="text-foreground">{shortDevice(r.user.boundDeviceLabel)}</span>{r.user.boundDeviceAt ? ` (since ${formatDateTime(r.user.boundDeviceAt)})` : ''}</p>
                <p>Trying to sign in from: <span className="text-foreground">{shortDevice(r.newDeviceLabel)}</span>{r.ipAddress ? ` · IP ${r.ipAddress}` : ''}</p>
                <p>Requested {formatDateTime(r.requestedAt)}</p>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button onClick={() => act(r, 'approve')} disabled={busyId === r.id} className="text-xs px-3 py-1.5 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> Approve &amp; switch device
                </button>
                <button onClick={() => act(r, 'reject')} disabled={busyId === r.id} className="text-xs px-3 py-1.5 border rounded-lg hover:bg-muted/50 disabled:opacity-50 flex items-center gap-1">
                  <XCircle className="w-3 h-3" /> Reject
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {history.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Recent decisions</h3>
          <div className="border rounded-xl divide-y">
            {history.map((r) => (
              <div key={r.id} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                <span>
                  <span className="font-medium">{r.user.student ? `${r.user.student.firstName} ${r.user.student.lastName}` : r.user.email}</span>
                  <span className="text-muted-foreground"> → {shortDevice(r.newDeviceLabel)}{r.reviewNote ? ` · ${r.reviewNote}` : ''}</span>
                </span>
                <span className={r.status === 'APPROVED' ? 'text-green-700' : 'text-red-700'}>
                  {r.status === 'APPROVED' ? 'Approved' : 'Rejected'}{r.reviewedAt ? ` · ${formatDateTime(r.reviewedAt)}` : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface DoubleEnrollRow {
  id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; reason: string | null; createdAt: string; reviewedAt: string | null; reviewNote: string | null;
  student: {
    id: string; firstName: string; lastName: string; studentCode: string; track: string; phone: string;
    enrollments: { id: string; status: string; schedule: { course: { name: string }; batch: { code: string } } }[];
  };
  schedule: { course: { name: string }; batch: { code: string }; timing: string };
  requestedBy: { firstName: string; lastName: string } | null;
  reviewedBy: { firstName: string; lastName: string } | null;
}

/** Production Manager's second check on a student being enrolled in two courses at once. */
function DoubleEnrollmentsTab({ setError }: { setError: (s: string) => void }) {
  const [view, setView] = useState<'PENDING' | 'ALL'>('PENDING');
  const [rows, setRows] = useState<DoubleEnrollRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/production/double-enrollments', { params: { status: view } });
      setRows(res.data.data);
    } catch (err) { setError(errMsg(err, 'Failed to load double-enrollment requests')); }
    finally { setLoading(false); }
  }, [view, setError]);
  useEffect(() => { load(); }, [load]);

  const act = async (r: DoubleEnrollRow, kind: 'approve' | 'reject') => {
    const name = `${r.student.firstName} ${r.student.lastName}`;
    const note = kind === 'reject' ? window.prompt(`Reject ${name}'s second enrollment? Optional note:`) : '';
    if (kind === 'reject' && note === null) return;
    if (kind === 'approve' && !window.confirm(`Approve ${name} (${r.student.studentCode}) being enrolled in ${r.schedule.course.name} · ${r.schedule.batch.code} while still in their current course?`)) return;
    setBusyId(r.id);
    try {
      await api.post(`/api/production/double-enrollments/${r.id}/${kind}`, { note: note || undefined });
      load();
    } catch (err) { setError(errMsg(err, `Could not ${kind}`)); }
    finally { setBusyId(null); }
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        A student already in one course cannot be added to a second one directly. The attempt lands here, and the student is enrolled
        only after a Production Manager / Admin approves it.
      </p>
      <div className="flex gap-2 text-sm">
        <button onClick={() => setView('PENDING')} className={`px-3 py-1 rounded-lg border ${view === 'PENDING' ? 'bg-blue-600 text-white border-blue-600' : ''}`}>Pending</button>
        <button onClick={() => setView('ALL')} className={`px-3 py-1 rounded-lg border ${view === 'ALL' ? 'bg-blue-600 text-white border-blue-600' : ''}`}>All history</button>
      </div>
      {loading ? <div className="text-center text-muted-foreground py-8">Loading...</div>
        : rows.length === 0 ? <div className="text-center text-muted-foreground py-8 text-sm">No {view === 'PENDING' ? 'pending ' : ''}double-enrollment requests.</div>
          : rows.map((r) => (
            <div key={r.id} className="bg-card border rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <p className="font-medium">{r.student.firstName} {r.student.lastName} <span className="text-xs text-muted-foreground">({r.student.studentCode} · {r.student.track})</span></p>
                  <p className="text-xs text-muted-foreground">{r.student.phone}</p>
                </div>
                <span className={`text-xs px-2 py-1 rounded-full ${r.status === 'PENDING' ? 'bg-amber-100 text-amber-700' : r.status === 'APPROVED' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>{r.status}</span>
              </div>
              <div className="text-sm grid sm:grid-cols-2 gap-2">
                <div className="border rounded-lg p-2 bg-muted/20">
                  <p className="text-xs text-muted-foreground">Currently in</p>
                  {r.student.enrollments.length === 0 ? <p>—</p> : r.student.enrollments.map((e) => (
                    <p key={e.id}>{e.schedule.course.name} · {e.schedule.batch.code} <span className="text-xs text-muted-foreground">({e.status})</span></p>
                  ))}
                </div>
                <div className="border rounded-lg p-2 bg-amber-50">
                  <p className="text-xs text-muted-foreground">Requested to ALSO join</p>
                  <p className="font-medium">{r.schedule.course.name} · {r.schedule.batch.code} <span className="text-xs text-muted-foreground">({r.schedule.timing})</span></p>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Requested {formatDateTime(r.createdAt)}{r.requestedBy ? ` by ${r.requestedBy.firstName} ${r.requestedBy.lastName}` : ''}
                {r.reason ? ` · Reason: ${r.reason}` : ''}
                {r.status !== 'PENDING' && r.reviewedAt ? ` · ${r.status === 'APPROVED' ? 'Approved' : 'Rejected'} ${formatDateTime(r.reviewedAt)}${r.reviewedBy ? ` by ${r.reviewedBy.firstName} ${r.reviewedBy.lastName}` : ''}${r.reviewNote ? ` — ${r.reviewNote}` : ''}` : ''}
              </p>
              {r.status === 'PENDING' && (
                <div className="flex gap-2 pt-1">
                  <button onClick={() => act(r, 'approve')} disabled={busyId === r.id} className="text-xs px-3 py-1.5 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50">Approve enrollment</button>
                  <button onClick={() => act(r, 'reject')} disabled={busyId === r.id} className="text-xs px-3 py-1.5 border rounded-lg hover:bg-muted/50 disabled:opacity-50">Reject</button>
                </div>
              )}
            </div>
          ))}
    </div>
  );
}

function DeletionRequestsTab({ setError }: { setError: (s: string) => void }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [log, setLog] = useState<DeletionLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [reqRes, logRes] = await Promise.all([
        api.get('/api/production/students/deletion-requests'),
        api.get('/api/production/students/deletion-log'),
      ]);
      setStudents(reqRes.data.data);
      setLog(logRes.data.data);
    } catch (err) {
      setError(errMsg(err, 'Failed to load deletion requests'));
    } finally {
      setLoading(false);
    }
  }, [setError]);

  useEffect(() => { load(); }, [load]);

  const approve = async (s: Student, force = false) => {
    const confirmMsg = force
      ? `FORCE DELETE ${s.firstName} ${s.lastName} (${s.studentCode})?\n\nThis permanently erases the student AND all of their attendance, test, and placement records. There is no way to recover this data afterward.`
      : `Permanently delete ${s.firstName} ${s.lastName} (${s.studentCode})? This cannot be undone.`;
    if (!window.confirm(confirmMsg)) return;
    setBusyId(s.id);
    try {
      await api.post(`/api/production/students/${s.id}/approve-delete`, { force });
      load();
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status;
      const message = errMsg(err, 'Could not delete student');
      // This specific 409 means the student has attendance/test/placement
      // records — offer the Admin an explicit, separately-confirmed
      // force-delete instead of just failing silently.
      if (!force && status === 409 && /attendance, test, or placement/i.test(message)) {
        setError('');
        await approve(s, true);
        return;
      }
      setError(message);
    }
    finally { setBusyId(null); }
  };

  const reject = async (s: Student) => {
    if (!window.confirm(`Reject the deletion request for ${s.firstName} ${s.lastName}? The student record will be kept.`)) return;
    setBusyId(s.id);
    try {
      await api.post(`/api/production/students/${s.id}/cancel-delete-request`);
      load();
    } catch (err) { setError(errMsg(err, 'Could not reject deletion request')); }
    finally { setBusyId(null); }
  };

  if (loading) return <div className="text-center text-muted-foreground py-8">Loading...</div>;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Deleting a student is a two-step process — anyone can request it, but only an Admin, Super Admin, or Manager can approve the
          permanent delete here. Approving re-checks attendance/test/placement records at approval time before removing anything.
          If the student has any of those, you'll be asked to confirm a Force Delete, which permanently erases that history too.
        </p>
        {students.length === 0 ? (
          <div className="text-center text-muted-foreground py-6 text-sm">No pending deletion requests.</div>
        ) : (
          students.map((s) => (
            <div key={s.id} className="bg-card border rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <p className="font-medium">{s.firstName} {s.lastName} <span className="text-xs text-muted-foreground">({s.studentCode})</span></p>
                  <p className="text-xs text-muted-foreground">{s.phone}{s.email ? ` · ${s.email}` : ''}</p>
                </div>
                <span className="text-xs px-2 py-1 rounded-full bg-amber-100 text-amber-700">Pending approval</span>
              </div>
              <div className="text-xs text-muted-foreground space-y-0.5">
                <p>Requested {s.deletionRequestedAt ? formatDateTime(s.deletionRequestedAt) : '—'}
                  {s.deletionRequestedBy ? ` by ${s.deletionRequestedBy.firstName} ${s.deletionRequestedBy.lastName}` : ''}
                </p>
                {s.deletionReason && <p>Reason: <span className="text-foreground">{s.deletionReason}</span></p>}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={() => approve(s)}
                  disabled={busyId === s.id}
                  className="text-xs px-3 py-1.5 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" /> Approve &amp; Delete
                </button>
                <button
                  onClick={() => reject(s)}
                  disabled={busyId === s.id}
                  className="text-xs px-3 py-1.5 border rounded-lg hover:bg-muted/50 disabled:opacity-50 flex items-center gap-1"
                >
                  <XCircle className="w-3 h-3" /> Reject
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">Deleted Students Log</h3>
          <p className="text-xs text-muted-foreground">
            Permanent record of every student that's been deleted — the student record itself is gone, but who requested it, why,
            and who approved it is kept here for audit purposes.
          </p>
        </div>
        {log.length === 0 ? (
          <div className="text-center text-muted-foreground py-6 text-sm">No students have been deleted yet.</div>
        ) : (
          <div className="border rounded-lg divide-y">
            {log.map((l) => (
              <div key={l.id} className="px-4 py-3 space-y-1">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <p className="font-medium text-sm">{l.firstName} {l.lastName} <span className="text-xs text-muted-foreground">({l.studentCode})</span></p>
                    <p className="text-xs text-muted-foreground">
                      {l.phone}{l.email ? ` · ${l.email}` : ''} · {l.track}
                      {l.courseName ? ` · ${l.courseName}` : ''}{l.batchCode ? ` · ${l.batchCode}` : ''}
                    </p>
                  </div>
                  {l.forced && (
                    <span className="text-xs px-2 py-1 rounded-full bg-red-100 text-red-700" title="Approved despite existing attendance/test/placement records">
                      Force deleted
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted-foreground space-y-0.5">
                  <p>
                    Requested {formatDateTime(l.requestedAt)}{l.requestedBy ? ` by ${l.requestedBy.firstName} ${l.requestedBy.lastName}` : ''}
                    {' · '}Deleted {formatDateTime(l.approvedAt)}{l.approvedBy ? ` by ${l.approvedBy.firstName} ${l.approvedBy.lastName}` : ''}
                  </p>
                  {l.deletionReason && <p>Reason: <span className="text-foreground">{l.deletionReason}</span></p>}
                  {(l.attendanceCount + l.testAttemptCount + l.placementResultCount) > 0 && (
                    <p>
                      Records erased: {l.attendanceCount} attendance, {l.testAttemptCount} test attempt{l.testAttemptCount === 1 ? '' : 's'}, {l.placementResultCount} placement result{l.placementResultCount === 1 ? '' : 's'}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

type BulkRow = Record<string, string>;
type BulkResult = { row: number; status: 'created' | 'error'; message?: string; studentId?: string };

function BulkUploadStudentsModal({ batches, courses, onClose, setError, onSaved }: {
  batches: Batch[]; courses: { id: string; name: string }[];
  onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [rows, setRows] = useState<BulkRow[]>([]);
  const [fileName, setFileName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [results, setResults] = useState<BulkResult[] | null>(null);

  const downloadTemplate = () => {
    const exampleCode = batches.flatMap((b) => b.schedules).find((s) => s.code)?.code || 'B15-UUGD-MOR';
    const ws = XLSX.utils.json_to_sheet([
      { studentCode: '', firstName: 'John', lastName: 'Doe', phone: '9876543210', email: 'john@example.com', track: 'JRP', subBatchCode: exampleCode, batch: '', course: '', skillAdvisorCode: '' },
      { studentCode: '', firstName: 'Jane', lastName: 'S', phone: '9876543211', email: 'jane@example.com', track: 'PAP', subBatchCode: '', batch: batches[0]?.code || 'Batch 1', course: courses[0]?.name || '', skillAdvisorCode: '' },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Students');
    XLSX.writeFile(wb, 'student_bulk_upload_template.xlsx');
  };

  const onFile = (file: File) => {
    setFileName(file.name);
    setResults(null);
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = e.target?.result;
        const wb = XLSX.read(data, { type: 'binary' });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const json = XLSX.utils.sheet_to_json<BulkRow>(sheet, { defval: '' });
        setRows(json);
      } catch {
        setError('Could not parse the file. Please use the template format.');
      }
    };
    reader.readAsBinaryString(file);
  };

  const submit = async () => {
    if (!rows.length) { setError('Choose a file with student rows first'); return; }
    setUploading(true);
    setError('');
    try {
      const res = await api.post('/api/production/students/bulk', { students: rows });
      setResults(res.data.data.results);
      onSaved();
    } catch (err) { setError(errMsg(err, 'Bulk upload failed')); } finally { setUploading(false); }
  };

  const createdCount = results?.filter((r) => r.status === 'created').length ?? 0;
  const errorCount = results ? results.length - createdCount : 0;

  return (
    <Modal title="Bulk Upload Students" onClose={onClose}>
      <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
        <p className="text-xs text-muted-foreground">
          Upload an Excel/CSV file with columns: <code>studentCode, firstName, lastName, phone, email, track, subBatchCode, batch, course, skillAdvisorCode</code>.
          <b>Easiest mapping:</b> fill <code>subBatchCode</code> with the sub-batch's code (the purple chip on Batches &amp; Schedules,
          e.g. <code>B15-UUGD-MOR</code>) — then <code>batch</code>/<code>course</code> can stay empty. Leave <code>studentCode</code> blank
          to auto-generate. <code>track</code> is JRP, IOP, or PAP. <code>skillAdvisorCode</code> is optional — the Sales employee code
          that gives visibility into this student under "My Students". Students with a real <code>email</code> receive their login credentials automatically.
        </p>
        <button onClick={downloadTemplate} className="text-xs px-3 py-2 border rounded-lg hover:bg-muted/50 flex items-center gap-1">
          <Download className="w-3 h-3" /> Download template
        </button>
        <input
          type="file"
          accept=".xlsx,.xls,.csv"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }}
          className="w-full text-sm border rounded-lg px-3 py-2"
        />
        {fileName && !results && (
          <p className="text-xs text-muted-foreground">{fileName} — {rows.length} row{rows.length === 1 ? '' : 's'} parsed.</p>
        )}
        {rows.length > 0 && !results && (
          <div className="border rounded-lg max-h-44 overflow-auto">
            <table className="w-full text-[11px]">
              <thead className="bg-muted/40 text-left sticky top-0">
                <tr>
                  {['Name', 'Phone', 'Email', 'Track', 'Sub-Batch / Batch'].map((h) => <th key={h} className="px-2 py-1 whitespace-nowrap">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.slice(0, 10).map((r: any, i) => (
                  <tr key={i}>
                    <td className="px-2 py-1 whitespace-nowrap">{String(r.firstName || '')} {String(r.lastName || '')}</td>
                    <td className="px-2 py-1">{String(r.phone || '') || <span className="text-red-500">missing</span>}</td>
                    <td className="px-2 py-1">{String(r.email || '') || '—'}</td>
                    <td className="px-2 py-1">{String(r.track || 'JRP')}</td>
                    <td className="px-2 py-1 font-mono">{String(r.subBatchCode || r.subBatch || '') || [String(r.batch || r.batchCode || ''), String(r.course || '')].filter(Boolean).join(' / ') || '—'}</td>
                  </tr>
                ))}
                {rows.length > 10 && (
                  <tr><td colSpan={5} className="px-2 py-1 text-muted-foreground">…and {rows.length - 10} more</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {courses.length > 0 && (
          <p className="text-xs text-muted-foreground">Known courses: {courses.map((c) => c.name).join(', ')}</p>
        )}

        {results && (
          <div className="space-y-2">
            <p className="text-sm font-medium">{createdCount} created, {errorCount} failed</p>
            <div className="border rounded-lg max-h-48 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/40 text-left">
                  <tr><th className="px-2 py-1">Row</th><th className="px-2 py-1">Status</th><th className="px-2 py-1">Message</th></tr>
                </thead>
                <tbody className="divide-y">
                  {results.map((r) => (
                    <tr key={r.row}>
                      <td className="px-2 py-1">{r.row}</td>
                      <td className={`px-2 py-1 ${r.status === 'created' ? 'text-green-700' : 'text-red-700'}`}>{r.status}</td>
                      <td className="px-2 py-1">{r.message || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={uploading} label={results ? 'Upload another' : 'Upload'} />
    </Modal>
  );
}

function AddStudentModal({ onClose, setError, onSaved }: { onClose: () => void; setError: (s: string) => void; onSaved: () => void }) {
  // Minimal intake: Production Manager only supplies studentCode, email, and the
  // batch/course schedule to enroll into right away. Everything else (name, phone,
  // address, photo, Aadhar, parents, etc.) is filled in by the student themselves
  // on first login via the complete-profile wizard.
  const [studentCode, setStudentCode] = useState('');
  const [email, setEmail] = useState('');
  const [track, setTrack] = useState('JRP');
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchId, setBatchId] = useState('');
  const [scheduleId, setScheduleId] = useState('');
  const [subBatchCode, setSubBatchCode] = useState('');
  const [skillAdvisorCode, setSkillAdvisorCode] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => { api.get('/api/production/batches').then((res) => setBatches(res.data.data)).catch(() => setBatches([])); }, []);

  const selectedBatch = batches.find((b) => b.id === batchId);

  // Typing a sub-batch code auto-selects the matching batch + course
  const applySubBatchCode = (raw: string) => {
    const code = raw.toUpperCase();
    setSubBatchCode(code);
    for (const b of batches) {
      const match = b.schedules.find((s) => (s.code || '').toUpperCase() === code.trim());
      if (match) { setBatchId(b.id); setScheduleId(match.id); return; }
    }
    setScheduleId('');
  };

  const codeValid = !subBatchCode.trim() || Boolean(scheduleId);

  const submit = async () => {
    if (!studentCode || !email || !scheduleId) { setError('Student ID, email, and a sub-batch (code or selection) are required'); return; }
    setSaving(true);
    setError('');
    try {
      await api.post('/api/production/students', { studentCode, email, track, scheduleId, skillAdvisorCode: skillAdvisorCode.trim() || undefined });
      onSaved();
    } catch (err) { setError(errMsg(err, 'Failed to add student')); } finally { setSaving(false); }
  };

  return (
    <Modal title="New Student" onClose={onClose}>
      <div className="space-y-3">
        <input className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Student ID *" value={studentCode} onChange={(e) => setStudentCode(e.target.value)} />
        <input className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="Email *" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <div>
          <input
            className="w-full px-3 py-2 border rounded-lg text-sm font-mono"
            placeholder="Skill Advisor Employee Code (optional)"
            value={skillAdvisorCode}
            onChange={(e) => setSkillAdvisorCode(e.target.value.toUpperCase())}
          />
          <p className="text-[11px] text-muted-foreground mt-1">Sales employee who enrolled this student — gives them visibility in "My Students".</p>
        </div>
        <select className="w-full px-3 py-2 border rounded-lg text-sm" value={track} onChange={(e) => setTrack(e.target.value)}>
          <option value="JRP">JRP — Job Ready Program</option>
          <option value="IOP">IOP — Industry Oriented Program</option>
          <option value="PAP">PAP — Placement Assurance Program</option>
        </select>

        <div>
          <input
            className={`w-full px-3 py-2 border rounded-lg text-sm font-mono ${subBatchCode && !codeValid ? 'border-red-400' : subBatchCode && scheduleId ? 'border-green-400' : ''}`}
            placeholder="Sub-Batch Code (e.g. B14-DA-EVE)"
            value={subBatchCode}
            onChange={(e) => applySubBatchCode(e.target.value)}
          />
          {subBatchCode && scheduleId && selectedBatch && (
            <p className="text-[11px] text-green-600 mt-1">
              ✓ {selectedBatch.code} — {selectedBatch.schedules.find((s) => s.id === scheduleId)?.course.name} ({selectedBatch.schedules.find((s) => s.id === scheduleId)?.timing})
            </p>
          )}
          {subBatchCode.trim() && !scheduleId && <p className="text-[11px] text-red-500 mt-1">No sub-batch found with this code</p>}
        </div>

        <p className="text-center text-[11px] text-muted-foreground">— or pick manually —</p>

        <select className="w-full px-3 py-2 border rounded-lg text-sm" value={batchId} onChange={(e) => { setBatchId(e.target.value); setScheduleId(''); setSubBatchCode(''); }}>
          <option value="">Select Batch</option>
          {batches.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}
        </select>
        <select className="w-full px-3 py-2 border rounded-lg text-sm" value={scheduleId} onChange={(e) => { setScheduleId(e.target.value); setSubBatchCode(''); }} disabled={!selectedBatch}>
          <option value="">Select Course</option>
          {selectedBatch?.schedules.map((s) => <option key={s.id} value={s.id}>{s.code ? `${s.code} — ` : ''}{s.course.name} ({s.timing})</option>)}
        </select>
        <p className="text-xs text-muted-foreground">
          The student will fill in their own name, phone, photo, and other details when they log in for the first time.
        </p>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Create" />
    </Modal>
  );
}

function EnrollStudentModal({ onClose, setError, onSaved }: {
  onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [studentId, setStudentId] = useState('');
  const [scheduleId, setScheduleId] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => { api.get('/api/production/batches').then((res) => setBatches(res.data.data)).catch(() => setBatches([])); }, []);
  useEffect(() => {
    api.get('/api/production/students', { params: { pageSize: 500 } }).then((res) => setStudents(res.data.data)).catch(() => setStudents([]));
  }, []);

  const schedules = batches.flatMap((b) => b.schedules.map((s) => ({ ...s, batchCode: b.code })));
  const q = studentSearch.trim().toLowerCase();
  const filteredStudents = q
    ? students.filter((s) => `${s.firstName} ${s.lastName} ${s.studentCode} ${s.phone}`.toLowerCase().includes(q))
    : students;

  const submit = async () => {
    if (!studentId || !scheduleId) { setError('Select a student and a schedule'); return; }
    setSaving(true);
    setError('');
    try {
      const res = await api.post('/api/production/enrollments', { studentId, scheduleId });
      if (res.data?.data?.pendingApproval) window.alert(res.data.message || 'Sent to the Production Manager for double-enrollment approval.');
      onSaved();
    } catch (err) { setError(errMsg(err, 'Failed to enroll student')); } finally { setSaving(false); }
  };

  return (
    <Modal title="Enroll Student in Schedule" onClose={onClose}>
      <div className="space-y-3">
        <input
          className="w-full px-3 py-2 border rounded-lg text-sm"
          placeholder="Search student by name or phone..."
          value={studentSearch}
          onChange={(e) => setStudentSearch(e.target.value)}
        />
        <select className="w-full px-3 py-2 border rounded-lg text-sm" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
          <option value="">Select Student *</option>
          {filteredStudents.map((s) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName} ({s.studentCode}) · {s.phone}</option>)}
        </select>
        <select className="w-full px-3 py-2 border rounded-lg text-sm" value={scheduleId} onChange={(e) => setScheduleId(e.target.value)}>
          <option value="">Select Batch / Course Schedule *</option>
          {schedules.map((s) => <option key={s.id} value={s.id}>{s.batchCode} — {s.course.name} ({s.timing})</option>)}
        </select>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Enroll" />
    </Modal>
  );
}

function BulkEnrollModal({ onClose, setError, onSaved }: {
  onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [scheduleId, setScheduleId] = useState('');
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ enrolled: number; alreadyEnrolled: number; pendingApproval?: number; total: number } | null>(null);

  useEffect(() => { api.get('/api/production/batches').then((res) => setBatches(res.data.data)).catch(() => setBatches([])); }, []);
  useEffect(() => {
    api.get('/api/production/students', { params: { pageSize: 500 } }).then((res) => setStudents(res.data.data)).catch(() => setStudents([]));
  }, []);

  const schedules = batches.flatMap((b) => b.schedules.map((s) => ({ ...s, batchCode: b.code })));
  const q = studentSearch.trim().toLowerCase();
  const filteredStudents = q
    ? students.filter((s) => `${s.firstName} ${s.lastName} ${s.studentCode} ${s.phone}`.toLowerCase().includes(q))
    : students;

  const toggle = (id: string) => {
    setStudentIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectAllFiltered = () => {
    const ids = filteredStudents.map((s) => s.id);
    setStudentIds((prev) => Array.from(new Set([...prev, ...ids])));
  };

  const clearSelection = () => setStudentIds([]);

  const submit = async () => {
    if (!scheduleId) { setError('Select a batch / course schedule'); return; }
    if (!studentIds.length) { setError('Select at least one student'); return; }
    setSaving(true);
    setError('');
    try {
      const res = await api.post('/api/production/enrollments/bulk', { studentIds, scheduleId });
      setResult(res.data.data);
    } catch (err) { setError(errMsg(err, 'Failed to bulk enroll students')); } finally { setSaving(false); }
  };

  if (result) {
    return (
      <Modal title="Bulk Enroll Complete" onClose={() => { onSaved(); }}>
        <div className="space-y-2 text-sm">
          <p>{result.enrolled} student(s) enrolled.</p>
          {result.alreadyEnrolled > 0 && <p className="text-muted-foreground">{result.alreadyEnrolled} were already enrolled in this schedule and were skipped.</p>}
          {!!result.pendingApproval && <p className="text-amber-700">{result.pendingApproval} already in another course — sent to the Production Manager for double-enrollment approval.</p>}
        </div>
        <div className="flex justify-end pt-2">
          <button onClick={() => onSaved()} className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white">Done</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Bulk Enroll Students" onClose={onClose}>
      <div className="space-y-3">
        <select className="w-full px-3 py-2 border rounded-lg text-sm" value={scheduleId} onChange={(e) => setScheduleId(e.target.value)}>
          <option value="">Select Batch / Course Schedule *</option>
          {schedules.map((s) => <option key={s.id} value={s.id}>{s.batchCode} — {s.course.name} ({s.timing})</option>)}
        </select>

        <input
          className="w-full px-3 py-2 border rounded-lg text-sm"
          placeholder="Search students by name or phone..."
          value={studentSearch}
          onChange={(e) => setStudentSearch(e.target.value)}
        />

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{studentIds.length} selected</span>
          <div className="flex gap-2">
            <button type="button" onClick={selectAllFiltered} className="underline">Select all shown</button>
            <button type="button" onClick={clearSelection} className="underline">Clear</button>
          </div>
        </div>

        <div className="border rounded-lg max-h-64 overflow-y-auto divide-y">
          {filteredStudents.length === 0 && <p className="text-xs text-muted-foreground px-3 py-2">No students found</p>}
          {filteredStudents.map((s) => (
            <label key={s.id} className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-muted/30 cursor-pointer">
              <input type="checkbox" checked={studentIds.includes(s.id)} onChange={() => toggle(s.id)} />
              {s.firstName} {s.lastName} ({s.studentCode}) · {s.phone}
            </label>
          ))}
        </div>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label={`Enroll ${studentIds.length || ''}`.trim()} />
    </Modal>
  );
}

// ── PORTFOLIO APPROVALS TAB ───────────────────────────────────────────────────
interface PortfolioRow {
  id: string;
  summary: string | null;
  education: { degree: string; institution: string; fieldOfStudy: string; year: string; grade: string }[] | null;
  skills: { name: string; level?: string; stars?: number }[] | null;
  projects: { title: string; description: string; link: string; techStack: string }[] | null;
  experience: { company: string; role: string; duration: string; description: string }[] | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  publicSlug: string | null;
  reviewNote: string | null;
  submittedAt?: string;
  reviewedAt?: string | null;
  student: {
    id: string; firstName: string; lastName: string; studentCode: string; track: StudentTrack;
    enrollments: { schedule: { course: { id: string; name: string }; batch: { id: string; code: string } | null } }[];
  };
}

const PT_PORTFOLIO_GROUP = 'PT — Direct Placement';
// PT (direct-placement) students have no enrollment at all, so they have no
// batch or course to group under — both levels fall back to the same
// "PT — Direct Placement" bucket.
const portfolioBatchKey = (row: PortfolioRow) => row.student.enrollments?.[0]?.schedule.batch?.id || PT_PORTFOLIO_GROUP;
const portfolioBatchLabel = (row: PortfolioRow) => row.student.enrollments?.[0]?.schedule.batch?.code || PT_PORTFOLIO_GROUP;
const portfolioCourseName = (row: PortfolioRow) => row.student.enrollments?.[0]?.schedule.course.name || PT_PORTFOLIO_GROUP;

function PortfoliosTab({ canEdit, setError }: { canEdit: boolean; setError: (s: string) => void }) {
  const [rows, setRows] = useState<PortfolioRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedBatch, setSelectedBatch] = useState<string | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<PortfolioRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    // No status filter — pulls PENDING/APPROVED/REJECTED so the tab can show
    // pending and approved side by side, grouped by course.
    api.get('/api/production/portfolios')
      .then((r) => setRows(r.data.data || []))
      .catch((err) => setError(errMsg(err, 'Failed to load portfolios')))
      .finally(() => setLoading(false));
  }, [setError]);

  useEffect(load, [load]);

  const approve = async (row: PortfolioRow) => {
    setBusyId(row.id);
    try {
      await api.post(`/api/production/portfolios/${row.id}/approve`);
      load();
    } catch (err) {
      setError(errMsg(err, 'Failed to approve portfolio'));
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (note: string) => {
    if (!rejecting) return;
    setBusyId(rejecting.id);
    try {
      await api.post(`/api/production/portfolios/${rejecting.id}/reject`, { note });
      setRejecting(null);
      load();
    } catch (err) {
      setError(errMsg(err, 'Failed to reject portfolio'));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (row: PortfolioRow) => {
    if (!window.confirm(`Delete ${row.student.firstName} ${row.student.lastName}'s portfolio? ${row.status === 'APPROVED' ? 'Their public link will stop working. ' : ''}This cannot be undone.`)) return;
    setBusyId(row.id);
    try {
      await api.delete(`/api/production/portfolios/${row.id}`);
      load();
    } catch (err) {
      setError(errMsg(err, 'Failed to delete portfolio'));
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return <div className="flex items-center justify-center h-40"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>;
  }

  // Group by Batch first (PT / direct-placement students, who have no
  // enrollment, land in their own bucket). Batches with zero submissions
  // don't get a card — nothing to see there yet.
  const batchGroups = new Map<string, { label: string; rows: PortfolioRow[] }>();
  for (const row of rows) {
    const key = portfolioBatchKey(row);
    if (!batchGroups.has(key)) batchGroups.set(key, { label: portfolioBatchLabel(row), rows: [] });
    batchGroups.get(key)!.rows.push(row);
  }
  const batchList = Array.from(batchGroups.entries()).sort(([, a], [, b]) => a.label.localeCompare(b.label));

  if (!selectedBatch) {
    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Portfolio Approvals</h2>
          <p className="text-sm text-muted-foreground">Pick a batch, then a course, to review its students' portfolio submissions. Approving generates a public link and QR code for the student.</p>
        </div>
        {batchList.length === 0 ? (
          <div className="text-sm text-muted-foreground border rounded-xl p-6 text-center">No portfolio submissions yet.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {batchList.map(([key, group]) => {
              const pending = group.rows.filter((r) => r.status === 'PENDING').length;
              const approved = group.rows.filter((r) => r.status === 'APPROVED').length;
              return (
                <button
                  key={key}
                  onClick={() => setSelectedBatch(key)}
                  className="text-left border rounded-xl p-4 bg-card hover:border-blue-400 hover:shadow-sm transition relative"
                >
                  <div className="flex items-center gap-2">
                    <CalendarClock className="w-4 h-4 text-blue-600 shrink-0" />
                    <p className="font-semibold text-sm">{group.label}</p>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1.5">{approved} approved · {group.rows.length} total</p>
                  {pending > 0 && (
                    <span className="absolute top-3 right-3 text-[11px] font-bold bg-amber-500 text-white rounded-full min-w-[20px] h-5 px-1.5 flex items-center justify-center">
                      {pending}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const batchRows = batchGroups.get(selectedBatch)?.rows || [];
  const batchLabel = batchGroups.get(selectedBatch)?.label || selectedBatch;

  // Within the selected batch, group by course. Courses with zero
  // submissions in this batch don't get a card.
  const groups = new Map<string, PortfolioRow[]>();
  for (const row of batchRows) {
    const key = portfolioCourseName(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  const groupList = Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));

  if (!selectedGroup) {
    return (
      <div className="space-y-4">
        <div>
          <button onClick={() => setSelectedBatch(null)} className="text-xs text-blue-600 hover:underline flex items-center gap-1">
            <ChevronLeft className="w-3.5 h-3.5" /> All batches
          </button>
          <h2 className="text-lg font-semibold mt-1">{batchLabel}</h2>
          <p className="text-sm text-muted-foreground">Pick a course to review its students' portfolio submissions.</p>
        </div>
        {groupList.length === 0 ? (
          <div className="text-sm text-muted-foreground border rounded-xl p-6 text-center">No portfolio submissions in this batch yet.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {groupList.map(([name, groupRows]) => {
              const pending = groupRows.filter((r) => r.status === 'PENDING').length;
              const approved = groupRows.filter((r) => r.status === 'APPROVED').length;
              return (
                <button
                  key={name}
                  onClick={() => setSelectedGroup(name)}
                  className="text-left border rounded-xl p-4 bg-card hover:border-blue-400 hover:shadow-sm transition relative"
                >
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-blue-600 shrink-0" />
                    <p className="font-semibold text-sm">{name}</p>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1.5">{approved} approved · {groupRows.length} total</p>
                  {pending > 0 && (
                    <span className="absolute top-3 right-3 text-[11px] font-bold bg-amber-500 text-white rounded-full min-w-[20px] h-5 px-1.5 flex items-center justify-center">
                      {pending}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const groupRows = groups.get(selectedGroup) || [];
  const pendingRows = groupRows.filter((r) => r.status === 'PENDING');
  const approvedRows = groupRows.filter((r) => r.status === 'APPROVED');
  const rejectedRows = groupRows.filter((r) => r.status === 'REJECTED');

  return (
    <div className="space-y-6">
      <div>
        <button onClick={() => setSelectedGroup(null)} className="text-xs text-blue-600 hover:underline flex items-center gap-1">
          <ChevronLeft className="w-3.5 h-3.5" /> {batchLabel}
        </button>
        <h3 className="font-semibold text-lg mt-1">{selectedGroup}</h3>
      </div>

      <div className="space-y-3">
        <h4 className="text-sm font-semibold flex items-center gap-2">
          Pending Approval
          {pendingRows.length > 0 && <span className="text-[11px] font-bold bg-amber-100 text-amber-700 rounded-full px-2 py-0.5">{pendingRows.length}</span>}
        </h4>
        {pendingRows.length === 0 ? (
          <div className="text-sm text-muted-foreground border rounded-xl p-4 text-center">No pending portfolio submissions.</div>
        ) : (
          <div className="space-y-3">
            {pendingRows.map((row) => {
              const isExpanded = expanded === row.id;
              const isBusy = busyId === row.id;
              return (
                <div key={row.id} className="border rounded-xl bg-white">
                  <div className="flex items-center justify-between px-4 py-3">
                    <button onClick={() => setExpanded(isExpanded ? null : row.id)} className="flex items-center gap-2 text-left">
                      {isExpanded ? <ChevronDown className="w-4 h-4 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
                      <div>
                        <div className="text-sm font-medium">{row.student.firstName} {row.student.lastName} <span className="text-xs text-muted-foreground">({row.student.studentCode})</span></div>
                        <div className="text-xs text-muted-foreground">{TRACK_LABEL[row.student.track]}</div>
                      </div>
                    </button>
                    {canEdit && (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setRejecting(row)}
                          disabled={isBusy}
                          className="flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-lg border text-red-600 hover:bg-red-50 disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" /> Reject
                        </button>
                        <button
                          onClick={() => approve(row)}
                          disabled={isBusy}
                          className="flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> {isBusy ? 'Working...' : 'Approve'}
                        </button>
                        <button
                          onClick={() => remove(row)}
                          disabled={isBusy}
                          title="Delete portfolio"
                          className="p-1.5 rounded-lg border text-muted-foreground hover:text-red-600 hover:bg-red-50 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  {isExpanded && (
                    <div className="border-t px-4 py-3 space-y-3 bg-muted/20">
                      {row.summary && <p className="text-sm">{row.summary}</p>}
                      {!!row.skills?.length && (
                        <PortfolioPreviewSection title="Skills">
                          <div className="flex flex-wrap gap-2">
                            {row.skills.map((s, i) => (
                              <span key={i} className="text-xs bg-blue-50 text-blue-700 rounded-full px-2 py-1">{s.name}{s.stars ? ` · ${s.stars}★` : s.level ? ` · ${s.level}` : ''}</span>
                            ))}
                          </div>
                        </PortfolioPreviewSection>
                      )}
                      {!!row.projects?.length && (
                        <PortfolioPreviewSection title="Projects">
                          <ul className="text-sm space-y-1 list-disc pl-4">
                            {row.projects.map((p, i) => <li key={i}>{p.title}{p.techStack ? ` — ${p.techStack}` : ''}</li>)}
                          </ul>
                        </PortfolioPreviewSection>
                      )}
                      {!!row.experience?.length && (
                        <PortfolioPreviewSection title="Experience">
                          <ul className="text-sm space-y-1 list-disc pl-4">
                            {row.experience.map((e, i) => <li key={i}>{e.role} {e.company && `· ${e.company}`}</li>)}
                          </ul>
                        </PortfolioPreviewSection>
                      )}
                      {!!row.education?.length && (
                        <PortfolioPreviewSection title="Education">
                          <ul className="text-sm space-y-1 list-disc pl-4">
                            {row.education.map((ed, i) => <li key={i}>{ed.degree} — {ed.institution}</li>)}
                          </ul>
                        </PortfolioPreviewSection>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <h4 className="text-sm font-semibold">Approved Portfolios</h4>
        {approvedRows.length === 0 ? (
          <div className="text-sm text-muted-foreground border rounded-xl p-4 text-center">No approved portfolios yet.</div>
        ) : (
          <div className="space-y-2">
            {approvedRows.map((row) => (
              <div key={row.id} className="border rounded-xl bg-white flex items-center justify-between px-4 py-3">
                <div>
                  <div className="text-sm font-medium">{row.student.firstName} {row.student.lastName} <span className="text-xs text-muted-foreground">({row.student.studentCode})</span></div>
                  <div className="text-xs text-muted-foreground">
                    {row.reviewedAt ? `Approved ${new Date(row.reviewedAt).toLocaleDateString()}` : 'Approved'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {row.publicSlug && (
                    <a
                      href={`/portfolio/${row.publicSlug}`} target="_blank" rel="noreferrer"
                      className="flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-lg border hover:bg-muted/50"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> View
                    </a>
                  )}
                  {canEdit && (
                    <button
                      onClick={() => remove(row)}
                      disabled={busyId === row.id}
                      title="Delete portfolio"
                      className="p-1.5 rounded-lg border text-muted-foreground hover:text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {rejectedRows.length > 0 && (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-muted-foreground">Sent Back for Changes</h4>
          <div className="space-y-2">
            {rejectedRows.map((row) => (
              <div key={row.id} className="border rounded-xl bg-white flex items-center justify-between px-4 py-3">
                <div>
                  <div className="text-sm font-medium">{row.student.firstName} {row.student.lastName} <span className="text-xs text-muted-foreground">({row.student.studentCode})</span></div>
                  {row.reviewNote && <div className="text-xs text-muted-foreground mt-0.5">Note: {row.reviewNote}</div>}
                </div>
                {canEdit && (
                  <button
                    onClick={() => remove(row)}
                    disabled={busyId === row.id}
                    title="Delete portfolio"
                    className="p-1.5 rounded-lg border text-muted-foreground hover:text-red-600 hover:bg-red-50 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {rejecting && (
        <RejectPortfolioModal
          studentName={`${rejecting.student.firstName} ${rejecting.student.lastName}`}
          saving={busyId === rejecting.id}
          onClose={() => setRejecting(null)}
          onSubmit={reject}
        />
      )}
    </div>
  );
}

function PortfolioPreviewSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">{title}</div>
      {children}
    </div>
  );
}

function RejectPortfolioModal({ studentName, saving, onClose, onSubmit }: {
  studentName: string; saving: boolean; onClose: () => void; onSubmit: (note: string) => void;
}) {
  const [note, setNote] = useState('');
  return (
    <Modal title={`Reject ${studentName}'s Portfolio`} onClose={onClose}>
      <div className="space-y-2">
        <label className="text-sm font-medium">Note for the student (optional)</label>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          placeholder="Let them know what to fix before resubmitting"
          className="w-full border rounded-lg px-3 py-2 text-sm"
        />
      </div>
      <ModalFooter onClose={onClose} onSubmit={() => onSubmit(note)} saving={saving} label="Reject" />
    </Modal>
  );
}

// ── SHARED MODAL CHROME ──────────────────────────────────────────────────────
function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className={`bg-white rounded-xl w-full ${wide ? 'max-w-2xl' : 'max-w-md'} max-h-[90vh] flex flex-col overflow-hidden`}>
        <div className="flex items-center justify-between px-6 py-4 border-b flex-shrink-0">
          <h2 className="font-semibold text-lg">{title}</h2>
          <button onClick={onClose}><X className="w-4 h-4" /></button>
        </div>
        <div className="p-6 space-y-4 overflow-y-auto">
          {children}
        </div>
      </div>
    </div>
  );
}

function ModalFooter({ onClose, onSubmit, saving, label }: { onClose: () => void; onSubmit: () => void; saving: boolean; label: string }) {
  return (
    <div className="flex justify-end gap-2 pt-2">
      <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg border">Cancel</button>
      <button onClick={onSubmit} disabled={saving} className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white disabled:opacity-50">{saving ? 'Saving...' : label}</button>
    </div>
  );
}

// ── CONTENT TAB (Projects / Feedback Forms / Online Tests) ──────────────────
type ContentSubTab = 'projects' | 'feedback' | 'tests';

function ContentTab({ courses, canEdit, setError }: {
  courses: AcademyCourse[]; canEdit: boolean; setError: (s: string) => void;
}) {
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<ContentSubTab>('projects');

  const SUB_TABS: { id: ContentSubTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'projects', label: 'Projects', icon: FileText },
    { id: 'feedback', label: 'Feedback Forms', icon: ClipboardList },
    { id: 'tests', label: 'Online Tests', icon: ListChecks },
  ];

  if (!selectedCourseId) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">Select a course to manage its projects, feedback forms, and online tests.</p>
        {courses.length === 0 ? (
          <p className="text-sm text-muted-foreground py-8 text-center">Add a course first.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {courses.map((c) => (
              <button
                key={c.id}
                onClick={() => setSelectedCourseId(c.id)}
                className="text-left border rounded-xl p-4 bg-card hover:border-blue-400 hover:shadow-sm transition"
              >
                <div className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-blue-600 shrink-0" />
                  <p className="font-semibold text-sm">{c.name}</p>
                </div>
                <p className="text-xs text-muted-foreground mt-1.5">
                  {c.modules.length} module{c.modules.length === 1 ? '' : 's'}
                  {c._count?.schedules ? ` · ${c._count.schedules} schedule${c._count.schedules === 1 ? '' : 's'}` : ''}
                </p>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const course = courses.find((c) => c.id === selectedCourseId);
  const modules = course ? flattenModules([course]) : [];

  return (
    <div className="space-y-4">
      <div>
        <button onClick={() => setSelectedCourseId(null)} className="text-xs text-blue-600 hover:underline flex items-center gap-1">
          <ChevronLeft className="w-3.5 h-3.5" /> All courses
        </button>
        <h3 className="font-semibold text-lg mt-1">{course?.name ?? 'Course'}</h3>
      </div>
      <div className="flex items-center gap-2 border-b">
        {SUB_TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`flex items-center gap-2 px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                subTab === t.id ? 'border-blue-600 text-blue-600' : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="w-4 h-4" /> {t.label}
            </button>
          );
        })}
      </div>
      {modules.length === 0 ? (
        <p className="text-sm text-muted-foreground py-8 text-center">Add modules to this course first.</p>
      ) : subTab === 'projects' ? (
        <ProjectsPanel modules={modules} canEdit={canEdit} setError={setError} />
      ) : subTab === 'feedback' ? (
        <FeedbackFormsPanel modules={modules} canEdit={canEdit} setError={setError} />
      ) : (
        <OnlineTestsPanel modules={modules} canEdit={canEdit} setError={setError} />
      )}
    </div>
  );
}

// ── PLACEMENT TRAINING (standalone Projects/Tests for Softskill & Aptitude sessions) ──
type PlacementSubTab = 'projects' | 'tests';

function PlacementTrainingTab({ canEdit, setError }: { canEdit: boolean; setError: (s: string) => void }) {
  const [subTab, setSubTab] = useState<PlacementSubTab>('projects');

  const SUB_TABS: { id: PlacementSubTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'projects', label: 'Projects', icon: FileText },
    { id: 'tests', label: 'Tests', icon: ListChecks },
  ];

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Projects and tests here aren't tied to any course — they're released directly to Softskill &amp; Aptitude sessions
        from the Placements menu.
      </p>
      <div className="flex items-center gap-2 border-b">
        {SUB_TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`flex items-center gap-2 px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                subTab === t.id ? 'border-blue-600 text-blue-600' : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="w-4 h-4" /> {t.label}
            </button>
          );
        })}
      </div>
      {subTab === 'projects' ? (
        <PlacementProjectsPanel canEdit={canEdit} setError={setError} />
      ) : (
        <PlacementTestsPanel canEdit={canEdit} setError={setError} />
      )}
    </div>
  );
}

function PlacementProjectsPanel({ canEdit, setError }: { canEdit: boolean; setError: (s: string) => void }) {
  const [projects, setProjects] = useState<PlacementProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<PlacementProject | null>(null);

  const refresh = useCallback(() => {
    setLoading(true);
    api.get('/api/production/placement-projects').then((res) => setProjects(res.data.data)).catch(() => setProjects([])).finally(() => setLoading(false));
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        {canEdit && (
          <button onClick={() => setShowAdd(true)} className="flex items-center gap-2 px-3 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700">
            <Plus className="w-4 h-4" /> New Project
          </button>
        )}
      </div>
      {loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : projects.length === 0 ? (
        <p className="text-sm text-muted-foreground py-8 text-center">No placement projects yet.</p>
      ) : (
        <div className="border rounded-lg divide-y">
          {projects.map((p) => (
            <div key={p.id} className="flex items-center justify-between px-4 py-3">
              <div>
                <p className="font-medium text-sm">{p.title}</p>
                <p className="text-xs text-muted-foreground">
                  {p._count?.releases ?? 0} release{(p._count?.releases ?? 0) === 1 ? '' : 's'}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <a href={fileUrl(p.resourceUrl)} target="_blank" rel="noreferrer" className="text-xs text-blue-600 hover:underline flex items-center gap-1">
                  <Download className="w-3 h-3" /> Resource
                </a>
                {canEdit && (
                  <button onClick={() => setEditing(p)} title="Edit" className="text-muted-foreground hover:text-foreground">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {showAdd && (
        <PlacementAddProjectModal onClose={() => setShowAdd(false)} setError={setError} onSaved={() => { setShowAdd(false); refresh(); }} />
      )}
      {editing && (
        <PlacementAddProjectModal existing={editing} onClose={() => setEditing(null)} setError={setError} onSaved={() => { setEditing(null); refresh(); }} />
      )}
    </div>
  );
}

function PlacementAddProjectModal({ existing, onClose, setError, onSaved }: {
  existing?: PlacementProject; onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [title, setTitle] = useState(existing?.title || '');
  const [description, setDescription] = useState(existing?.description || '');
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!title.trim() || (!existing && !file)) { setError('Title and a PDF or ZIP resource are required'); return; }
    setSaving(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('title', title.trim());
      fd.append('description', description.trim());
      if (file) fd.append('resource', file);
      if (existing) {
        await api.put(`/api/production/placement-projects/${existing.id}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      } else {
        await api.post('/api/production/placement-projects', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      }
      onSaved();
    } catch (err) { setError(errMsg(err, `Could not ${existing ? 'update' : 'create'} project`)); } finally { setSaving(false); }
  };

  return (
    <Modal title={existing ? 'Edit Placement Project' : 'New Placement Project'} onClose={onClose}>
      <div className="space-y-3">
        <div>
          <label className="text-xs font-medium text-muted-foreground">Title</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="text-xs font-medium text-muted-foreground">Description (optional)</label>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="text-xs font-medium text-muted-foreground">{existing ? 'Replace resource (optional)' : 'Resource (PDF or ZIP)'}</label>
          <input type="file" accept=".pdf,.zip" onChange={(e) => setFile(e.target.files?.[0] || null)} className="w-full mt-1 text-sm border rounded-lg px-3 py-2" />
          <p className="text-[11px] text-muted-foreground mt-1">
            {existing ? 'Leave blank to keep the current file.' : 'Up to 50 MB. Use a ZIP to bundle starter files or multiple assets.'}
          </p>
        </div>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label={existing ? 'Save' : 'Create'} />
    </Modal>
  );
}

function PlacementTestsPanel({ canEdit, setError }: { canEdit: boolean; setError: (s: string) => void }) {
  const [tests, setTests] = useState<PlacementTest[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setLoading(true);
    api.get('/api/production/placement-tests').then((res) => setTests(res.data.data)).catch(() => setTests([])).finally(() => setLoading(false));
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        {canEdit && (
          <button onClick={() => setShowAdd(true)} className="flex items-center gap-2 px-3 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700">
            <Plus className="w-4 h-4" /> New Test
          </button>
        )}
      </div>
      {loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : tests.length === 0 ? (
        <p className="text-sm text-muted-foreground py-8 text-center">No placement tests yet.</p>
      ) : (
        <div className="border rounded-lg divide-y">
          {tests.map((t) => (
            <button key={t.id} onClick={() => setDetailId(t.id)} className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-muted/30">
              <div>
                <p className="font-medium text-sm">{t.title}</p>
                <p className="text-xs text-muted-foreground">
                  {t.durationMinutes} min · {t._count?.questions ?? 0} question{(t._count?.questions ?? 0) === 1 ? '' : 's'} · {t._count?.releases ?? 0} release{(t._count?.releases ?? 0) === 1 ? '' : 's'}
                </p>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground" />
            </button>
          ))}
        </div>
      )}
      {showAdd && (
        <PlacementAddTestModal onClose={() => setShowAdd(false)} setError={setError} onSaved={(id) => { setShowAdd(false); refresh(); setDetailId(id); }} />
      )}
      {detailId && (
        <PlacementTestDetailModal testId={detailId} canEdit={canEdit} onClose={() => { setDetailId(null); refresh(); }} setError={setError} />
      )}
    </div>
  );
}

function PlacementAddTestModal({ onClose, setError, onSaved }: {
  onClose: () => void; setError: (s: string) => void; onSaved: (id: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!title.trim()) { setError('Title is required'); return; }
    setSaving(true);
    setError('');
    try {
      const res = await api.post('/api/production/placement-tests', { title: title.trim(), durationMinutes });
      onSaved(res.data.data.id);
    } catch (err) { setError(errMsg(err, 'Could not create test')); } finally { setSaving(false); }
  };

  return (
    <Modal title="New Placement Test" onClose={onClose}>
      <div className="space-y-3">
        <div>
          <label className="text-xs font-medium text-muted-foreground">Title</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="text-xs font-medium text-muted-foreground">Duration (minutes)</label>
          <input type="number" min={1} value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value) || 45)} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
        </div>
        <p className="text-[11px] text-muted-foreground">Add questions after creating the test.</p>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Create" />
    </Modal>
  );
}

function PlacementTestDetailModal({ testId, canEdit, onClose, setError }: {
  testId: string; canEdit: boolean; onClose: () => void; setError: (s: string) => void;
}) {
  const [test, setTest] = useState<PlacementTest | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAddQ, setShowAddQ] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false);
  const [metaTitle, setMetaTitle] = useState('');
  const [metaDuration, setMetaDuration] = useState(45);
  const [savingMeta, setSavingMeta] = useState(false);

  const refresh = useCallback(() => {
    setLoading(true);
    api.get(`/api/production/placement-tests/${testId}`).then((res) => setTest(res.data.data)).catch(() => setTest(null)).finally(() => setLoading(false));
  }, [testId]);

  useEffect(() => { refresh(); }, [refresh]);

  const deleteTest = async () => {
    if (!window.confirm('Delete this test and all its questions? This cannot be undone.')) return;
    setDeleting(true);
    try {
      await api.delete(`/api/production/placement-tests/${testId}`);
      onClose();
    } catch (err) { setError(errMsg(err, 'Could not delete test')); setDeleting(false); }
  };

  const deleteQuestion = async (qId: string) => {
    if (!window.confirm('Delete this question?')) return;
    try {
      await api.delete(`/api/production/placement-tests/${testId}/questions/${qId}`);
      refresh();
    } catch (err) { setError(errMsg(err, 'Could not delete question')); }
  };

  const startEditMeta = () => {
    if (!test) return;
    setMetaTitle(test.title);
    setMetaDuration(test.durationMinutes);
    setEditingMeta(true);
  };

  const saveMeta = async () => {
    if (!metaTitle.trim()) { setError('Title is required'); return; }
    setSavingMeta(true);
    setError('');
    try {
      await api.put(`/api/production/placement-tests/${testId}`, { title: metaTitle.trim(), durationMinutes: metaDuration });
      setEditingMeta(false);
      refresh();
    } catch (err) { setError(errMsg(err, 'Could not update test')); } finally { setSavingMeta(false); }
  };

  return (
    <>
      <Modal title={test ? test.title : 'Placement Test'} onClose={onClose} wide>
        {loading ? (
          <div className="text-center text-muted-foreground py-8">Loading...</div>
        ) : !test ? (
          <p className="text-sm text-muted-foreground">Could not load test.</p>
        ) : (
          <div className="space-y-4">
            {editingMeta ? (
              <div className="flex items-end gap-2 border rounded-lg p-3 bg-muted/20">
                <div className="flex-1">
                  <label className="text-xs font-medium text-muted-foreground">Title</label>
                  <input value={metaTitle} onChange={(e) => setMetaTitle(e.target.value)} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
                </div>
                <div className="w-32">
                  <label className="text-xs font-medium text-muted-foreground">Duration (min)</label>
                  <input type="number" min={1} value={metaDuration} onChange={(e) => setMetaDuration(Number(e.target.value))} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
                </div>
                <button onClick={saveMeta} disabled={savingMeta} className="px-3 py-2 text-xs rounded-lg bg-blue-600 text-white disabled:opacity-50">{savingMeta ? 'Saving...' : 'Save'}</button>
                <button onClick={() => setEditingMeta(false)} className="px-3 py-2 text-xs rounded-lg border">Cancel</button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground flex items-center gap-2">
                {test.durationMinutes} min duration · {test.questions?.length ?? 0} question{(test.questions?.length ?? 0) === 1 ? '' : 's'}
                {canEdit && (
                  <button onClick={startEditMeta} title="Edit title/duration" className="text-muted-foreground hover:text-foreground">
                    <Pencil className="w-3 h-3" />
                  </button>
                )}
              </p>
            )}

            {canEdit && (
              <div className="flex gap-2">
                <button onClick={() => setShowAddQ(true)} className="flex items-center gap-1.5 text-xs px-3 py-2 border rounded-lg hover:bg-muted/50">
                  <Plus className="w-3 h-3" /> Add question
                </button>
                <button onClick={() => setShowBulk(true)} className="flex items-center gap-1.5 text-xs px-3 py-2 border rounded-lg hover:bg-muted/50">
                  <Upload className="w-3 h-3" /> Bulk upload
                </button>
                <button onClick={deleteTest} disabled={deleting} className="ml-auto flex items-center gap-1.5 text-xs px-3 py-2 border border-red-200 text-red-600 rounded-lg hover:bg-red-50 disabled:opacity-60">
                  <Trash2 className="w-3 h-3" /> Delete test
                </button>
              </div>
            )}

            <div className="space-y-2 max-h-[45vh] overflow-y-auto pr-1">
              {(test.questions || []).length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-6">No questions yet.</p>
              ) : (
                (test.questions || []).map((q, i) => (
                  <div key={q.id} className="border rounded-lg p-3 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium">
                        {i + 1}. {q.prompt} <span className="text-xs text-muted-foreground">({q.marks} mark{q.marks === 1 ? '' : 's'})</span>
                      </p>
                      {canEdit && (
                        <button onClick={() => deleteQuestion(q.id)} className="text-red-600 p-1"><Trash2 className="w-3 h-3" /></button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-xs">
                      {q.options.map((opt, oIdx) => (
                        <span key={oIdx} className={`px-2 py-1 rounded ${oIdx === q.correctIndex ? 'bg-green-100 text-green-700' : 'bg-muted/40'}`}>{opt}</span>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>
      {showAddQ && (
        <AddQuestionModal testId={testId} endpointBase="/api/production/placement-tests" onClose={() => setShowAddQ(false)} setError={setError} onSaved={() => { setShowAddQ(false); refresh(); }} />
      )}
      {showBulk && (
        <BulkUploadQuestionsModal testId={testId} endpointBase="/api/production/placement-tests" onClose={() => setShowBulk(false)} setError={setError} onSaved={() => { setShowBulk(false); refresh(); }} />
      )}
    </>
  );
}

// ── PROJECTS ─────────────────────────────────────────────────────────────────
function ProjectsPanel({ modules, canEdit, setError }: {
  modules: (ModuleLite & { courseName: string })[]; canEdit: boolean; setError: (s: string) => void;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);

  const refresh = useCallback(() => {
    setLoading(true);
    api.get('/api/production/projects').then((res) => setProjects(res.data.data)).catch(() => setProjects([])).finally(() => setLoading(false));
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        {canEdit && (
          <button onClick={() => setShowAdd(true)} className="flex items-center gap-2 px-3 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700">
            <Plus className="w-4 h-4" /> New Project
          </button>
        )}
      </div>
      {loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : (
        <div className="space-y-4">
          {groupByModule(projects, modules).map(({ module, items }) => (
            <div key={module.id} className="border rounded-lg overflow-hidden">
              <div className="px-4 py-2 bg-muted/30 border-b">
                <p className="text-sm font-semibold">{module.title}</p>
              </div>
              {items.length === 0 ? (
                <p className="text-xs text-muted-foreground px-4 py-3">No projects for this module yet.</p>
              ) : (
                <div className="divide-y">
                  {items.map((p) => (
                    <div key={p.id} className="flex items-center justify-between px-4 py-3">
                      <div>
                        <p className="font-medium text-sm">
                          {p.title}
                          {p.isCapstone && (
                            <span className="ml-2 text-[10px] font-semibold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded align-middle">🎓 CAPSTONE</span>
                          )}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {p._count?.releases ?? 0} release{(p._count?.releases ?? 0) === 1 ? '' : 's'}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <a href={p.resourceUrl} target="_blank" rel="noreferrer" className="text-xs text-blue-600 hover:underline flex items-center gap-1">
                          <Download className="w-3 h-3" /> Resource
                        </a>
                        {canEdit && (
                          <button onClick={() => setEditing(p)} title="Edit" className="text-muted-foreground hover:text-foreground">
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {showAdd && (
        <AddProjectModal modules={modules} onClose={() => setShowAdd(false)} setError={setError} onSaved={() => { setShowAdd(false); refresh(); }} />
      )}
      {editing && (
        <AddProjectModal modules={modules} existing={editing} onClose={() => setEditing(null)} setError={setError} onSaved={() => { setEditing(null); refresh(); }} />
      )}
    </div>
  );
}

function AddProjectModal({ modules, existing, onClose, setError, onSaved }: {
  modules: (ModuleLite & { courseName: string })[]; existing?: Project; onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [moduleId, setModuleId] = useState(existing?.moduleId || modules[0]?.id || '');
  const [title, setTitle] = useState(existing?.title || '');
  const [description, setDescription] = useState(existing?.description || '');
  const [isCapstone, setIsCapstone] = useState(existing?.isCapstone ?? false);
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!moduleId || !title.trim() || (!existing && !file)) { setError('Module, title, and a PDF or ZIP resource are required'); return; }
    setSaving(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('moduleId', moduleId);
      fd.append('title', title.trim());
      fd.append('description', description.trim());
      fd.append('isCapstone', String(isCapstone));
      if (file) fd.append('resource', file);
      if (existing) {
        await api.put(`/api/production/projects/${existing.id}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      } else {
        await api.post('/api/production/projects', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      }
      onSaved();
    } catch (err) { setError(errMsg(err, `Could not ${existing ? 'update' : 'create'} project`)); } finally { setSaving(false); }
  };

  return (
    <Modal title={existing ? 'Edit Project' : 'New Project'} onClose={onClose}>
      <div className="space-y-3">
        <div>
          <label className="text-xs font-medium text-muted-foreground">Module</label>
          <select value={moduleId} onChange={(e) => setModuleId(e.target.value)} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm">
            {modules.map((m) => <option key={m.id} value={m.id}>{m.courseName} — {m.title}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs font-medium text-muted-foreground">Title</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="text-xs font-medium text-muted-foreground">Description (optional)</label>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="text-xs font-medium text-muted-foreground">{existing ? 'Replace resource (optional)' : 'Resource (PDF or ZIP)'}</label>
          <input type="file" accept=".pdf,.zip" onChange={(e) => setFile(e.target.files?.[0] || null)} className="w-full mt-1 text-sm border rounded-lg px-3 py-2" />
          <p className="text-[11px] text-muted-foreground mt-1">
            {existing ? 'Leave blank to keep the current file.' : 'Up to 50 MB. Use a ZIP to bundle starter files or multiple assets.'}
          </p>
        </div>
        <label className="flex items-start gap-2 border rounded-lg px-3 py-2.5 cursor-pointer">
          <input type="checkbox" checked={isCapstone} onChange={(e) => setIsCapstone(e.target.checked)} className="mt-0.5" />
          <span>
            <span className="text-sm font-medium block">This is the Capstone project</span>
            <span className="text-[11px] text-muted-foreground">
              Required for students in this schedule to show "Ready for Placement" in the Placement Pool. Once released, a student must submit it and have it marked Reviewed before they clear this check.
            </span>
          </span>
        </label>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label={existing ? 'Save' : 'Create'} />
    </Modal>
  );
}

// ── FEEDBACK FORMS ───────────────────────────────────────────────────────────
function FeedbackFormsPanel({ modules, canEdit, setError }: {
  modules: (ModuleLite & { courseName: string })[]; canEdit: boolean; setError: (s: string) => void;
}) {
  const [innerTab, setInnerTab] = useState<'templates' | 'responses'>('templates');
  const [forms, setForms] = useState<FeedbackForm[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<FeedbackForm | null>(null);
  const [showBuilder, setShowBuilder] = useState(false);

  const refresh = useCallback(() => {
    setLoading(true);
    api.get('/api/production/feedback-forms').then((res) => setForms(res.data.data)).catch(() => setForms([])).finally(() => setLoading(false));
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1 bg-muted/60 rounded-lg p-1 w-fit">
          <button
            onClick={() => setInnerTab('templates')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${innerTab === 'templates' ? 'bg-card shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
          >
            Templates
          </button>
          <button
            onClick={() => setInnerTab('responses')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${innerTab === 'responses' ? 'bg-card shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
          >
            <Lock className="w-3 h-3" /> Responses
          </button>
        </div>
        {innerTab === 'templates' && canEdit && (
          <button onClick={() => { setEditing(null); setShowBuilder(true); }} className="flex items-center gap-2 px-3 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700">
            <Plus className="w-4 h-4" /> New Feedback Form
          </button>
        )}
      </div>

      {innerTab === 'responses' ? (
        <FeedbackResponsesPanel />
      ) : loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : (
        <div className="space-y-4">
          {groupByModule(forms, modules).map(({ module, items }) => (
            <div key={module.id} className="border rounded-lg overflow-hidden">
              <div className="px-4 py-2 bg-muted/30 border-b">
                <p className="text-sm font-semibold">{module.title}</p>
              </div>
              {items.length === 0 ? (
                <p className="text-xs text-muted-foreground px-4 py-3">No feedback forms for this module yet.</p>
              ) : (
                <div className="divide-y">
                  {items.map((f) => (
                    <div key={f.id} className="flex items-center justify-between px-4 py-3">
                      <div>
                        <p className="font-medium text-sm">{f.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {f.questions.length} question{f.questions.length === 1 ? '' : 's'} · {f._count?.releases ?? 0} release{(f._count?.releases ?? 0) === 1 ? '' : 's'}
                        </p>
                      </div>
                      {canEdit && (
                        <div className="flex items-center gap-3">
                          <button onClick={() => { setEditing(f); setShowBuilder(true); }} className="text-xs text-blue-600 hover:underline flex items-center gap-1">
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                          <button onClick={() => deleteForm(f)} className="text-xs text-red-600 hover:underline flex items-center gap-1">
                            <Trash2 className="w-3 h-3" /> Delete
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {showBuilder && (
        <FeedbackFormBuilderModal
          modules={modules}
          existing={editing}
          onClose={() => setShowBuilder(false)}
          setError={setError}
          onSaved={() => { setShowBuilder(false); refresh(); }}
        />
      )}
    </div>
  );

  async function deleteForm(f: FeedbackForm, force = false) {
    const releaseCount = f._count?.releases ?? 0;
    if (!force && !window.confirm(`Delete feedback form "${f.title}"?${releaseCount ? ` It has been released ${releaseCount} time(s).` : ''}`)) return;
    try {
      await api.delete(`/api/production/feedback-forms/${f.id}`, force ? { data: { force: true } } : undefined);
      refresh();
    } catch (err: unknown) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      if (message?.includes('Force delete') && window.confirm(`${message}\n\nForce delete anyway? This permanently removes all releases and student responses for this form.`)) {
        return deleteForm(f, true);
      }
      setError(message || 'Failed to delete feedback form');
    }
  }
}

// ── FEEDBACK RESPONSES (Production-Manager-only read surface) ───────────────
type FeedbackReleaseSummary = {
  id: string; status: 'ACTIVE' | 'CLOSED'; releasedAt: string;
  form: { id: string; title: string; module: { id: string; title: string } };
  schedule: { id: string; batch: { id: string; code: string }; course: { id: string; name: string } };
  releasedBy: { firstName: string; lastName: string };
  _count: { responses: number };
};
type FeedbackAnswerRow = { questionId: string; ratingValue?: number | null; textValue?: string | null; optionValue?: string | null };
type FeedbackResponseRow = { id: string; student: { id: string; studentCode: string; firstName: string; lastName: string }; submittedAt: string; answers: FeedbackAnswerRow[] };
type FeedbackQuestionLite = { id: string; order: number; type: 'RATING' | 'TEXT' | 'MCQ'; prompt: string };

function FeedbackResponsesPanel() {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [releases, setReleases] = useState<FeedbackReleaseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [batchId, setBatchId] = useState('');
  const [status, setStatus] = useState<'' | 'ACTIVE' | 'CLOSED'>('');
  const [drill, setDrill] = useState<{ releaseId: string; title: string } | null>(null);

  useEffect(() => { api.get('/api/production/batches').then((res) => setBatches(res.data.data)).catch(() => setBatches([])); }, []);

  const refresh = useCallback(() => {
    setLoading(true);
    const params: Record<string, string> = {};
    if (batchId) params.batchId = batchId;
    if (status) params.status = status;
    api.get('/api/production/feedback-releases', { params }).then((res) => setReleases(res.data.data)).catch(() => setReleases([])).finally(() => setLoading(false));
  }, [batchId, status]);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <div className="space-y-3">
      <div className="bg-amber-50 border border-amber-200 text-amber-700 text-xs rounded-lg px-3 py-2 flex items-center gap-2">
        <Lock className="w-3.5 h-3.5 flex-shrink-0" /> Only the Production Manager can read feedback responses — Trainers cannot view what students submit.
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <select value={batchId} onChange={(e) => setBatchId(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
          <option value="">All sub-batches</option>
          {batches.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="border rounded-lg px-3 py-2 text-sm">
          <option value="">All statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="CLOSED">Closed</option>
        </select>
      </div>
      {loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : releases.length === 0 ? (
        <div className="text-center text-muted-foreground py-8">No feedback forms have been released yet.</div>
      ) : (
        <div className="border rounded-lg divide-y">
          {releases.map((r) => (
            <div key={r.id} className="flex items-center justify-between px-4 py-3">
              <div>
                <p className="font-medium text-sm">{r.form.title}</p>
                <p className="text-xs text-muted-foreground">
                  {r.schedule.batch.code} · {r.schedule.course.name} · {r.form.module.title} · {r._count.responses} response{r._count.responses === 1 ? '' : 's'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${r.status === 'ACTIVE' ? 'bg-green-100 text-green-700' : 'bg-muted text-muted-foreground'}`}>{r.status}</span>
                <button onClick={() => setDrill({ releaseId: r.id, title: r.form.title })} className="px-3 py-1.5 rounded-lg border text-xs font-medium hover:bg-muted">View responses</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {drill && (
        <FeedbackResponsesModal releaseId={drill.releaseId} title={drill.title} onClose={() => setDrill(null)} />
      )}
    </div>
  );
}

function FeedbackResponsesModal({ releaseId, title, onClose }: { releaseId: string; title: string; onClose: () => void }) {
  const [questions, setQuestions] = useState<FeedbackQuestionLite[]>([]);
  const [responses, setResponses] = useState<FeedbackResponseRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api.get(`/api/production/feedback-releases/${releaseId}/responses`)
      .then((res) => {
        setQuestions(res.data.data?.release?.form?.questions || []);
        setResponses(res.data.data?.responses || []);
      })
      .finally(() => setLoading(false));
  }, [releaseId]);

  const answerFor = (resp: FeedbackResponseRow, qid: string) => resp.answers.find((a) => a.questionId === qid);

  return (
    <Modal title={`Responses — ${title}`} onClose={onClose}>
      {loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : responses.length === 0 ? (
        <p className="text-sm text-muted-foreground text-center py-6">No responses submitted yet.</p>
      ) : (
        <div className="space-y-3 max-h-[60vh] overflow-y-auto">
          {responses.map((r) => (
            <div key={r.id} className="border rounded-lg p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">{r.student.firstName} {r.student.lastName} <span className="text-xs text-muted-foreground font-normal">({r.student.studentCode})</span></p>
                <span className="text-xs text-muted-foreground">{formatDateTime(r.submittedAt)}</span>
              </div>
              <div className="mt-2 space-y-1.5">
                {questions.map((q) => {
                  const a = answerFor(r, q.id);
                  return (
                    <div key={q.id} className="text-xs">
                      <span className="text-muted-foreground">{q.prompt}: </span>
                      <span className="font-medium">{a?.ratingValue ?? a?.optionValue ?? a?.textValue ?? '—'}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

function FeedbackFormBuilderModal({ modules, existing, onClose, setError, onSaved }: {
  modules: (ModuleLite & { courseName: string })[]; existing: FeedbackForm | null;
  onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [moduleId, setModuleId] = useState(existing?.moduleId || modules[0]?.id || '');
  const [title, setTitle] = useState(existing?.title || '');
  const [questions, setQuestions] = useState<FeedbackFormQuestion[]>(
    existing && existing.questions.length
      ? existing.questions.map((q) => ({ ...q }))
      : [{ order: 1, type: 'RATING', prompt: '', required: true }]
  );
  const [saving, setSaving] = useState(false);

  const addQuestion = () => setQuestions((qs) => [...qs, { order: qs.length + 1, type: 'RATING', prompt: '', required: true }]);
  const removeQuestion = (idx: number) => setQuestions((qs) => qs.filter((_, i) => i !== idx).map((q, i) => ({ ...q, order: i + 1 })));
  const updateQuestion = (idx: number, patch: Partial<FeedbackFormQuestion>) =>
    setQuestions((qs) => qs.map((q, i) => (i === idx ? { ...q, ...patch } : q)));

  // ── Excel import ────────────────────────────────────────────────────────────
  const downloadTemplate = () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['type', 'prompt', 'required', 'options'],
      ['RATING', 'How would you rate the course content?', 'yes', ''],
      ['TEXT', 'What could be improved?', 'no', ''],
      ['MCQ', 'How was the trainer\'s explanation clarity?', 'yes', 'Excellent,Good,Average,Poor'],
    ]);
    ws['!cols'] = [{ wch: 10 }, { wch: 45 }, { wch: 10 }, { wch: 35 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Questions');
    XLSX.writeFile(wb, 'feedback_form_template.xlsx');
  };

  const importExcel = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const wb = XLSX.read(evt.target?.result, { type: 'binary' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
        // Column lookup is case-insensitive/trimmed (a template with "Type"
        // or "Prompt " instead of "type"/"prompt" used to silently fail the
        // whole import), and every cell is read defensively — a single row
        // with a blank or missing cell used to throw mid-parse and fail the
        // entire file with "Could not read Excel file" instead of just
        // skipping that row.
        const getCell = (row: Record<string, unknown>, key: string): string => {
          const foundKey = Object.keys(row).find((k) => k.trim().toLowerCase() === key);
          const val = foundKey ? row[foundKey] : undefined;
          return val === null || val === undefined ? '' : String(val).trim();
        };
        const imported: FeedbackFormQuestion[] = rows
          .map((r): FeedbackFormQuestion | null => {
            const prompt = getCell(r, 'prompt');
            if (!prompt) return null;
            const rawType = getCell(r, 'type').toUpperCase();
            const type = (['RATING', 'TEXT', 'MCQ'].includes(rawType) ? rawType : 'RATING') as FeedbackQuestionType;
            const optionsRaw = getCell(r, 'options');
            const options = type === 'MCQ' && optionsRaw
              ? optionsRaw.split(',').map((o) => o.trim()).filter(Boolean)
              : undefined;
            const requiredRaw = getCell(r, 'required').toLowerCase();
            const required = requiredRaw !== 'no' && requiredRaw !== 'false';
            return { order: 0, type, prompt, required, options };
          })
          .filter((q): q is FeedbackFormQuestion => q !== null)
          .map((q, i) => ({ ...q, order: i + 1 }));
        if (imported.length) setQuestions(imported);
        else setError('No valid rows found — check the type and prompt columns');
      } catch {
        setError('Could not read Excel file');
      }
    };
    reader.readAsBinaryString(file);
    e.target.value = '';
  };
  const moveQuestion = (idx: number, dir: -1 | 1) => {
    setQuestions((qs) => {
      const target = idx + dir;
      if (target < 0 || target >= qs.length) return qs;
      const next = [...qs];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next.map((q, i) => ({ ...q, order: i + 1 }));
    });
  };
  const updateOption = (qIdx: number, oIdx: number, value: string) =>
    setQuestions((qs) => qs.map((q, i) => {
      if (i !== qIdx) return q;
      const options = [...(q.options || [])];
      options[oIdx] = value;
      return { ...q, options };
    }));
  const addOption = (qIdx: number) =>
    setQuestions((qs) => qs.map((q, i) => (i === qIdx ? { ...q, options: [...(q.options || []), ''] } : q)));
  const removeOption = (qIdx: number, oIdx: number) =>
    setQuestions((qs) => qs.map((q, i) => (i === qIdx ? { ...q, options: (q.options || []).filter((_, j) => j !== oIdx) } : q)));

  const submit = async () => {
    if (!moduleId || !title.trim()) { setError('Module and title are required'); return; }
    if (!questions.length || questions.some((q) => !q.prompt.trim())) { setError('Every question needs a prompt'); return; }
    for (const q of questions) {
      if (q.type === 'MCQ' && (!q.options || q.options.filter((o) => o.trim()).length < 2)) {
        setError('Multiple choice questions need at least 2 options');
        return;
      }
    }
    setSaving(true);
    setError('');
    try {
      await api.post('/api/production/feedback-forms', {
        moduleId, title: title.trim(),
        questions: questions.map((q, i) => ({
          order: i + 1, type: q.type, prompt: q.prompt.trim(),
          options: q.type === 'MCQ' ? (q.options || []).filter((o) => o.trim()) : undefined,
          required: q.required,
        })),
      });
      onSaved();
    } catch (err) { setError(errMsg(err, 'Could not save feedback form')); } finally { setSaving(false); }
  };

  return (
    <Modal title={existing ? 'Edit Feedback Form' : 'New Feedback Form'} onClose={onClose} wide>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-muted-foreground">Module</label>
            <select
              value={moduleId}
              onChange={(e) => setModuleId(e.target.value)}
              disabled={!!existing}
              className="w-full mt-1 border rounded-lg px-3 py-2 text-sm disabled:bg-muted/40"
            >
              {modules.map((m) => <option key={m.id} value={m.id}>{m.courseName} — {m.title}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Title</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
          </div>
        </div>

        {/* Excel import toolbar */}
        <div className="flex items-center gap-2 p-2.5 bg-muted/40 rounded-lg border border-dashed">
          <FileText className="w-4 h-4 text-muted-foreground shrink-0" />
          <span className="text-xs text-muted-foreground flex-1">Import questions from Excel</span>
          <button onClick={downloadTemplate} className="text-xs px-2.5 py-1 border rounded-lg hover:bg-muted flex items-center gap-1">
            <Download className="w-3 h-3" /> Template
          </button>
          <label className="text-xs px-2.5 py-1 border rounded-lg hover:bg-muted flex items-center gap-1 cursor-pointer bg-white">
            <Upload className="w-3 h-3" /> Import
            <input type="file" accept=".xlsx,.xls" className="hidden" onChange={importExcel} />
          </label>
        </div>

        <div className="space-y-3 max-h-[45vh] overflow-y-auto pr-1">
          {questions.map((q, idx) => {
            const TypeIconComp = FEEDBACK_TYPES.find((t) => t.value === q.type)?.icon || Star;
            return (
              <div key={idx} className="border rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                    <TypeIconComp className="w-3 h-3" /> Question {idx + 1}
                  </span>
                  <div className="flex items-center gap-1">
                    <button onClick={() => moveQuestion(idx, -1)} disabled={idx === 0} className="px-1.5 py-0.5 text-xs disabled:opacity-30">↑</button>
                    <button onClick={() => moveQuestion(idx, 1)} disabled={idx === questions.length - 1} className="px-1.5 py-0.5 text-xs disabled:opacity-30">↓</button>
                    <button onClick={() => removeQuestion(idx)} disabled={questions.length === 1} className="p-1 text-red-600 disabled:opacity-30"><Trash2 className="w-3 h-3" /></button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={q.type}
                    onChange={(e) => updateQuestion(idx, { type: e.target.value as FeedbackQuestionType, options: e.target.value === 'MCQ' ? ['', ''] : undefined })}
                    className="border rounded-lg px-2 py-1.5 text-xs"
                  >
                    {FEEDBACK_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                  <input
                    value={q.prompt}
                    onChange={(e) => updateQuestion(idx, { prompt: e.target.value })}
                    placeholder="Question prompt"
                    className="col-span-2 border rounded-lg px-2 py-1.5 text-xs"
                  />
                </div>
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input type="checkbox" checked={q.required} onChange={(e) => updateQuestion(idx, { required: e.target.checked })} /> Required
                </label>
                {q.type === 'MCQ' && (
                  <div className="space-y-1.5 pl-1">
                    {(q.options || []).map((opt, oIdx) => (
                      <div key={oIdx} className="flex items-center gap-1.5">
                        <input
                          value={opt}
                          onChange={(e) => updateOption(idx, oIdx, e.target.value)}
                          placeholder={`Option ${oIdx + 1}`}
                          className="flex-1 border rounded-lg px-2 py-1 text-xs"
                        />
                        <button onClick={() => removeOption(idx, oIdx)} disabled={(q.options || []).length <= 2} className="p-1 text-red-600 disabled:opacity-30">
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    <button onClick={() => addOption(idx)} className="text-xs text-blue-600 hover:underline flex items-center gap-1">
                      <Plus className="w-3 h-3" /> Add option
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <button onClick={addQuestion} className="w-full text-sm px-3 py-2 border rounded-lg hover:bg-muted/50 flex items-center justify-center gap-1">
          <Plus className="w-4 h-4" /> Add question
        </button>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label={existing ? 'Save' : 'Create'} />
    </Modal>
  );
}

// ── ONLINE TESTS ─────────────────────────────────────────────────────────────
function OnlineTestsPanel({ modules, canEdit, setError }: {
  modules: (ModuleLite & { courseName: string })[]; canEdit: boolean; setError: (s: string) => void;
}) {
  const [tests, setTests] = useState<OnlineTest[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setLoading(true);
    api.get('/api/production/online-tests').then((res) => setTests(res.data.data)).catch(() => setTests([])).finally(() => setLoading(false));
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        {canEdit && (
          <button onClick={() => setShowAdd(true)} className="flex items-center gap-2 px-3 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700">
            <Plus className="w-4 h-4" /> New Online Test
          </button>
        )}
      </div>
      {loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : (
        <div className="space-y-4">
          {groupByModule(tests, modules).map(({ module, items }) => (
            <div key={module.id} className="border rounded-lg overflow-hidden">
              <div className="px-4 py-2 bg-muted/30 border-b">
                <p className="text-sm font-semibold">{module.title}</p>
              </div>
              {items.length === 0 ? (
                <p className="text-xs text-muted-foreground px-4 py-3">No online tests for this module yet.</p>
              ) : (
                <div className="divide-y">
                  {items.map((t) => (
                    <button key={t.id} onClick={() => setDetailId(t.id)} className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-muted/30">
                      <div>
                        <p className="font-medium text-sm">{t.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {t.durationMinutes} min · {t._count?.questions ?? 0} question{(t._count?.questions ?? 0) === 1 ? '' : 's'} · {t._count?.releases ?? 0} release{(t._count?.releases ?? 0) === 1 ? '' : 's'}
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {showAdd && (
        <AddOnlineTestModal
          modules={modules}
          onClose={() => setShowAdd(false)}
          setError={setError}
          onSaved={(id) => { setShowAdd(false); refresh(); setDetailId(id); }}
        />
      )}
      {detailId && (
        <OnlineTestDetailModal testId={detailId} modules={modules} canEdit={canEdit} onClose={() => { setDetailId(null); refresh(); }} setError={setError} />
      )}
    </div>
  );
}

function AddOnlineTestModal({ modules, onClose, setError, onSaved }: {
  modules: (ModuleLite & { courseName: string })[]; onClose: () => void; setError: (s: string) => void; onSaved: (id: string) => void;
}) {
  const [moduleId, setModuleId] = useState(modules[0]?.id || '');
  const [title, setTitle] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!moduleId || !title.trim()) { setError('Module and title are required'); return; }
    setSaving(true);
    setError('');
    try {
      const res = await api.post('/api/production/online-tests', { moduleId, title: title.trim(), durationMinutes });
      onSaved(res.data.data.id);
    } catch (err) { setError(errMsg(err, 'Could not create test')); } finally { setSaving(false); }
  };

  return (
    <Modal title="New Online Test" onClose={onClose}>
      <div className="space-y-3">
        <div>
          <label className="text-xs font-medium text-muted-foreground">Module</label>
          <select value={moduleId} onChange={(e) => setModuleId(e.target.value)} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm">
            {modules.map((m) => <option key={m.id} value={m.id}>{m.courseName} — {m.title}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs font-medium text-muted-foreground">Title</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="text-xs font-medium text-muted-foreground">Duration (minutes)</label>
          <input
            type="number"
            min={1}
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(Number(e.target.value) || 45)}
            className="w-full mt-1 border rounded-lg px-3 py-2 text-sm"
          />
        </div>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Create" />
    </Modal>
  );
}

function OnlineTestDetailModal({ testId, modules, canEdit, onClose, setError }: {
  testId: string; modules: (ModuleLite & { courseName: string })[]; canEdit: boolean; onClose: () => void; setError: (s: string) => void;
}) {
  const [test, setTest] = useState<OnlineTest | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAddQ, setShowAddQ] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false);
  const [metaTitle, setMetaTitle] = useState('');
  const [metaDuration, setMetaDuration] = useState(45);
  const [metaModuleId, setMetaModuleId] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);

  const refresh = useCallback(() => {
    setLoading(true);
    api.get(`/api/production/online-tests/${testId}`).then((res) => setTest(res.data.data)).catch(() => setTest(null)).finally(() => setLoading(false));
  }, [testId]);

  useEffect(() => { refresh(); }, [refresh]);

  const deleteTest = async () => {
    if (!window.confirm('Delete this test and all its questions? This cannot be undone.')) return;
    setDeleting(true);
    try {
      await api.delete(`/api/production/online-tests/${testId}`);
      onClose();
    } catch (err) { setError(errMsg(err, 'Could not delete test')); setDeleting(false); }
  };

  const deleteQuestion = async (qId: string) => {
    if (!window.confirm('Delete this question?')) return;
    try {
      await api.delete(`/api/production/online-tests/${testId}/questions/${qId}`);
      refresh();
    } catch (err) { setError(errMsg(err, 'Could not delete question')); }
  };

  const startEditMeta = () => {
    if (!test) return;
    setMetaTitle(test.title);
    setMetaDuration(test.durationMinutes);
    setMetaModuleId(test.moduleId);
    setEditingMeta(true);
  };

  const saveMeta = async () => {
    if (!metaTitle.trim()) { setError('Title is required'); return; }
    setSavingMeta(true);
    setError('');
    try {
      await api.put(`/api/production/online-tests/${testId}`, { title: metaTitle.trim(), durationMinutes: metaDuration, moduleId: metaModuleId });
      setEditingMeta(false);
      refresh();
    } catch (err) { setError(errMsg(err, 'Could not update test')); } finally { setSavingMeta(false); }
  };

  return (
    <>
      <Modal title={test ? test.title : 'Online Test'} onClose={onClose} wide>
        {loading ? (
          <div className="text-center text-muted-foreground py-8">Loading...</div>
        ) : !test ? (
          <p className="text-sm text-muted-foreground">Could not load test.</p>
        ) : (
          <div className="space-y-4">
            {editingMeta ? (
              <div className="space-y-2 border rounded-lg p-3 bg-muted/20">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Module</label>
                  <select value={metaModuleId} onChange={(e) => setMetaModuleId(e.target.value)} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm">
                    {modules.map((m) => <option key={m.id} value={m.id}>{m.courseName} — {m.title}</option>)}
                  </select>
                </div>
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <label className="text-xs font-medium text-muted-foreground">Title</label>
                    <input value={metaTitle} onChange={(e) => setMetaTitle(e.target.value)} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div className="w-32">
                    <label className="text-xs font-medium text-muted-foreground">Duration (min)</label>
                    <input type="number" min={1} value={metaDuration} onChange={(e) => setMetaDuration(Number(e.target.value))} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <button onClick={saveMeta} disabled={savingMeta} className="px-3 py-2 text-xs rounded-lg bg-blue-600 text-white disabled:opacity-50">{savingMeta ? 'Saving...' : 'Save'}</button>
                  <button onClick={() => setEditingMeta(false)} className="px-3 py-2 text-xs rounded-lg border">Cancel</button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground flex items-center gap-2">
                {test.module.title} · {test.durationMinutes} min duration · {test.questions?.length ?? 0} question{(test.questions?.length ?? 0) === 1 ? '' : 's'}
                {canEdit && (
                  <button onClick={startEditMeta} title="Edit title/duration" className="text-muted-foreground hover:text-foreground">
                    <Pencil className="w-3 h-3" />
                  </button>
                )}
              </p>
            )}

            {canEdit && (
              <div className="flex gap-2">
                <button onClick={() => setShowAddQ(true)} className="flex items-center gap-1.5 text-xs px-3 py-2 border rounded-lg hover:bg-muted/50">
                  <Plus className="w-3 h-3" /> Add question
                </button>
                <button onClick={() => setShowBulk(true)} className="flex items-center gap-1.5 text-xs px-3 py-2 border rounded-lg hover:bg-muted/50">
                  <Upload className="w-3 h-3" /> Bulk upload
                </button>
                <button onClick={deleteTest} disabled={deleting} className="ml-auto flex items-center gap-1.5 text-xs px-3 py-2 border border-red-200 text-red-600 rounded-lg hover:bg-red-50 disabled:opacity-60">
                  <Trash2 className="w-3 h-3" /> Delete test
                </button>
              </div>
            )}

            <div className="space-y-2 max-h-[45vh] overflow-y-auto pr-1">
              {(test.questions || []).length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-6">No questions yet.</p>
              ) : (
                (test.questions || []).map((q, i) => (
                  <div key={q.id} className="border rounded-lg p-3 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium">
                        {i + 1}. {q.prompt} <span className="text-xs text-muted-foreground">({q.marks} mark{q.marks === 1 ? '' : 's'})</span>
                      </p>
                      {canEdit && (
                        <button onClick={() => deleteQuestion(q.id)} className="text-red-600 p-1"><Trash2 className="w-3 h-3" /></button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-xs">
                      {q.options.map((opt, oIdx) => (
                        <span key={oIdx} className={`px-2 py-1 rounded ${oIdx === q.correctIndex ? 'bg-green-100 text-green-700' : 'bg-muted/40'}`}>{opt}</span>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>
      {showAddQ && (
        <AddQuestionModal testId={testId} onClose={() => setShowAddQ(false)} setError={setError} onSaved={() => { setShowAddQ(false); refresh(); }} />
      )}
      {showBulk && (
        <BulkUploadQuestionsModal testId={testId} onClose={() => setShowBulk(false)} setError={setError} onSaved={() => { setShowBulk(false); refresh(); }} />
      )}
    </>
  );
}

function AddQuestionModal({ testId, endpointBase, onClose, setError, onSaved }: {
  testId: string; endpointBase?: string; onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [options, setOptions] = useState(['', '', '', '']);
  const [correctIndex, setCorrectIndex] = useState(0);
  const [marks, setMarks] = useState(1);
  const [saving, setSaving] = useState(false);

  const updateOption = (idx: number, value: string) => setOptions((opts) => opts.map((o, i) => (i === idx ? value : o)));

  const submit = async () => {
    const filled = options.filter((o) => o.trim());
    if (!prompt.trim() || filled.length < 2) { setError('Prompt and at least 2 options are required'); return; }
    setSaving(true);
    setError('');
    try {
      await api.post(`${endpointBase || '/api/production/online-tests'}/${testId}/questions`, {
        prompt: prompt.trim(), options: options.map((o) => o.trim()).filter(Boolean), correctIndex, marks,
      });
      onSaved();
    } catch (err) { setError(errMsg(err, 'Could not add question')); } finally { setSaving(false); }
  };

  return (
    <Modal title="Add Question" onClose={onClose}>
      <div className="space-y-3">
        <div>
          <label className="text-xs font-medium text-muted-foreground">Question prompt</label>
          <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={2} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
        </div>
        <div className="space-y-2">
          {options.map((opt, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input type="radio" name="correct" checked={correctIndex === idx} onChange={() => setCorrectIndex(idx)} />
              <input
                value={opt}
                onChange={(e) => updateOption(idx, e.target.value)}
                placeholder={`Option ${idx + 1}`}
                className="flex-1 border rounded-lg px-3 py-2 text-sm"
              />
            </div>
          ))}
          <p className="text-xs text-muted-foreground">Select the radio button next to the correct option.</p>
        </div>
        <div>
          <label className="text-xs font-medium text-muted-foreground">Marks</label>
          <input type="number" min={1} value={marks} onChange={(e) => setMarks(Number(e.target.value) || 1)} className="w-full mt-1 border rounded-lg px-3 py-2 text-sm" />
        </div>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Add" />
    </Modal>
  );
}

type QuestionBulkRow = {
  prompt?: string; question?: string;
  option1?: string; option2?: string; option3?: string; option4?: string;
  optionA?: string; optionB?: string; optionC?: string; optionD?: string;
  correctOption?: string | number; correctAnswer?: string | number; correct?: string | number;
  marks?: string | number;
};
type QuestionBulkResult = { row: number; status: 'created' | 'failed'; message?: string };

function BulkUploadQuestionsModal({ testId, endpointBase, onClose, setError, onSaved }: {
  testId: string; endpointBase?: string; onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [rows, setRows] = useState<QuestionBulkRow[]>([]);
  const [fileName, setFileName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [results, setResults] = useState<QuestionBulkResult[] | null>(null);

  const downloadTemplate = () => {
    const ws = XLSX.utils.json_to_sheet([
      { prompt: 'What is 2 + 2?', option1: '3', option2: '4', option3: '5', option4: '6', correctOption: 2, marks: 1 },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Questions');
    XLSX.writeFile(wb, 'online_test_questions_template.xlsx');
  };

  const onFile = (file: File) => {
    setFileName(file.name);
    setResults(null);
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = e.target?.result;
        const wb = XLSX.read(data, { type: 'binary' });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const json = XLSX.utils.sheet_to_json<QuestionBulkRow>(sheet, { defval: '' });
        setRows(json);
      } catch {
        setError('Could not parse the file. Please use the template format.');
      }
    };
    reader.readAsBinaryString(file);
  };

  const submit = async () => {
    if (!rows.length) { setError('Choose a file with question rows first'); return; }
    setUploading(true);
    setError('');
    try {
      const res = await api.post(`${endpointBase || '/api/production/online-tests'}/${testId}/questions/bulk`, { questions: rows });
      setResults(res.data.data.results);
      onSaved();
    } catch (err) { setError(errMsg(err, 'Bulk upload failed')); } finally { setUploading(false); }
  };

  const createdCount = results?.filter((r) => r.status === 'created').length ?? 0;
  const errorCount = results ? results.length - createdCount : 0;

  return (
    <Modal title="Bulk Upload Questions" onClose={onClose}>
      <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
        <p className="text-xs text-muted-foreground">
          Upload an Excel/CSV file with columns: <code>prompt, option1, option2, option3, option4, correctOption, marks</code>.
          <code>correctOption</code> is 1-indexed (1 = option1). <code>marks</code> defaults to 1 if left blank.
        </p>
        <button onClick={downloadTemplate} className="text-xs px-3 py-2 border rounded-lg hover:bg-muted/50 flex items-center gap-1">
          <Download className="w-3 h-3" /> Download template
        </button>
        <input
          type="file"
          accept=".xlsx,.xls,.csv"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }}
          className="w-full text-sm border rounded-lg px-3 py-2"
        />
        {fileName && !results && (
          <p className="text-xs text-muted-foreground">{fileName} — {rows.length} row{rows.length === 1 ? '' : 's'} parsed.</p>
        )}
        {results && (
          <div className="space-y-2">
            <p className="text-sm font-medium">{createdCount} created, {errorCount} failed</p>
            <div className="border rounded-lg max-h-48 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/40 text-left">
                  <tr><th className="px-2 py-1">Row</th><th className="px-2 py-1">Status</th><th className="px-2 py-1">Message</th></tr>
                </thead>
                <tbody className="divide-y">
                  {results.map((r) => (
                    <tr key={r.row}>
                      <td className="px-2 py-1">{r.row}</td>
                      <td className={`px-2 py-1 ${r.status === 'created' ? 'text-green-700' : 'text-red-700'}`}>{r.status}</td>
                      <td className="px-2 py-1">{r.message || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={uploading} label={results ? 'Upload another' : 'Upload'} />
    </Modal>
  );
}

// ── REPORTS ────────────────────────────────────────────────────────────────

type ReportsSubTab = 'trainer' | 'batches' | 'attendance' | 'students' | 'kra' | 'comfort' | 'recipients';

function ReportsTab({ canEdit, setError }: { canEdit: boolean; setError: (s: string) => void }) {
  const [subTab, setSubTab] = useState<ReportsSubTab>('trainer');

  const SUB_TABS: { id: ReportsSubTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'trainer', label: 'Trainer Report', icon: BarChart3 },
    { id: 'batches', label: 'Batch / Sub-batch', icon: CalendarRange },
    { id: 'attendance', label: 'Attendance', icon: ClipboardList },
    { id: 'students', label: 'Student (A–Z)', icon: GraduationCap },
    { id: 'kra', label: 'Daily KRA', icon: NotebookPen },
    { id: 'comfort', label: 'Comfort', icon: ClipboardList },
    { id: 'recipients', label: 'Email Recipients', icon: Mail },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 border-b overflow-x-auto">
        {SUB_TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`flex items-center gap-2 px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
                subTab === t.id ? 'border-blue-600 text-blue-600' : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="w-4 h-4" /> {t.label}
            </button>
          );
        })}
      </div>
      {subTab === 'trainer' ? (
        <TrainerReportPanel setError={setError} />
      ) : subTab === 'batches' ? (
        <BatchReportPanel setError={setError} />
      ) : subTab === 'attendance' ? (
        <AttendanceReportPanel setError={setError} />
      ) : subTab === 'students' ? (
        <StudentReportPanel setError={setError} />
      ) : subTab === 'kra' ? (
        <KraReportPanel setError={setError} />
      ) : subTab === 'comfort' ? (
        <ComfortReportPanel setError={setError} />
      ) : (
        <RecipientsPanel canEdit={canEdit} setError={setError} />
      )}
    </div>
  );
}

function DateRangeBar({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <label className="text-muted-foreground">From</label>
      <input type="date" value={from} onChange={(e) => onChange(e.target.value, to)} className="border rounded-lg px-2 py-1" />
      <label className="text-muted-foreground">To</label>
      <input type="date" value={to} onChange={(e) => onChange(from, e.target.value)} className="border rounded-lg px-2 py-1" />
    </div>
  );
}

function defaultRange() {
  const to = new Date();
  const from = new Date(to.getTime() - 29 * 86400000);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  return { from: fmt(from), to: fmt(to) };
}

/** Date range picker with a "Single date" toggle — wraps DateRangeBar so reports that want to
 *  filter by exactly one day don't force the user to set From/To to the same value manually. */
function DateFilterBar({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const [single, setSingle] = useState(from === to);
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <label className="flex items-center gap-1 text-xs text-muted-foreground whitespace-nowrap">
        <input
          type="checkbox"
          checked={single}
          onChange={(e) => { setSingle(e.target.checked); if (e.target.checked) onChange(from, from); }}
        />
        Single date
      </label>
      {single ? (
        <div className="flex items-center gap-2">
          <label className="text-muted-foreground">Date</label>
          <input type="date" value={from} onChange={(e) => onChange(e.target.value, e.target.value)} className="border rounded-lg px-2 py-1" />
        </div>
      ) : (
        <DateRangeBar from={from} to={to} onChange={onChange} />
      )}
    </div>
  );
}

/** Generic "export current rows to an .xlsx file" helper, reusing the same `xlsx` package
 *  already used elsewhere in this page for bulk-upload templates. */
function exportRowsToExcel(filename: string, rows: Record<string, unknown>[], sheetName = 'Report') {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, filename);
}

// batchId / scheduleId / courseId / trainerId / daysType hold comma-separated ids (several can be picked); track stays single.
interface ReportFilters { batchId: string; scheduleId: string; courseId: string; track: string; trainerId: string; daysType: string; }
const EMPTY_REPORT_FILTERS: ReportFilters = { batchId: '', scheduleId: '', courseId: '', track: '', trainerId: '', daysType: '' };
const csv = (v: string) => v.split(',').filter(Boolean);

/** Dropdown with tick boxes — pick several values; the value is a comma-separated string ('' = all). */
function MultiSelectFilter({ label, options, value, onChange, width = 'w-64' }: {
  label: string; options: { value: string; label: string }[]; value: string; onChange: (v: string) => void; width?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const picked = csv(value);
  const shown = options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase()));
  const toggle = (v: string) => onChange((picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v]).join(','));
  const summary = picked.length === 0 ? label
    : picked.length === 1 ? (options.find((o) => o.value === picked[0])?.label ?? '1 selected')
    : `${picked.length} selected`;
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} className={`border rounded-lg px-2 py-1 text-sm bg-background max-w-[14rem] truncate flex items-center gap-1 ${picked.length ? 'border-blue-500 text-blue-700' : ''}`}>
        <span className="truncate">{summary}</span><span className="text-[10px]">▾</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className={`absolute left-0 top-9 z-40 ${width} rounded-lg border bg-white text-gray-800 shadow-xl p-2 text-xs`}>
            {options.length > 8 && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="w-full border rounded px-2 py-1 mb-2" />}
            <div className="flex justify-between mb-1">
              <button type="button" className="text-blue-600" onClick={() => onChange(options.map((o) => o.value).join(','))}>Select all</button>
              <button type="button" className="text-blue-600" onClick={() => onChange('')}>Clear</button>
            </div>
            <div className="max-h-60 overflow-y-auto space-y-0.5">
              {shown.map((o) => (
                <label key={o.value} className="flex items-center gap-2 px-1 py-0.5 hover:bg-gray-50 rounded cursor-pointer">
                  <input type="checkbox" checked={picked.includes(o.value)} onChange={() => toggle(o.value)} />
                  <span>{o.label}</span>
                </label>
              ))}
              {shown.length === 0 && <p className="text-muted-foreground px-1 py-1">No matches</p>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

interface ReportBatchOption {
  id: string;
  code: string;
  schedules: { id: string; code: string | null; course: { name: string }; trainers?: { trainerId: string }[] }[];
}

/** Shared Batch / Sub-batch / Course / Track (/ Trainer) filter row reused across report panels.
 *  Options are loaded once from the same list endpoints the Batches & Courses tabs use. The
 *  trainer dropdown is opt-in via `showTrainer` since not every report needs it. */
function ReportFilterBar({ filters, onChange, showTrainer }: { filters: ReportFilters; onChange: (f: ReportFilters) => void; showTrainer?: boolean }) {
  const [batchOptions, setBatchOptions] = useState<ReportBatchOption[]>([]);
  const [courseOptions, setCourseOptions] = useState<{ id: string; name: string }[]>([]);
  const [trainerOptions, setTrainerOptions] = useState<{ id: string; firstName: string; lastName: string; employeeCode: string }[]>([]);

  useEffect(() => {
    api.get('/api/production/batches')
      .then((res) => setBatchOptions(res.data.data.map((b: ReportBatchOption) => ({
        id: b.id,
        code: b.code,
        schedules: (b.schedules || []).map((s) => ({ id: s.id, code: s.code, course: s.course, trainers: s.trainers || [] })),
      }))))
      .catch(() => setBatchOptions([]));
    api.get('/api/production/courses').then((res) => setCourseOptions(res.data.data.map((c: AcademyCourse) => ({ id: c.id, name: c.name })))).catch(() => setCourseOptions([]));
  }, []);

  useEffect(() => {
    if (!showTrainer) return;
    api.get('/api/employees', { params: { limit: 500 } })
      .then((res) => {
        const all: EmployeeLite[] = res.data.data;
        const productionOnly = all.filter(
          (e) => e.department?.name?.toLowerCase().includes('production') && e.status !== 'TERMINATED' && e.status !== 'RESIGNED'
        );
        setTrainerOptions(productionOnly.map((e) => ({ id: e.id, firstName: e.firstName, lastName: e.lastName, employeeCode: e.employeeCode || '' })));
      })
      .catch(() => setTrainerOptions([]));
  }, [showTrainer]);

  // Sub-batch options: scoped to the selected batch (or every batch, if none
  // picked yet) AND to the selected trainer — so picking a trainer narrows
  // the sub-batch list down to only the sub-batches that trainer handles.
  const pickedBatches = csv(filters.batchId), pickedTrainers = csv(filters.trainerId);
  const scheduleOptions = (pickedBatches.length ? batchOptions.filter((b) => pickedBatches.includes(b.id)) : batchOptions)
    .flatMap((b) => b.schedules
      .filter((s) => !pickedTrainers.length || (s.trainers || []).some((t) => pickedTrainers.includes(t.trainerId)))
      .map((s) => ({ id: s.id, label: `${b.code} — ${s.code ? `${s.code} · ` : ''}${s.course.name}` })));

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <MultiSelectFilter
        label="All batches" value={filters.batchId} width="w-56"
        options={batchOptions.map((b) => ({ value: b.id, label: b.code }))}
        onChange={(v) => {
          // Drop picked sub-batches that no longer belong to the picked batches.
          const keep = csv(filters.scheduleId).filter((id) => !csv(v).length || batchOptions.some((b) => csv(v).includes(b.id) && b.schedules.some((s) => s.id === id)));
          onChange({ ...filters, batchId: v, scheduleId: keep.join(',') });
        }}
      />
      <MultiSelectFilter
        label="All sub-batches" value={filters.scheduleId} width="w-80"
        options={scheduleOptions.map((s) => ({ value: s.id, label: s.label }))}
        onChange={(v) => onChange({ ...filters, scheduleId: v })}
      />
      <MultiSelectFilter
        label="All courses" value={filters.courseId} width="w-64"
        options={courseOptions.map((c) => ({ value: c.id, label: c.name }))}
        onChange={(v) => onChange({ ...filters, courseId: v })}
      />
      <MultiSelectFilter
        label="Weekday & weekend" value={filters.daysType} width="w-44"
        options={[{ value: 'WEEKDAY', label: 'Weekday batches' }, { value: 'WEEKEND', label: 'Weekend batches' }]}
        onChange={(v) => onChange({ ...filters, daysType: v })}
      />
      <select
        value={filters.track}
        onChange={(e) => onChange({ ...filters, track: e.target.value })}
        className="border rounded-lg px-2 py-1"
      >
        <option value="">All tracks</option>
        {TRACKS.map((t) => <option key={t} value={t}>{TRACK_LABEL[t]}</option>)}
      </select>
      {showTrainer && (
        <MultiSelectFilter
          label="All trainers" value={filters.trainerId} width="w-64"
          options={trainerOptions.map((t) => ({ value: t.id, label: `${t.firstName} ${t.lastName} (${t.employeeCode})` }))}
          onChange={(v) => {
            // Drop picked sub-batches that none of the picked trainers handle (they'd vanish from the narrowed list).
            const keep = csv(filters.scheduleId).filter((id) => !csv(v).length
              || batchOptions.some((b) => b.schedules.some((s) => s.id === id && (s.trainers || []).some((t) => csv(v).includes(t.trainerId)))));
            onChange({ ...filters, trainerId: v, scheduleId: keep.join(',') });
          }}
        />
      )}
      {(filters.batchId || filters.scheduleId || filters.courseId || filters.track || filters.trainerId || filters.daysType) && (
        <button onClick={() => onChange(EMPTY_REPORT_FILTERS)} className="text-xs text-blue-600">Clear filters</button>
      )}
    </div>
  );
}

interface TrainerReportRow {
  trainerId: string; trainerName: string; employeeCode: string;
  scheduleCount: number; totalStudents: number; kraEntriesLogged: number; testsSet: number; feedbackGiven: number;
  schedules: { scheduleId: string; courseName: string; batchCode: string; studentCount: number }[];
}

function TrainerReportPanel({ setError }: { setError: (s: string) => void }) {
  const [rows, setRows] = useState<TrainerReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState(defaultRange());
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    api.get('/api/production/reports/trainer', { params: { from: range.from, to: range.to } })
      .then((res) => setRows(res.data.data))
      .catch((err) => setError(errMsg(err, 'Failed to load trainer report')))
      .finally(() => setLoading(false));
  }, [range, setError]);

  return (
    <div className="space-y-3">
      <DateRangeBar from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
      {loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground py-8 text-center">No trainer assignments found.</p>
      ) : (
        <div className="border rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2">Trainer</th>
                <th className="px-3 py-2">Sub-batches</th>
                <th className="px-3 py-2">Students</th>
                <th className="px-3 py-2">KRA logs</th>
                <th className="px-3 py-2">Tests set</th>
                <th className="px-3 py-2">Feedback given</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <React.Fragment key={r.trainerId}>
                  <tr>
                    <td className="px-3 py-2 font-medium">{r.trainerName} <span className="text-xs text-muted-foreground">({r.employeeCode})</span></td>
                    <td className="px-3 py-2">{r.scheduleCount}</td>
                    <td className="px-3 py-2">{r.totalStudents}</td>
                    <td className="px-3 py-2">{r.kraEntriesLogged}</td>
                    <td className="px-3 py-2">{r.testsSet}</td>
                    <td className="px-3 py-2">{r.feedbackGiven}</td>
                    <td className="px-3 py-2">
                      <button onClick={() => setExpanded(expanded === r.trainerId ? null : r.trainerId)} className="text-blue-600 text-xs flex items-center gap-1">
                        {expanded === r.trainerId ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} Schedules
                      </button>
                    </td>
                  </tr>
                  {expanded === r.trainerId && (
                    <tr>
                      <td colSpan={9} className="px-3 py-2 bg-muted/20">
                        <div className="flex flex-wrap gap-2">
                          {r.schedules.map((s) => (
                            <span key={s.scheduleId} className="text-xs border rounded-lg px-2 py-1 bg-white">
                              {s.batchCode} · {s.courseName} · {s.studentCount} students
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface BatchReportRow {
  batchId: string; batchCode: string; status: string; subBatchCount: number; totalStudents: number;
  subBatches: {
    scheduleId: string; courseName: string; timing: string; dayPattern: string; mode: string;
    trainers: string[]; studentCount: number; trackBreakdown: Record<string, number>;
  }[];
}

function BatchReportPanel({ setError }: { setError: (s: string) => void }) {
  const [rows, setRows] = useState<BatchReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [filters, setFilters] = useState<ReportFilters>(EMPTY_REPORT_FILTERS);

  useEffect(() => {
    setLoading(true);
    api.get('/api/production/reports/batches', {
      params: { batchId: filters.batchId || undefined, courseId: filters.courseId || undefined, daysType: filters.daysType || undefined },
    })
      .then((res) => setRows(res.data.data))
      .catch((err) => setError(errMsg(err, 'Failed to load batch report')))
      .finally(() => setLoading(false));
  }, [filters, setError]);

  return (
    <div className="space-y-3">
      <ReportFilterBar filters={filters} onChange={setFilters} />
      {loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground py-8 text-center">No batches found.</p>
      ) : (
        rows.map((b) => (
          <div key={b.batchId} className="border rounded-lg">
            <button
              onClick={() => setExpanded(expanded === b.batchId ? null : b.batchId)}
              className="w-full flex items-center justify-between px-4 py-3 text-left"
            >
              <div className="flex items-center gap-2">
                {expanded === b.batchId ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                <span className="font-medium">{b.batchCode}</span>
                <span className="text-xs text-muted-foreground border rounded-full px-2 py-0.5">{b.status}</span>
              </div>
              <span className="text-sm text-muted-foreground">{b.subBatchCount} sub-batch{b.subBatchCount === 1 ? '' : 'es'} · {b.totalStudents} students</span>
            </button>
            {expanded === b.batchId && (
              <div className="border-t divide-y">
                {b.subBatches
                  .filter((s) => !filters.track || (s.trackBreakdown[filters.track] || 0) > 0)
                  .map((s) => (
                    <SubBatchDrilldown key={s.scheduleId} subBatch={s} track={filters.track} setError={setError} />
                  ))}
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
}

/** One sub-batch row inside the Batch / Sub-batch report, with two on-demand drill-downs:
 *  "Day-wise KRA" (what was taught, date by date — from the same KRAEntry data as the
 *  standalone Daily KRA tab, scoped to this sub-batch via scheduleId) and "Students" (roster
 *  with project submission status, reusing the student-list + per-student report endpoints). */
function SubBatchDrilldown({ subBatch: s, track, setError }: {
  subBatch: BatchReportRow['subBatches'][number]; track: string; setError: (s: string) => void;
}) {
  const [open, setOpen] = useState<'kra' | 'students' | null>(null);
  const [kra, setKra] = useState<KraRow[] | null>(null);
  const [loadingKra, setLoadingKra] = useState(false);
  const [students, setStudents] = useState<SubBatchStudentRow[] | null>(null);
  const [loadingStudents, setLoadingStudents] = useState(false);

  function toggleKra() {
    if (open === 'kra') { setOpen(null); return; }
    setOpen('kra');
    if (kra) return;
    setLoadingKra(true);
    api.get('/api/production/reports/kra', { params: { scheduleId: s.scheduleId, track: track || undefined } })
      .then((res) => setKra(res.data.data))
      .catch((err) => setError(errMsg(err, 'Failed to load day-wise KRA')))
      .finally(() => setLoadingKra(false));
  }

  function toggleStudents() {
    if (open === 'students') { setOpen(null); return; }
    setOpen('students');
    if (students) return;
    setLoadingStudents(true);
    api.get('/api/production/reports/students', { params: { scheduleId: s.scheduleId, track: track || undefined } })
      .then(async (res) => {
        const list: StudentListRow[] = res.data.data;
        const details = await Promise.all(list.map((st) =>
          api.get(`/api/production/reports/students/${st.id}`).then((r) => r.data.data as StudentReportData).catch(() => null)
        ));
        setStudents(list.map((st, i) => {
          const sched = details[i]?.schedules.find((sc) => sc.scheduleId === s.scheduleId);
          return { student: st, projects: sched?.projects || [] };
        }));
      })
      .catch((err) => setError(errMsg(err, 'Failed to load student roster')))
      .finally(() => setLoadingStudents(false));
  }

  return (
    <div className="px-4 py-3 text-sm space-y-2">
      <div className="grid sm:grid-cols-2 gap-2">
        <div>
          <p className="font-medium">{s.courseName}</p>
          <p className="text-xs text-muted-foreground">{s.timing} · {s.dayPattern} · {s.mode}</p>
          <p className="text-xs text-muted-foreground">Trainers: {s.trainers.length ? s.trainers.join(', ') : '—'}</p>
        </div>
        <div className="flex items-center gap-2 sm:justify-end">
          {TRACKS.map((t) => (
            <span key={t} className="text-xs border rounded-lg px-2 py-1">{TRACK_LABEL[t]}: {s.trackBreakdown[t] || 0}</span>
          ))}
          <span className="text-xs font-medium border rounded-lg px-2 py-1 bg-muted/40">Total: {s.studentCount}</span>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button onClick={toggleKra} className="text-blue-600 text-xs flex items-center gap-1">
          {open === 'kra' ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} Day-wise KRA (what happened in class)
        </button>
        <button onClick={toggleStudents} className="text-blue-600 text-xs flex items-center gap-1">
          {open === 'students' ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} Students &amp; projects
        </button>
      </div>
      {open === 'kra' && (
        <div className="bg-muted/20 rounded-lg p-3 space-y-2">
          {loadingKra ? (
            <p className="text-xs text-muted-foreground">Loading...</p>
          ) : !kra || kra.length === 0 ? (
            <p className="text-xs text-muted-foreground">No KRA entries logged for this sub-batch yet.</p>
          ) : (
            kra.map((r) => (
              <div key={r.id} className="border rounded-lg p-2 bg-white">
                <div className="flex items-center justify-between flex-wrap gap-1">
                  <p className="text-xs font-medium">{new Date(r.date).toLocaleDateString()}{r.track ? ` · ${TRACK_LABEL[r.track]}` : ''}</p>
                  <p className="text-xs text-muted-foreground">{r.trainer.firstName} {r.trainer.lastName}{r.module ? ` · ${r.module.title}` : ''}</p>
                </div>
                <p className="text-xs mt-1">{r.topicsCovered}</p>
                {r.notes && <p className="text-xs text-muted-foreground mt-0.5">Notes: {r.notes}</p>}
              </div>
            ))
          )}
        </div>
      )}
      {open === 'students' && (
        <div className="bg-muted/20 rounded-lg p-3 space-y-2">
          {loadingStudents ? (
            <p className="text-xs text-muted-foreground">Loading...</p>
          ) : !students || students.length === 0 ? (
            <p className="text-xs text-muted-foreground">No students enrolled in this sub-batch.</p>
          ) : (
            students.map(({ student: st, projects }) => (
              <div key={st.id} className="border rounded-lg p-2 bg-white text-xs">
                <div className="flex items-center justify-between flex-wrap gap-1">
                  <span className="font-medium">{st.firstName} {st.lastName} <span className="text-muted-foreground">({st.studentCode} · {TRACK_LABEL[st.track]})</span></span>
                  <span className="text-muted-foreground">{projects.length} project{projects.length === 1 ? '' : 's'}</span>
                </div>
                {projects.length === 0 ? (
                  <p className="text-muted-foreground mt-1">No submissions.</p>
                ) : (
                  <div className="mt-1 space-y-0.5">
                    {projects.map((p) => (
                      <div key={p.id} className="flex items-center justify-between">
                        <span>{p.projectTitle} <span className="text-muted-foreground">({p.moduleTitle})</span></span>
                        <span className="text-muted-foreground">{p.status}{p.graded ? ` · ${p.grade}/${p.maxGrade}` : ''}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

interface SubBatchStudentRow { student: StudentListRow; projects: StudentReportData['schedules'][number]['projects']; }

interface AttendanceReportRow {
  enrollmentId: string;
  studentId: string; studentName: string; studentCode: string; track: StudentTrack; phone?: string; studentStatus?: string;
  batchCode: string; courseName: string; totalDays: number; present: number; absent: number;
  attendancePct: number | null; absentDates: string[];
}

// ── COMFORT REPORT ─────────────────────────────────────────────────────────
interface ComfortRow {
  enrollmentId: string; studentId: string; studentCode: string; studentName: string; phone: string; email: string | null;
  type: string; slot: string; slotTime: string; track: string; placementStatus: string;
  batchCode: string; courseName: string; trainers: string; scheduleId: string; courseId: string;
  total: number; present: number; absent: number; attendancePct: number | null;
  moduleMarks: Record<string, { got: number; max: number } | null>;
  modulesDone: number; avgMark: number | null; avgPct: number | null;
  mainProject: string; presentationDone: boolean; presentationAt: string | null; presentationPhotos: string[];
  certificateEligible: boolean; trainerComments: string; status: string;
}
interface ComfortModule { id: string; courseId: string; order: number; title: string }
interface ComfortCol { key: string; label: string; get: (r: ComfortRow) => string; width?: number; sticky?: number }

const COMFORT_SESSIONS = [
  { value: '', label: 'All sessions' },
  { value: 'MORNING', label: 'Morning' },
  { value: 'AFTERNOON', label: 'Afternoon' },
  { value: 'EVENING', label: 'Evening' },
];

/** Excel-style header filter: search + tick-list of distinct values + A→Z / Z→A. */
function ColumnFilterHeader({
  label, values, selected, onChange, sort, onSort,
}: {
  label: string; values: string[]; selected: Set<string> | undefined; onChange: (s: Set<string> | undefined) => void;
  sort: 'asc' | 'desc' | null; onSort: (d: 'asc' | 'desc' | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const shown = values.filter((v) => (v || '(Blank)').toLowerCase().includes(q.toLowerCase()));
  const active = !!selected;
  const toggle = (v: string) => {
    const next = new Set(selected ?? values);
    if (next.has(v)) next.delete(v); else next.add(v);
    onChange(next.size === values.length ? undefined : next);
  };
  return (
    <div className="relative inline-flex items-center gap-1">
      <span>{label}</span>
      <button onClick={() => setOpen((o) => !o)} className={`px-1 rounded text-[10px] leading-4 ${active || sort ? 'bg-blue-600 text-white' : 'bg-white/20 hover:bg-white/40'}`} title="Filter / sort">▾</button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-6 z-40 w-56 rounded-lg border bg-white text-gray-800 shadow-xl p-2 font-normal text-xs">
            <div className="flex gap-1 mb-2">
              <button onClick={() => onSort(sort === 'asc' ? null : 'asc')} className={`flex-1 border rounded px-1 py-1 ${sort === 'asc' ? 'bg-blue-50 border-blue-400' : ''}`}>Sort A→Z</button>
              <button onClick={() => onSort(sort === 'desc' ? null : 'desc')} className={`flex-1 border rounded px-1 py-1 ${sort === 'desc' ? 'bg-blue-50 border-blue-400' : ''}`}>Sort Z→A</button>
            </div>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="w-full border rounded px-2 py-1 mb-2" />
            <div className="flex justify-between mb-1">
              <button className="text-blue-600" onClick={() => onChange(undefined)}>Select all</button>
              <button className="text-blue-600" onClick={() => onChange(new Set())}>Clear</button>
            </div>
            <div className="max-h-48 overflow-y-auto space-y-0.5">
              {shown.map((v) => (
                <label key={v} className="flex items-center gap-2 px-1 py-0.5 hover:bg-gray-50 rounded cursor-pointer">
                  <input type="checkbox" checked={!selected || selected.has(v)} onChange={() => toggle(v)} />
                  <span className="truncate">{v || '(Blank)'}</span>
                </label>
              ))}
              {shown.length === 0 && <p className="text-muted-foreground px-1 py-1">No matches</p>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Rank card for one student + sub-batch, opened from the Comfort report. */
function ComfortRankCardModal({ row, modules, onClose }: { row: ComfortRow; modules: ComfortModule[]; onClose: () => void }) {
  const [data, setData] = useState<StudentReportData | null>(null);
  const [error, setErr] = useState('');
  useEffect(() => {
    api.get(`/api/production/reports/students/${row.studentId}`)
      .then((r) => setData(r.data.data))
      .catch((e) => setErr(errMsg(e, 'Failed to load rank card')));
  }, [row.studentId]);
  const sc = data?.schedules.find((s) => s.scheduleId === row.scheduleId);
  const mods = modules.filter((m) => m.courseId === row.courseId);
  return (
    <Modal title={`Rank Card — ${row.studentName} (${row.studentCode})`} onClose={onClose} wide>
      <p className="text-xs text-muted-foreground -mt-2">{row.batchCode} · {row.courseName} · {row.track}</p>
      {error ? <p className="text-sm text-red-600">{error}</p> : !data ? (
        <p className="text-center text-muted-foreground py-6">Loading...</p>
      ) : !sc ? (
        <p className="text-sm text-muted-foreground">No rank data for this sub-batch.</p>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
            <div className="border rounded-lg p-2"><p className="text-xs text-muted-foreground">Rank</p><p className="font-semibold">{sc.rank ? `#${sc.rank} of ${sc.totalStudents}` : '—'}</p></div>
            <div className="border rounded-lg p-2"><p className="text-xs text-muted-foreground">Your score</p><p className="font-semibold">{sc.marksObtained}/{sc.marksMax} ({sc.percentage}%)</p></div>
            <div className="border rounded-lg p-2"><p className="text-xs text-muted-foreground">Class average</p><p className="font-semibold">{sc.classAverage}%</p></div>
            <div className="border rounded-lg p-2"><p className="text-xs text-muted-foreground">Attendance</p><p className="font-semibold">{row.present}/{row.total}{row.attendancePct != null ? ` (${row.attendancePct}%)` : ''}</p></div>
          </div>
          {mods.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-1">Module-wise marks</p>
              <div className="grid sm:grid-cols-2 gap-1">
                {mods.map((m) => {
                  const s = row.moduleMarks[m.id];
                  return (
                    <div key={m.id} className="flex items-center justify-between text-xs border rounded-lg px-2 py-1">
                      <span>M{m.order} {m.title}</span>
                      <span className="font-medium">{s ? `${Math.round(s.got * 10) / 10}/${s.max}` : '—'}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {sc.onlineTests.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-1">Online tests</p>
              <div className="space-y-1">
                {sc.onlineTests.map((t) => (
                  <div key={t.id} className="flex items-center justify-between text-xs border rounded-lg px-2 py-1">
                    <span>{t.testTitle} <span className="text-muted-foreground">({t.moduleTitle})</span></span>
                    <span className="text-muted-foreground">{t.score !== null ? `${t.score}/${t.totalMarks}` : t.status}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {sc.projects.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-1">Projects</p>
              <div className="space-y-1">
                {sc.projects.map((p) => (
                  <div key={p.id} className="flex items-center justify-between text-xs border rounded-lg px-2 py-1">
                    <span>{p.projectTitle} <span className="text-muted-foreground">({p.moduleTitle})</span></span>
                    <span className="text-muted-foreground">{p.status}{p.graded ? ` · ${p.grade}/${p.maxGrade}` : ''}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {sc.moduleFeedback.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-1">Trainer module feedback</p>
              <div className="space-y-1">
                {sc.moduleFeedback.map((f) => (
                  <div key={f.id} className="text-xs border rounded-lg px-2 py-1">
                    <span className="font-medium">{f.moduleTitle}</span>{f.rating ? ` · ${f.rating}/5` : ''}
                    {f.comments && <p className="text-muted-foreground">{f.comments}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2 text-xs">
            <span className={`px-2 py-0.5 rounded-full ${row.presentationDone ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>{row.presentationDone ? 'Presentation done' : 'Presentation pending'}</span>
            <span className={`px-2 py-0.5 rounded-full ${row.certificateEligible ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-700'}`}>{row.certificateEligible ? 'Certificate eligible' : 'Not yet eligible'}</span>
          </div>
        </div>
      )}
    </Modal>
  );
}

function ComfortReportPanel({ setError }: { setError: (s: string) => void }) {
  const [rankRow, setRankRow] = useState<ComfortRow | null>(null);
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<ComfortRow[]>([]);
  const [modules, setModules] = useState<ComfortModule[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<ReportFilters>(EMPTY_REPORT_FILTERS);
  const [session, setSession] = useState('');
  const [colFilters, setColFilters] = useState<Record<string, Set<string> | undefined>>({});
  const [sortBy, setSortBy] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const [advFilter, setAdvFilter] = useState<FilterGroup>(emptyTree());

  useEffect(() => {
    setLoading(true);
    api.get('/api/production/reports/comfort', {
      params: {
        batchId: filters.batchId || undefined, scheduleId: filters.scheduleId || undefined,
        courseId: filters.courseId || undefined, trainerId: filters.trainerId || undefined, daysType: filters.daysType || undefined,
        timing: session || undefined,
      },
    })
      .then((res) => { setRows(res.data.data.rows); setModules(res.data.data.modules); setColFilters({}); })
      .catch((err) => setError(errMsg(err, 'Failed to load comfort report')))
      .finally(() => setLoading(false));
  }, [filters, session, setError]);

  // Track filter is applied client-side (the endpoint has no track param).
  const baseRows = useMemo(() => {
    let out = filters.track ? rows.filter((r) => r.track === filters.track) : rows;
    const q = search.trim().toLowerCase();
    if (q) {
      const digits = q.replace(/\D/g, '');
      out = out.filter((r) =>
        r.studentCode.toLowerCase().includes(q)
        || r.studentName.toLowerCase().includes(q)
        || (r.email || '').toLowerCase().includes(q)
        || (digits.length >= 3 && (r.phone || '').replace(/\D/g, '').includes(digits))
        || (r.phone || '').toLowerCase().includes(q)
        || r.batchCode.toLowerCase().includes(q)
        || r.courseName.toLowerCase().includes(q)
        || r.trainers.toLowerCase().includes(q));
    }
    return out;
  }, [rows, filters.track, search]);

  // Module marks only make sense when the rows are all one course.
  const courseIdsInRows = useMemo(() => Array.from(new Set(baseRows.map((r) => r.courseId))), [baseRows]);
  const singleCourse = courseIdsInRows.length === 1;
  const moduleCols = useMemo(() => (singleCourse ? modules.filter((m) => m.courseId === courseIdsInRows[0]) : []), [modules, singleCourse, courseIdsInRows]);

  const cols: ComfortCol[] = useMemo(() => {
    const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');
    return [
      { key: 'studentCode', label: 'Student #', get: (r) => r.studentCode },
      { key: 'studentName', label: 'Student Name', get: (r) => r.studentName },
      { key: 'phone', label: 'Phone', get: (r) => r.phone },
      { key: 'email', label: 'Mail ID', get: (r) => r.email || '' },
      { key: 'type', label: 'Type', get: (r) => r.type },
      { key: 'slot', label: 'Slot', get: (r) => r.slot },
      { key: 'batchCode', label: 'Batch', get: (r) => r.batchCode },
      { key: 'courseName', label: 'Course', get: (r) => r.courseName },
      { key: 'trainers', label: 'Trainer', get: (r) => r.trainers },
      { key: 'placementStatus', label: 'Placement Status', get: (r) => r.placementStatus },
      { key: 'total', label: 'Total', get: (r) => String(r.total) },
      { key: 'present', label: 'P', get: (r) => String(r.present) },
      { key: 'absent', label: 'A', get: (r) => String(r.absent) },
      { key: 'attendancePct', label: '%', get: (r) => (r.attendancePct == null ? '' : `${r.attendancePct}%`) },
      ...moduleCols.map((m) => ({
        key: `m_${m.id}`, label: `M${m.order} ${m.title}`,
        get: (r: ComfortRow) => { const s = r.moduleMarks[m.id]; return s ? String(Math.round(s.got * 10) / 10) : ''; },
      })),
      { key: 'modulesDone', label: 'MD Done', get: (r) => String(r.modulesDone) },
      { key: 'avgMark', label: 'Avg Mark', get: (r) => (r.avgMark == null ? '' : String(r.avgMark)) },
      { key: 'mainProject', label: 'Main Project', get: (r) => r.mainProject },
      { key: 'presentation', label: 'Presentation', get: (r) => (r.presentationDone ? `Done ${fmtDate(r.presentationAt)}` : 'Pending') },
      { key: 'certificateEligible', label: 'Cert Eligible', get: (r) => (r.certificateEligible ? 'Yes' : 'No') },
      { key: 'trainerComments', label: 'Trainer Cmts', get: (r) => r.trainerComments },
      { key: 'status', label: 'Status', get: (r) => r.status },
    ];
  }, [moduleCols]);

  const distinct = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const c of cols) out[c.key] = Array.from(new Set(baseRows.map((r) => c.get(r)))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return out;
  }, [cols, baseRows]);

  const advFields: FilterField[] = useMemo(() => {
    const numeric = new Set(['total', 'present', 'absent', 'modulesDone', 'avgMark', 'attendancePct']);
    const uniq = (k: string) => (distinct[k] || []).filter(Boolean).slice(0, 200).map((v) => ({ value: v, label: v }));
    const selects = new Set(['type', 'slot', 'batchCode', 'courseName', 'trainers', 'placementStatus', 'mainProject', 'certificateEligible', 'status']);
    return cols
      .filter((c) => c.key !== 'trainerComments' || true)
      .map((c): FilterField => numeric.has(c.key) || c.key.startsWith('m_')
        ? { key: c.key, label: c.label, type: 'number' }
        : selects.has(c.key)
          ? { key: c.key, label: c.label, type: 'select', options: uniq(c.key) }
          : { key: c.key, label: c.label, type: 'text' });
  }, [cols, distinct]);

  const advGet = useCallback((row: ComfortRow, key: string): unknown => {
    switch (key) {
      case 'total': return row.total;
      case 'present': return row.present;
      case 'absent': return row.absent;
      case 'modulesDone': return row.modulesDone;
      case 'avgMark': return row.avgMark;
      case 'attendancePct': return row.attendancePct;
      default: {
        if (key.startsWith('m_')) { const s = row.moduleMarks[key.slice(2)]; return s ? Math.round(s.got * 10) / 10 : null; }
        const c = cols.find((x) => x.key === key);
        return c ? c.get(row) : '';
      }
    }
  }, [cols]);

  const visible = useMemo(() => {
    let out = baseRows.filter((r) => cols.every((c) => { const sel = colFilters[c.key]; return !sel || sel.has(c.get(r)); }));
    if (countConditions(advFilter) > 0) out = out.filter((r) => evalFilter(r, advFilter, advFields, advGet));
    if (sortBy) {
      const col = cols.find((c) => c.key === sortBy.key);
      if (col) out = [...out].sort((a, b) => col.get(a).localeCompare(col.get(b), undefined, { numeric: true }) * (sortBy.dir === 'asc' ? 1 : -1));
    }
    return out;
  }, [baseRows, cols, colFilters, sortBy, advFilter, advFields, advGet]);

  const downloadExcel = () => {
    exportRowsToExcel('comfort_report.xlsx', visible.map((r) => {
      const o: Record<string, unknown> = {};
      for (const c of cols) o[c.label] = c.get(r);
      return o;
    }), 'Comfort');
  };

  const pctClass = (p: number | null) => (p == null ? '' : p >= 75 ? 'text-green-700 font-semibold' : p >= 60 ? 'text-amber-700 font-semibold' : 'text-red-700 font-semibold');
  const statusClass = (s: string) =>
    s === 'Completed' || s === 'Placed' ? 'bg-green-100 text-green-800'
      : s === 'Long Leave' || s.startsWith('Inactive') ? 'bg-red-600 text-white'
        : s === 'Batch Transfer' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700';
  const photoHref = (u: string) => (u.startsWith('http') ? u : `${BASE_URL}${u}`);
  // Freeze Student # and Student Name while scrolling sideways.
  const FREEZE_ID_W = 96; const FREEZE_NAME_W = 190;
  const freezeStyle = (key: string, head: boolean): React.CSSProperties | undefined => {
    if (key === 'studentCode') return { position: 'sticky', left: 0, minWidth: FREEZE_ID_W, width: FREEZE_ID_W, maxWidth: FREEZE_ID_W, zIndex: head ? 40 : 10, background: head ? '#1e293b' : '#fff' };
    if (key === 'studentName') return { position: 'sticky', left: FREEZE_ID_W, minWidth: FREEZE_NAME_W, width: FREEZE_NAME_W, maxWidth: FREEZE_NAME_W, zIndex: head ? 40 : 10, background: head ? '#1e293b' : '#fff', boxShadow: '2px 0 4px -1px rgba(0,0,0,0.25)' };
    return undefined;
  };
  const filteredCount = Object.values(colFilters).filter(Boolean).length;

  return (
    <div className="space-y-3">
      {rankRow && <ComfortRankCardModal row={rankRow} modules={modules} onClose={() => setRankRow(null)} />}
      <input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search by student ID, name, phone number, email…"
        className="w-full max-w-md border rounded-lg px-3 py-2 text-sm"
      />
      <AdvancedFilter scope="comfort" fields={advFields} value={advFilter} onChange={(t) => setAdvFilter(t ?? emptyTree())} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ReportFilterBar filters={filters} onChange={setFilters} showTrainer />
          <MultiSelectFilter label="All sessions" value={session} onChange={setSession} width="w-40" options={COMFORT_SESSIONS.filter((x) => x.value).map((x) => ({ value: x.value, label: x.label }))} />
          {filteredCount > 0 && <button onClick={() => setColFilters({})} className="text-xs text-blue-600">Clear column filters ({filteredCount})</button>}
        </div>
        <button
          onClick={downloadExcel}
          disabled={visible.length === 0}
          className="flex items-center gap-1 text-xs border rounded-lg px-2 py-1.5 text-blue-600 disabled:text-muted-foreground disabled:cursor-not-allowed"
        >
          <Download className="w-3 h-3" /> Download Excel
        </button>
      </div>
      {!singleCourse && baseRows.length > 0 && (
        <p className="text-xs text-muted-foreground">Pick a course (or sub-batch) to see the module-wise marks columns.</p>
      )}
      {loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : visible.length === 0 ? (
        <p className="text-sm text-muted-foreground py-8 text-center">No students match.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{visible.length} of {baseRows.length} students</p>
          <div className="border rounded-lg overflow-auto max-h-[70vh]">
            <table className="text-xs border-collapse min-w-full">
              <thead className="sticky top-0 z-20">
                <tr className="bg-slate-800 text-white">
                  {cols.map((c) => (
                    <th key={c.key} style={freezeStyle(c.key, true)} className="px-2 py-2 text-left font-semibold whitespace-nowrap border-r border-slate-600">
                      <ColumnFilterHeader
                        label={c.label}
                        values={distinct[c.key] || []}
                        selected={colFilters[c.key]}
                        onChange={(s) => setColFilters((p) => ({ ...p, [c.key]: s }))}
                        sort={sortBy?.key === c.key ? sortBy.dir : null}
                        onSort={(d) => setSortBy(d ? { key: c.key, dir: d } : null)}
                      />
                    </th>
                  ))}
                  <th className="px-2 py-2 text-left whitespace-nowrap">Proof</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.enrollmentId} className="border-b hover:bg-blue-50/40">
                    {cols.map((c) => {
                      const v = c.get(r);
                      let cls = 'px-2 py-1 whitespace-nowrap border-r';
                      let content: React.ReactNode = v;
                      if (c.key === 'attendancePct') cls += ` ${pctClass(r.attendancePct)}`;
                      if (c.key === 'studentName') {
                        content = <button onClick={() => setRankRow(r)} className="text-blue-600 hover:underline font-medium text-left" title="Open rank card">{v}</button>;
                      }
                      if (c.key === 'status') content = <span className={`px-2 py-0.5 rounded ${statusClass(v)}`}>{v}</span>;
                      if (c.key === 'presentation') content = <span className={`px-2 py-0.5 rounded ${r.presentationDone ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>{v}</span>;
                      if (c.key === 'trainerComments') cls = 'px-2 py-1 border-r min-w-[200px] max-w-[320px] whitespace-normal';
                      if (c.key === 'email') cls += ' max-w-[200px] truncate';
                      return <td key={c.key} style={freezeStyle(c.key, false)} className={cls} title={c.key === 'email' ? v : c.key === 'studentName' ? v : undefined}>{content}</td>;
                    })}
                    <td className="px-2 py-1 whitespace-nowrap">
                      {r.presentationPhotos.length ? (
                        <span className="inline-flex items-center gap-1">
                          {r.presentationPhotos.map((u, i) => (
                            <a key={u} href={photoHref(u)} target="_blank" rel="noreferrer" title={`Photo ${i + 1}`}>
                              <img src={photoHref(u)} alt={`Presentation ${i + 1}`} className="h-8 w-12 object-cover rounded border" />
                            </a>
                          ))}
                        </span>
                      ) : r.presentationDone ? (
                        <span className="text-muted-foreground" title="Marked done before photo proof was required">Earlier batch · no photos</span>
                      ) : (
                        <span className="text-amber-700">Not uploaded</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function AttendanceReportPanel({ setError }: { setError: (s: string) => void }) {
  const [rows, setRows] = useState<AttendanceReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState(defaultRange());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [filters, setFilters] = useState<ReportFilters>(EMPTY_REPORT_FILTERS);
  const [studentStatus, setStudentStatus] = useState('');
  const [neverAttended, setNeverAttended] = useState(false);

  useEffect(() => {
    setLoading(true);
    api.get('/api/production/reports/attendance', {
      params: {
        from: range.from, to: range.to,
        studentStatus: studentStatus || undefined, neverAttended: neverAttended ? 1 : undefined,
        batchId: filters.batchId || undefined, courseId: filters.courseId || undefined, track: filters.track || undefined,
        trainerId: filters.trainerId || undefined, daysType: filters.daysType || undefined,
      },
    })
      .then((res) => setRows(res.data.data))
      .catch((err) => setError(errMsg(err, 'Failed to load attendance report')))
      .finally(() => setLoading(false));
  }, [range, filters, studentStatus, neverAttended, setError]);

  const downloadExcel = () => {
    exportRowsToExcel(`attendance_${range.from}_to_${range.to}.xlsx`, rows.map((r) => ({
      'Student Name': r.studentName,
      'Student Code': r.studentCode,
      Phone: r.phone ?? '',
      'Student Status': r.studentStatus ?? '',
      Track: TRACK_LABEL[r.track],
      Batch: r.batchCode,
      Course: r.courseName,
      'Total Days': r.totalDays,
      Present: r.present,
      Absent: r.absent,
      'Attendance %': r.attendancePct ?? '',
      'Absent Dates': r.absentDates.map((d) => new Date(d).toLocaleDateString()).join(', '),
    })), 'Attendance');
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DateFilterBar from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
        <div className="flex flex-wrap items-center gap-2">
          <ReportFilterBar filters={filters} onChange={setFilters} showTrainer />
          <select value={studentStatus} onChange={(e) => setStudentStatus(e.target.value)} className="text-xs border rounded-lg px-2 py-1.5 bg-background" title="Student status">
            <option value="">All students</option>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive (attendance &lt; 60%)</option>
            <option value="ENROLLED,ONBOARDED">Enrolled / onboarded (not started)</option>
          </select>
          <label className="flex items-center gap-1.5 text-xs border rounded-lg px-2 py-1.5 cursor-pointer">
            <input type="checkbox" checked={neverAttended} onChange={(e) => setNeverAttended(e.target.checked)} /> Never attended a class
          </label>
          <button
            onClick={downloadExcel}
            disabled={rows.length === 0}
            className="flex items-center gap-1 text-xs border rounded-lg px-2 py-1.5 text-blue-600 disabled:text-muted-foreground disabled:cursor-not-allowed"
          >
            <Download className="w-3 h-3" /> Download Excel
          </button>
        </div>
      </div>
      {loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground py-8 text-center">No active enrollments found.</p>
      ) : (
        <div className="border rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2">Student</th>
                <th className="px-3 py-2">Phone</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Batch / Course</th>
                <th className="px-3 py-2">Track</th>
                <th className="px-3 py-2">Present</th>
                <th className="px-3 py-2">Absent</th>
                <th className="px-3 py-2">Attendance %</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <React.Fragment key={r.enrollmentId}>
                  <tr>
                    <td className="px-3 py-2 font-medium">{r.studentName} <span className="text-xs text-muted-foreground">({r.studentCode})</span></td>
                    <td className="px-3 py-2 text-xs">{r.phone || '—'}</td>
                    <td className="px-3 py-2 text-xs"><span className={`px-2 py-0.5 rounded-full ${r.studentStatus === 'INACTIVE' ? 'bg-red-100 text-red-700' : 'bg-muted'}`}>{r.studentStatus || '—'}</span></td>
                    <td className="px-3 py-2">{r.batchCode} · {r.courseName}</td>
                    <td className="px-3 py-2">{TRACK_LABEL[r.track]}</td>
                    <td className="px-3 py-2">{r.present}</td>
                    <td className="px-3 py-2">{r.absent}</td>
                    <td className="px-3 py-2">
                      <span className={`font-medium ${r.attendancePct !== null && r.attendancePct < 75 ? 'text-red-600' : ''}`}>
                        {r.attendancePct !== null ? `${r.attendancePct}%` : '—'}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {r.absentDates.length > 0 && (
                        <button onClick={() => setExpanded(expanded === r.enrollmentId ? null : r.enrollmentId)} className="text-blue-600 text-xs flex items-center gap-1">
                          {expanded === r.enrollmentId ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} Absences
                        </button>
                      )}
                    </td>
                  </tr>
                  {expanded === r.enrollmentId && (
                    <tr>
                      <td colSpan={7} className="px-3 py-2 bg-muted/20">
                        <div className="flex flex-wrap gap-2">
                          {r.absentDates.map((d) => (
                            <span key={d} className="text-xs border rounded-lg px-2 py-1 bg-white">{new Date(d).toLocaleDateString()}</span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface StudentListRow {
  id: string; firstName: string; lastName: string; studentCode: string; track: StudentTrack; status: string;
}

interface StudentReportData {
  student: StudentListRow & {
    phone: string; email: string;
    dateOfBirth: string | null; gender: string | null;
    address: string | null; city: string | null; state: string | null; pincode: string | null;
    joiningDate: string | null;
    fatherName: string | null; fatherPhone: string | null; motherName: string | null; motherPhone: string | null;
    photo: string | null; aadharNumber: string | null; aadharPhoto: string | null;
    emergencyContactName: string | null; emergencyContactPhone: string | null;
  };
  certificates: { id: string; certificateNo: string; courseName: string; issuedAt: string }[];
  schedules: {
    scheduleId: string; batchCode: string; courseId: string; courseName: string;
    enrollmentStatus: string; enrolledAt: string;
    rank: number | null; totalStudents: number; marksObtained: number; marksMax: number;
    percentage: number; classAverage: number; attendancePct: number | null;
    attendanceLog: { date: string; status: string }[];
    onlineTests: {
      id: string; testTitle: string; moduleTitle: string; status: string; score: number | null; totalMarks: number | null; submittedAt: string | null;
      violationCount: number;
      violations: { id: string; type: 'TAB_SWITCH' | 'NO_FACE' | 'MULTIPLE_FACES' | 'LOOKING_AWAY'; snapshotUrl: string | null; createdAt: string }[];
    }[];
    projects: { id: string; projectTitle: string; moduleTitle: string; status: string; submittedAt: string | null; graded: boolean; grade: number | null; maxGrade: number | null; reviewNote: string | null; fileUrl: string | null; linkUrl: string | null }[];
    moduleFeedback: { id: string; moduleTitle: string; rating: number | null; comments: string | null; trainerName: string | null; updatedAt: string }[];
    // Trainer's holistic per-course assessment (certificate eligibility, placement
    // readiness, JRP->IOP recommendation) — distinct from per-module moduleFeedback above.
    trainerFeedback: {
      id: string; performanceRating: number | null; placementReadinessNote: string | null;
      jrpToIopRecommended: boolean | null; certificateEligible: boolean; trainerName: string | null; updatedAt: string;
    } | null;
  }[];
  placement: {
    movedToPlacementAt: string | null;
    readiness: { ready: boolean; missing: string[] };
    portfolio: { status: string; publicSlug: string | null } | null;
    softskillAttendance: { sessionId: string; type: 'SOFTSKILL' | 'APTITUDE' | 'SK_APT'; topic: string; startDate: string; endDate: string | null; daysPresent: number; daysAbsent: number; daysLate: number; daysMarked: number; avgScore: number | null }[];
    driveCandidacies: { id: string; status: string; partnerName: string; role: string; driveDate: string }[];
    interviews: { id: string; companyName: string | null; round: number; scheduledAt: string; outcome: string; rating: number | null; feedback: string | null; feedbackGivenBy: string | null }[];
    results: { id: string; partnerName: string; result: string; package: number | null; designation: string | null; joiningDate: string | null; offerLetterUrl: string | null }[];
  } | null;
}

function StudentReportPanel({ setError }: { setError: (s: string) => void }) {
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<ReportFilters>(EMPTY_REPORT_FILTERS);
  const [list, setList] = useState<StudentListRow[]>([]);
  const [selected, setSelected] = useState<StudentListRow | null>(null);
  const [detail, setDetail] = useState<StudentReportData | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [expandedAttendance, setExpandedAttendance] = useState<string | null>(null);
  const [expandedViolations, setExpandedViolations] = useState<string | null>(null);
  const [showFullProfile, setShowFullProfile] = useState(false);

  useEffect(() => {
    setLoadingList(true);
    const t = setTimeout(() => {
      api.get('/api/production/reports/students', {
        params: {
          search: search || undefined,
          batchId: filters.batchId || undefined,
          scheduleId: filters.scheduleId || undefined,
          courseId: filters.courseId || undefined,
          track: filters.track || undefined,
          trainerId: filters.trainerId || undefined, daysType: filters.daysType || undefined,
        },
      })
        .then((res) => setList(res.data.data))
        .catch((err) => setError(errMsg(err, 'Failed to load students')))
        .finally(() => setLoadingList(false));
    }, 250);
    return () => clearTimeout(t);
  }, [search, filters, setError]);

  useEffect(() => {
    setShowFullProfile(false);
    if (!selected) { setDetail(null); return; }
    setLoadingDetail(true);
    api.get(`/api/production/reports/students/${selected.id}`)
      .then((res) => setDetail(res.data.data))
      .catch((err) => setError(errMsg(err, 'Failed to load student report')))
      .finally(() => setLoadingDetail(false));
  }, [selected, setError]);

  return (
    <div className="grid md:grid-cols-3 gap-4">
      <div className="border rounded-lg">
        <div className="p-2 border-b space-y-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or code..."
            className="w-full px-3 py-2 border rounded-lg text-sm"
          />
          <ReportFilterBar filters={filters} onChange={setFilters} showTrainer />
        </div>
        <div className="max-h-[60vh] overflow-y-auto divide-y">
          {loadingList ? (
            <p className="text-sm text-muted-foreground p-4 text-center">Loading...</p>
          ) : list.length === 0 ? (
            <p className="text-sm text-muted-foreground p-4 text-center">No students found.</p>
          ) : (
            list.map((s) => (
              <button
                key={s.id}
                onClick={() => setSelected(s)}
                className={`w-full text-left px-3 py-2 text-sm hover:bg-muted/40 ${selected?.id === s.id ? 'bg-blue-50' : ''}`}
              >
                <p className="font-medium">{s.firstName} {s.lastName}</p>
                <p className="text-xs text-muted-foreground">{s.studentCode} · {TRACK_LABEL[s.track]}</p>
              </button>
            ))
          )}
        </div>
      </div>
      <div className="md:col-span-2 border rounded-lg p-4">
        {!selected ? (
          <p className="text-sm text-muted-foreground py-8 text-center">Select a student to view their A–Z report.</p>
        ) : loadingDetail || !detail ? (
          <div className="text-center text-muted-foreground py-8">Loading...</div>
        ) : (
          <div className="space-y-5">
            <div>
              <h3 className="font-semibold text-lg">{detail.student.firstName} {detail.student.lastName}</h3>
              <p className="text-xs text-muted-foreground">{detail.student.studentCode} · {TRACK_LABEL[detail.student.track]} · {detail.student.phone} · {detail.student.email}</p>
              <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs border rounded-lg p-2 bg-muted/20">
                <div><span className="text-muted-foreground">DOB:</span> {detail.student.dateOfBirth ? new Date(detail.student.dateOfBirth).toLocaleDateString() : '—'}</div>
                <div><span className="text-muted-foreground">Gender:</span> {detail.student.gender || '—'}</div>
                <div><span className="text-muted-foreground">Joined:</span> {detail.student.joiningDate ? new Date(detail.student.joiningDate).toLocaleDateString() : '—'}</div>
                <div className="col-span-2 sm:col-span-3"><span className="text-muted-foreground">Address:</span> {[detail.student.address, detail.student.city, detail.student.state, detail.student.pincode].filter(Boolean).join(', ') || '—'}</div>
                <div><span className="text-muted-foreground">Father:</span> {detail.student.fatherName || '—'}{detail.student.fatherPhone ? ` (${detail.student.fatherPhone})` : ''}</div>
                <div><span className="text-muted-foreground">Mother:</span> {detail.student.motherName || '—'}{detail.student.motherPhone ? ` (${detail.student.motherPhone})` : ''}</div>
              </div>
              {detail.certificates.length > 0 && (
                <div className="mt-2">
                  <p className="text-xs font-medium text-muted-foreground mb-1">Certificates</p>
                  <div className="flex flex-wrap gap-2">
                    {detail.certificates.map((c) => (
                      <span key={c.id} className="text-xs border rounded-lg px-2 py-1">{c.courseName} · {c.certificateNo} · {new Date(c.issuedAt).toLocaleDateString()}</span>
                    ))}
                  </div>
                </div>
              )}
              <button
                onClick={() => setShowFullProfile((v) => !v)}
                className="text-blue-600 text-xs flex items-center gap-1 mt-2"
              >
                {showFullProfile ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} View Profile
              </button>
              {showFullProfile && (
                <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs border rounded-lg p-2 bg-muted/20">
                  {detail.student.photo && (
                    <div className="col-span-2 sm:col-span-3">
                      <p className="text-muted-foreground mb-1">Photo</p>
                      <img src={fileUrl(detail.student.photo)} alt="Student" className="w-20 h-20 object-cover rounded-lg border" />
                    </div>
                  )}
                  <div><span className="text-muted-foreground">Aadhar number:</span> {detail.student.aadharNumber || '—'}</div>
                  <div>
                    <span className="text-muted-foreground">Aadhar photo:</span>{' '}
                    {detail.student.aadharPhoto ? (
                      <a href={fileUrl(detail.student.aadharPhoto)} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">View</a>
                    ) : '—'}
                  </div>
                  <div><span className="text-muted-foreground">Emergency contact:</span> {detail.student.emergencyContactName || '—'}{detail.student.emergencyContactPhone ? ` (${detail.student.emergencyContactPhone})` : ''}</div>
                </div>
              )}
            </div>
            {detail.schedules.length === 0 ? (
              <p className="text-sm text-muted-foreground">No enrollments found for this student.</p>
            ) : (
              detail.schedules.map((sc) => (
                <div key={sc.scheduleId} className="border rounded-lg p-3 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <p className="font-medium">{sc.batchCode} · {sc.courseName}</p>
                    <span className="text-xs text-muted-foreground border rounded-full px-2 py-0.5">{sc.enrollmentStatus} · enrolled {new Date(sc.enrolledAt).toLocaleDateString()}</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
                    <div className="border rounded-lg p-2"><p className="text-xs text-muted-foreground">Rank</p><p className="font-semibold">{sc.rank ? `#${sc.rank} / ${sc.totalStudents}` : '—'}</p></div>
                    <div className="border rounded-lg p-2"><p className="text-xs text-muted-foreground">Marks</p><p className="font-semibold">{sc.marksObtained}/{sc.marksMax} ({sc.percentage}%)</p></div>
                    <div className="border rounded-lg p-2"><p className="text-xs text-muted-foreground">Class avg</p><p className="font-semibold">{sc.classAverage}%</p></div>
                    <div className="border rounded-lg p-2">
                      <p className="text-xs text-muted-foreground">Attendance</p>
                      <p className="font-semibold">{sc.attendancePct !== null ? `${sc.attendancePct}%` : '—'}</p>
                      {sc.attendanceLog.length > 0 && (
                        <button
                          onClick={() => setExpandedAttendance(expandedAttendance === sc.scheduleId ? null : sc.scheduleId)}
                          className="text-blue-600 text-xs flex items-center gap-1 mt-0.5"
                        >
                          {expandedAttendance === sc.scheduleId ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} Day-wise
                        </button>
                      )}
                    </div>
                  </div>
                  {expandedAttendance === sc.scheduleId && (
                    <div className="flex flex-wrap gap-1.5">
                      {sc.attendanceLog.map((a) => (
                        <span
                          key={a.date}
                          className={`text-xs rounded-lg px-2 py-1 ${
                            a.status === 'PRESENT' ? 'bg-green-50 text-green-700' : a.status === 'LATE' ? 'bg-amber-50 text-amber-700' : 'bg-red-50 text-red-700'
                          }`}
                        >
                          {new Date(a.date).toLocaleDateString()} · {a.status}
                        </span>
                      ))}
                    </div>
                  )}
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Online tests</p>
                    {sc.onlineTests.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No test attempts.</p>
                    ) : (
                      <div className="space-y-1">
                        {sc.onlineTests.map((t) => (
                          <div key={t.id} className="border rounded-lg px-2 py-1">
                            <div className="text-xs flex items-center justify-between gap-2">
                              <span>{t.testTitle} <span className="text-muted-foreground">({t.moduleTitle})</span></span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="text-muted-foreground">{t.status}{t.score !== null ? ` · ${t.score}/${t.totalMarks}` : ''}</span>
                                {t.violationCount > 0 && (
                                  <button
                                    onClick={() => setExpandedViolations(expandedViolations === t.id ? null : t.id)}
                                    className="text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-1.5 py-0.5 font-medium hover:bg-amber-100"
                                  >
                                    {t.violationCount} violation{t.violationCount === 1 ? '' : 's'}
                                  </button>
                                )}
                              </div>
                            </div>
                            {expandedViolations === t.id && t.violations.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-2">
                                {t.violations.map((v) => (
                                  <div key={v.id} className="w-28 rounded-lg border bg-white overflow-hidden">
                                    {v.snapshotUrl ? (
                                      <a href={fileUrl(v.snapshotUrl)} target="_blank" rel="noopener noreferrer">
                                        <img src={fileUrl(v.snapshotUrl)} alt={v.type} className="w-full h-20 object-cover" />
                                      </a>
                                    ) : (
                                      <div className="w-full h-20 flex items-center justify-center bg-muted text-muted-foreground text-[10px] text-center px-1">No snapshot</div>
                                    )}
                                    <div className="p-1">
                                      <p className="text-[10px] font-medium leading-tight">{VIOLATION_TYPE_LABEL[v.type]}</p>
                                      <p className="text-[10px] text-muted-foreground">{formatDateTime(v.createdAt)}</p>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Projects</p>
                    {sc.projects.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No submissions.</p>
                    ) : (
                      <div className="space-y-1">
                        {sc.projects.map((p) => (
                          <div key={p.id} className="text-xs border rounded-lg px-2 py-1">
                            <div className="flex items-center justify-between gap-2">
                              <span>{p.projectTitle} <span className="text-muted-foreground">({p.moduleTitle})</span></span>
                              <span className="text-muted-foreground whitespace-nowrap">{p.status}{p.graded ? ` · ${p.grade}/${p.maxGrade}` : ''}</span>
                            </div>
                            {(p.fileUrl || p.linkUrl) && (
                              <div className="mt-0.5">
                                {p.fileUrl && <a href={fileUrl(p.fileUrl)} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">View submitted file</a>}
                                {p.linkUrl && <a href={p.linkUrl} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline block">{p.linkUrl}</a>}
                              </div>
                            )}
                            {p.reviewNote && <p className="text-muted-foreground mt-0.5">Note: {p.reviewNote}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  {sc.trainerFeedback && (
                    <div>
                      <p className="text-xs font-medium text-muted-foreground mb-1">Trainer Assessment &amp; Eligibility</p>
                      <div className="text-xs border rounded-lg px-2 py-1.5 bg-white">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-muted-foreground">{sc.trainerFeedback.trainerName || 'Trainer'}</span>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {sc.trainerFeedback.performanceRating != null && (
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">Rating: {sc.trainerFeedback.performanceRating}/5</span>
                            )}
                            {sc.trainerFeedback.jrpToIopRecommended != null && (
                              <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">
                                JRP→IOP: {sc.trainerFeedback.jrpToIopRecommended ? 'Recommended' : 'Not recommended'}
                              </span>
                            )}
                            <span className={`px-2 py-0.5 rounded-full flex items-center gap-1 ${sc.trainerFeedback.certificateEligible ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
                              {sc.trainerFeedback.certificateEligible ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                              {sc.trainerFeedback.certificateEligible ? 'Certificate eligible' : 'Not certificate eligible'}
                            </span>
                          </div>
                        </div>
                        {sc.trainerFeedback.placementReadinessNote && (
                          <p className="text-muted-foreground mt-1">{sc.trainerFeedback.placementReadinessNote}</p>
                        )}
                      </div>
                    </div>
                  )}
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Module Feedback</p>
                    {sc.moduleFeedback.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No feedback given yet.</p>
                    ) : (
                      <div className="space-y-1">
                        {sc.moduleFeedback.map((f) => (
                          <div key={f.id} className="text-xs border rounded-lg px-2 py-1">
                            <p><span className="font-medium">{f.moduleTitle}</span> {f.rating !== null ? `· ${f.rating}/5` : ''} {f.trainerName ? `· ${f.trainerName}` : ''}</p>
                            {f.comments && <p className="text-muted-foreground mt-0.5">{f.comments}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
            {detail.placement && (
              <div className="border rounded-lg p-3 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-1">
                  <p className="font-medium">Placement</p>
                  {detail.placement.movedToPlacementAt && (
                    <span className="text-xs text-muted-foreground border rounded-full px-2 py-0.5">
                      Pushed to placement {new Date(detail.placement.movedToPlacementAt).toLocaleDateString()}
                    </span>
                  )}
                </div>

                <div>
                  {detail.placement.readiness.ready ? (
                    <span className="text-xs font-medium px-2 py-1 rounded-full inline-flex items-center gap-1 bg-green-50 text-green-700">Ready for Placement</span>
                  ) : (
                    <div className="space-y-1">
                      <span className="text-xs font-medium px-2 py-1 rounded-full inline-flex items-center gap-1 bg-amber-50 text-amber-700">Not Yet Ready</span>
                      {detail.placement.readiness.missing.map((m, i) => (
                        <p key={i} className="text-xs text-muted-foreground">• {m}</p>
                      ))}
                    </div>
                  )}
                  {detail.placement.portfolio && (
                    <p className="text-xs text-muted-foreground mt-1">
                      Portfolio: {detail.placement.portfolio.status}
                      {detail.placement.portfolio.publicSlug && (
                        <a href={`/portfolio/${detail.placement.portfolio.publicSlug}`} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline ml-1">View</a>
                      )}
                    </p>
                  )}
                </div>

                {detail.placement.softskillAttendance.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Softskill / Aptitude attendance</p>
                    <div className="flex flex-wrap gap-1.5">
                      {detail.placement.softskillAttendance.map((a) => (
                        <span key={a.sessionId} className={`text-xs rounded-lg px-2 py-1 ${a.daysMarked > 0 && a.daysPresent === a.daysMarked ? 'bg-green-50 text-green-700' : a.daysAbsent > 0 ? 'bg-red-50 text-red-700' : 'bg-muted text-muted-foreground'}`}>
                          {a.topic} ({a.type}) · {new Date(a.startDate).toLocaleDateString()} · {a.daysPresent}P / {a.daysAbsent}A{a.daysLate ? ` / ${a.daysLate}L` : ''} of {a.daysMarked} day{a.daysMarked === 1 ? '' : 's'}{a.avgScore !== null ? ` · avg ${a.avgScore}` : ''}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {detail.placement.driveCandidacies.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Drive shortlists</p>
                    <div className="space-y-1">
                      {detail.placement.driveCandidacies.map((c) => (
                        <div key={c.id} className="text-xs border rounded-lg px-2 py-1 flex items-center justify-between">
                          <span>{c.partnerName} · {c.role} ({new Date(c.driveDate).toLocaleDateString()})</span>
                          <span className="text-muted-foreground">{c.status}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1">Interviews</p>
                  {detail.placement.interviews.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No interviews mapped yet.</p>
                  ) : (
                    <div className="space-y-1">
                      {detail.placement.interviews.map((iv) => (
                        <div key={iv.id} className="text-xs border rounded-lg px-2 py-1">
                          <div className="flex items-center justify-between gap-2">
                            <span>{iv.companyName || 'Interview'} · Round {iv.round} · {formatDateTime(iv.scheduledAt)}</span>
                            <span className="text-muted-foreground whitespace-nowrap">{iv.outcome}</span>
                          </div>
                          {iv.feedback && (
                            <p className="text-muted-foreground mt-0.5">
                              Feedback{iv.rating !== null ? ` (${iv.rating}/5)` : ''}: {iv.feedback}{iv.feedbackGivenBy ? ` — ${iv.feedbackGivenBy}` : ''}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1">Offers / Results</p>
                  {detail.placement.results.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No results recorded yet.</p>
                  ) : (
                    <div className="space-y-1">
                      {detail.placement.results.map((r) => (
                        <div key={r.id} className="text-xs border rounded-lg px-2 py-1">
                          <div className="flex items-center justify-between gap-2">
                            <span>{r.partnerName}{r.designation ? ` · ${r.designation}` : ''}</span>
                            <span className={`whitespace-nowrap font-medium ${r.result === 'SELECTED' ? 'text-green-700' : r.result === 'REJECTED' ? 'text-red-700' : 'text-amber-700'}`}>{r.result}</span>
                          </div>
                          <p className="text-muted-foreground mt-0.5">
                            {r.package != null && <>₹{r.package.toLocaleString('en-IN')} · </>}
                            {r.joiningDate && <>Joining {new Date(r.joiningDate).toLocaleDateString()} · </>}
                            {r.offerLetterUrl && <a href={fileUrl(r.offerLetterUrl)} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">Offer Letter</a>}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface KraRow {
  id: string; date: string; track: StudentTrack | null; topicsCovered: string; notes: string | null;
  schedule: { id: string; batch: { code: string }; course: { name: string } };
  module: { id: string; title: string } | null;
  trainer: { id: string; firstName: string; lastName: string; employeeCode: string };
}

interface TrainerLite { id: string; firstName: string; lastName: string; employeeCode: string }
interface BatchKraRow {
  id: string; summary: string; achievements: string | null; notes: string | null; updatedAt: string; trainer: TrainerLite;
  schedule: { id: string; code: string | null; timing: string; classesCompletedAt: string | null; batch: { code: string }; course: { name: string } };
}
interface OtherWorkRow { id: string; date: string; description: string; notes: string | null; trainer: TrainerLite }

/** Batch KRAs entered after completion, and non-class "other work", posted from the trainers' My Training → Daily KRA. */
function TrainerKraSections({ range, filters, kind, setError }: { range: { from: string; to: string }; filters: ReportFilters; kind: 'batch' | 'other'; setError: (s: string) => void }) {
  const [batchKras, setBatchKras] = useState<BatchKraRow[]>([]);
  const [otherWork, setOtherWork] = useState<OtherWorkRow[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    setLoading(true);
    api.get('/api/production/reports/trainer-kra', {
      params: { from: range.from, to: range.to, batchId: filters.batchId || undefined, scheduleId: filters.scheduleId || undefined, courseId: filters.courseId || undefined, trainerId: filters.trainerId || undefined, daysType: filters.daysType || undefined },
    })
      .then((res) => { setBatchKras(res.data.data.batchKras); setOtherWork(res.data.data.otherWork); })
      .catch((err) => setError(errMsg(err, 'Failed to load trainer KRA')))
      .finally(() => setLoading(false));
  }, [range, filters, setError]);

  const name = (t: TrainerLite) => `${t.firstName} ${t.lastName} (${t.employeeCode})`;
  const download = () => {
    if (kind === 'batch') {
      exportRowsToExcel(`batch_kra_${range.from}_to_${range.to}.xlsx`, batchKras.map((r) => ({
        Trainer: name(r.trainer), Batch: r.schedule.batch.code, 'Sub-batch': r.schedule.code || '', Course: r.schedule.course.name,
        Completed: r.schedule.classesCompletedAt ? new Date(r.schedule.classesCompletedAt).toLocaleDateString() : '',
        Summary: r.summary, Achievements: r.achievements || '', Notes: r.notes || '', Updated: new Date(r.updatedAt).toLocaleDateString(),
      })), 'Batch KRA');
    } else {
      exportRowsToExcel(`other_work_${range.from}_to_${range.to}.xlsx`, otherWork.map((r) => ({
        Date: new Date(r.date).toLocaleDateString(), Trainer: name(r.trainer), Work: r.description, Notes: r.notes || '',
      })), 'Other work');
    }
  };
  const list = kind === 'batch' ? batchKras : otherWork;
  if (loading) return <div className="text-center text-muted-foreground py-8">Loading...</div>;
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <button onClick={download} disabled={list.length === 0} className="flex items-center gap-1 text-xs border rounded-lg px-2 py-1.5 text-blue-600 disabled:text-muted-foreground">
          <Download className="w-3 h-3" /> Download Excel
        </button>
      </div>
      {list.length === 0 && <p className="text-sm text-muted-foreground py-8 text-center">{kind === 'batch' ? 'No batch KRAs entered in this range.' : 'No other work logged in this range.'}</p>}
      {kind === 'batch' && batchKras.map((r) => (
        <div key={r.id} className="border rounded-lg p-3 text-sm">
          <div className="flex items-center justify-between flex-wrap gap-1">
            <p className="font-medium">{r.schedule.batch.code}{r.schedule.code ? ` · ${r.schedule.code}` : ''} · {r.schedule.course.name}</p>
            <p className="text-xs text-muted-foreground">{r.schedule.classesCompletedAt ? `Completed ${new Date(r.schedule.classesCompletedAt).toLocaleDateString()}` : ''}</p>
          </div>
          <p className="text-xs text-muted-foreground mt-1">{name(r.trainer)}</p>
          <p className="mt-2 whitespace-pre-wrap">{r.summary}</p>
          {r.achievements && <p className="text-xs text-muted-foreground mt-1 whitespace-pre-wrap">Achievements: {r.achievements}</p>}
          {r.notes && <p className="text-xs text-muted-foreground mt-1 whitespace-pre-wrap">Notes: {r.notes}</p>}
        </div>
      ))}
      {kind === 'other' && otherWork.map((r) => (
        <div key={r.id} className="border rounded-lg p-3 text-sm">
          <div className="flex items-center justify-between flex-wrap gap-1">
            <p className="font-medium">{name(r.trainer)}</p>
            <p className="text-xs text-muted-foreground">{new Date(r.date).toLocaleDateString()}</p>
          </div>
          <p className="mt-2 whitespace-pre-wrap">{r.description}</p>
          {r.notes && <p className="text-xs text-muted-foreground mt-1 whitespace-pre-wrap">Notes: {r.notes}</p>}
        </div>
      ))}
    </div>
  );
}

function KraReportPanel({ setError }: { setError: (s: string) => void }) {
  const [kraView, setKraView] = useState<'daily' | 'batch' | 'other'>('daily');
  const [rows, setRows] = useState<KraRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState(defaultRange());
  const [filters, setFilters] = useState<ReportFilters>(EMPTY_REPORT_FILTERS);

  useEffect(() => {
    setLoading(true);
    api.get('/api/production/reports/kra', {
      params: {
        from: range.from, to: range.to,
        batchId: filters.batchId || undefined, courseId: filters.courseId || undefined, track: filters.track || undefined,
        trainerId: filters.trainerId || undefined, daysType: filters.daysType || undefined,
      },
    })
      .then((res) => setRows(res.data.data))
      .catch((err) => setError(errMsg(err, 'Failed to load KRA log')))
      .finally(() => setLoading(false));
  }, [range, filters, setError]);

  const downloadExcel = () => {
    exportRowsToExcel(`daily_kra_${range.from}_to_${range.to}.xlsx`, rows.map((r) => ({
      Date: new Date(r.date).toLocaleDateString(),
      Batch: r.schedule.batch.code,
      Course: r.schedule.course.name,
      Track: r.track ? TRACK_LABEL[r.track] : 'Whole schedule',
      Trainer: `${r.trainer.firstName} ${r.trainer.lastName} (${r.trainer.employeeCode})`,
      Module: r.module?.title || '',
      'Topics Covered': r.topicsCovered,
      Notes: r.notes || '',
    })), 'Daily KRA');
  };

  return (
    <div className="space-y-3">
      <div className="inline-flex rounded-lg border p-0.5 bg-muted/40 text-sm">
        {([['daily', 'Daily log'], ['batch', 'Batch KRA (completed)'], ['other', 'Other work']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setKraView(k)} className={`px-3 py-1.5 rounded-md font-medium ${kraView === k ? 'bg-background shadow-sm text-blue-600' : 'text-muted-foreground'}`}>{l}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DateFilterBar from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
        <div className="flex flex-wrap items-center gap-2">
          <ReportFilterBar filters={filters} onChange={setFilters} showTrainer />
          {kraView === 'daily' && (
            <button
              onClick={downloadExcel}
              disabled={rows.length === 0}
              className="flex items-center gap-1 text-xs border rounded-lg px-2 py-1.5 text-blue-600 disabled:text-muted-foreground disabled:cursor-not-allowed"
            >
              <Download className="w-3 h-3" /> Download Excel
            </button>
          )}
        </div>
      </div>
      {kraView !== 'daily' ? (
        <TrainerKraSections range={range} filters={filters} kind={kraView} setError={setError} />
      ) : loading ? (
        <div className="text-center text-muted-foreground py-8">Loading...</div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground py-8 text-center">No KRA entries logged in this range.</p>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r.id} className="border rounded-lg p-3 text-sm">
              <div className="flex items-center justify-between flex-wrap gap-1">
                <p className="font-medium">{r.schedule.batch.code} · {r.schedule.course.name}{r.track ? ` · ${TRACK_LABEL[r.track]}` : ''}</p>
                <p className="text-xs text-muted-foreground">{new Date(r.date).toLocaleDateString()}</p>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {r.trainer.firstName} {r.trainer.lastName} ({r.trainer.employeeCode}){r.module ? ` · Module: ${r.module.title}` : ''}
              </p>
              <p className="mt-2">{r.topicsCovered}</p>
              {r.notes && <p className="text-xs text-muted-foreground mt-1">Notes: {r.notes}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface RecipientRow { id: string; type: 'DAILY_ATTENDANCE' | 'ESCALATION'; email: string; name: string | null; }

function RecipientsPanel({ canEdit, setError }: { canEdit: boolean; setError: (s: string) => void }) {
  const [rows, setRows] = useState<RecipientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState<'DAILY_ATTENDANCE' | 'ESCALATION' | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    api.get('/api/production/report-recipients')
      .then((res) => setRows(res.data.data))
      .catch((err) => setError(errMsg(err, 'Failed to load recipients')))
      .finally(() => setLoading(false));
  }, [setError]);

  useEffect(() => { load(); }, [load]);

  const remove = async (id: string) => {
    try { await api.delete(`/api/production/report-recipients/${id}`); load(); }
    catch (err) { setError(errMsg(err, 'Failed to remove recipient')); }
  };

  const groups: { type: 'DAILY_ATTENDANCE' | 'ESCALATION'; title: string; desc: string }[] = [
    { type: 'DAILY_ATTENDANCE', title: 'Daily Attendance Report', desc: "Receives yesterday's attendance summary every day." },
    { type: 'ESCALATION', title: 'Leave Escalation', desc: 'Receives the escalation email when a student has been absent 3+ consecutive days (in addition to management).' },
  ];

  if (loading) return <div className="text-center text-muted-foreground py-8">Loading...</div>;

  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <div key={g.type} className="border rounded-lg">
          <div className="flex items-center justify-between px-4 py-3 border-b">
            <div>
              <p className="font-medium text-sm">{g.title}</p>
              <p className="text-xs text-muted-foreground">{g.desc}</p>
            </div>
            {canEdit && (
              <button onClick={() => setShowAdd(g.type)} className="text-xs px-3 py-1.5 border rounded-lg hover:bg-muted/50 flex items-center gap-1">
                <Plus className="w-3 h-3" /> Add
              </button>
            )}
          </div>
          <div className="divide-y">
            {rows.filter((r) => r.type === g.type).length === 0 ? (
              <p className="text-xs text-muted-foreground px-4 py-3">No recipients configured yet.</p>
            ) : (
              rows.filter((r) => r.type === g.type).map((r) => (
                <div key={r.id} className="flex items-center justify-between px-4 py-2 text-sm">
                  <span>{r.name ? `${r.name} — ` : ''}{r.email}</span>
                  {canEdit && (
                    <button onClick={() => remove(r.id)} className="text-muted-foreground hover:text-red-600">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      ))}
      {showAdd && (
        <AddRecipientModal type={showAdd} onClose={() => setShowAdd(null)} setError={setError} onSaved={() => { setShowAdd(null); load(); }} />
      )}
    </div>
  );
}

function AddRecipientModal({ type, onClose, setError, onSaved }: {
  type: 'DAILY_ATTENDANCE' | 'ESCALATION'; onClose: () => void; setError: (s: string) => void; onSaved: () => void;
}) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!email.trim()) { setError('Email is required'); return; }
    setSaving(true);
    try {
      await api.post('/api/production/report-recipients', { type, email: email.trim(), name: name.trim() || undefined });
      onSaved();
    } catch (err) { setError(errMsg(err, 'Failed to add recipient')); } finally { setSaving(false); }
  };

  return (
    <Modal title="Add Recipient" onClose={onClose}>
      <div className="space-y-3">
        <div>
          <label className="text-xs text-muted-foreground">Email</label>
          <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" className="w-full px-3 py-2 border rounded-lg text-sm" placeholder="name@company.com" />
        </div>
        <div>
          <label className="text-xs text-muted-foreground">Name (optional)</label>
          <input value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm" />
        </div>
      </div>
      <ModalFooter onClose={onClose} onSubmit={submit} saving={saving} label="Add" />
    </Modal>
  );
}
