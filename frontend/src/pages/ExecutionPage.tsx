import React, { useEffect, useState } from "react";
import {
  Play,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  ExternalLink,
  MessageCircle,
  Clock,
} from "lucide-react";
import {
  dispatchScanWorkflow,
  formatDateTimeBR,
  getRunJobs,
  listWorkflowRuns,
} from "../githubApi";
import type { AppConfig, GhJob, GhWorkflowRun, ScanRun } from "../types";

interface Props {
  config: AppConfig;
  runs: ScanRun[];
  hasPat: boolean;
  workflowInstalled: boolean;
  onRefreshAll: () => void;
  onNavigateSettings: () => void;
}

export const ExecutionPage: React.FC<Props> = ({
  config,
  runs,
  hasPat,
  workflowInstalled,
  onRefreshAll,
  onNavigateSettings,
}) => {
  const [ghRuns, setGhRuns] = useState<GhWorkflowRun[]>([]);
  const [latestJobs, setLatestJobs] = useState<GhJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const loadGhRuns = async () => {
    const list = await listWorkflowRuns();
    setGhRuns(list);
    if (list.length > 0) {
      const jobs = await getRunJobs(list[0].id);
      setLatestJobs(jobs);
    }
  };

  useEffect(() => {
    if (workflowInstalled) {
      loadGhRuns();
      const t = setInterval(loadGhRuns, 10000);
      return () => clearInterval(t);
    }
  }, [workflowInstalled]);

  const handleTrigger = async (mode: "full_scan" | "test_whatsapp") => {
    if (!hasPat || !workflowInstalled) {
      onNavigateSettings();
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await dispatchScanWorkflow(mode);
      setMsg({
        ok: true,
        text:
          mode === "test_whatsapp"
            ? "Teste de WhatsApp disparado no GitHub Actions! Aguarde ~20s."
            : "Varredura completa disparada no GitHub Actions! Acompanhe os passos abaixo.",
      });
      setTimeout(() => {
        loadGhRuns();
        onRefreshAll();
      }, 3000);
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const activeRun = ghRuns[0];
  const isRunning = activeRun && activeRun.status !== "completed";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Agentes & Execução na Nuvem</h1>
          <p className="text-sm text-slate-600">
            Execução 100% gratuita no <strong>GitHub Actions</strong> · Agendamento diário:{" "}
            <strong>{config.schedule_enabled ? `${config.schedule_time_brt} BRT` : "Desativado (somente manual)"}</strong>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => handleTrigger("test_whatsapp")}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-white px-3.5 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 shadow-sm"
          >
            <MessageCircle className="h-4 w-4" />
            Testar WhatsApp
          </button>
          <button
            onClick={() => handleTrigger("full_scan")}
            disabled={busy || Boolean(isRunning)}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 shadow-sm"
          >
            {busy || isRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
            {isRunning ? "Executando na nuvem..." : "Executar Varredura Agora"}
          </button>
        </div>
      </div>

      {msg && (
        <div
          className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${
            msg.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {msg.ok ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          {msg.text}
        </div>
      )}

      {/* Live GitHub Actions Monitor */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">Última Execução no GitHub Actions</h2>
          <button
            onClick={() => { loadGhRuns(); onRefreshAll(); }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Atualizar
          </button>
        </div>

        {!workflowInstalled ? (
          <p className="text-sm text-slate-500">
            O workflow ainda não está ativado. Vá em <strong>Configurações & Contas</strong> para conectar seu token e ativar o robô diário.
          </p>
        ) : !activeRun ? (
          <p className="text-sm text-slate-500">Nenhuma execução registrada no GitHub Actions ainda.</p>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
              <div className="flex items-center gap-2">
                {activeRun.status !== "completed" ? (
                  <Loader2 className="h-4 w-4 animate-spin text-amber-600" />
                ) : activeRun.conclusion === "success" ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-rose-600" />
                )}
                <span className="font-semibold text-slate-900">{activeRun.display_title || `Execução #${activeRun.id}`}</span>
                <span className="rounded-full bg-white border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600">
                  {activeRun.event}
                </span>
              </div>
              <a href={activeRun.html_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline">
                Ver log completo
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>

            {latestJobs[0]?.steps && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {latestJobs[0].steps.map((st) => (
                  <div key={st.number} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
                    {st.status === "in_progress" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600 shrink-0" />
                    ) : st.conclusion === "success" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    ) : st.conclusion === "skipped" ? (
                      <Clock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    ) : st.conclusion === "failure" ? (
                      <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                    ) : (
                      <Clock className="h-3.5 w-3.5 text-slate-300 shrink-0" />
                    )}
                    <span className="truncate text-slate-700">{st.name}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Historical Scans */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Histórico de Varreduras Reais (state/runs.json)</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Data</th>
                <th className="px-4 py-2.5">Origem</th>
                <th className="px-4 py-2.5">Coletados</th>
                <th className="px-4 py-2.5">Novos</th>
                <th className="px-4 py-2.5">Aprovados</th>
                <th className="px-4 py-2.5">Barganhas / Raros</th>
                <th className="px-4 py-2.5">WhatsApp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {runs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Nenhuma varredura real registrada ainda.
                  </td>
                </tr>
              ) : (
                runs.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">{formatDateTimeBR(r.started_at)}</td>
                    <td className="px-4 py-2.5 uppercase text-[11px] font-medium">{r.trigger}</td>
                    <td className="px-4 py-2.5">{r.total_collected}</td>
                    <td className="px-4 py-2.5">{r.total_unique_new}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{r.total_approved}</td>
                    <td className="px-4 py-2.5">
                      <span className="font-semibold text-emerald-700">{r.bargains_count}</span> /{" "}
                      <span className="font-semibold text-violet-700">{r.rare_count}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      {r.whatsapp_sent ? (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                          Enviado
                        </span>
                      ) : r.whatsapp_error ? (
                        <span className="text-rose-600" title={r.whatsapp_error}>Erro</span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
