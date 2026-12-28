import React, { useEffect, useState } from "react";
import { Radio, Sparkles, Sliders, Activity, Settings, Clock, AlertTriangle, Cloud } from "lucide-react";
import {
  getStoredPat,
  getWorkflowInstalledStatus,
  listRepoSecretNames,
  loadAllState,
  REPO_NAME,
  REPO_OWNER,
} from "./githubApi";
import { DashboardPage } from "./pages/DashboardPage";
import { NichesPage } from "./pages/NichesPage";
import { ExecutionPage } from "./pages/ExecutionPage";
import { SettingsPage } from "./pages/SettingsPage";
import type { AppConfig, Deal, ScanRun, UserActions } from "./types";

type PageKey = "dashboard" | "niches" | "execution" | "settings";

export default function App() {
  const [page, setPage] = useState<PageKey>("dashboard");
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [runs, setRuns] = useState<ScanRun[]>([]);
  const [actions, setActions] = useState<UserActions>({ favorites: [], dismissed: [] });
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [workflowInstalled, setWorkflowInstalled] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const hasPat = Boolean(getStoredPat());

  const refreshAll = async () => {
    setLoadError(null);
    try {
      const state = await loadAllState();
      setConfig(state.config);
      setDeals(state.deals);
      setRuns(state.runs);
      setActions(state.actions);
      const [wfOk, secMap] = await Promise.all([
        getWorkflowInstalledStatus().catch(() => false),
        getStoredPat() ? listRepoSecretNames().catch(() => ({})) : Promise.resolve({}),
      ]);
      setWorkflowInstalled(wfOk);
      setSecrets(secMap);
    } catch (e: any) {
      setLoadError(e.message || "Falha ao carregar dados do repositório GitHub.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshAll();
  }, []);

  const visibleDeals = deals.filter((d) => !actions.dismissed.includes(d.id));
  const attentionSources = (config?.sources || []).filter(
    (s) => s.enabled && s.auth_status === "challenge_or_login_required"
  ).length;
  const geminiOk = Boolean(secrets.GEMINI_API_KEY);
  const waOk = Boolean(secrets.WHATSAPP_PHONE && secrets.WHATSAPP_CALLMEBOT_KEY);

  const navItems: { id: PageKey; label: string; icon: React.ElementType; badge?: number; warn?: boolean }[] = [
    { id: "dashboard", label: "Radar de Achados", icon: Sparkles, badge: visibleDeals.length || 0 },
    { id: "niches", label: "Sub-nichos & Watchlist", icon: Sliders },
    { id: "execution", label: "Agentes & Execução", icon: Activity },
    {
      id: "settings",
      label: "Configurações & Contas",
      icon: Settings,
      badge: attentionSources || (!hasPat || !workflowInstalled ? 1 : undefined),
      warn: attentionSources > 0 || !hasPat || !workflowInstalled,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Crisp White Sidebar */}
      <aside className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white p-4 flex flex-col gap-6 shadow-sm">
        <div className="flex items-center gap-2.5 px-1">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
            <Radio className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-bold tracking-tight text-slate-900">Audio Radar BR</p>
            <p className="text-[11px] text-slate-500 flex items-center gap-1">
              <Cloud className="h-3 w-3 text-emerald-600" />
              GitHub Cloud · Gratuito
            </p>
          </div>
        </div>

        <nav className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-visible">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setPage(item.id)}
                className={`flex items-center justify-between gap-2.5 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  active
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-transparent"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      item.warn ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Cloud Status Box */}
        <div className="hidden lg:block mt-auto space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-500">GitHub Actions</span>
            <span className={`font-semibold ${workflowInstalled ? "text-emerald-700" : "text-amber-700"}`}>
              {workflowInstalled ? "Ativo" : "Pendente"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Google Gemini</span>
            <span className={`font-semibold ${geminiOk ? "text-emerald-700" : "text-slate-500"}`}>
              {hasPat ? (geminiOk ? "Configurado" : "Não salvo") : "Requer token"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-500">WhatsApp</span>
            <span className={`font-semibold ${waOk ? "text-emerald-700" : "text-slate-500"}`}>
              {hasPat ? (waOk ? "Ativo" : "Não salvo") : "Requer token"}
            </span>
          </div>
          <div className="flex items-center justify-between border-t border-slate-200 pt-2">
            <span className="text-slate-500 flex items-center gap-1">
              <Clock className="h-3 w-3" /> Diária (BRT)
            </span>
            <span className="font-medium text-slate-800">
              {config?.schedule_enabled ? config.schedule_time_brt : "Manual"}
            </span>
          </div>
          <a
            href={`https://github.com/${REPO_OWNER}/${REPO_NAME}`}
            target="_blank"
            rel="noreferrer"
            className="block pt-1 text-[11px] text-slate-500 hover:text-emerald-700 truncate"
          >
            {REPO_OWNER}/{REPO_NAME}
          </a>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-5 lg:p-8 max-w-[1400px] mx-auto w-full space-y-6">
        {!loading && (!hasPat || !workflowInstalled) && page !== "settings" && (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 shadow-sm">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Complete a ativação gratuita na nuvem (2 min)</p>
                <p className="text-xs text-amber-800 mt-0.5">
                  Conecte seu token do GitHub, ative o robô diário no GitHub Actions e cadastre sua chave Gemini e WhatsApp (CallMeBot).
                </p>
              </div>
            </div>
            <button
              onClick={() => setPage("settings")}
              className="shrink-0 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 transition"
            >
              Configurar Agora
            </button>
          </div>
        )}

        {loadError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            {loadError}
          </div>
        )}

        {loading ? (
          <div className="py-20 text-center text-sm text-slate-500">
            Carregando estado de {REPO_OWNER}/{REPO_NAME}...
          </div>
        ) : (
          <>
            {page === "dashboard" && config && (
              <DashboardPage
                config={config}
                deals={deals}
                runs={runs}
                actions={actions}
                hasPat={hasPat}
                onActionsChange={setActions}
                onRefresh={refreshAll}
                onNavigateExecution={() => setPage("execution")}
                onNavigateSettings={() => setPage("settings")}
              />
            )}
            {page === "niches" && config && (
              <NichesPage
                config={config}
                hasPat={hasPat}
                onConfigSaved={(next) => setConfig(next)}
              />
            )}
            {page === "execution" && config && (
              <ExecutionPage
                config={config}
                runs={runs}
                hasPat={hasPat}
                workflowInstalled={workflowInstalled}
                onRefreshAll={refreshAll}
                onNavigateSettings={() => setPage("settings")}
              />
            )}
            {page === "settings" && config && (
              <SettingsPage
                config={config}
                secrets={secrets}
                workflowInstalled={workflowInstalled}
                onConfigSaved={(next) => setConfig(next)}
                onRefreshAll={refreshAll}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
