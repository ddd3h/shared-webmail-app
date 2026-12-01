// The kinds of API token a person can issue on the profile screen. A token of one kind can only call /api/token/<kind>/...
// To add a kind: add it here, and add its routes under src/app/api/token/<kind>/.
export const API_TOKEN_KINDS = {
  expenses: { short: 'exp', label: '経費申請', description: '自分の経費の申請と、承認者としての承認・却下' },
} as const;

export type ApiTokenKind = keyof typeof API_TOKEN_KINDS;

export const isApiTokenKind = (k: string): k is ApiTokenKind => Object.prototype.hasOwnProperty.call(API_TOKEN_KINDS, k);

export const API_TOKEN_KIND_LIST = (Object.keys(API_TOKEN_KINDS) as ApiTokenKind[]).map(kind => ({ kind, ...API_TOKEN_KINDS[kind] }));
