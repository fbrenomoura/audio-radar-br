export interface SubNiche {
  slug: string;
  name: string;
  description: string;
  category_group: string;
  enabled: boolean;
  keywords: string[];
  brands: string[];
  negative_keywords: string[];
  min_price_brl: number;
  max_price_brl: number | null;
  is_custom?: boolean;
}

export interface WatchlistItem {
  id: string;
  query: string;
  target_price_brl: number | null;
  enabled: boolean;
}

export interface SourceConfig {
  slug: string;
  name: string;
  category: string;
  collector_type: string;
  base_url: string;
  login_url: string;
  cookie_domain: string;
  requires_auth: boolean;
  enabled: boolean;
  auth_status: string;
  custom_targets: string[];
  last_scanned_at?: string | null;
  last_items_found?: number;
  last_error?: string | null;
  is_custom?: boolean;
}

export interface AppConfig {
  gemini_fast_model: string;
  gemini_curator_model: string;
  min_discount_pct: number;
  min_rarity_score: number;
  schedule_enabled: boolean;
  schedule_time_brt: string;
  max_items_per_source: number;
  whatsapp_enabled: boolean;
  whatsapp_min_score: number;
  cookie_domains_configured: string[];
  global_blocked_terms: string[];
  watchlist: WatchlistItem[];
  sub_niches: SubNiche[];
  sources: SourceConfig[];
}

export interface Deal {
  id: string;
  source_slug: string;
  source_name: string;
  sub_niche_slug: string;
  title: string;
  external_url: string;
  image_url: string | null;
  location: string | null;
  canonical_brand: string;
  canonical_model: string;
  condition_grade: string;
  asking_price_brl: number;
  estimated_market_brl: number | null;
  discount_pct: number | null;
  classification: "BARGAIN" | "RARE" | "BOTH";
  deal_score: number;
  rarity_score: number;
  ai_reasoning: string;
  price_confidence: string;
  evaluated_by: string;
  price_dropped: boolean;
  created_at: string;
}

export interface ScanRun {
  id: string;
  trigger: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  total_collected: number;
  total_unique_new: number;
  total_evaluated: number;
  total_approved: number;
  bargains_count: number;
  rare_count: number;
  whatsapp_sent?: boolean;
  whatsapp_error?: string | null;
  sources_summary?: Record<string, any>;
}

export interface UserActions {
  favorites: string[];
  dismissed: string[];
}

export interface GhWorkflowRun {
  id: number;
  status: string;
  conclusion: string | null;
  event: string;
  html_url: string;
  created_at: string;
  updated_at: string;
  display_title?: string;
}

export interface GhJobStep {
  name: string;
  status: string;
  conclusion: string | null;
  number: number;
}

export interface GhJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  steps?: GhJobStep[];
}
