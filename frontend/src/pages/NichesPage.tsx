import React, { useState } from "react";
import { Plus, Trash2, Edit3, X, ShieldBan, Target, Sliders, Save, CheckCircle2 } from "lucide-react";
import { formatBRL, writeStateJson } from "../githubApi";
import type { AppConfig, SubNiche } from "../types";

interface Props {
  config: AppConfig;
  hasPat: boolean;
  onConfigSaved: (next: AppConfig) => void;
}

export const NichesPage: React.FC<Props> = ({ config, hasPat, onConfigSaved }) => {
  const [draft, setDraft] = useState<AppConfig>(config);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [newWatchQuery, setNewWatchQuery] = useState("");
  const [newWatchPrice, setNewWatchPrice] = useState("");
  const [newBlockedTerm, setNewBlockedTerm] = useState("");

  const [editing, setEditing] = useState<SubNiche | null>(null);
  const [creating, setCreating] = useState(false);
  const [formName, setFormName] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formBrands, setFormBrands] = useState("");
  const [formKeywords, setFormKeywords] = useState("");
  const [formNeg, setFormNeg] = useState("");
  const [formMinPrice, setFormMinPrice] = useState("200");
  const [formMaxPrice, setFormMaxPrice] = useState("");

  const persistConfig = async (next: AppConfig, commitMsg: string) => {
    setDraft(next);
    onConfigSaved(next);
    if (!hasPat) {
      setMsg({ ok: false, text: "Conecte seu Token do GitHub em Configurações para salvar alterações." });
      return;
    }
    setSaving(true);
    try {
      await writeStateJson("config.json", next, commitMsg);
      setMsg({ ok: true, text: "Salvo em state/config.json no GitHub!" });
      setTimeout(() => setMsg(null), 4000);
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setSaving(false);
    }
  };

  const toggleNiche = (slug: string) => {
    const next: AppConfig = {
      ...draft,
      sub_niches: draft.sub_niches.map((n) => (n.slug === slug ? { ...n, enabled: !n.enabled } : n)),
    };
    persistConfig(next, `chore(config): toggle niche ${slug}`);
  };

  const openEdit = (n: SubNiche) => {
    setEditing(n);
    setCreating(false);
    setFormName(n.name);
    setFormDesc(n.description);
    setFormBrands(n.brands.join(", "));
    setFormKeywords(n.keywords.join(", "));
    setFormNeg(n.negative_keywords.join(", "));
    setFormMinPrice(String(n.min_price_brl));
    setFormMaxPrice(n.max_price_brl ? String(n.max_price_brl) : "");
  };

  const openCreate = () => {
    setEditing(null);
    setCreating(true);
    setFormName("");
    setFormDesc("");
    setFormBrands("");
    setFormKeywords("");
    setFormNeg("");
    setFormMinPrice("200");
    setFormMaxPrice("");
  };

  const saveModal = (e: React.FormEvent) => {
    e.preventDefault();
    const fields = {
      name: formName.trim(),
      description: formDesc.trim(),
      brands: formBrands.split(",").map((x) => x.trim()).filter(Boolean),
      keywords: formKeywords.split(",").map((x) => x.trim()).filter(Boolean),
      negative_keywords: formNeg.split(",").map((x) => x.trim()).filter(Boolean),
      min_price_brl: Number(formMinPrice) || 0,
      max_price_brl: formMaxPrice.trim() ? Number(formMaxPrice) : null,
    };
    let nextNiches: SubNiche[];
    if (editing) {
      nextNiches = draft.sub_niches.map((n) => (n.slug === editing.slug ? { ...n, ...fields } : n));
    } else {
      const slug = formName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `nicho-${Date.now()}`;
      nextNiches = [
        ...draft.sub_niches,
        { slug, category_group: "custom", enabled: true, is_custom: true, ...fields },
      ];
    }
    setEditing(null);
    setCreating(false);
    persistConfig({ ...draft, sub_niches: nextNiches }, "chore(config): update sub-niches");
  };

  const addWatchlist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWatchQuery.trim()) return;
    const item = {
      id: `wl-${Date.now()}`,
      query: newWatchQuery.trim(),
      target_price_brl: newWatchPrice.trim() ? Number(newWatchPrice) : null,
      enabled: true,
    };
    setNewWatchQuery("");
    setNewWatchPrice("");
    persistConfig({ ...draft, watchlist: [item, ...(draft.watchlist || [])] }, "chore(config): add watchlist item");
  };

  const addBlocked = () => {
    const t = newBlockedTerm.trim().toLowerCase();
    if (!t || draft.global_blocked_terms.includes(t)) return;
    setNewBlockedTerm("");
    persistConfig(
      { ...draft, global_blocked_terms: [...draft.global_blocked_terms, t] },
      "chore(config): add blocked term"
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Sub-nichos & Watchlist</h1>
          <p className="text-sm text-slate-600">
            Escolha exatamente quais categorias de áudio os agentes vão monitorar na nuvem.
          </p>
        </div>
        <button
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 shadow-sm"
        >
          <Plus className="h-4 w-4" />
          Criar Sub-nicho
        </button>
      </div>

      {msg && (
        <div
          className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${
            msg.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"
          }`}
        >
          {msg.ok && <CheckCircle2 className="h-4 w-4" />}
          <span>{saving ? "Salvando no GitHub..." : msg.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {draft.sub_niches.map((niche) => (
          <div
            key={niche.slug}
            className={`rounded-xl border p-4 shadow-sm transition ${
              niche.enabled ? "border-emerald-200 bg-white" : "border-slate-200 bg-slate-50 opacity-75"
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Sliders className="h-4 w-4 text-emerald-600" />
                  <h3 className="font-semibold text-slate-900">{niche.name}</h3>
                  {niche.is_custom && (
                    <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">
                      Custom
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-600">{niche.description}</p>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => openEdit(niche)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
                  <Edit3 className="h-4 w-4" />
                </button>
                {niche.is_custom && (
                  <button
                    onClick={() =>
                      persistConfig(
                        { ...draft, sub_niches: draft.sub_niches.filter((x) => x.slug !== niche.slug) },
                        "chore(config): delete custom niche"
                      )
                    }
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                <button
                  onClick={() => toggleNiche(niche.slug)}
                  className={`relative h-6 w-11 rounded-full transition ${niche.enabled ? "bg-emerald-600" : "bg-slate-300"}`}
                >
                  <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow transition ${niche.enabled ? "left-6" : "left-1"}`} />
                </button>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-1">
              {niche.brands.slice(0, 10).map((b) => (
                <span key={b} className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                  {b}
                </span>
              ))}
              {niche.brands.length > 10 && (
                <span className="text-[11px] text-slate-500 self-center">+{niche.brands.length - 10}</span>
              )}
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500">
              <span>Faixa: {formatBRL(niche.min_price_brl)} — {niche.max_price_brl ? formatBRL(niche.max_price_brl) : "Sem teto"}</span>
              <span>{niche.keywords.length} termos de busca</span>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <Target className="h-5 w-5 text-amber-600" />
            <h2 className="text-lg font-semibold text-slate-900">Watchlist de Modelos Específicos</h2>
          </div>
          <form onSubmit={addWatchlist} className="flex flex-wrap gap-2">
            <input
              value={newWatchQuery}
              onChange={(e) => setNewWatchQuery(e.target.value)}
              placeholder="Ex.: Sennheiser HD600, Sansui AU-717..."
              className="flex-1 min-w-[180px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
            <input
              type="number"
              value={newWatchPrice}
              onChange={(e) => setNewWatchPrice(e.target.value)}
              placeholder="Teto R$"
              className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
            <button type="submit" className="rounded-lg bg-amber-500 px-3.5 py-2 text-sm font-semibold text-white hover:bg-amber-600">
              Adicionar
            </button>
          </form>
          <div className="space-y-2">
            {(draft.watchlist || []).length === 0 ? (
              <p className="text-xs text-slate-500">Nenhum modelo específico cadastrado.</p>
            ) : (
              draft.watchlist.map((item) => (
                <div key={item.id} className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <div>
                    <span className="font-medium text-slate-900">{item.query}</span>
                    {item.target_price_brl && (
                      <span className="ml-2 text-xs font-medium text-emerald-700">alvo ≤ {formatBRL(item.target_price_brl)}</span>
                    )}
                  </div>
                  <button
                    onClick={() =>
                      persistConfig(
                        { ...draft, watchlist: draft.watchlist.filter((x) => x.id !== item.id) },
                        "chore(config): remove watchlist item"
                      )
                    }
                    className="text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <ShieldBan className="h-5 w-5 text-rose-600" />
            <h2 className="text-lg font-semibold text-slate-900">Termos Bloqueados (Anti-Ruído)</h2>
          </div>
          <div className="flex gap-2">
            <input
              value={newBlockedTerm}
              onChange={(e) => setNewBlockedTerm(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addBlocked())}
              placeholder="Ex.: espuminha, cabo paralelo..."
              className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            />
            <button onClick={addBlocked} className="rounded-lg bg-slate-800 px-3.5 py-2 text-sm font-medium text-white hover:bg-slate-700">
              Bloquear
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto pr-1">
            {draft.global_blocked_terms.map((term) => (
              <span key={term} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs text-slate-700">
                {term}
                <button
                  onClick={() =>
                    persistConfig(
                      { ...draft, global_blocked_terms: draft.global_blocked_terms.filter((t) => t !== term) },
                      "chore(config): remove blocked term"
                    )
                  }
                  className="text-slate-400 hover:text-rose-600"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        </div>
      </div>

      {(editing || creating) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
          <form onSubmit={saveModal} className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{editing ? "Editar Sub-nicho" : "Novo Sub-nicho"}</h2>
              <button type="button" onClick={() => { setEditing(null); setCreating(false); }} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <input required value={formName} onChange={(e) => setFormName(e.target.value)} placeholder="Nome" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" />
            <textarea rows={2} value={formDesc} onChange={(e) => setFormDesc(e.target.value)} placeholder="Descrição" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" />
            <input value={formBrands} onChange={(e) => setFormBrands(e.target.value)} placeholder="Marcas (vírgula)" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" />
            <input value={formKeywords} onChange={(e) => setFormKeywords(e.target.value)} placeholder="Palavras-chave (vírgula)" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" />
            <input value={formNeg} onChange={(e) => setFormNeg(e.target.value)} placeholder="Palavras negativas (vírgula)" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" />
            <div className="grid grid-cols-2 gap-3">
              <input type="number" value={formMinPrice} onChange={(e) => setFormMinPrice(e.target.value)} placeholder="Mínimo R$" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" />
              <input type="number" value={formMaxPrice} onChange={(e) => setFormMaxPrice(e.target.value)} placeholder="Teto R$ (opcional)" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => { setEditing(null); setCreating(false); }} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm text-slate-700">
                Cancelar
              </button>
              <button type="submit" className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white">
                <Save className="h-4 w-4" />
                Salvar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
