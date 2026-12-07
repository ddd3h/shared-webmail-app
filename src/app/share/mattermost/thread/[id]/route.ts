import { NextRequest } from 'next/server';
import { clientIpFrom } from '@/lib/client-ip';
import { isMattermostBotUserAgent } from '@/lib/mattermost-preview-ua';
import {
  isBrowserNavigation,
  mattermostPreviewNotFound,
  mattermostPreviewRateLimit,
  mattermostPreviewResponse,
  mattermostThreadRedirect
} from '@/lib/mattermost-preview-response';

// GET /share/mattermost/thread/<id>
//
// The proxy rewrites a normal /threads/<id> request here when Mattermost's link-preview crawler asks for it.
// That is what lets a URL copied from the browser and pasted into Mattermost unfurl. It still requires
// Mattermost's User-Agent and an address in MATTERMOST_PREVIEW_ALLOWED_IPS; a browser is sent to the
// ordinary thread page, and anything else gets 404. The card never contains the mail body or attachments.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return mattermostPreviewNotFound();

  const ip = clientIpFrom(name => req.headers.get(name));
  const limited = mattermostPreviewRateLimit(ip);
  if (limited) return limited;

  if (!isMattermostBotUserAgent(req.headers.get('user-agent'))) {
    if (!isBrowserNavigation(req)) return mattermostPreviewNotFound();
    return mattermostThreadRedirect(id);
  }

  return mattermostPreviewResponse(req, {
    threadId: id,
    canonicalPath: `/threads/${encodeURIComponent(id)}`
  });
}
