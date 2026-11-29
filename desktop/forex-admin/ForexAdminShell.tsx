import { useEffect, useMemo, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  AlertTriangle,
  BookMarked,
  BookOpen,
  BrainCircuit,
  Cable,
  CalendarClock,
  ChartCandlestick,
  ChartNoAxesCombined,
  ChartPie,
  Cpu,
  Database,
  Files,
  FlaskConical,
  Folders,
  GraduationCap,
  HardDrive,
  History,
  LayoutDashboard,
  Lightbulb,
  NotebookPen,
  RadioTower,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Tags,
} from "lucide-react";
import { ForexAdminPageRouter, titleForView } from "./ForexAdminPages";
import {
  FOREX_ADMIN_GROUP_ORDER,
  FOREX_ADMIN_NAV,
  FOREX_ADMIN_ROOT,
  getForexAdminDocumentTitle,
  parseForexAdminRouteFromLocation,
  pushForexAdminUrl,
  syncForexAdminUrl,
  type ForexAdminLocation,
  type ForexAdminNavGroupId,
  type ForexAdminNavItem,
} from "./forex-admin-routes";
import "./forex-admin.css";

const FOREX_ADMIN_NAV_ICONS: Record<ForexAdminNavItem["id"], LucideIcon> = {
  dashboard: LayoutDashboard,
  forexconnect: Cable,
  "mt5-hfm": ChartCandlestick,
  "mt5-hfm-mif": BrainCircuit,
  "mt5-hfm-analogue": History,
  "mt5-hfm-backtesting": FlaskConical,
  "mt5-hfm-historical-research": Database,
  "mt5-hfm-research-reliability": ShieldCheck,
  "mt5-hfm-research-results": ChartNoAxesCombined,
  "mt5-hfm-performance-analytics": ChartPie,
  instruments: ChartCandlestick,
  "historical-data": CalendarClock,
  stream: RadioTower,
  knowledge: BrainCircuit,
  "knowledge-documents": Files,
  "knowledge-topics": Tags,
  "knowledge-categories": Folders,
  "knowledge-concepts": Lightbulb,
  memory: HardDrive,
  journal: NotebookPen,
  outcomes: Activity,
  mistakes: AlertTriangle,
  learning: GraduationCap,
  "knowledge-status": BookOpen,
  indexing: Server,
  "ai-configuration": Cpu,
  "retrieval-diagnostics": Search,
  "system-health": ShieldCheck,
  settings: Settings,
};

export function ForexAdminShell() {
  const [location, setLocation] = useState<ForexAdminLocation>(() => parseForexAdminRouteFromLocation());
  const [sidebarOpen, setSidebarOpen] = useState(() => (
    typeof window !== "undefined" ? window.innerWidth > 820 : true
  ));

  useEffect(() => {
    const sync = () => setLocation(parseForexAdminRouteFromLocation());
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  useEffect(() => {
    let wasDesktop = window.innerWidth > 820;
    const syncSidebarToViewport = () => {
      const desktop = window.innerWidth > 820;
      if (desktop) {
        setSidebarOpen(true);
      } else if (wasDesktop) {
        // Crossing down from desktop → close drawer; do not fight Menu toggles on mobile.
        setSidebarOpen(false);
      }
      wasDesktop = desktop;
    };
    syncSidebarToViewport();
    window.addEventListener("resize", syncSidebarToViewport);
    return () => window.removeEventListener("resize", syncSidebarToViewport);
  }, []);

  useEffect(() => {
    syncForexAdminUrl(location.canonicalPath);
    document.title = getForexAdminDocumentTitle(location.view);
  }, [location]);

  const grouped = useMemo(() => {
    const map = new Map<ForexAdminNavGroupId, typeof FOREX_ADMIN_NAV>();
    for (const group of FOREX_ADMIN_GROUP_ORDER) map.set(group, []);
    for (const item of FOREX_ADMIN_NAV) {
      map.get(item.group)?.push(item);
    }
    return map;
  }, []);

  const open = (path: string) => {
    pushForexAdminUrl(path);
    setLocation(parseForexAdminRouteFromLocation(path));
    if (window.innerWidth <= 820) setSidebarOpen(false);
  };

  return (
    <div
      className="fxa-root"
      data-app-surface="forex-admin"
      data-forex-admin-shell
      data-sidebar={sidebarOpen ? "open" : "closed"}
    >
      <aside className="fxa-sidebar" data-forex-admin-sidebar>
        <div className="fxa-brand">
          <strong>FOREX ADMIN</strong>
          <span>Knowledge · Memory · Intelligence</span>
        </div>
        {[...grouped.entries()].map(([group, items]) => (
          <div className="fxa-nav-group" key={group}>
            <div className="fxa-nav-label">{items[0]?.groupLabel ?? group}</div>
            {items.map((item) => {
              const active = location.canonicalPath === item.path
                || (item.id === "knowledge" && (location.view === "knowledge-detail" || location.view === "knowledge-edit" || location.view === "knowledge-new"))
                || (item.id === "knowledge-documents" && location.view === "knowledge-documents")
                || (item.id === "journal" && location.view === "journal-detail");
              const Icon = FOREX_ADMIN_NAV_ICONS[item.id] ?? BookMarked;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="fxa-nav-item"
                  data-active={active ? "true" : "false"}
                  data-nav-id={item.id}
                  title={item.label}
                  onClick={() => open(item.path)}
                >
                  <Icon className="fxa-nav-ico" size={15} strokeWidth={2} aria-hidden="true" />
                  <span className="fxa-nav-text">{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </aside>
      <div className="fxa-main">
        <header className="fxa-header" data-forex-admin-header>
          <div className="fxa-row">
            <button type="button" className="fxa-btn-secondary fxa-menu-btn" onClick={() => setSidebarOpen((v) => !v)}>
              Menu
            </button>
            <h1>{titleForView(location.view)}</h1>
          </div>
          <div className="fxa-header-actions">
            <button type="button" className="fxa-btn-secondary" onClick={() => { window.location.assign("/forex/dashboard"); }}>
              Open Forex UI
            </button>
            <button type="button" className="fxa-btn-secondary" onClick={() => { window.location.assign("/"); }}>
              Back to Studio
            </button>
          </div>
        </header>
        <main className="fxa-content" data-forex-admin-page>
          <ForexAdminPageRouter
            view={location.view}
            documentId={location.documentId}
            onOpen={open}
          />
        </main>
      </div>
      <span hidden data-forex-admin-root={FOREX_ADMIN_ROOT} />
    </div>
  );
}
