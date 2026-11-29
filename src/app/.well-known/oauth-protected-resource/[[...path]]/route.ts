import { DISCOVERY_HEADERS, protectedResourceMetadata } from '@/lib/oauth/metadata'
import { publicOrigin } from '@/lib/seo'

// Also answers /.well-known/oauth-protected-resource/api/mcp (the path-suffixed form some clients ask for).
export const dynamic = 'force-static'
export function generateStaticParams() { return [{ path: [] }, { path: ['api', 'mcp'] }] }

export function GET(request: Request) {
  return new Response(JSON.stringify(protectedResourceMetadata(publicOrigin(request))), { headers: DISCOVERY_HEADERS })
}
