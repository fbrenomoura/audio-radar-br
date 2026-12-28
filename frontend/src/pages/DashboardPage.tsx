import React, { useMemo, useState } from "react";
import {
  Sparkles,
  TrendingDown,
  Gem,
  Star,
  ExternalLink,
  X,
  Search,
  Play,
  ClipboardPaste,
  Headphones,
  RefreshCw,
  AlertTriangle,
} from "lucide-react";
import { dispatchScanWorkflow, formatBRL, formatDateTimeBR, writeStateJson } from "../githubApi";
import type { AppConfig, Deal, ScanRun, UserActions } from "../types";

interface Props {
  config: AppConfig;
  deals: Deal[];
  runs: ScanRun[];
  actions: UserActions;
  hasPat: boolean;
  onActionsChange: (next: UserActions) => void;
  onRefresh: () => void;
  onNavigateExecution: () => void;
  onNavigateSettings: () => void;
}

const CONDITION_LABEL: Record<string, string> = {
  functional: "Funcional",
  revisado: "Revisado",
  needs_repair: "Requer revisão",
  for_parts: "Para peças",
};

export const DashboardPage: React.FC<Props> = ({
  config,
  deals,
  runs,
  actions,
  hasPat,
  onActionsChange,
  onRefresh,
  onNavigateExecution,
  onNavigateSettings,
}) => {
  const [classification, setClassification] = useState("ALL");
  const [subNiche, setSubNiche] = useState("");
  const [sourceSlug, setSourceSlug] = useState("");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("score");
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visibleDeals = useMemo(() => {
    const dismissed = new Set(actions.dismissed);
    const favs = new Set(actions.favorites);
    let list = deals.filter((d) => !dismissed.has(d.id));
    if (favoritesOnly) list = list.filter((d) => favs.has(d.id));
    if (classification === "BARGAIN") list = list.filter((d) => d.classification === "BARGAIN" || d.classification === "BOTH");
    else if (classification === "RARE") list = list.filter((d) => d.classification === "RARE" || d.classification === "BOTH");
    else if (classification === "BOTH") list = list.filter((d) => d.classification === "BOTH");
    if (subNiche) list = list.filter((d) => d.sub_niche_slug === subNiche);
    if (sourceSlug) list = list.filter((d) => d.source_slug === sourceSlug);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((d) =>
        `${d.title} ${d.canonical_brand} ${d.canonical_model} ${d.ai_reasoning}`.toLowerCase().includes(q)
      );
    }
    const sorted = [...list];
    if (sortBy === "score") sorted.sort((a, b) => b.deal_score - a.deal_score);
    else if (sortBy === "discount") sorted.sort((a, b) => (b.discount_pct || 0) - (a.discount_pct || 0));
    else if (sortBy === "rarity") sorted.sort((a, b) => b.rarity_score - a.rarity_score);
    else if (sortBy === "price_asc") sorted.sort((a, b) => a.asking_price_brl - b.asking_price_brl);
    else if (sortBy === "newest") sorted.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return sorted;
  }, [deals, actions, favoritesOnly, classification, subNiche, sourceSlug, search, sortBy]);

  const stats = useMemo(() => {
    const active = deals.filter((d) => !actions.dismissed.includes(d.id));
    const bargains = active.filter((d) => d.classification === "BARGAIN");
    const rare = active.filter((d) => d.classification === "RARE");
    const both = active.filter((d) => d.classification === "BOTH");
    const discVals = active
      .filter((d) => (d.classification === "BARGAIN" || d.classification === "BOTH") && typeof d.discount_pct === "number")
      .map((d) => d.discount_pct as number);
    const avgDisc = discVals.length ? discVals.reduce((a, b) => a + b, 0) / discVals.length : 0;
    const totalCollected = runs.reduce((a, r) => a + (r.total_collected || 0), 0);
    const activeSources = config.sources.filter((s) => s.enabled).length;
    const attention = config.sources.filter((s) => s.enabled && s.auth_status === "challenge_or_login_required").length;
    return { total: active.length, bargains: bargains.length, rare: rare.length, both: both.length, avgDisc, totalCollected, activeSources, attention };
  }, [deals, runs, actions, config]);

  const updateActions = async (next: UserActions) => {
    onActionsChange(next);
    if (!hasPat) {
      setError("Para persistir favoritos/dispensados no GitHub, conecte seu Token em Configurações.");
      return;
    }
    try {
      await writeStateJson("user_actions.json", next, "chore(ui): update favorites/dismissed");
    } catch (e: any) {
      setError(e.message);
    }
  };

  const toggleFavorite = (id: string) => {
    const exists = actions.favorites.includes(id);
    const favorites = exists ? actions.favorites.filter((x) => x !== id) : [...actions.favorites, id];
    updateActions({ ...actions, favorites });
  };

  const dismissDeal = (id: string) => {
    const dismissed = actions.dismissed.includes(id) ? actions.dismissed : [...actions.dismissed, id];
    updateActions({ ...actions, dismissed });
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importText.trim()) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await dispatchScanWorkflow("import_text", { import_text: importText.trim() });
      setShowImport(false);
      setImportText("");
      setFeedback("Texto enviado para o GitHub Actions! Os agentes estão processando e avisarão no WhatsApp se houver barganha ou item raro.");
      onNavigateExecution();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const nicheName = (slug: string) => config.sub_niches.find((n) => n.slug === slug)?.name || slug;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Radar de Achados</h1>
          <p className="text-sm text-slate-600">
            Somente anúncios reais aprovados como{" "}
            <span className="font-semibold text-emerald-700">barganhas relevantes</span> ou{" "}
            <span className="font-semibold text-violet-700">itens raros</span>.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setShowImport(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 shadow-sm transition"
          >
            <ClipboardPaste className="h-4 w-4 text-amber-600" />
            Importar Texto / WhatsApp
          </button>
          <button
            onClick={onNavigateExecution}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 shadow-sm transition"
          >
            <Play className="h-4 w-4 fill-current" />
            Executar Varredura
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Achados Aprovados</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{stats.total}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">de {stats.totalCollected} lidos</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-emerald-700">Barganhas</p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">{stats.bargains}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Média: -{stats.avgDisc.toFixed(1)}%
          </p>
        </div>
        <div className="rounded-xl border border-violet-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-violet-700">Itens Raros</p>
          <p className="mt-1 text-2xl font-bold text-violet-700">{stats.rare}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">Colecionáveis / Hi-End</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-amber-700">Raro + Barganha</p>
          <p className="mt-1 text-2xl font-bold text-amber-700">{stats.both}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">Achados épicos</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Fontes Ativas</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{stats.activeSources}</p>
          <p className="mt-0.5 text-[11px] text-amber-700">
            {stats.attention > 0 ? `${stats.attention} pedem cookies` : "Sem avisos"}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "ALL", label: "Todos" },
            { id: "BARGAIN", label: "Barganhas" },
            { id: "RARE", label: "Raros" },
            { id: "BOTH", label: "Épicos" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setClassification(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                classification === tab.id
                  ? "bg-emerald-600 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
          <button
            onClick={() => setFavoritesOnly((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              favoritesOnly
                ? "bg-amber-500 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <Star className="h-3.5 w-3.5" />
            Favoritos
          </button>
        </div>

        <div className="flex flex-1 flex-wrap items-center gap-2 lg:justify-end">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar marca ou modelo..."
              className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <select
            value={subNiche}
            onChange={(e) => setSubNiche(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="">Todos os sub-nichos</option>
            {config.sub_niches.map((n) => (
              <option key={n.slug} value={n.slug}>
                {n.name}
              </option>
            ))}
          </select>
          <select
            value={sourceSlug}
            onChange={(e) => setSourceSlug(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="">Todas as fontes</option>
            {config.sources.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="score">Maior Score</option>
            <option value="discount">Maior Desconto %</option>
            <option value="rarity">Mais Raro</option>
            <option value="price_asc">Menor Preço</option>
            <option value="newest">Mais Recente</option>
          </select>
          <button
            onClick={onRefresh}
            className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-100"
            title="Atualizar do GitHub"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {feedback}
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Deals Grid or Honest Empty State */}
      {visibleDeals.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center shadow-sm">
          <Headphones className="mx-auto h-10 w-10 text-slate-300" />
          <h3 className="mt-3 text-lg font-semibold text-slate-900">Nenhum anúncio encontrado ainda</h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            Este painel não exibe anúncios mockados. Assim que a primeira varredura real no GitHub Actions encontrar uma barganha relevante ou um equipamento raro, ele aparecerá aqui e você será avisado no WhatsApp.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button
              onClick={onNavigateSettings}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Configurar Gemini & WhatsApp
            </button>
            <button
              onClick={onNavigateExecution}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <Play className="h-4 w-4 fill-current" />
              Executar Primeira Varredura
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {visibleDeals.map((deal) => {
            const isBoth = deal.classification === "BOTH";
            const isBargain = deal.classification === "BARGAIN";
            const isFav = actions.favorites.includes(deal.id);
            const badgeClass = isBoth
              ? "bg-amber-50 text-amber-800 border-amber-200"
              : isBargain
              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
              : "bg-violet-50 text-violet-800 border-violet-200";
            return (
              <div
                key={deal.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-300 hover:shadow"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badgeClass}`}>
                        {isBoth ? <Sparkles className="h-3 w-3" /> : isBargain ? <TrendingDown className="h-3 w-3" /> : <Gem className="h-3 w-3" />}
                        {isBoth
                          ? `ACHADO ÉPICO${deal.discount_pct ? ` -${Math.round(deal.discount_pct)}%` : ""}`
                          : isBargain
                          ? `BARGANHA${deal.discount_pct ? ` -${Math.round(deal.discount_pct)}%` : ""}`
                          : `RARO (${deal.rarity_score}/100)`}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {deal.source_name}
                      </span>
                      <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600">
                        {CONDITION_LABEL[deal.condition_grade] || deal.condition_grade}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => toggleFavorite(deal.id)}
                        className={`rounded-lg p-1.5 transition ${isFav ? "bg-amber-50 text-amber-500" : "text-slate-400 hover:bg-slate-100 hover:text-amber-500"}`}
                        title="Favoritar"
                      >
                        <Star className={`h-4 w-4 ${isFav ? "fill-current" : ""}`} />
                      </button>
                      <button
                        onClick={() => dismissDeal(deal.id)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition"
                        title="Dispensar"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex gap-3.5">
                    {deal.image_url ? (
                      <img
                        src={deal.image_url}
                        alt={deal.title}
                        className="h-20 w-20 shrink-0 rounded-lg border border-slate-200 object-cover bg-slate-50"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = "none";
                        }}
                      />
                    ) : (
                      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400">
                        <Headphones className="h-8 w-8" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                        {nicheName(deal.sub_niche_slug)}
                        {deal.canonical_brand ? ` · ${deal.canonical_brand} ${deal.canonical_model}` : ""}
                      </p>
                      <h3 className="mt-0.5 line-clamp-2 text-base font-semibold text-slate-900">
                        {deal.title}
                      </h3>
                      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <span className="text-xl font-bold text-slate-900">{formatBRL(deal.asking_price_brl)}</span>
                        {deal.estimated_market_brl && (
                          <span className="text-xs text-slate-500">
                            Mercado BR: <span className="line-through">{formatBRL(deal.estimated_market_brl)}</span>
                          </span>
                        )}
                        <span className="text-[11px] text-slate-500">
                          Score: <strong className="text-slate-700">{deal.deal_score}/100</strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs leading-relaxed text-slate-700">
                    <span className="mr-1.5 font-semibold text-emerald-700">
                      {deal.evaluated_by === "gemini" ? "Gemini Curador:" : "Curador:"}
                    </span>
                    {deal.ai_reasoning}
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs text-slate-500">
                  <span>{deal.location || "Brasil"} · {formatDateTimeBR(deal.created_at)}</span>
                  <a
                    href={deal.external_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700 transition"
                  >
                    Ver Anúncio
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
          <form onSubmit={handleImportSubmit} className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">Importar Anúncios (WhatsApp / Grupos)</h2>
              <button type="button" onClick={() => setShowImport(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Cole mensagens de grupos de compra e venda (separe anúncios com linha em branco ou <code>---</code>). Os agentes rodarão no GitHub Actions e enviarão alerta no WhatsApp se aprovarem algum item.
            </p>
            <textarea
              rows={7}
              required
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={`Vendo Sennheiser HD600 na caixa - R$ 1.150 SP\n\n---\n\nShure SM7B original - R$ 2.300`}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowImport(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm text-slate-700">
                Cancelar
              </button>
              <button type="submit" disabled={busy || !hasPat} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                {busy ? "Enviando..." : "Processar no GitHub Actions"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
