---
name: use-case-gating
description: Use before planning or implementing ANY customer-visible feature (nav item, dashboard widget or KPI, inbox/contact/bulk button, settings card). Decide which workspace use cases (developer, support, sales, marketing) the feature serves and register it so it appears automatically only for those workspaces.
---

# Use-case-driven UI

Workspaces pick use cases at onboarding (`accounts.use_cases`, editable in Settings > Profile). What the platform shows is driven by them. The source of truth is `src/lib/features/use-cases.ts`.

## Rule

**Before implementing a feature, decide which use cases it serves, add an id to `featureUseCases`, and gate the UI with `isFeatureEnabled(id, useCases)`.** Name the tag in the plan and the PR description. A feature that is not tagged is shown to everyone, so don't leave customer-visible features untagged by accident.

## How it works

- `useAuth().useCases` holds the picked use cases. It refreshes after onboarding and after the Settings card saves.
- `isFeatureEnabled(feature, useCases)` is true when: no feature id is given, no use case is picked (or still loading), the id is not listed, or at least one listed use case is picked.
- Hiding is cosmetic: nav rows, command-palette entries, dashboard widgets/KPI tiles and buttons. Pages stay reachable by URL, and existing data (tickets, deals) stays visible.

## Where to apply a tag

| Surface | How |
|---|---|
| Sidebar + command palette | `feature: 'nav.x'` on the item in `src/lib/nav.ts` (filtered in `sidebar.tsx` and `command-palette.tsx`) |
| Dashboard card | `WIDGET_FEATURE` in `src/lib/dashboard/layout.ts` (the page and the layout menu filter by it) |
| Dashboard KPI tile | `isFeatureEnabled('kpi.x', useCases)` in `components/dashboard/kpi-row.tsx` |
| Inbox / contact panel / bulk-action buttons | `isFeatureEnabled('action.x', useCases)` where the button renders |
| Settings / dashboard cards | `card.x` ids |

## Current mapping

| Id | Use cases |
|---|---|
| nav.pipelines | sales, support |
| nav.forms (incl. embeddable forms) | developer, support, sales, marketing |
| nav.broadcasts | marketing, sales |
| nav.automations | support, sales, marketing |
| nav.aiAgents | support, sales, marketing (developers don't need it) |
| nav.integrations | all four (channels, payments, calendar and API tools matter to every use case) |
| action.faqImport | support, sales, marketing (Import from file / web page / website in the Q&A library source) |
| action.knowledgeDedupe | support, sales, marketing (Find duplicates in the knowledge library, and the check before adding Q&A) |
| action.aiAssistant | all four (floating assistant button, Ctrl/Cmd+J) |
| nav.inbox, nav.flows | support, sales, marketing |
| widget.replyQueue | support, sales |
| widget.pipeline | sales, support |
| widget.campaigns | marketing, sales |
| widget.kpis, widget.team, widget.activity, widget.aiResults | support, sales, marketing |
| tile.inbox (waiting, unassigned, reply windows closing) | support, sales, marketing |
| setup.generic (contacts, template and teammate steps; the checklist replaces the dashboard until the first chat) | support, sales, marketing |
| kpi.dealsWon | sales |
| kpi.broadcasts | marketing |
| action.createDeal | sales |
| action.integrationActions | support, sales (Book now / Send payment link in the contact panel) |
| action.contactSummary | support, sales, marketing (AI summary on the contact panel / tab) |
| action.customerPromises | support, sales (dated customer promises and their reminders) |
| card.notificationPrefs | support, sales, marketing (Your profile → Notifications: AI handoff and promise alerts) |
| card.conversions | marketing, sales (Meta / TikTok conversion feeds) |
| nav.ads | marketing, sales (Ads tab; also needs a connected Meta or TikTok ad account) |
| action.adsPause | marketing, sales (pause / turn on campaigns and ads from the Ads tab) |
| action.adsAi | marketing, sales ("Ask AI" about campaigns on the Ads tab) |
| action.createTicket | support |
| action.sendTemplate | marketing, sales |
| action.createFlow | support, sales, marketing |
| action.createBroadcast | marketing, sales |
| setup.developer (API key and API docs steps in the setup checklist; needs an explicit pick) | developer |

Always-on (untagged): Dashboard, Contacts, Partner program, Settings, Message volume and Failed messages on the dashboard.

A developer-only workspace therefore gets no Inbox or Flows, no unread count in the tab title, and a dashboard with Failed messages, Message volume and, until it is finished, the setup checklist (WhatsApp, API key, API docs). Palette quick actions (`QuickAction.feature` in `src/lib/command-registry.ts`) are gated the same way.

## Channels

Workspaces also opt into channels (`accounts.channels`: whatsapp, web_chat, email). A feature that only makes sense on some channels gets an entry in `featureChannels` in `src/lib/features/use-cases.ts`, on top of its use cases. In components use `useFeatureGate()` (`src/hooks/use-feature-gate.ts`), which checks both; `isFeatureEnabled` takes the channels as a third argument. The rules for what a workspace can pick and sees are in `src/lib/channels/registry.ts` and `access.ts`; new connections are checked with `assertCanConnectChannel`.

## Checklist when adding a feature

1. Which of developer / support / sales / marketing needs it? Pick the narrowest honest set.
2. Add the id to `featureUseCases` (and update the table above).
3. Gate every entry point (nav, palette, widget, button), not just one.
4. Does it need a channel? Add it to `featureChannels` and check a workspace without that channel.
4. Test with each use case alone and with none picked (everything should show).
5. Pipelines: every workspace gets both a Sales and a Support pipeline regardless of use cases (migrations 114 and 142). Don't depend on the use case to create data.
