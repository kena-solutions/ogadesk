/** Set by the middleware on the public form and chat pages (/f, /embed), which are often inside someone's website. */
export const PUBLIC_PAGE_HEADER = 'x-og-public-page'

export const isPublicFormPage = (pathname: string): boolean => /^\/(f|embed)\//.test(pathname)

/**
 * The translations those pages send to the browser. The form and chat carry their own wording; only the
 * language switcher on the "page not found" screen needs the app's catalog, so the rest stays on the server.
 */
export function publicPageMessages<T extends Record<string, unknown>>(messages: T): Partial<T> {
  return { Language: messages.Language } as unknown as Partial<T>
}
