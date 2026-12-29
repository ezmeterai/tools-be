import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Landmark,
  LayoutDashboard,
  Menu,
  Moon,
  RefreshCw,
  Search,
  Sun,
} from 'lucide-react';
import clsx from 'clsx';
import {
  callGetRecentReconciliationReport,
  fetchHealth,
  fetchMe,
} from '@/api/client';
import { getTodayWIB } from '@/lib/format';
import { SideDrawer } from '@/components/ui/SideDrawer';

const THEME_STORAGE_KEY = 'ezm-recon-theme';

function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof document === 'undefined') return 'light';
    return document.documentElement.getAttribute('data-theme') === 'dark'
      ? 'dark'
      : 'light';
  });

  const applyTheme = (next: 'light' | 'dark') => {
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', next);
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY && (e.newValue === 'light' || e.newValue === 'dark')) {
        setTheme(e.newValue);
        document.documentElement.setAttribute('data-theme', e.newValue);
        const meta = document.querySelector('meta[name="color-scheme"]');
        if (meta) meta.setAttribute('content', e.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  return {
    theme,
    toggleTheme: () => applyTheme(theme === 'light' ? 'dark' : 'light'),
  };
}

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  badge?: string | number | null;
  keycap?: string;
}

const routeBreadcrumbs: Record<string, string> = {
  '/': 'Ringkasan',
  '/reconciliation': 'Rekonsiliasi',
  '/settlements': 'Settlement',
  '/search': 'Cari transaksi',
  '/sync': 'Sinkronisasi',
};

function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className={clsx('flex items-center gap-2 h-9', compact ? 'px-0' : 'gap-2.5 px-2')}>
      <svg
        width="20"
        height="20"
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1.5"
          y="2.5"
          width="17"
          height="15"
          rx="3"
          stroke="var(--accent)"
          strokeWidth="1.5"
        />
        <line
          x1="10"
          y1="2.5"
          x2="10"
          y2="17.5"
          stroke="var(--accent)"
          strokeWidth="1.5"
        />
        <line
          x1="4.5"
          y1="8"
          x2="7.5"
          y2="8"
          stroke="var(--accent)"
          strokeWidth="1.5"
        />
        <line
          x1="12.5"
          y1="12"
          x2="15.5"
          y2="12"
          stroke="var(--accent)"
          strokeWidth="1.5"
        />
      </svg>
      <span className="text-[15px] font-semibold leading-none tracking-[-0.01em] text-[var(--text-primary)] whitespace-nowrap">
        ezMeterai Recon
      </span>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: fetchMe,
    staleTime: 5 * 60_000,
  });

  const openCountQuery = useQuery({
    queryKey: ['recon-open-count'],
    queryFn: () =>
      callGetRecentReconciliationReport({
        days: 7,
        only_unresolved: true,
        limit: 1,
      }),
    staleTime: 60_000,
  });

  const openCount = openCountQuery.data?.unresolved_summary.total_count ?? null;

  // Global "/" shortcut focuses search page
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      if (location.pathname !== '/search') {
        navigate('/search');
      } else {
        const searchInput = document.getElementById('tx-search-input');
        searchInput?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [location.pathname, navigate]);

  const primaryNav: NavItem[] = [
    { to: '/', label: 'Ringkasan', icon: LayoutDashboard },
    {
      to: '/reconciliation',
      label: 'Rekonsiliasi',
      icon: ArrowLeftRight,
      badge: openCount !== null && openCount > 0 ? openCount : null,
    },
    { to: '/settlements', label: 'Settlement', icon: Landmark },
    { to: '/search', label: 'Cari transaksi', icon: Search, keycap: '/' },
  ];

  const systemNav: NavItem[] = [
    { to: '/sync', label: 'Sinkronisasi', icon: RefreshCw },
  ];

  const currentSection = routeBreadcrumbs[location.pathname] ?? 'Ringkasan';
  const todayWIB = getTodayWIB();
  const isHealthy = healthQuery.data?.ok === true;
  const healthLabel = healthQuery.isLoading
    ? 'Memeriksa server'
    : isHealthy
      ? 'Server sehat'
      : 'Server gangguan';
  const healthDescription = `Status /health layanan mcp-go: ${healthLabel}`;
  const operatorEmail = meQuery.data?.email || 'operator@ezmeterai.id';

  const renderNavContent = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col justify-between p-4">
      <div>
        <BrandMark />

        <nav aria-label="Navigasi utama" className="mt-6">
          <p className="px-2 pb-2 text-[12px] font-medium text-[var(--text-muted)]">
            Navigasi
          </p>
          <ul className="flex flex-col gap-1">
            {primaryNav.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.to === '/'}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      clsx(
                        'flex h-9 items-center gap-2 rounded-[var(--radius-control)] px-2 text-[14px] leading-5',
                        'transition-[color,background-color] duration-150',
                        isActive
                          ? 'bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                          : 'font-normal text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span
                          className={clsx(
                            'flex h-5 w-5 shrink-0 items-center justify-center',
                            isActive ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                          )}
                        >
                          <Icon size={16} strokeWidth={1.5} />
                        </span>
                        <span className="flex-1 truncate">{item.label}</span>
                        {item.badge !== undefined && item.badge !== null ? (
                          <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                            {item.badge}
                          </span>
                        ) : null}
                        {item.keycap ? (
                          <kbd className="ledger-keycap">{item.keycap}</kbd>
                        ) : null}
                      </>
                    )}
                  </NavLink>
                </li>
              );
            })}
          </ul>

          <p className="mt-6 px-2 pb-2 text-[12px] font-medium text-[var(--text-muted)]">
            Sistem
          </p>
          <ul className="flex flex-col gap-1">
            {systemNav.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      clsx(
                        'flex h-9 items-center gap-2 rounded-[var(--radius-control)] px-2 text-[14px] leading-5',
                        'transition-[color,background-color] duration-150',
                        isActive
                          ? 'bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                          : 'font-normal text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span
                          className={clsx(
                            'flex h-5 w-5 shrink-0 items-center justify-center',
                            isActive ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                          )}
                        >
                          <Icon size={16} strokeWidth={1.5} />
                        </span>
                        <span className="flex-1 truncate">{item.label}</span>
                      </>
                    )}
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>

      {/* Footer: operator identity + theme toggle */}
      <div className="border-t border-[var(--border-hairline)] pt-3 flex flex-col gap-2">
        <div
          className="truncate px-2 text-[12px] text-[var(--text-muted)]"
          title={operatorEmail}
        >
          {operatorEmail}
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'light' ? 'Aktifkan mode gelap' : 'Aktifkan mode terang'}
          className="flex h-9 w-full items-center gap-2 rounded-[var(--radius-control)] px-2 text-[13px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-muted)]">
            {theme === 'light' ? (
              <Moon size={16} strokeWidth={1.5} />
            ) : (
              <Sun size={16} strokeWidth={1.5} />
            )}
          </span>
          <span>{theme === 'light' ? 'Mode gelap' : 'Mode terang'}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh flex bg-[var(--bg-page)] text-[var(--text-primary)]">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-[248px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] sticky top-0 h-dvh">
        {renderNavContent()}
      </aside>

      {/* Mobile navigation drawer */}
      <SideDrawer
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        title="Menu"
        side="left"
      >
        <div className="-mx-5 -my-4 h-full bg-[var(--bg-sidebar)]">
          {renderNavContent(() => setMobileMenuOpen(false))}
        </div>
      </SideDrawer>

      {/* Content area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top bar (56px) */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-page)] px-4 lg:px-8">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu navigasi"
              aria-expanded={mobileMenuOpen}
              className="lg:hidden inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-secondary)] cursor-pointer"
            >
              <Menu size={18} strokeWidth={1.5} />
            </button>
            <NavLink to="/" className="lg:hidden min-w-0" aria-label="ezMeterai Recon">
              <BrandMark compact />
            </NavLink>
            <nav
              aria-label="Breadcrumb halaman"
              className="hidden lg:flex items-center gap-2 min-w-0 text-[13px]"
            >
              <span className="text-[var(--text-muted)]">Recon</span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">
                /
              </span>
              <span className="truncate font-medium text-[var(--text-secondary)]">
                {currentSection}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden sm:inline font-mono-tabular text-[12px] text-[var(--text-muted)]">
              WIB {todayWIB}
            </span>
            <NavLink
              to="/sync"
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-tag)] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-1 text-[12px] whitespace-nowrap text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              title={healthDescription}
              aria-label={healthDescription}
            >
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: healthQuery.isLoading
                    ? 'var(--text-muted)'
                    : isHealthy
                      ? 'var(--sem-positive)'
                      : 'var(--sem-negative)',
                }}
              />
              <span>{healthLabel}</span>
            </NavLink>
          </div>
        </header>

        {/* Main page container */}
        <main className="flex-1 w-full max-w-[1520px] mx-auto px-4 py-6 lg:px-8 lg:py-6">
          {children}
        </main>
      </div>
    </div>
  );
}
