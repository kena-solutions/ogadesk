# Google OAuth verification: Google Calendar for OgaDesk

Copy-paste material for the Google Cloud Console "OAuth consent screen / Verification Center" submission. Audience: Google's trust & safety reviewer.

## App
- **App name:** OgaDesk
- **Homepage:** https://ogadesk.com
- **Privacy policy:** https://ogadesk.com/privacy (section 3a covers Google user data and carries the Limited Use statement)
- **Terms of service:** https://ogadesk.com/terms
- **Authorized domain:** ogadesk.com (verify it in Google Search Console first)
- **Authorized redirect URI:** https://ogadesk.com/api/integrations/google/callback
- **User type:** External. **Support/developer email:** the support address shown on the privacy page.

## Scopes to declare for Calendar
| Scope | Tier | What we use it for |
| --- | --- | --- |
| `openid`, `email` (`userinfo.email`) | Non-sensitive | Show which Google account a business connected. |
| `https://www.googleapis.com/auth/calendar.events` | Sensitive | Create the appointment a business (or its assistant) books on a calendar it chose, optionally with a Google Meet link, and read the invitee's response so the business sees accepted / declined / moved. |
| `https://www.googleapis.com/auth/calendar.calendarlist.readonly` | Non-sensitive | List the business's calendars so it can choose which ones to use. |
| `https://www.googleapis.com/auth/calendar.calendars` | Sensitive | Create, rename and delete the business's own calendars from the integration page. |
| `https://www.googleapis.com/auth/calendar.freebusy` | Sensitive | Read only free/busy blocks to offer open times and avoid double-booking, without reading event details. |

Google Contacts sync connects separately and needs `https://www.googleapis.com/auth/contacts`. Do **not** add Sheets, Drive or the broad `calendar` scope: they are not used, and Drive is a restricted scope that triggers a paid security assessment.

### Justification text (paste per scope)
**calendar:** "OgaDesk is a customer-conversation CRM. A business connects its own Google Calendar so that it, or its OgaDesk assistant, can book an appointment with a customer from the chat. We create the event (with an optional Google Meet link) and invite the customer by email, then read the event to learn whether the customer accepted, declined or moved it, and show that in the business's inbox. We only touch events our app created. The business can also list, create, rename and delete its own calendars from the integration page, which uses the calendar list and calendar management scopes; we only do so when a person clicks the matching button. We request these scopes instead of full calendar access."

**calendar.freebusy:** "Before offering times to a customer we ask Google for the business's busy periods only, so we never propose a time that clashes. We do not read other events' titles or details."

## Demo video (unlisted YouTube, English, about 3 minutes)
1. Show https://ogadesk.com and sign in; open Integrations → Google Calendar → Connect with Google.
2. On Google's consent screen, show the app name, the requested permissions and the browser address bar with the client ID, then allow.
3. Back in OgaDesk, show the connected calendar; in the Inbox open a contact → Book now: pick a time with Free times, keep the Meet link checked, Book now.
4. Open Google Calendar and show the new event with the Meet link and the invited guest.
5. Accept the invitation as the guest; show OgaDesk updating (Appointments table status and the line in the conversation).
6. On the Google Calendar integration page, create, rename and delete a calendar, showing each change in Google Calendar.
7. Disconnect Google Calendar in OgaDesk and show it removed; show https://myaccount.google.com/permissions.

## Checklist (account owner)
- [ ] ogadesk.com verified in Search Console and listed as an authorized domain
- [ ] App name, logo (120x120), support email, homepage, privacy and terms links set on the consent screen
- [ ] The scopes above (and Contacts) added under Data Access, no others
- [ ] Redirect URI above added to the OAuth client; Google Calendar API enabled
- [ ] Demo video link and justification text submitted in the Verification Center
- [ ] After approval, switch Publishing status from Testing to **In production** (in Testing, refresh tokens expire after 7 days and only 100 test users can connect)
