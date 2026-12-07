// The parts of the Mattermost link-preview gate that both the proxy and the preview route need.
// Kept free of Node-only imports so the proxy can use it too.

export const MATTERMOST_PREVIEW_PATH = '/share/mattermost/';

/**
 * Mattermost's own link-preview crawler says `Mattermost-Bot/1.1` (the version can change).
 * It is a server-to-server request, not a person's browser.
 */
export function isMattermostBotUserAgent(ua: string | null | undefined): boolean {
  return /^Mattermost-Bot\/\d+(?:\.\d+)*(?:\s|$)/i.test((ua ?? '').trim());
}

/** Only the dedicated preview routes may be read without a session. */
export function isMattermostPreviewPath(pathname: string): boolean {
  return pathname.startsWith(MATTERMOST_PREVIEW_PATH);
}

export const MATTERMOST_THREAD_PATH = /^\/threads\/([A-Za-z0-9_-]{1,64})\/?$/;

/** `/threads/<id>` (a normal thread URL someone pasted into Mattermost) → `<id>`, else null. */
export function mattermostThreadIdFromPath(pathname: string): string | null {
  return MATTERMOST_THREAD_PATH.exec(pathname)?.[1] ?? null;
}
