import { authorizationServerMetadata, DISCOVERY_HEADERS } from '@/lib/oauth/metadata'
import { publicOrigin } from '@/lib/seo'

export const dynamic = 'force-static'

export function GET(request: Request) {
  return new Response(JSON.stringify(authorizationServerMetadata(publicOrigin(request))), { headers: DISCOVERY_HEADERS })
}
