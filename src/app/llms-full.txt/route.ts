import { llmsFull } from '@/lib/llms'
import { SITE_URL } from '@/lib/seo'

export async function GET() {
  return new Response(llmsFull(SITE_URL), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*' },
  })
}
