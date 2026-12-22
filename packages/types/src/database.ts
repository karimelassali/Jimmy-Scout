export type SwissLanguage = 'de' | 'fr' | 'it';

export type LeadIntent =
  | 'HOT_LEAD'
  | 'NOT_INTERESTED'
  | 'UNSUBSCRIBE'
  | 'OUT_OF_OFFICE'
  | 'NEEDS_REVIEW'
  | 'IRRELEVANT';

export type DealStatus =
  | 'new'
  | 'contacted'
  | 'inspecting'
  | 'inspection_scheduled'
  | 'inspected'
  | 'negotiating'
  | 'purchased'
  | 'closed'
  | 'passed'
  | 'archived'
  | 'deleted';

export type ToneType = 'swiss_formal' | 'approachable_trade' | 'fast_cash';

export type OutboundDeliveryStatus =
  | 'queued'
  | 'sending'
  | 'accepted'
  | 'delivered'
  | 'bounced'
  | 'deferred'
  | 'failed'
  | 'simulated';

export type CompanyStockStatus =
  | 'unknown'
  | 'has_stock'
  | 'no_stock_temporarily'
  | 'declined'
  | 'active_seller'
  | 'opted_out';

export type CallOutcome = 'interested'|'callback'|'not_interested'|'no_answer'|'machine_available';
export interface CompanyCallLog { id:string; outcome:CallOutcome; note?:string|null; callback_at?:string|null; called_at:string; actor?:string|null; }
export interface OpeningHours { weekly: Record<string, Array<{open:string;close:string}>>; source_url?:string|null; raw?:string|null; checked_at?:string|null; }
export interface FleetItem { brand:string; model?:string|null; category?:string|null; source_url?:string|null; evidence?:string|null; detected_at?:string|null; confidence?:number|null; status:'shown_on_website'|'confirmed_owned'|'for_sale'|'unknown'; }
export interface GalleryImage { url:string; source_url?:string|null; alt?:string|null; }
export interface ContactPerson { name:string; role?:string|null; email?:string|null; phone?:string|null; evidence_url?:string|null; }
export type OpportunitySignal='for_sale'|'liquidation'|'auction'|'fleet_renewal'|'new_delivery';
export interface Opportunity { id:string; company_id?:string|null; company_name:string; canton?:string|null; machine:string; signal:OpportunitySignal; source_url:string; published_at?:string|null; detected_at:string; price_chf?:number|null; price_raw?:string|null; status:'new'|'seen'|'contacted'|'dismissed'|'closed'; evidence?:string|null; image_url?:string|null; image_urls?:string[]; }
export interface MarketListing { id:string; brand:string; model:string; year?:number|null; hours?:number|null; asking_price_chf:number; location?:string|null; canton?:string|null; listed_at?:string|null; condition?:string|null; source_url?:string|null; created_at:string; }
export interface ProfitCalculation { purchase_chf:number; transport_chf:number; repairs_chf:number; export_chf:number; resale_chf:number; net_profit_chf:number; margin_percent:number|null; updated_at:string; }

export interface Company {
  id: string;
  name: string;
  domain?: string | null;
  canton: string;
  language: SwissLanguage;
  language_override?: boolean;
  email: string;
  verified_email?: boolean;
  phone?: string | null;
  contact_person?: string | null;
  address?: string | null;
  postal_code?: string | null;
  city?: string | null;
  industry?: string;
  notes?: string | null;
  source?: string | null;
  source_id?: string | null;
  website?: string | null;
  /** Real logo scraped from the company's own website (see company-logo.ts). */
  logo_url?: string | null;
  phone_source_url?: string | null;
  opening_hours?: OpeningHours | null;
  call_logs?: CompanyCallLog[];
  fleet?: FleetItem[];
  gallery?: GalleryImage[];
  contacts?: ContactPerson[];
  latitude?: number | null;
  longitude?: number | null;
  enrichment_checked_at?: string | null;
  email_source_url?: string | null;
  discovered_at?: string | null;
  confidence?: number | null;
  stock_status?: CompanyStockStatus;
  unsubscribed: boolean;
  last_contacted_at?: string | null;
  claimed_at?: string | null;
  claim_token?: string | null;
  created_at: string;
}

export interface SuppressionEntry {
  id: string;
  email?: string | null;
  domain?: string | null;
  companyName?: string | null;
  reason:
    | 'unsubscribe_reply'
    | 'manual_suppression'
    | 'manual_opt_out'
    | 'hard_bounce'
    | 'complaint'
    | string;
  source: string;
  notes?: string | null;
  unsubscribed?: boolean;
  created_at: string;
}

export interface PersonaHooks {
  cash_settlement: boolean;
  transport_covered: boolean;
  as_is: boolean;
}

export type AutomationMode = 'off' | 'approval' | 'auto';

export interface AgentFeatureControls {
  deal_scoring: AutomationMode;
  follow_ups: AutomationMode;
  qualification: AutomationMode;
  price_comparison: AutomationMode;
  watchlists: AutomationMode;
  daily_briefing: AutomationMode;
  negotiation: AutomationMode;
  seller_intelligence: AutomationMode;
}

export interface AgentSettings {
  id: string;
  is_active: boolean;
  discovery_active: boolean;
  /** Monty agent hunt flag (independent since Dec 2026); falls back to discovery_active. */
  agent_discovery_active?: boolean;
  /** Internal Foursquare/OSM/Places loop flag; falls back to discovery_active. */
  internal_discovery_active?: boolean;
  outreach_active: boolean;
  discovery_daily_limit: number;
  discovery_interval_minutes: number;
  discovery_keywords: string[];
  daily_limit: number;
  selected_cantons: string[];
  sender_name: string;
  sender_email: string;
  sender_phone: string;
  tone: ToneType;
  hooks: PersonaHooks;
  equipment_focus: string;
  feature_controls: AgentFeatureControls;
  follow_up_first_business_days: number;
  follow_up_final_business_days: number;
  daily_briefing_hour: number;
  updated_at: string;
}

export type AgentActionType =
  | 'follow_up_1'
  | 'follow_up_final'
  | 'qualification_reply'
  | 'daily_briefing'
  | 'watchlist_match';

export type AgentActionStatus =
  | 'pending_approval'
  | 'scheduled'
  | 'completed'
  | 'cancelled'
  | 'failed';

export interface AgentAction {
  id: string;
  type: AgentActionType;
  status: AgentActionStatus;
  company_id?: string | null;
  lead_id?: string | null;
  recipient_email?: string | null;
  title: string;
  reason: string;
  rule: string;
  payload: Record<string, unknown>;
  scheduled_for: string;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
  error?: string | null;
}

export interface WatchlistRule {
  id: string;
  name: string;
  enabled: boolean;
  keywords: string[];
  min_year?: number | null;
  max_hours?: number | null;
  max_price_chf?: number | null;
  cantons: string[];
  created_at: string;
  updated_at: string;
}

export type DiscoveryRecordStatus =
  | 'ready'
  | 'missing_email'
  | 'duplicate'
  | 'rejected'
  | 'error';

export interface DiscoveryRecord {
  id: string;
  source: 'google_places' | 'foursquare' | 'openstreetmap' | 'zefix' | 'stub' | 'monty_agent';
  source_id: string;
  company_id?: string | null;
  company_name: string;
  canton: string;
  website?: string | null;
  logo_url?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  status: DiscoveryRecordStatus;
  confidence: number;
  reason: string;
  evidence_url?: string | null;
  query: string;
  discovered_at: string;
}

export interface DiscoveryStats {
  found_today: number;
  ready_today: number;
  missing_email_today: number;
  duplicates_today: number;
  rejected_today: number;
  // Every record examined today, duplicates included: scanned = found + duplicates.
  scanned_today?: number;
  // Records that errored during today's discovery (part of found_today).
  error_today?: number;
  total_discovered: number;
}

export type DiscoveryStateType =
  | 'paused'
  | 'enabled'
  | 'running'
  | 'waiting'
  | 'quota_reached'
  | 'blocked'
  | 'failed';

export interface DiscoverySchedulerStatus extends DiscoveryStats {
  state: DiscoveryStateType;
  provider_configured: boolean;
  last_run_at?: string | null;
  next_run_at?: string | null;
  last_error?: string | null;
  last_canton?: string | null;
}

export interface OutboundLog {
  id: string;
  company_id: string;
  sent_at: string;
  language: SwissLanguage;
  subject: string;
  body_snippet: string;
  delivery_status: OutboundDeliveryStatus;
  sender_email?: string;
  recipient_email?: string;
  company_name?: string;
  canton?: string;
  full_body?: string;
  html_body?: string;
  smtp_message_id?: string | null;
  error_message?: string | null;
  is_test?: boolean;
}

export type SchedulerStateType =
  | 'paused'
  | 'enabled'
  | 'running'
  | 'waiting_for_hours'
  | 'quota_reached'
  | 'blocked'
  | 'failed';

export interface SchedulerStatus {
  state: SchedulerStateType;
  is_active: boolean;
  is_swiss_business_hours: boolean;
  swiss_time: string;
  today_sent: number;
  daily_limit: number;
  eligible_count: number;
  queue_depth: number;
  last_heartbeat_at?: string | null;
  last_run_at?: string | null;
  next_send_at?: string | null;
  last_error?: string | null;
}

export interface AuditLogEntry {
  id: string;
  action: string;
  entity_type: 'settings' | 'company' | 'suppression' | 'lead' | 'outbound' | 'equipment' | 'import' | 'agent_action' | 'watchlist' | 'opportunity' | 'market_listing' | 'seller_portal';
  entity_id?: string | null;
  details: string;
  actor?: string | null;
  created_at: string;
}
