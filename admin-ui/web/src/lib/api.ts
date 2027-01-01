export type Attachment = { filename?: string; content_type?: string; sha256?: string };

export type QuarantineRow = {
  id: string;
  received_at: string;
  sender: string | null;
  sender_domain: string | null;
  subject: string | null;
  score: string | number | null;
  verdict: string;
  matched_rules: string[] | null;
  urls: string[] | null;
  attachments: Attachment[] | null;
  detonator_calls: unknown[] | null;
  raw_headers: string | null;
};

export type QuarantineResponse = {
  rows: QuarantineRow[];
  total: number;
  page: number;
  pageSize: number;
};

export type SimCampaign = {
  id: string;
  name: string;
  audience: string | null;
  sent_at: string | null;
  sent: number;
  opened: number;
  clicked: number;
  submitted: number;
  reported: number;
  click_rate: number;
};

export type SimResponse = { campaigns: SimCampaign[] };

const TOKEN_STORAGE_KEY = "esg_admin_token";

export function getAdminToken(): string {
  if (typeof window !== "undefined") {
    const stored = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (stored) return stored;
  }
  const envToken = (import.meta as { env?: Record<string, string | undefined> }).env
    ?.VITE_ADMIN_API_TOKEN;
  return envToken ?? "";
}

export function setAdminToken(token: string): void {
  if (typeof window === "undefined") return;
  const trimmed = token.trim();
  if (trimmed) {
    window.sessionStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
  } else {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

function authHeaders(): HeadersInit {
  const token = getAdminToken().trim();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function fetchQuarantine(page: number, pageSize = 50): Promise<QuarantineResponse> {
  const r = await fetch(`/api/quarantine?page=${page}&pageSize=${pageSize}`, {
    headers: authHeaders(),
  });
  if (!r.ok) throw new Error(`quarantine: HTTP ${r.status}`);
  return r.json();
}

export async function fetchSim(): Promise<SimResponse> {
  const r = await fetch("/api/sim", {
    headers: authHeaders(),
  });
  if (!r.ok) throw new Error(`sim: HTTP ${r.status}`);
  return r.json();
}
