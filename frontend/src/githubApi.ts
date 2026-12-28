import { sealGitHubSecret } from "./secretCrypto";
import type { AppConfig, Deal, GhJob, GhWorkflowRun, ScanRun, UserActions } from "./types";

export const REPO_OWNER = "fbrenomoura";
export const REPO_NAME = "audio-radar-br";
export const BRANCH = "main";
const PAT_KEY = "audio_radar_gh_pat";
const GH_API = "https://api.github.com";

export function getStoredPat(): string {
  return localStorage.getItem(PAT_KEY) || "";
}

export function setStoredPat(token: string): void {
  const clean = token.trim();
  if (clean) {
    localStorage.setItem(PAT_KEY, clean);
  } else {
    localStorage.removeItem(PAT_KEY);
  }
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function authHeaders(pat?: string): HeadersInit {
  const tok = pat !== undefined ? pat : getStoredPat();
  const h: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (tok) h.Authorization = `Bearer ${tok}`;
  return h;
}

async function readRepoFile(path: string, pat?: string): Promise<{ content: string; sha: string | null }> {
  const tok = pat !== undefined ? pat : getStoredPat();
  if (tok) {
    const res = await fetch(`${GH_API}/repos/${REPO_OWNER}/${REPO_NAME}/contents/${path}?ref=${BRANCH}&t=${Date.now()}`, {
      headers: authHeaders(tok),
    });
    if (!res.ok) throw new Error(`Falha ao ler ${path} (HTTP ${res.status})`);
    const data = await res.json();
    return { content: base64ToUtf8(data.content || ""), sha: data.sha || null };
  }
  const raw = await fetch(`https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/${BRANCH}/${path}?t=${Date.now()}`);
  if (!raw.ok) throw new Error(`Falha ao ler ${path} (HTTP ${raw.status})`);
  return { content: await raw.text(), sha: null };
}

export async function readStateJson<T>(filename: string): Promise<T> {
  const { content } = await readRepoFile(`state/${filename}`);
  return JSON.parse(content) as T;
}

export async function writeStateJson(filename: string, data: unknown, message: string): Promise<void> {
  const pat = getStoredPat();
  if (!pat) throw new Error("Conecte seu GitHub Token em Configurações & Contas primeiro.");
  const path = `state/${filename}`;
  let sha: string | null = null;
  try {
    const existing = await readRepoFile(path, pat);
    sha = existing.sha;
  } catch {
    sha = null;
  }
  const body: Record<string, unknown> = {
    message,
    content: utf8ToBase64(JSON.stringify(data, null, 2) + "\n"),
    branch: BRANCH,
  };
  if (sha) body.sha = sha;
  const res = await fetch(`${GH_API}/repos/${REPO_OWNER}/${REPO_NAME}/contents/${path}`, {
    method: "PUT",
    headers: { ...authHeaders(pat), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Erro ao salvar ${path} no GitHub (HTTP ${res.status}): ${err.slice(0, 180)}`);
  }
}

export async function loadAllState(): Promise<{
  config: AppConfig;
  deals: Deal[];
  runs: ScanRun[];
  actions: UserActions;
}> {
  const [config, deals, runs, actions] = await Promise.all([
    readStateJson<AppConfig>("config.json"),
    readStateJson<Deal[]>("deals.json"),
    readStateJson<ScanRun[]>("runs.json"),
    readStateJson<UserActions>("user_actions.json"),
  ]);
  return { config, deals, runs, actions };
}

export async function testGitHubConnection(pat?: string): Promise<{ login: string; repo_ok: boolean }> {
  const tok = pat !== undefined ? pat : getStoredPat();
  if (!tok) throw new Error("Informe o Personal Access Token do GitHub.");
  const uRes = await fetch(`${GH_API}/user`, { headers: authHeaders(tok) });
  if (!uRes.ok) throw new Error(`Token GitHub inválido (HTTP ${uRes.status}).`);
  const user = await uRes.json();
  const rRes = await fetch(`${GH_API}/repos/${REPO_OWNER}/${REPO_NAME}`, { headers: authHeaders(tok) });
  if (!rRes.ok) throw new Error(`Sem acesso ao repositório ${REPO_OWNER}/${REPO_NAME} (HTTP ${rRes.status}).`);
  return { login: user.login || REPO_OWNER, repo_ok: true };
}

export async function getWorkflowInstalledStatus(): Promise<boolean> {
  const res = await fetch(
    `${GH_API}/repos/${REPO_OWNER}/${REPO_NAME}/contents/.github/workflows/scan.yml?ref=${BRANCH}&t=${Date.now()}`,
    { headers: authHeaders() }
  );
  return res.ok;
}

function buildCronLineFromBrt(scheduleTimeBrt: string, scheduleEnabled: boolean): string {
  if (!scheduleEnabled) return "";
  const [hStr, mStr] = (scheduleTimeBrt || "08:00").split(":");
  const hourBrt = Math.min(23, Math.max(0, parseInt(hStr || "8", 10) || 0));
  const minBrt = Math.min(59, Math.max(0, parseInt(mStr || "0", 10) || 0));
  const hourUtc = (hourBrt + 3) % 24; // BRT = UTC-3
  return `  schedule:\n    - cron: "${minBrt} ${hourUtc} * * *"`;
}

export async function ensureScanWorkflowInstalled(
  scheduleTimeBrt: string,
  scheduleEnabled: boolean
): Promise<void> {
  const pat = getStoredPat();
  if (!pat) throw new Error("Conecte seu GitHub Token primeiro.");
  const tmpl = await readRepoFile("scanner/scan.workflow.yml", pat);
  let yml = tmpl.content;
  const cronBlock = buildCronLineFromBrt(scheduleTimeBrt, scheduleEnabled);
  yml = yml.replace(/  schedule:\n    - cron: "[^"]+"/, cronBlock || "  # schedule desativado pelo usuário");

  let sha: string | null = null;
  const existingRes = await fetch(
    `${GH_API}/repos/${REPO_OWNER}/${REPO_NAME}/contents/.github/workflows/scan.yml?ref=${BRANCH}`,
    { headers: authHeaders(pat) }
  );
  if (existingRes.ok) {
    const existing = await existingRes.json();
    sha = existing.sha || null;
  }

  const body: Record<string, unknown> = {
    message: "chore(ci): install/update audio radar workflow",
    content: utf8ToBase64(yml),
    branch: BRANCH,
  };
  if (sha) body.sha = sha;

  const putRes = await fetch(`${GH_API}/repos/${REPO_OWNER}/${REPO_NAME}/contents/.github/workflows/scan.yml`, {
    method: "PUT",
    headers: { ...authHeaders(pat), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!putRes.ok) {
    const txt = await putRes.text();
    throw new Error(
      `Falha ao ativar .github/workflows/scan.yml (HTTP ${putRes.status}). Verifique se o token tem permissão 'Workflows: Read and write'. Detalhe: ${txt.slice(0, 160)}`
    );
  }
}

export async function listRepoSecretNames(): Promise<Record<string, string>> {
  const pat = getStoredPat();
  if (!pat) return {};
  const res = await fetch(`${GH_API}/repos/${REPO_OWNER}/${REPO_NAME}/actions/secrets?per_page=100`, {
    headers: authHeaders(pat),
  });
  if (!res.ok) return {};
  const data = await res.json();
  const map: Record<string, string> = {};
  for (const s of data.secrets || []) {
    if (s.name) map[s.name] = s.updated_at || "configurado";
  }
  return map;
}

export async function saveRepoSecret(name: string, plainValue: string): Promise<void> {
  const pat = getStoredPat();
  if (!pat) throw new Error("Conecte seu GitHub Token primeiro.");
  const pkRes = await fetch(`${GH_API}/repos/${REPO_OWNER}/${REPO_NAME}/actions/secrets/public-key`, {
    headers: authHeaders(pat),
  });
  if (!pkRes.ok) {
    throw new Error(`Falha ao obter chave pública de Secrets (HTTP ${pkRes.status}). Verifique permissão 'Secrets: Read and write'.`);
  }
  const { key, key_id } = await pkRes.json();
  const encrypted_value = sealGitHubSecret(plainValue, key);
  const putRes = await fetch(`${GH_API}/repos/${REPO_OWNER}/${REPO_NAME}/actions/secrets/${name}`, {
    method: "PUT",
    headers: { ...authHeaders(pat), "Content-Type": "application/json" },
    body: JSON.stringify({ encrypted_value, key_id }),
  });
  if (!putRes.ok) {
    throw new Error(`Falha ao gravar Secret ${name} (HTTP ${putRes.status}).`);
  }
}

export async function dispatchScanWorkflow(
  mode: "full_scan" | "test_whatsapp" | "import_text",
  extraInputs: { import_text?: string; source_filter?: string } = {}
): Promise<void> {
  const pat = getStoredPat();
  if (!pat) throw new Error("Conecte seu GitHub Token primeiro.");
  const res = await fetch(`${GH_API}/repos/${REPO_OWNER}/${REPO_NAME}/actions/workflows/scan.yml/dispatches`, {
    method: "POST",
    headers: { ...authHeaders(pat), "Content-Type": "application/json" },
    body: JSON.stringify({
      ref: BRANCH,
      inputs: {
        mode,
        import_text: extraInputs.import_text || "",
        source_filter: extraInputs.source_filter || "",
      },
    }),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Falha ao disparar workflow (HTTP ${res.status}): ${txt.slice(0, 180)}`);
  }
}

export async function listWorkflowRuns(): Promise<GhWorkflowRun[]> {
  const res = await fetch(
    `${GH_API}/repos/${REPO_OWNER}/${REPO_NAME}/actions/workflows/scan.yml/runs?per_page=10&t=${Date.now()}`,
    { headers: authHeaders() }
  );
  if (!res.ok) return [];
  const data = await res.json();
  return (data.workflow_runs || []) as GhWorkflowRun[];
}

export async function getRunJobs(runId: number): Promise<GhJob[]> {
  const res = await fetch(`${GH_API}/repos/${REPO_OWNER}/${REPO_NAME}/actions/runs/${runId}/jobs`, {
    headers: authHeaders(),
  });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.jobs || []) as GhJob[];
}

export function formatBRL(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  }).format(val);
}

export function formatDateTimeBR(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}
