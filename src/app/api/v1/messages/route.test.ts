import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  afterCallbacks: [] as Array<() => unknown>,
  resolveConversationByPhone: vi.fn(),
  sendMessageToConversation: vi.fn(),
  dispatchWebhookEvent: vi.fn(),
  resolveConnectionRef: vi.fn(),
  supabase: { __client: true },
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (callback: () => unknown) => {
    mocks.afterCallbacks.push(callback);
  },
}));

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: vi.fn(async () => ({
    supabase: mocks.supabase,
    accountId: 'account-1',
  })),
}));

vi.mock('@/lib/whatsapp/resolve-conversation', () => ({
  resolveConversationByPhone: mocks.resolveConversationByPhone,
}));

vi.mock('@/lib/whatsapp/send-message', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/whatsapp/send-message')>()),
  sendMessageToConversation: mocks.sendMessageToConversation,
}));

vi.mock('@/lib/whatsapp/connection-ref', () => ({
  resolveConnectionRef: mocks.resolveConnectionRef,
}));

vi.mock('@/lib/webhooks/deliver', () => ({
  dispatchWebhookEvent: mocks.dispatchWebhookEvent,
}));

import { POST } from './route';

function sendRequest() {
  return new Request('https://x.test/api/v1/messages', {
    method: 'POST',
    body: JSON.stringify({ to: '+14155550123', text: 'Hi', name: 'Jane' }),
  });
}

beforeEach(() => {
  mocks.afterCallbacks = [];
  mocks.resolveConversationByPhone.mockReset();
  mocks.sendMessageToConversation.mockReset();
  mocks.dispatchWebhookEvent.mockReset();
  mocks.resolveConnectionRef.mockReset();
  mocks.resolveConnectionRef.mockResolvedValue({ ok: true, id: null });
  mocks.sendMessageToConversation.mockResolvedValue({
    messageId: 'm1',
    whatsappMessageId: 'wamid.1',
  });
});

describe('POST /api/v1/messages', () => {
  it('dispatches conversation.created when the API opens a new conversation', async () => {
    mocks.resolveConversationByPhone.mockResolvedValue({
      conversationId: 'cv1',
      contactId: 'c1',
      contactCreated: true,
      conversationCreated: true,
    });

    const res = await POST(sendRequest());
    expect(res.status).toBe(201);

    expect(mocks.afterCallbacks).toHaveLength(1);
    await mocks.afterCallbacks[0]();
    expect(mocks.dispatchWebhookEvent).toHaveBeenCalledWith(
      mocks.supabase,
      'account-1',
      'conversation.created',
      { conversation_id: 'cv1', contact_id: 'c1' }
    );
  });

  it('does not dispatch conversation.created for an existing conversation', async () => {
    mocks.resolveConversationByPhone.mockResolvedValue({
      conversationId: 'cv1',
      contactId: 'c1',
      contactCreated: false,
      conversationCreated: false,
    });

    const res = await POST(sendRequest());
    expect(res.status).toBe(201);
    expect(mocks.afterCallbacks).toHaveLength(0);
    expect(mocks.dispatchWebhookEvent).not.toHaveBeenCalled();
  });

  it('sends from the number named by `from`', async () => {
    mocks.resolveConnectionRef.mockResolvedValue({ ok: true, id: 'cfg-2' });
    mocks.resolveConversationByPhone.mockResolvedValue({
      conversationId: 'cv1', contactId: 'c1', contactCreated: false, conversationCreated: false,
    });

    const res = await POST(
      new Request('https://x.test/api/v1/messages', {
        method: 'POST',
        body: JSON.stringify({ to: '+14155550123', text: 'Hi', from: '+15556249792' }),
      })
    );
    expect(res.status).toBe(201);
    expect(mocks.resolveConnectionRef).toHaveBeenCalledWith(mocks.supabase, 'account-1', {
      id: undefined,
      from: '+15556249792',
    });
    expect(mocks.resolveConversationByPhone.mock.calls[0][4]).toEqual({ whatsappConfigId: 'cfg-2' });
    expect(mocks.sendMessageToConversation.mock.calls[0][2]).toMatchObject({ whatsappConfigId: 'cfg-2' });
  });

  it('answers 400 when `from` is not one of the workspace numbers', async () => {
    mocks.resolveConnectionRef.mockResolvedValue({ ok: false, code: 'bad_request', message: "'from' does not match" });
    const res = await POST(
      new Request('https://x.test/api/v1/messages', {
        method: 'POST',
        body: JSON.stringify({ to: '+14155550123', text: 'Hi', from: '+19999999999' }),
      })
    );
    expect(res.status).toBe(400);
    expect(mocks.resolveConversationByPhone).not.toHaveBeenCalled();
  });
});
