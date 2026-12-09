/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * @intent: Root SPA router and ExploreShell navigation separating conversational home (/), data workbench (/explore), detail, and compare routes (PRD-309).
 * @hard-gate: Keep zero-barrier exploration unlocked on /, /explore, /university/:id, and /compare without login redirects.
 */

import { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Link, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { broadFields, detailedFields, majors } from './data/majorsData';
import ProtectedRoute from './components/ProtectedRoute';
import UserMenu from './components/UserMenu';
import { useSession } from './utils/useSession';
import { useEntitlements } from './utils/useEntitlements';
import HomeDiscoveryPage from './pages/HomeDiscoveryPage';
import ShortlistDrawer, { ShortlistTriggerButton } from './components/ShortlistDrawer';
import AiDraftDrawer, { OPEN_AI_DRAFT_EVENT, type OpenAiDraftEventDetail } from './components/AiDraftDrawer';
import { localize } from './utils/exploreDisplay';
import Sidebar from './components/Sidebar';
import {
  Compass,
  GraduationCap,
  MessageSquare,
  Shield,
  School,
  Columns3,
  Sparkles,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

const AnalyticsCharts = lazy(() => import('./components/AnalyticsCharts'));
const MajorsDirectory = lazy(() => import('./components/MajorsDirectory'));
const UniversityNavigator = lazy(() => import('./components/UniversityNavigator'));
const ROICharts = lazy(() => import('./components/ROICharts'));
const AdminUserManagement = lazy(() => import('./components/AdminUserManagement'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const RegisterPage = lazy(() => import('./pages/RegisterPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const VerifyEmailPage = lazy(() => import('./pages/VerifyEmailPage'));
const OnboardingPage = lazy(() => import('./pages/OnboardingPage'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const JoinPage = lazy(() => import('./pages/JoinPage'));
const CounselorDashboardPage = lazy(() => import('./pages/CounselorDashboardPage'));
const CounselorStudentDetailPage = lazy(() => import('./pages/CounselorStudentDetailPage'));
const CounselorToolsPage = lazy(() => import('./pages/CounselorToolsPage'));
const StudentProfilePage = lazy(() => import('./pages/StudentProfilePage'));
const ComparisonPage = lazy(() => import('./pages/ComparisonPage'));
const SharedShortlistPage = lazy(() => import('./pages/SharedShortlistPage'));
const UniversityDetailPage = lazy(() => import('./pages/UniversityDetailPage'));
const ExploreSchoolsPage = lazy(() => import('./pages/ExploreSchoolsPage'));
const SubscriptionPage = lazy(() => import('./pages/SubscriptionPage'));
const LegalPage = lazy(() => import('./pages/LegalPage'));
const SearchResultsPage = lazy(() => import('./pages/SearchResultsPage'));
const StudentDashboardPage = lazy(() => import('./pages/StudentDashboardPage'));
const LoggedInSearchView = lazy(() => import('./components/LoggedInSearchView'));

function RouteFallback({ language = 'zh' }: { language?: 'zh' | 'zht' | 'en' }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[40vh] flex-col items-center justify-center gap-3 px-4 py-16 text-sm text-slate-500"
    >
      <div
        aria-hidden="true"
        className="h-7 w-7 animate-spin motion-reduce:animate-none rounded-full border-2 border-slate-300 border-t-blue-600"
      />
      <span>{localize(language, '页面加载中…', 'Loading view…')}</span>
    </div>
  );
}

function ExploreShell({
  language,
  setLanguage,
  user,
  sessionLoading,
  isLoggedIn,
  children,
}: {
  language: 'zh' | 'zht' | 'en';
  setLanguage: React.Dispatch<React.SetStateAction<'zh' | 'zht' | 'en'>>;
  user: ReturnType<typeof useSession>['user'];
  sessionLoading: boolean;
  isLoggedIn: boolean;
  children: React.ReactNode;
}) {
  const [shortlistOpen, setShortlistOpen] = useState(false);
  const [aiDraftOpen, setAiDraftOpen] = useState(false);
  const [aiDraftDetail, setAiDraftDetail] = useState<OpenAiDraftEventDetail>({});
  const location = useLocation();
  const t = (zh: string, en: string) => localize(language, zh, en);

  useEffect(() => {
    const handleOpenDraft = (event: Event) => {
      const custom = event as CustomEvent<OpenAiDraftEventDetail>;
      setAiDraftDetail(custom.detail ?? {});
      setAiDraftOpen(true);
    };
    window.addEventListener(OPEN_AI_DRAFT_EVENT, handleOpenDraft);
    return () => window.removeEventListener(OPEN_AI_DRAFT_EVENT, handleOpenDraft);
  }, []);

  const isHomeActive = location.pathname === '/';
  const isExploreActive =
    location.pathname === '/explore' ||
    location.pathname.startsWith('/university/');
  const isCompareActive = location.pathname.startsWith('/compare');

  return (
    <div
      className={`min-h-screen bg-[#FAFAF9] text-stone-800 font-sans selection:bg-indigo-100 selection:text-indigo-900 ${
        isHomeActive ? 'pb-0' : 'pb-16'
      } print:bg-white print:pb-0`}
    >
      <header
        id="main-header"
        className="sticky top-0 z-40 border-b border-stone-200/80 bg-white/95 backdrop-blur-xl shadow-2xs print:hidden"
      >
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-3 sm:h-16 sm:gap-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2 sm:gap-5">
            <Link to="/" className="flex shrink-0 items-center gap-2 group sm:gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-900 text-white shadow-xs transition-transform group-hover:scale-105 sm:h-9 sm:w-9">
                <GraduationCap className="h-4 w-4 sm:h-5 sm:w-5" />
              </div>
              <div className="leading-tight">
                <div className="font-editorial text-sm font-bold tracking-tight text-stone-900 sm:text-base">
                  CollegeFlow
                </div>
                <div className="hidden text-[10px] font-semibold tracking-wide text-stone-500 sm:block">
                  {t('本科选校决策工作台', 'Undergrad Decision Studio')}
                </div>
              </div>
            </Link>

            <nav className="hidden items-center gap-1 sm:flex" aria-label="Main">
              <Link
                to="/"
                className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-colors sm:px-3 ${
                  isHomeActive
                    ? 'bg-indigo-50 text-indigo-800'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>{t('对话选校', 'Discovery')}</span>
              </Link>
              <Link
                to="/explore"
                className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-colors sm:px-3 ${
                  isExploreActive
                    ? 'bg-indigo-50 text-indigo-800'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                }`}
              >
                <Compass className="h-3.5 w-3.5" />
                <span>{t('院校工作台', 'Explore')}</span>
              </Link>
              <Link
                to="/compare"
                className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-colors sm:px-3 ${
                  isCompareActive
                    ? 'bg-indigo-50 text-indigo-800'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                }`}
              >
                <Columns3 className="h-3.5 w-3.5" />
                <span>{t('选校对比', 'Compare')}</span>
              </Link>
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => {
                setAiDraftDetail({});
                setAiDraftOpen(true);
              }}
              aria-label={t('AI 选校草案', 'AI Draft')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200/90 bg-indigo-50/80 px-2 py-1.5 text-xs font-semibold text-indigo-900 shadow-2xs transition-all hover:border-indigo-300 hover:bg-indigo-100 cursor-pointer sm:px-3"
            >
              <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
              <span className="hidden md:inline">{t('AI 选校草案', 'AI Draft')}</span>
            </button>

            <ShortlistTriggerButton
              language={language}
              onClick={() => setShortlistOpen(true)}
            />

            <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5 text-[11px] font-semibold">
              {(
                [
                  { code: 'zh', label: '简', desktopLabel: '简体' },
                  { code: 'zht', label: '繁', desktopLabel: '繁體' },
                  { code: 'en', label: 'EN', desktopLabel: 'EN' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => setLanguage(opt.code)}
                  className={`rounded-lg px-1.5 py-1 transition-colors cursor-pointer sm:px-2 ${
                    language === opt.code
                      ? 'bg-white text-stone-900 shadow-xs'
                      : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  <span className="sm:hidden">{opt.label}</span>
                  <span className="hidden sm:inline">{opt.desktopLabel}</span>
                </button>
              ))}
            </div>

            {sessionLoading ? (
              <div className="h-7 w-7 animate-spin rounded-full border-2 border-stone-300 border-t-transparent" />
            ) : isLoggedIn && user ? (
              <UserMenu user={user} language={language} />
            ) : (
              <Link
                to="/login"
                className="rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition-colors hover:border-stone-300 hover:bg-stone-50 sm:px-3"
              >
                {t('登录', 'Sign In')}
              </Link>
            )}
          </div>
        </div>

        <nav
          className="grid grid-cols-3 border-t border-stone-100 bg-stone-50/70 px-2 py-1 sm:hidden"
          aria-label="Mobile Navigation"
        >
          <Link
            to="/"
            className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition-colors ${
              isHomeActive
                ? 'bg-white text-indigo-800 shadow-2xs'
                : 'text-stone-600'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>{t('对话选校', 'Discovery')}</span>
          </Link>
          <Link
            to="/explore"
            className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition-colors ${
              isExploreActive
                ? 'bg-white text-indigo-800 shadow-2xs'
                : 'text-stone-600'
            }`}
          >
            <Compass className="h-3.5 w-3.5" />
            <span>{t('院校工作台', 'Explore')}</span>
          </Link>
          <Link
            to="/compare"
            className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition-colors ${
              isCompareActive
                ? 'bg-white text-indigo-800 shadow-2xs'
                : 'text-stone-600'
            }`}
          >
            <Columns3 className="h-3.5 w-3.5" />
            <span>{t('选校对比', 'Compare')}</span>
          </Link>
        </nav>
      </header>

      <main>
        <Suspense fallback={<RouteFallback language={language} />}>
          {children}
        </Suspense>
      </main>

      <footer className="mt-12 border-t border-slate-200 bg-white/80 print:hidden">
        <div className="mx-auto flex max-w-7xl flex-col sm:flex-row items-center justify-between gap-3 px-4 py-5 text-xs text-slate-500 sm:px-6 lg:px-8">
          <span>© {new Date().getFullYear()} CollegeFlow</span>
          <nav className="flex flex-wrap items-center gap-4 font-medium" aria-label="Legal">
            <Link to="/subscription" className="hover:text-slate-900 transition-colors">
              {t('方案与定价', 'Pricing')}
            </Link>
            <Link to="/terms" className="hover:text-slate-900 transition-colors">
              {t('服务条款', 'Terms')}
            </Link>
            <Link to="/privacy" className="hover:text-slate-900 transition-colors">
              {t('隐私政策', 'Privacy')}
            </Link>
            <Link to="/refund" className="hover:text-slate-900 transition-colors">
              {t('退款政策', 'Refund Policy')}
            </Link>
          </nav>
        </div>
      </footer>

      <ShortlistDrawer
        open={shortlistOpen}
        onClose={() => setShortlistOpen(false)}
        language={language}
      />

      <AiDraftDrawer
        open={aiDraftOpen}
        onClose={() => setAiDraftOpen(false)}
        language={language}
        initialCriteria={aiDraftDetail.criteria}
        initialFocusTier={aiDraftDetail.focusTier ?? null}
        initialAidPerspective={aiDraftDetail.aidPerspective}
      />
    </div>
  );
}

/**
 * Admin page wrapper with router context.
 */
function AdminPage({ language }: { language: 'zh' | 'zht' | 'en' }) {
  const navigate = useNavigate();
  const { user, loading: sessionLoading } = useSession();
  const { isLoggedIn } = useEntitlements(user);

  return (
    <ProtectedRoute user={user} loading={sessionLoading} requireAdmin>
      <div className="min-h-screen bg-slate-50">
        <header className="border-b border-slate-200 bg-white/95 backdrop-blur-xl sticky top-0 z-50 shadow-xs">
          <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <button
                onClick={() => navigate('/')}
                className="text-sm text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
              >
                Back to Dashboard
              </button>
              <span className="text-slate-300">|</span>
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-purple-600" />
                <span className="font-bold text-sm text-slate-900">Admin Panel</span>
              </div>
            </div>
            {isLoggedIn && user && <UserMenu user={user} language={language} />}
          </div>
        </header>
        <AdminUserManagement />
      </div>
    </ProtectedRoute>
  );
}

/**
 * Logged-in dashboard with sidebar navigation and route-based views.
 * Redirects to /dashboard/student if the user lands on / or unknown paths.
 */
function LoggedInDashboard({
  language,
  user,
  activeView,
  setActiveView,
  selectedBroadField,
  selectedDetailedField,
  handleSelectBroadField,
  handleSelectDetailedField,
  searchQuery,
  setSearchQuery,
  resetAllFieldFilters,
  filteredMajorsCount,
  onLinkNationalMajor,
  onNavigate,
  searchResultsQuery,
  setSearchResultsQuery,
}: {
  language: 'zh' | 'zht' | 'en';
  user: ReturnType<typeof useSession>['user'];
  activeView: string;
  setActiveView: (v: 'national' | 'benchmark' | 'ipeds-admin') => void;
  selectedBroadField: string | null;
  selectedDetailedField: string | null;
  handleSelectBroadField: (id: string | null) => void;
  handleSelectDetailedField: (id: string | null) => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  resetAllFieldFilters: () => void;
  filteredMajorsCount: number;
  onLinkNationalMajor: (id: string) => void;
  onNavigate: (path: string) => void;
  searchResultsQuery: string | null;
  setSearchResultsQuery: React.Dispatch<React.SetStateAction<string | null>>;
}) {
  const location = useLocation();
  const path = location.pathname;

  // States for student profile and counselor student impersonation
  const [studentProfile, setStudentProfile] = useState<{ gpa: number | null; satScore: number | null } | null>(null);
  const [impersonatedStudent, setImpersonatedStudent] = useState<any>(null);

  // Fetch student profile if the logged in user is a STUDENT
  useEffect(() => {
    if (user?.userType === 'STUDENT') {
      const fetchProfile = async () => {
        try {
          const res = await fetch('/api/student/profile', { credentials: 'include' });
          if (res.ok) {
            const data = await res.json();
            if (data.profile) {
              setStudentProfile({
                gpa: data.profile.gpa,
                satScore: data.profile.satScore,
              });
            }
          }
        } catch (err) {
          console.error('Failed to load student profile for search matching', err);
        }
      };
      fetchProfile();
    }
  }, [user]);

  // Reset search results view whenever navigating back to root explore/home paths
  useEffect(() => {
    if (path === '/dashboard/student' || path === '/dashboard/counselor' || path === '/dashboard/parent') {
      setSearchResultsQuery(null);
    }
  }, [path, setSearchResultsQuery]);

  // Calculate active student context for admissions matching
  const studentContext = useMemo(() => {
    const isCounselor = user?.userType === 'COUNSELOR' || user?.role === 'COUNSELOR';
    if (isCounselor) {
      return impersonatedStudent ? { gpa: impersonatedStudent.gpa, satScore: impersonatedStudent.satScore } : null;
    }
    return studentProfile;
  }, [user, impersonatedStudent, studentProfile]);

  // Redirect unknown paths to /dashboard/student or /dashboard/counselor
  const dashboardPaths = [
    '/dashboard/student',
    '/dashboard/student/overview',
    '/dashboard/student/explore',
    '/dashboard/student/profile',
    '/dashboard/student/compare',
    '/dashboard/student/results/',
    '/dashboard/student/saved',
    '/dashboard/counselor',
    '/dashboard/counselor/students',
    '/dashboard/counselor/student/',
    '/dashboard/counselor/tools',
    '/dashboard/parent',
    '/dashboard/parent/schools',
    '/settings',
    '/profile',
    '/university/',
  ];
  const isDashboardPath = dashboardPaths.some((dp) => path === dp || path.startsWith(dp));
  if (!isDashboardPath) {
    const isCounselor = user?.userType === 'COUNSELOR' || user?.role === 'COUNSELOR';
    const isParent = user?.userType === 'PARENT';
    if (isCounselor) {
      return <Navigate to="/dashboard/counselor" replace />;
    }
    if (isParent) {
      return <Navigate to="/dashboard/parent" replace />;
    }
    return <Navigate to="/dashboard/student" replace />;
  }

  return (
    <div className="flex">
      {/* Sidebar navigation */}
      <Sidebar
        language={language}
        onNavigateToSettings={() => onNavigate('/settings')}
      />

      {/* Main content area */}
      <div className="flex-1 min-h-screen bg-slate-50 px-4 sm:px-6 lg:px-8 py-8 pb-24 md:pb-8">
        <Suspense fallback={<RouteFallback language={language} />}>
        {searchResultsQuery ? (
          <SearchResultsPage
            query={searchResultsQuery}
            isLoggedIn={true}
            language={language}
            onBack={() => setSearchResultsQuery(null)}
            onTriggerAuth={() => {}}
            onNavigateToMajor={(majorId) => setSearchResultsQuery(majorId)}
            onNavigateToUniversity={(universityId) => onNavigate(`/university/${universityId}`)}
            studentContext={studentContext}
          />
        ) : (user?.userType === 'COUNSELOR' || user?.role === 'COUNSELOR') ? (
          path.startsWith('/dashboard/counselor/student/') ? (
            <CounselorStudentDetailPage />
          ) : path === '/dashboard/counselor/tools' ? (
            <CounselorToolsPage language={language} />
          ) : path === '/dashboard/counselor/students' ? (
            <CounselorDashboardPage />
          ) : (
            <LoggedInSearchView
              language={language}
              user={user}
              impersonatedStudent={impersonatedStudent}
              setImpersonatedStudent={setImpersonatedStudent}
              onSearch={setSearchResultsQuery}
            />
          )
        ) : (user?.userType === 'PARENT') ? (
          path === '/dashboard/parent/schools' ? (
            <StudentDashboardPage
              language={language}
              onNavigateToExplore={() => onNavigate('/dashboard/student/explore')}
              onNavigateToCompare={() => onNavigate('/dashboard/student/compare')}
            />
          ) : (
            <LoggedInSearchView
              language={language}
              user={user}
              impersonatedStudent={null}
              setImpersonatedStudent={() => {}}
              onSearch={setSearchResultsQuery}
            />
          )
        ) : (
          // Student
          path === '/dashboard/student/profile' ? (
            <StudentProfilePage />
          ) : path === '/dashboard/student/compare' || path.startsWith('/dashboard/student/results/') ? (
            <ComparisonPage />
          ) : path === '/dashboard/student/explore' ? (
            <ExploreView
              language={language}
              activeView={activeView}
              setActiveView={setActiveView}
              selectedBroadField={selectedBroadField}
              selectedDetailedField={selectedDetailedField}
              handleSelectBroadField={handleSelectBroadField}
              handleSelectDetailedField={handleSelectDetailedField}
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              resetAllFieldFilters={resetAllFieldFilters}
              filteredMajorsCount={filteredMajorsCount}
              onLinkNationalMajor={onLinkNationalMajor}
            />
          ) : path === '/dashboard/student/overview' ? (
            <StudentDashboardPage
              language={language}
              onNavigateToExplore={() => onNavigate('/dashboard/student/explore')}
              onNavigateToCompare={() => onNavigate('/dashboard/student/compare')}
            />
          ) : (
            <LoggedInSearchView
              language={language}
              user={user}
              impersonatedStudent={null}
              setImpersonatedStudent={() => {}}
              onSearch={setSearchResultsQuery}
            />
          )
        )}
        </Suspense>
      </div>
    </div>
  );
}

/**
 * Explore view — national majors + benchmark universities tab switcher.
 */
function ExploreView({
  language,
  activeView,
  setActiveView,
  selectedBroadField,
  selectedDetailedField,
  handleSelectBroadField,
  handleSelectDetailedField,
  searchQuery,
  setSearchQuery,
  resetAllFieldFilters,
  filteredMajorsCount,
  onLinkNationalMajor,
}: {
  language: 'zh' | 'zht' | 'en';
  activeView: string;
  setActiveView: (v: 'national' | 'benchmark' | 'ipeds-admin') => void;
  selectedBroadField: string | null;
  selectedDetailedField: string | null;
  handleSelectBroadField: (id: string | null) => void;
  handleSelectDetailedField: (id: string | null) => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  resetAllFieldFilters: () => void;
  filteredMajorsCount: number;
  onLinkNationalMajor: (id: string) => void;
}) {
  const t = (zh: string, en: string) => localize(language, zh, en);
  return (
    <div className="space-y-10 max-w-5xl">
      <div className="flex border border-slate-200 bg-white/85 p-1.5 rounded-2xl max-w-2xl mx-auto shadow-xs gap-1.5">
        <button
          onClick={() => setActiveView('national')}
          className={`flex-1 py-3 px-4 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-2 cursor-pointer ${
            activeView === 'national'
              ? 'bg-blue-600 text-white shadow-md'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <Compass className="w-4 h-4 shrink-0" />
          <span>{t('全美专业近况透视', 'National Career Outlook')}</span>
        </button>
        <button
          onClick={() => setActiveView('benchmark')}
          className={`flex-1 py-3 px-4 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-2 cursor-pointer ${
            activeView === 'benchmark'
              ? 'bg-slate-950 text-white shadow-md'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
        >
          <School className={`w-4 h-4 shrink-0 transition-colors ${activeView === 'benchmark' ? 'text-amber-400 fill-amber-400' : 'text-slate-400'}`} />
          <span>{t('标杆院校专业地图', 'Benchmark Universities')}</span>
        </button>
      </div>
      <Suspense fallback={<RouteFallback language={language} />}>
        <AnimatePresence mode="wait">
        {activeView === 'benchmark' ? (
          <motion.div key="benchmark" initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -15 }} transition={{ duration: 0.2 }}>
            <UniversityNavigator language={language} onLinkNationalMajor={onLinkNationalMajor} />
          </motion.div>
        ) : (
          <motion.div key="national" initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -15 }} transition={{ duration: 0.2 }}>
            <div id="broad-fields-heading" />
            <MajorsDirectory
              language={language}
              selectedBroadFieldId={selectedBroadField}
              selectedDetailedFieldId={selectedDetailedField}
              onSelectBroadField={handleSelectBroadField}
              onSelectDetailedField={handleSelectDetailedField}
              searchQuery={searchQuery}
              onSearchQueryChange={setSearchQuery}
            />
            <AnalyticsCharts
              language={language}
              selectedFieldId={selectedDetailedField}
              onSelectField={handleSelectDetailedField}
            />
            <ROICharts language={language} />
          </motion.div>
        )}
      </AnimatePresence>
      </Suspense>
    </div>
  );
}

/**
 * Inner app component that has access to router context.
 * Receives session and entitlements from above.
 */
function AppContent({
  language,
  setLanguage,
  user,
  sessionLoading,
  entitlements,
  isLoggedIn,
}: {
  language: 'zh' | 'zht' | 'en';
  setLanguage: React.Dispatch<React.SetStateAction<'zh' | 'zht' | 'en'>>;
  user: ReturnType<typeof useSession>['user'];
  sessionLoading: boolean;
  entitlements: ReturnType<typeof useEntitlements>['entitlements'];
  isLoggedIn: boolean;
}) {
  const [activeView, setActiveView] = useState<'national' | 'benchmark' | 'ipeds-admin'>('national');
  const [selectedBroadField, setSelectedBroadField] = useState<string | null>(null);
  const [selectedDetailedField, setSelectedDetailedField] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResultsQuery, setSearchResultsQuery] = useState<string | null>(null);
  const navigate = useNavigate();

  const filteredMajorsCount = useMemo(() => {
    return majors.filter(m => {
      if (selectedBroadField && m.broadFieldId !== selectedBroadField) return false;
      if (selectedDetailedField && m.detailedFieldId !== selectedDetailedField) return false;
      return true;
    }).length;
  }, [selectedBroadField, selectedDetailedField]);

  const handleSelectBroadField = (id: string | null) => {
    setSelectedBroadField(id);
    setSelectedDetailedField(null);
  };

  const handleSelectDetailedField = (id: string | null) => {
    setSelectedDetailedField(id);
    if (id) {
      const det = detailedFields.find(d => d.id === id);
      if (det) {
        setSelectedBroadField(det.broadFieldId);
      }
    }
  };

  const handleLinkNationalMajor = (nationalId: string) => {
    const targetMajor = majors.find(m => m.id === nationalId);
    if (targetMajor) {
      setSelectedBroadField(targetMajor.broadFieldId);
      setSelectedDetailedField(targetMajor.detailedFieldId);
      setActiveView('national');
      setTimeout(() => {
        const el = document.getElementById('majors-directory-heading');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 150);
    }
  };

  const resetAllFieldFilters = () => {
    setSelectedBroadField(null);
    setSelectedDetailedField(null);
  };

  return (
    <ExploreShell
      language={language}
      setLanguage={setLanguage}
      user={user}
      sessionLoading={sessionLoading}
      isLoggedIn={isLoggedIn}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-6">
        {!isLoggedIn ? (
          <ExploreSchoolsPage language={language} />
        ) : (
          <LoggedInDashboard
            language={language}
            user={user}
            activeView={activeView}
            setActiveView={setActiveView}
            selectedBroadField={selectedBroadField}
            selectedDetailedField={selectedDetailedField}
            handleSelectBroadField={handleSelectBroadField}
            handleSelectDetailedField={handleSelectDetailedField}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            resetAllFieldFilters={resetAllFieldFilters}
            filteredMajorsCount={filteredMajorsCount}
            onLinkNationalMajor={handleLinkNationalMajor}
            onNavigate={navigate}
            searchResultsQuery={searchResultsQuery}
            setSearchResultsQuery={setSearchResultsQuery}
          />
        )}
      </div>
    </ExploreShell>
  );
}

/**
 * Root App component with routing.
 * Wraps everything in BrowserRouter and sets up routes.
 */
export default function App() {
  const [language, setLanguage] = useState<'zh' | 'zht' | 'en'>(() => {
    try {
      const saved = window.localStorage.getItem('collegeflow.language');
      if (saved === 'zh' || saved === 'zht' || saved === 'en') return saved;
    } catch {
      // ignore storage errors
    }
    return 'zh';
  });
  const { user, loading: sessionLoading } = useSession();
  const { entitlements, isLoggedIn } = useEntitlements(user);

  useEffect(() => {
    const langMap: Record<'zh' | 'zht' | 'en', string> = {
      zh: 'zh-Hans',
      zht: 'zh-Hant',
      en: 'en',
    };
    document.documentElement.lang = langMap[language];
    try {
      window.localStorage.setItem('collegeflow.language', language);
    } catch {
      // ignore storage errors
    }
  }, [language]);

  const wrapShell = (content: React.ReactNode) => (
    <ExploreShell
      language={language}
      setLanguage={setLanguage}
      user={user}
      sessionLoading={sessionLoading}
      isLoggedIn={isLoggedIn}
    >
      {content}
    </ExploreShell>
  );

  return (
    <BrowserRouter>
      <Suspense fallback={<RouteFallback language={language} />}>
        <Routes>
        <Route path="/" element={wrapShell(<HomeDiscoveryPage language={language} />)} />
        <Route path="/explore" element={wrapShell(<ExploreSchoolsPage language={language} />)} />
        <Route
          path="/university/:universityId"
          element={wrapShell(<UniversityDetailPage language={language} />)}
        />
        <Route path="/compare" element={wrapShell(<ComparisonPage language={language} />)} />
        <Route path="/share/:token" element={wrapShell(<SharedShortlistPage language={language} />)} />

        <Route path="/login" element={<LoginPage language={language} setLanguage={setLanguage} />} />
        <Route path="/register" element={<RegisterPage language={language} setLanguage={setLanguage} />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/join" element={<JoinPage />} />
        <Route
          path="/subscription"
          element={wrapShell(<SubscriptionPage language={language} view="pricing" />)}
        />
        <Route
          path="/subscription/success"
          element={wrapShell(<SubscriptionPage language={language} view="success" />)}
        />
        <Route
          path="/subscription/cancel"
          element={wrapShell(<SubscriptionPage language={language} view="cancel" />)}
        />
        <Route path="/terms" element={wrapShell(<LegalPage doc="terms" language={language} />)} />
        <Route path="/privacy" element={wrapShell(<LegalPage doc="privacy" language={language} />)} />
        <Route path="/refund" element={wrapShell(<LegalPage doc="refund" language={language} />)} />

        <Route
          path="/admin/users"
          element={<AdminPage language={language} />}
        />

        <Route
          path="/dashboard/*"
          element={
            <AppContent
              language={language}
              setLanguage={setLanguage}
              user={user}
              sessionLoading={sessionLoading}
              entitlements={entitlements}
              isLoggedIn={isLoggedIn}
            />
          }
        />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
