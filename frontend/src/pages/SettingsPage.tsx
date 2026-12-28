import React, { useState } from "react";
import {
  Cloud,
  MessageCircle,
  Sparkles,
  Cookie,
  Layers,
  CheckCircle2,
  AlertTriangle,
  Save,
  Plus,
  Trash2,
  ExternalLink,
} from "lucide-react";
import {
  dispatchScanWorkflow,
  ensureScanWorkflowInstalled,
  formatDateTimeBR,
  getStoredPat,
  REPO_NAME,
  REPO_OWNER,
  saveRepoSecret,
  setStoredPat,
  testGitHubConnection,
  writeStateJson,
} from "../githubApi";
import type { AppConfig, SourceConfig } from "../types";

interface Props {
  config: AppConfig;
  secrets: Record<string, string>;
  workflowInstalled: boolean;
  onConfigSaved: (next: AppConfig) => void;
  onRefreshAll: () => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  marketplaces: "Marketplaces Gerais",
  hifi_stores: "Hi-Fi, Hi-End & Home Theater",
  vintage_auctions: "Áudio Vintage & Leilões",
  pro_audio: "Pro Audio, Estúdio & Sonorização",
  communities_forums: "Comunidades, Grupos & Fóruns",
};

const COOKIE_PLATFORMS = [
  { label: "OLX Brasil", domain: "olx.com.br" },
  { label: "Facebook", domain: "facebook.com" },
  { label: "Mercado Livre", domain: "mercadolivre.com.br" },
  { label: "Enjoei", domain: "enjoei.com.br" },
  { label: "Shopee BR", domain: "shopee.com.br" },
  { label: "Instagram", domain: "instagram.com" },
  { label: "Adrenaline", domain: "adrenaline.com.br" },
  { label: "HardMOB", domain: "hardmob.com.br" },
  { label: "Head-Fi", domain: "head-fi.org" },
];

export const SettingsPage: React.FC<Props> = ({
  config,
  secrets,
  workflowInstalled,
  onConfigSaved,
  onRefreshAll,
}) => {
  const [tab, setTab] = useState<"cloud" | "whatsapp" | "gemini" | "cookies" | "sources">("cloud");
  const [draft, setDraft] = useState<AppConfig>(config);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // GitHub PAT
  const [patInput, setPatInput] = useState(getStoredPat());

  // WhatsApp CallMeBot
  const [waPhone, setWaPhone] = useState("");
  const [waKey, setWaKey] = useState("");

  // Gemini & API tokens
  const [geminiKey, setGeminiKey] = useState("");
  const [tgApiId, setTgApiId] = useState("");
  const [tgApiHash, setTgApiHash] = useState("");
  const [tgSession, setTgSession] = useState("");
  const [mlToken, setMlToken] = useState("");
  const [redditToken, setRedditToken] = useState("");
  const [reverbToken, setReverbToken] = useState("");

  // Dedicated priority account cookie boxes
  const [olxCookies, setOlxCookies] = useState("");
  const [fbCookies, setFbCookies] = useState("");
  const [mlCookies, setMlCookies] = useState("");

  // Cookie-Editor JSON uploader (secondary platforms)
  const [cookieDomain, setCookieDomain] = useState("enjoei.com.br");
  const [cookieJsonText, setCookieJsonText] = useState("");
  const [cookieMapLocal, setCookieMapLocal] = useState<Record<string, unknown[]>>({});

  // Custom source
  const [newSrcName, setNewSrcName] = useState("");
  const [newSrcUrl, setNewSrcUrl] = useState("");
  const [newSrcCat, setNewSrcCat] = useState("hifi_stores");

  const flash = (ok: boolean, text: string) => {
    setFeedback({ ok, text });
    setTimeout(() => setFeedback(null), 6000);
  };

  const connectAndActivateGitHub = async () => {
    setBusy(true);
    try {
      setStoredPat(patInput);
      const info = await testGitHubConnection(patInput);
      await ensureScanWorkflowInstalled(draft.schedule_time_brt, draft.schedule_enabled);
      await onRefreshAll();
      flash(true, `Conectado como @${info.login} e robô diário ativado em .github/workflows/scan.yml!`);
    } catch (e: any) {
      flash(false, e.message);
    } finally {
      setBusy(false);
    }
  };

  const saveWhatsApp = async () => {
    setBusy(true);
    try {
      if (waPhone.trim()) await saveRepoSecret("WHATSAPP_PHONE", waPhone.trim());
      if (waKey.trim()) await saveRepoSecret("WHATSAPP_CALLMEBOT_KEY", waKey.trim());
      await writeStateJson("config.json", draft, "chore(config): update whatsapp notification settings");
      onConfigSaved(draft);
      setWaPhone("");
      setWaKey("");
      await onRefreshAll();
      flash(true, "WhatsApp (CallMeBot) salvo com segurança nos Secrets do GitHub!");
    } catch (e: any) {
      flash(false, e.message);
    } finally {
      setBusy(false);
    }
  };

  const triggerTestWhatsApp = async () => {
    setBusy(true);
    try {
      await dispatchScanWorkflow("test_whatsapp");
      flash(true, "Mensagem de teste disparada pelo GitHub Actions! Deve chegar no seu WhatsApp em ~20 segundos.");
    } catch (e: any) {
      flash(false, e.message);
    } finally {
      setBusy(false);
    }
  };

  const saveGeminiAndSchedule = async () => {
    setBusy(true);
    try {
      if (geminiKey.trim()) await saveRepoSecret("GEMINI_API_KEY", geminiKey.trim());
      await writeStateJson("config.json", draft, "chore(config): update gemini rules & daily schedule");
      if (workflowInstalled) {
        await ensureScanWorkflowInstalled(draft.schedule_time_brt, draft.schedule_enabled);
      }
      onConfigSaved(draft);
      setGeminiKey("");
      await onRefreshAll();
      flash(true, "Regras, chave Gemini e agendamento diário atualizados!");
    } catch (e: any) {
      flash(false, e.message);
    } finally {
      setBusy(false);
    }
  };

  const saveDedicatedCookies = async (
    label: string,
    domain: string,
    secretName: "COOKIES_OLX_JSON" | "COOKIES_FACEBOOK_JSON" | "COOKIES_MERCADOLIVRE_JSON",
    slug: "olx" | "facebook_marketplace" | "mercadolivre",
    rawJson: string,
    clearFn: () => void
  ) => {
    setBusy(true);
    try {
      const parsed = JSON.parse(rawJson);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error("Cole o array JSON exportado pela extensão Cookie-Editor.");
      }
      if (secretName === "COOKIES_FACEBOOK_JSON") {
        const names = new Set(parsed.map((c: any) => String(c?.name || "")));
        if (!names.has("c_user") || !names.has("xs")) {
          throw new Error(
            "Os cookies do Facebook não contêm 'c_user' e 'xs'. Confirme que você está logado na sua conta antes de exportar."
          );
        }
      }
      await saveRepoSecret(secretName, JSON.stringify(parsed));
      // Ensure workflow on GitHub has the dedicated COOKIES_*_JSON env vars wired in
      if (workflowInstalled) {
        await ensureScanWorkflowInstalled(draft.schedule_time_brt, draft.schedule_enabled);
      }
      const domains = Array.from(new Set([...(draft.cookie_domains_configured || []), domain]));
      const next: AppConfig = {
        ...draft,
        cookie_domains_configured: domains,
        sources: draft.sources.map((s) => (s.slug === slug ? { ...s, enabled: true, auth_status: "authenticated", last_error: null } : s)),
      };
      await writeStateJson("config.json", next, `chore(config): connect ${slug} cookies`);
      setDraft(next);
      onConfigSaved(next);
      clearFn();
      await onRefreshAll();
      flash(true, `${label} conectado com sucesso (Secret ${secretName}) e workflow sincronizado!`);
    } catch (e: any) {
      flash(false, `Erro em ${label}: ${e.message}`);
    } finally {
      setBusy(false);
    }
  };

  const testPriorityAccounts = async () => {
    setBusy(true);
    try {
      await ensureScanWorkflowInstalled(draft.schedule_time_brt, draft.schedule_enabled);
      await dispatchScanWorkflow("full_scan", { source_filter: "olx,facebook_marketplace,mercadolivre" });
      flash(
        true,
        "Varredura de teste disparada apenas para OLX + Facebook Marketplace (Nordeste) + Mercado Livre (Usados)! Acompanhe em Agentes & Execução."
      );
    } catch (e: any) {
      flash(false, e.message);
    } finally {
      setBusy(false);
    }
  };

  const saveCookieForDomain = async () => {
    setBusy(true);
    try {
      const parsed = JSON.parse(cookieJsonText);
      if (!Array.isArray(parsed)) throw new Error("Cole um array JSON exportado pela extensão Cookie-Editor.");
      const merged = { ...cookieMapLocal, [cookieDomain]: parsed };
      setCookieMapLocal(merged);
      await saveRepoSecret("BROWSER_COOKIES_JSON", JSON.stringify(merged));
      const domains = Array.from(new Set([...(draft.cookie_domains_configured || []), cookieDomain]));
      const next = { ...draft, cookie_domains_configured: domains };
      await writeStateJson("config.json", next, `chore(config): mark cookies configured for ${cookieDomain}`);
      setDraft(next);
      onConfigSaved(next);
      setCookieJsonText("");
      await onRefreshAll();
      flash(true, `Cookies de ${cookieDomain} criptografados e enviados ao Secret BROWSER_COOKIES_JSON!`);
    } catch (e: any) {
      flash(false, `Erro ao salvar cookies: ${e.message}`);
    } finally {
      setBusy(false);
    }
  };

  const groupedSources = draft.sources.reduce<Record<string, SourceConfig[]>>((acc, s) => {
    (acc[s.category] ||= []).push(s);
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Configurações & Contas</h1>
        <p className="text-sm text-slate-600">
          Todos os segredos (Gemini, WhatsApp, cookies e tokens) são criptografados no navegador e salvos exclusivamente nos <strong>GitHub Actions Secrets</strong>.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: "cloud", label: "1. Conectar GitHub", icon: Cloud },
          { id: "whatsapp", label: "2. WhatsApp (CallMeBot)", icon: MessageCircle },
          { id: "gemini", label: "3. Gemini & Agenda", icon: Sparkles },
          { id: "cookies", label: "4. Contas & Cookies", icon: Cookie },
          { id: "sources", label: `Fontes (${draft.sources.length})`, icon: Layers },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id as any)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                tab === t.id
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${
            feedback.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {feedback.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* TAB 1: GITHUB */}
      {tab === "cloud" && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4 max-w-2xl">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Conectar Repositório {REPO_OWNER}/{REPO_NAME}</h2>
            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${workflowInstalled ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
              {workflowInstalled ? "Robô Diário Ativo" : "Aguardando Ativação"}
            </span>
          </div>
          <ol className="list-decimal list-inside space-y-1 text-xs text-slate-600">
            <li>
              Acesse{" "}
              <a href="https://github.com/settings/tokens?type=beta" target="_blank" rel="noreferrer" className="text-emerald-700 font-medium underline">
                GitHub Fine-grained Tokens <ExternalLink className="inline h-3 w-3" />
              </a>
              .
            </li>
            <li>Selecione apenas o repositório <strong>{REPO_NAME}</strong>.</li>
            <li>Em <em>Repository permissions</em>, libere <strong>Read and write</strong> para: <strong>Actions</strong>, <strong>Contents</strong>, <strong>Secrets</strong> e <strong>Workflows</strong>.</li>
            <li>Cole o token abaixo (fica salvo somente no <code>localStorage</code> do seu navegador).</li>
          </ol>
          <input
            type="password"
            value={patInput}
            onChange={(e) => setPatInput(e.target.value)}
            placeholder="github_pat_..."
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          />
          <button
            onClick={connectAndActivateGitHub}
            disabled={busy || !patInput.trim()}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Cloud className="h-4 w-4" />
            {busy ? "Ativando..." : "Conectar GitHub & Ativar Robô Diário"}
          </button>
        </div>
      )}

      {/* TAB 2: WHATSAPP CALLMEBOT */}
      {tab === "whatsapp" && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4 max-w-2xl">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Alertas no WhatsApp (CallMeBot Gratuito)</h2>
            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${secrets.WHATSAPP_PHONE && secrets.WHATSAPP_CALLMEBOT_KEY ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
              {secrets.WHATSAPP_PHONE && secrets.WHATSAPP_CALLMEBOT_KEY ? "Configurado" : "Pendente"}
            </span>
          </div>
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 space-y-1">
            <p className="font-semibold">Como gerar sua chave gratuita (1 minuto):</p>
            <p>1. Salve o contato do CallMeBot no celular: <strong>+34 644 51 95 23</strong> (ou confira o número atual em <a href="https://www.callmebot.com/blog/free-api-whatsapp-messages/" target="_blank" rel="noreferrer" className="underline font-medium">callmebot.com</a>).</p>
            <p>2. Envie a mensagem: <code>I allow callmebot to send me messages</code></p>
            <p>3. O bot responderá com sua <strong>API Key</strong>. Cole abaixo junto com seu número com DDI.</p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-medium text-slate-700">WhatsApp com DDI</label>
              <input value={waPhone} onChange={(e) => setWaPhone(e.target.value)} placeholder="+5511999999999" className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-700">API Key do CallMeBot</label>
              <input type="password" value={waKey} onChange={(e) => setWaKey(e.target.value)} placeholder="123456" className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" />
            </div>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 p-3">
            <span className="text-sm font-medium text-slate-800">Enviar alerta automático quando achar barganha ou raro</span>
            <button
              onClick={() => setDraft({ ...draft, whatsapp_enabled: !draft.whatsapp_enabled })}
              className={`relative h-6 w-11 rounded-full transition ${draft.whatsapp_enabled ? "bg-emerald-600" : "bg-slate-300"}`}
            >
              <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow transition ${draft.whatsapp_enabled ? "left-6" : "left-1"}`} />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={saveWhatsApp} disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              <Save className="h-4 w-4" />
              Salvar no GitHub Secrets
            </button>
            <button onClick={triggerTestWhatsApp} disabled={busy || !workflowInstalled} className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
              <MessageCircle className="h-4 w-4" />
              Enviar Mensagem de Teste no WhatsApp
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: GEMINI & SCHEDULE */}
      {tab === "gemini" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Google Gemini API</h2>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${secrets.GEMINI_API_KEY ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
                {secrets.GEMINI_API_KEY ? "Secret salvo" : "Usando fallback local"}
              </span>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-700">GEMINI_API_KEY (criptografada nos Secrets)</label>
              <input type="password" value={geminiKey} onChange={(e) => setGeminiKey(e.target.value)} placeholder="AIza... (deixe em branco para manter)" className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-700">Modelo Rápido</label>
                <select value={draft.gemini_fast_model} onChange={(e) => setDraft({ ...draft, gemini_fast_model: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900">
                  <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Recomendado)</option>
                  <option value="gemini-3.5-flash">gemini-3.5-flash</option>
                  <option value="gemini-flash-lite-latest">gemini-flash-lite-latest</option>
                  <option value="gemini-flash-latest">gemini-flash-latest</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Modelo Curador Final</label>
                <select value={draft.gemini_curator_model} onChange={(e) => setDraft({ ...draft, gemini_curator_model: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900">
                  <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Recomendado)</option>
                  <option value="gemini-3.5-flash">gemini-3.5-flash</option>
                  <option value="gemini-flash-lite-latest">gemini-flash-lite-latest</option>
                  <option value="gemini-flash-latest">gemini-flash-latest</option>
                </select>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Critérios & Agendamento Diário (BRT)</h2>
            <div>
              <div className="flex justify-between text-xs text-slate-700">
                <span>Desconto mínimo para Barganha</span>
                <strong className="text-emerald-700">{draft.min_discount_pct}%</strong>
              </div>
              <input type="range" min={15} max={70} step={5} value={draft.min_discount_pct} onChange={(e) => setDraft({ ...draft, min_discount_pct: Number(e.target.value) })} className="mt-1 w-full accent-emerald-600" />
            </div>
            <div>
              <div className="flex justify-between text-xs text-slate-700">
                <span>Índice mínimo para Item Raro</span>
                <strong className="text-violet-700">{draft.min_rarity_score}/100</strong>
              </div>
              <input type="range" min={50} max={95} step={1} value={draft.min_rarity_score} onChange={(e) => setDraft({ ...draft, min_rarity_score: Number(e.target.value) })} className="mt-1 w-full accent-violet-600" />
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div>
                <p className="text-sm font-medium text-slate-900">Rodar 1x por dia automaticamente</p>
                <p className="text-[11px] text-slate-500">Horário de Brasília (atualiza o cron do GitHub Actions)</p>
              </div>
              <div className="flex items-center gap-3">
                <input type="time" value={draft.schedule_time_brt} onChange={(e) => setDraft({ ...draft, schedule_time_brt: e.target.value })} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-sm text-slate-900" />
                <button onClick={() => setDraft({ ...draft, schedule_enabled: !draft.schedule_enabled })} className={`relative h-6 w-11 rounded-full transition ${draft.schedule_enabled ? "bg-emerald-600" : "bg-slate-300"}`}>
                  <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow transition ${draft.schedule_enabled ? "left-6" : "left-1"}`} />
                </button>
              </div>
            </div>
            <button onClick={saveGeminiAndSchedule} disabled={busy} className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              <Save className="h-4 w-4" />
              Salvar Configurações & Cron
            </button>
          </div>
        </div>
      )}

      {/* TAB 4: COOKIES & APIS */}
      {tab === "cookies" && (
        <div className="space-y-6">
          {/* Dedicated 3 Priority Accounts */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-xs text-slate-700 space-y-1">
            <p className="font-semibold text-emerald-900">Como conectar suas 3 contas principais em 30 segundos cada:</p>
            <p>1. Instale a extensão gratuita <strong>Cookie-Editor</strong> no Chrome/Edge/Brave/Firefox.</p>
            <p>2. Clique no botão <em>Abrir site</em> de cada card abaixo (confirme que já está logado).</p>
            <p>3. Clique no ícone do Cookie-Editor → <strong>Export → Export as JSON</strong> e cole no campo correspondente.</p>
            <p className="text-slate-500">Cada conta vai para um Secret criptografado separado no GitHub (uma não sobrescreve a outra).</p>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {[
              {
                label: "OLX Brasil",
                subtitle: "Acesso à conta para evitar bloqueio HTTP 403",
                domain: "olx.com.br",
                secret: "COOKIES_OLX_JSON" as const,
                slug: "olx" as const,
                openUrl: "https://www.olx.com.br",
                value: olxCookies,
                setValue: setOlxCookies,
              },
              {
                label: "Facebook Marketplace (Nordeste)",
                subtitle: "Filtrado apenas para as 9 capitais/estados do NE (PE, BA, CE, RN, PB, AL, SE, PI, MA)",
                domain: "facebook.com",
                secret: "COOKIES_FACEBOOK_JSON" as const,
                slug: "facebook_marketplace" as const,
                openUrl: "https://www.facebook.com/marketplace/recife/",
                value: fbCookies,
                setValue: setFbCookies,
              },
              {
                label: "Mercado Livre (Apenas Usados)",
                subtitle: "Filtro estrito condition=used + descarta lacrados/novos",
                domain: "mercadolivre.com.br",
                secret: "COOKIES_MERCADOLIVRE_JSON" as const,
                slug: "mercadolivre" as const,
                openUrl: "https://www.mercadolivre.com.br",
                value: mlCookies,
                setValue: setMlCookies,
              },
            ].map((acc) => {
              const connected = Boolean(secrets[acc.secret]);
              return (
                <div key={acc.secret} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">{acc.label}</h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">{acc.subtitle}</p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        connected ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {connected ? "Conectado ✓" : "Aguardando"}
                    </span>
                  </div>
                  <a
                    href={acc.openUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Abrir {acc.label.split(" ")[0]}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <textarea
                    rows={4}
                    value={acc.value}
                    onChange={(e) => acc.setValue(e.target.value)}
                    placeholder={`Cole o JSON do Cookie-Editor (${acc.domain})...`}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-[11px] font-mono text-slate-900"
                  />
                  <button
                    disabled={busy || !acc.value.trim()}
                    onClick={() =>
                      saveDedicatedCookies(
                        acc.label,
                        acc.domain,
                        acc.secret,
                        acc.slug,
                        acc.value,
                        () => acc.setValue("")
                      )
                    }
                    className="mt-auto rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Salvar Cookies ({acc.secret})
                  </button>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div>
              <p className="text-sm font-semibold text-slate-900">Testar as 3 contas agora</p>
              <p className="text-xs text-slate-500">
                Dispara uma varredura rápida apenas em OLX, Facebook Marketplace (Nordeste) e Mercado Livre (Usados).
              </p>
            </div>
            <button
              disabled={busy}
              onClick={testPriorityAccounts}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Testar Agora: OLX + Facebook Nordeste + Mercado Livre Usados
            </button>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <h2 className="text-base font-semibold text-slate-900">Outras Plataformas (Cookies Extras)</h2>
              <p className="text-xs text-slate-600">
                Para Enjoei, Shopee, Instagram ou Fóruns, salve os cookies no Secret complementar <code>BROWSER_COOKIES_JSON</code>.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {COOKIE_PLATFORMS.map((p) => {
                  const ok = (draft.cookie_domains_configured || []).includes(p.domain);
                  return (
                    <button
                      key={p.domain}
                      onClick={() => setCookieDomain(p.domain)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                        cookieDomain === p.domain
                          ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                          : ok
                          ? "border-emerald-200 bg-emerald-50/50 text-emerald-700"
                          : "border-slate-200 bg-slate-50 text-slate-600"
                      }`}
                    >
                      {ok ? "✓ " : ""}{p.label}
                    </button>
                  );
                })}
              </div>
              <textarea
                rows={4}
                value={cookieJsonText}
                onChange={(e) => setCookieJsonText(e.target.value)}
                placeholder={`Cole o JSON de cookies de ${cookieDomain}...`}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
              />
              <button onClick={saveCookieForDomain} disabled={busy || !cookieJsonText.trim()} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                Criptografar & Salvar Cookies de {cookieDomain}
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <h2 className="text-base font-semibold text-slate-900">Tokens de API & Telegram (Opcionais)</h2>
              <div className="grid grid-cols-2 gap-2">
                <input value={tgApiId} onChange={(e) => setTgApiId(e.target.value)} placeholder="TELEGRAM_API_ID" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs" />
                <input type="password" value={tgApiHash} onChange={(e) => setTgApiHash(e.target.value)} placeholder="TELEGRAM_API_HASH" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs" />
              </div>
              <input type="password" value={tgSession} onChange={(e) => setTgSession(e.target.value)} placeholder="TELEGRAM_SESSION (StringSession Telethon)" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs" />
              <button
                onClick={async () => {
                  setBusy(true);
                  try {
                    if (tgApiId.trim()) await saveRepoSecret("TELEGRAM_API_ID", tgApiId.trim());
                    if (tgApiHash.trim()) await saveRepoSecret("TELEGRAM_API_HASH", tgApiHash.trim());
                    if (tgSession.trim()) await saveRepoSecret("TELEGRAM_SESSION", tgSession.trim());
                    setTgApiId(""); setTgApiHash(""); setTgSession("");
                    await onRefreshAll();
                    flash(true, "Credenciais do Telegram salvas nos Secrets!");
                  } catch (e: any) { flash(false, e.message); } finally { setBusy(false); }
                }}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white"
              >
                Salvar Telegram
              </button>

              <div className="border-t border-slate-100 pt-3 space-y-2">
                {[
                  { key: "ML_ACCESS_TOKEN", label: "Mercado Livre Token", val: mlToken, setVal: setMlToken },
                  { key: "REDDIT_ACCESS_TOKEN", label: "Reddit Token", val: redditToken, setVal: setRedditToken },
                  { key: "REVERB_API_TOKEN", label: "Reverb Token", val: reverbToken, setVal: setReverbToken },
                ].map((it) => (
                  <div key={it.key} className="flex gap-2">
                    <input type="password" value={it.val} onChange={(e) => it.setVal(e.target.value)} placeholder={`${it.label}${secrets[it.key] ? " (salvo)" : ""}`} className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs" />
                    <button
                      onClick={async () => {
                        if (!it.val.trim()) return;
                        await saveRepoSecret(it.key, it.val.trim());
                        it.setVal("");
                        await onRefreshAll();
                        flash(true, `${it.key} salvo!`);
                      }}
                      className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white"
                    >
                      Salvar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: ALL 30 SOURCES */}
      {tab === "sources" && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[160px]">
              <label className="text-xs font-medium text-slate-600">Adicionar Loja / Fórum</label>
              <input value={newSrcName} onChange={(e) => setNewSrcName(e.target.value)} placeholder="Nome da loja" className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm" />
            </div>
            <div className="flex-1 min-w-[220px]">
              <label className="text-xs font-medium text-slate-600">URL Base</label>
              <input value={newSrcUrl} onChange={(e) => setNewSrcUrl(e.target.value)} placeholder="https://..." className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm" />
            </div>
            <select value={newSrcCat} onChange={(e) => setNewSrcCat(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs">
              {Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <button
              onClick={async () => {
                if (!newSrcName.trim() || !newSrcUrl.trim()) return;
                const slug = newSrcName.toLowerCase().replace(/[^a-z0-9]+/g, "_");
                const next: AppConfig = {
                  ...draft,
                  sources: [
                    ...draft.sources,
                    { slug, name: newSrcName.trim(), category: newSrcCat, collector_type: "store_html", base_url: newSrcUrl.trim(), login_url: "", cookie_domain: "", requires_auth: false, enabled: true, auth_status: "public", custom_targets: [], is_custom: true },
                  ],
                };
                setDraft(next);
                onConfigSaved(next);
                setNewSrcName(""); setNewSrcUrl("");
                await writeStateJson("config.json", next, `chore(config): add custom source ${slug}`);
                flash(true, "Fonte customizada adicionada e salva no GitHub!");
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white"
            >
              <Plus className="h-4 w-4" />
              Adicionar
            </button>
          </div>

          {Object.entries(groupedSources).map(([cat, list]) => (
            <div key={cat} className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {CATEGORY_LABELS[cat] || cat} ({list.length})
              </h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {list.map((src) => (
                  <div key={src.slug} className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-sm text-slate-900 truncate">{src.name}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${src.auth_status === "challenge_or_login_required" ? "bg-amber-100 text-amber-800" : src.auth_status === "authenticated" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
                            {src.auth_status}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">{src.base_url}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {src.is_custom && (
                          <button
                            onClick={async () => {
                              const next = { ...draft, sources: draft.sources.filter((x) => x.slug !== src.slug) };
                              setDraft(next);
                              onConfigSaved(next);
                              await writeStateJson("config.json", next, `chore(config): remove source ${src.slug}`);
                            }}
                            className="text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          onClick={async () => {
                            const next = { ...draft, sources: draft.sources.map((x) => (x.slug === src.slug ? { ...x, enabled: !x.enabled } : x)) };
                            setDraft(next);
                            onConfigSaved(next);
                            await writeStateJson("config.json", next, `chore(config): toggle source ${src.slug}`);
                          }}
                          className={`relative h-5 w-9 rounded-full transition ${src.enabled ? "bg-emerald-600" : "bg-slate-300"}`}
                        >
                          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${src.enabled ? "left-4" : "left-0.5"}`} />
                        </button>
                      </div>
                    </div>
                    {src.last_error && (
                      <p className="rounded bg-amber-50 border border-amber-200 px-2 py-1 text-[11px] text-amber-800">{src.last_error}</p>
                    )}
                    <p className="text-[10px] text-slate-400">
                      Última busca: {formatDateTimeBR(src.last_scanned_at)} · {src.last_items_found || 0} itens
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
