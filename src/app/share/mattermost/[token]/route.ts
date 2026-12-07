import { NextRequest } from 'next/server';
import { clientIpFrom } from '@/lib/client-ip';
import { verifyMattermostPreviewToken } from '@/lib/mattermost-preview';
import { isMattermostBotUserAgent } from '@/lib/mattermost-preview-ua';
import {
  isBrowserNavigation,
  mattermostPreviewNotFound,
  mattermostPreviewRateLimit,
  mattermostPreviewResponse,
  mattermostThreadRedirect
} from '@/lib/mattermost-preview-response';

// GET /share/mattermost/<token>
//
// The signed link the app posts. A valid token + Mattermost's User-Agent + an address from
// MATTERMOST_PREVIEW_ALLOWED_IPS are required. A browser gets a 302 to the ordinary
// (login-protected) thread page; everything else gets 404. The card contains the subject,
// mailbox and sender only — never the body or attachments.
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ip = clientIpFrom(name => req.headers.get(name));
  const limited = mattermostPreviewRateLimit(ip);
  if (limited) return limited;

  const preview = verifyMattermostPreviewToken(token);
  if (!preview) return mattermostPreviewNotFound();

  if (!isMattermostBotUserAgent(req.headers.get('user-agent'))) {
    if (!isBrowserNavigation(req)) return mattermostPreviewNotFound();
    return mattermostThreadRedirect(preview.threadId);
  }

  return mattermostPreviewResponse(req, {
    threadId: preview.threadId,
    canonicalPath: `/threads/${encodeURIComponent(preview.threadId)}`
  });
}
