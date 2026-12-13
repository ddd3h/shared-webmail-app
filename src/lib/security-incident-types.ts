// The incident kinds and data categories shared by the report form, the API and the notification email.
// No server-only imports: the admin screen imports this module directly.

export const INCIDENT_TYPES = [
  'unauthorized_access',
  'personal_data_leak',
  'credential_leak',
  'malware',
  'service_compromise',
  'other',
] as const;

export type IncidentType = typeof INCIDENT_TYPES[number];

export const INCIDENT_TYPE_LABEL: Record<IncidentType, string> = {
  unauthorized_access: '不正アクセス（アカウント侵害の疑い）',
  personal_data_leak: '個人情報の漏洩・漏えいの疑い',
  credential_leak: '認証情報（パスワード・APIトークン・鍵）の漏洩',
  malware: 'マルウェア・ランサムウェア感染',
  service_compromise: 'サービス停止・改ざん',
  other: 'その他',
};

export const DATA_CATEGORIES = [
  'identity',
  'mail',
  'bank',
  'payroll',
  'credentials',
  'other',
] as const;

export type DataCategory = typeof DATA_CATEGORIES[number];

export const DATA_CATEGORY_LABEL: Record<DataCategory, string> = {
  identity: '氏名・連絡先',
  mail: 'メール本文・添付ファイル',
  bank: '銀行口座・振込情報',
  payroll: '給与・年末調整情報',
  credentials: 'パスワード・APIトークン・秘密鍵',
  other: 'その他',
};

export const isIncidentType = (v: unknown): v is IncidentType =>
  typeof v === 'string' && (INCIDENT_TYPES as readonly string[]).includes(v);
