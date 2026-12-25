// What an API token may do. A person picks one or more scopes when issuing a token, and the token can
// call only the /api/token/<scope>/... routes of the scopes it has. To add a scope: add it here and add
// its routes under src/app/api/token/<scope>/ (and its entries in src/lib/api-docs.ts).
export const API_TOKEN_SCOPES = {
  expenses: {
    label: '経費申請',
    description: '自分の経費の申請・修正・取り下げと、承認者としての承認・却下',
  },
  trips: {
    label: '出張申請',
    description: '自分の出張の申請・修正・取り下げ・取り消しと、承認者としての承認・却下',
  },
  mail: {
    label: 'メールの閲覧と下書き',
    description: '自分が見られるメールの一覧（未読だけも可）・検索・本文の表示、既読にする、返信や新規メールの下書き作成。送信はできない',
  },
  mail_send: {
    label: 'メールの送信',
    description: '自分が返信できるメールボックスから、返信と新規メールをその場で送信する。送ったメールは取り消せない',
  },
} as const;

export type ApiTokenScope = keyof typeof API_TOKEN_SCOPES;

export const isApiTokenScope = (k: string): k is ApiTokenScope => Object.prototype.hasOwnProperty.call(API_TOKEN_SCOPES, k);

export const API_TOKEN_SCOPE_LIST = (Object.keys(API_TOKEN_SCOPES) as ApiTokenScope[]).map(scope => ({
  scope,
  ...API_TOKEN_SCOPES[scope],
}));
