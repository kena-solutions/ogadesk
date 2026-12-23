// Starting points offered in the email template gallery. Each one exists as html (opens in the Simple editor)
// and as blocks (opens in the drag and drop editor), with the same words. Brand-neutral, with variables the
// customer can keep or remove. English for now.

import { DEFAULT_STYLE, newBlock, type Block, type BlocksDoc } from './blocks'

export interface GalleryTemplate {
  id: string
  group: 'basic' | 'ready'
  name: string
  subject: string
  previewText: string
  html: string
  blocks: BlocksDoc
}

const HTML_GALLERY: Omit<GalleryTemplate, 'blocks'>[] = [
  { id: 'blank', group: 'basic', name: 'Blank', subject: '', previewText: '', html: '<p></p>' },
  {
    id: 'plain-letter',
    group: 'basic',
    name: 'Plain letter',
    subject: 'A quick note',
    previewText: '',
    html: '<p>Hi {{first_name | default: "there"}},</p><p>I wanted to share a quick update with you.</p><p>Write your message here. Keep it short and say clearly what you would like the reader to do next.</p><p>Thank you,<br>Your name</p>',
  },
  {
    id: 'announcement',
    group: 'basic',
    name: 'Announcement',
    subject: 'Something new is here',
    previewText: 'Have a look at what is new.',
    html: '<h1>Something new is here</h1><p>Hi {{first_name | default: "there"}},</p><p>Tell your customers what you are announcing and why it matters to them, in two or three sentences.</p><p><a href="https://example.com"><strong>See what is new</strong></a></p>',
  },
  {
    id: 'sell-product',
    group: 'basic',
    name: 'Sell a product',
    subject: 'Meet our latest product',
    previewText: 'Made for you.',
    html: '<h1>Meet our latest product</h1><p>Hi {{first_name | default: "there"}},</p><p>Describe the product in a sentence, then list what makes it worth buying:</p><ul><li>The first benefit</li><li>The second benefit</li><li>The third benefit</li></ul><p><a href="https://example.com"><strong>Order now</strong></a></p>',
  },
  {
    id: 'tell-story',
    group: 'basic',
    name: 'Tell a story',
    subject: 'The story behind what we do',
    previewText: 'Why we started.',
    html: '<h2>The story behind what we do</h2><p>Hi {{first_name | default: "there"}},</p><p>Start with the moment that made you begin. Keep it personal and honest.</p><p>Then say what changed because of it, and what it means for the people you serve today.</p><hr><p>Until next time,<br>Your name</p>',
  },
  {
    id: 'welcome',
    group: 'ready',
    name: 'Welcome',
    subject: 'Welcome, {{first_name | default: "friend"}}',
    previewText: 'Here is how to get started.',
    html: '<h1>Welcome, {{first_name | default: "friend"}}</h1><p>We are glad to have you. Here is how to get started:</p><ol><li>Set up your account</li><li>Tell us what you need</li><li>Reply to this email if you get stuck</li></ol><p><a href="https://example.com"><strong>Get started</strong></a></p>',
  },
  {
    id: 'promotion',
    group: 'ready',
    name: 'Sale or promotion',
    subject: 'A special offer for you',
    previewText: 'For a short time only.',
    html: '<h1>A special offer for you</h1><p>Hi {{first_name | default: "there"}},</p><p><strong>Save on your next order.</strong> Say what the offer is, who it is for and when it ends.</p><p><a href="https://example.com"><strong>Claim the offer</strong></a></p><p>The offer ends soon, so do not wait.</p>',
  },
  {
    id: 'newsletter',
    group: 'ready',
    name: 'Newsletter',
    subject: 'This month at our company',
    previewText: 'News, tips and a favourite.',
    html: '<h1>This month at our company</h1><p>Hi {{first_name | default: "there"}}, here is what happened this month.</p><h2>The big news</h2><p>One short paragraph about the most important thing.</p><h2>A tip</h2><p>One idea your readers can use today.</p><h2>Coming up</h2><ul><li>What is next</li><li>What to look forward to</li></ul>',
  },
  {
    id: 'reengage',
    group: 'ready',
    name: 'We miss you',
    subject: 'We miss you, {{first_name | default: "friend"}}',
    previewText: 'It has been a while.',
    html: '<h1>We miss you</h1><p>Hi {{first_name | default: "there"}},</p><p>It has been a while since we heard from you. A lot has changed, and we would love to show you.</p><p><a href="https://example.com"><strong>Come back and see</strong></a></p>',
  },
  {
    id: 'thank-you',
    group: 'ready',
    name: 'Thank you',
    subject: 'Thank you',
    previewText: 'We appreciate you.',
    html: '<h1>Thank you</h1><p>Hi {{first_name | default: "there"}},</p><p>Thank you for choosing us. It means a lot, and we are here if you need anything.</p><p>With thanks,<br>Your name</p>',
  },
]

// ---- the same templates as blocks ----------------------------------------------------------------------

const title = (text: string, level: 1 | 2 | 3 = 1): Block => ({ ...(newBlock('title') as Extract<Block, { type: 'title' }>), text, level })
const para = (text: string): Block => ({ ...(newBlock('text') as Extract<Block, { type: 'text' }>), text })
const button = (label: string): Block => ({ ...(newBlock('button') as Extract<Block, { type: 'button' }>), label, href: 'https://example.com' })
const line = (): Block => newBlock('divider')
const space = (): Block => newBlock('spacer')
const logo = (): Block => newBlock('logo')
const doc = (...blocks: Block[]): BlocksDoc => ({ style: DEFAULT_STYLE, blocks })
const hi = 'Hi {{first_name | default: "there"}},'

const BLOCKS: Record<string, BlocksDoc> = {
  blank: doc(),
  'plain-letter': doc(para(hi), para('I wanted to share a quick update with you.'), para('Write your message here. Keep it short and say clearly what you would like the reader to do next.'), para('Thank you,\nYour name')),
  announcement: doc(logo(), title('Something new is here'), para(hi), para('Tell your customers what you are announcing and why it matters to them, in two or three sentences.'), button('See what is new')),
  'sell-product': doc(logo(), title('Meet our latest product'), para(hi), para('Describe the product in a sentence, then list what makes it worth buying:\n- The first benefit\n- The second benefit\n- The third benefit'), button('Order now')),
  'tell-story': doc(title('The story behind what we do', 2), para(hi), para('Start with the moment that made you begin. Keep it personal and honest.'), para('Then say what changed because of it, and what it means for the people you serve today.'), line(), para('Until next time,\nYour name')),
  welcome: doc(logo(), title('Welcome, {{first_name | default: "friend"}}'), para('We are glad to have you. Here is how to get started:\n1. Set up your account\n2. Tell us what you need\n3. Reply to this email if you get stuck'), button('Get started')),
  promotion: doc(logo(), title('A special offer for you'), para(hi), para('Save on your next order. Say what the offer is, who it is for and when it ends.'), button('Claim the offer'), space(), para('The offer ends soon, so do not wait.')),
  newsletter: doc(logo(), title('This month at our company'), para('Hi {{first_name | default: "there"}}, here is what happened this month.'), line(), title('The big news', 2), para('One short paragraph about the most important thing.'), title('A tip', 2), para('One idea your readers can use today.'), title('Coming up', 2), para('- What is next\n- What to look forward to')),
  reengage: doc(logo(), title('We miss you'), para(hi), para('It has been a while since we heard from you. A lot has changed, and we would love to show you.'), button('Come back and see')),
  'thank-you': doc(logo(), title('Thank you'), para(hi), para('Thank you for choosing us. It means a lot, and we are here if you need anything.'), para('With thanks,\nYour name')),
}
export const EMAIL_GALLERY: GalleryTemplate[] = HTML_GALLERY.map((g) => ({ ...g, blocks: BLOCKS[g.id] ?? BLOCKS.blank! }))
