// The emails Supabase sends (sign-up, password reset, email change...), in the same design as ours.
// The {{ .X }} parts are filled in by Supabase. See docs/auth-emails.md for how to apply them.
import { layout } from './layout'

const FOOTER = 'If you did not ask for this, you can ignore this email.'
const URL_VAR = '{{ .ConfirmationURL }}'

export function authTemplates(): Record<string, { subject: string; html: string }> {
  const make = (subject: string, paragraphs: string[], cta?: string, code?: string) => ({
    subject,
    html: layout({ heading: subject, paragraphs, footer: FOOTER, code, cta: cta ? { label: cta, url: URL_VAR } : undefined }),
  })
  return {
    'confirmation.html': make('Confirm your email', ['Welcome to OgaDesk. Confirm your email address to finish setting up your account.'], 'Confirm email'),
    'recovery.html': make('Reset your password', ['We got a request to reset the password for your OgaDesk account.'], 'Reset password'),
    'email_change.html': make('Confirm your new email', ['Confirm that you want to change the email on your OgaDesk account to {{ .NewEmail }}.'], 'Confirm new email'),
    'magic_link.html': make('Your sign-in link', ['Use this link to sign in to OgaDesk. It works once.'], 'Sign in'),
    'invite.html': make('You have been invited to OgaDesk', ['Accept the invitation to create your account.'], 'Accept invitation'),
    'reauthentication.html': make('Confirm it is you', ['Enter this code to continue.'], undefined, '{{ .Token }}'),
  }
}
