import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ email: vi.fn(), sms: vi.fn(), whatsapp: vi.fn() }));

vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/server')>()), after: () => undefined }));
vi.mock('@/lib/auth/api-context', () => ({ requireApiKey: vi.fn(async () => ({ supabase: { __client: true }, accountId: 'account-1' })) }));
vi.mock('@/lib/whatsapp/send-message', async (orig) => ({ ...(await orig<typeof import('@/lib/whatsapp/send-message')>()), sendMessageToConversation: mocks.whatsapp }));
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({ resolveConversationByPhone: vi.fn() }));
vi.mock('@/lib/whatsapp/connection-ref', () => ({ resolveConnectionRef: vi.fn(async () => ({ ok: true, id: null })) }));
vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: vi.fn() }));
vi.mock('@/lib/templates/transactional', async (orig) => ({
  ...(await orig<typeof import('@/lib/templates/transactional')>()),
  sendTransactionalEmail: mocks.email,
  sendTransactionalSms: mocks.sms,
}));

import { TransactionalError } from '@/lib/templates/transactional';

import { POST } from './route';

const call = (body: unknown, headers: Record<string, string> = {}) =>
  POST(new Request('https://x.test/api/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) }));

beforeEach(() => {
  mocks.email.mockReset();
  mocks.sms.mockReset();
  mocks.whatsapp.mockReset();
});

describe('POST /api/v1/messages with channel email or sms', () => {
  it('sends an SMS template and passes the Idempotency-Key', async () => {
    mocks.sms.mockResolvedValue({ channel: 'sms', status: 'sent', to: '+2348012345678', parts: 1, credits: 1 });
    const res = await call({ channel: 'sms', to: '+2348012345678', template: { id: 't', params: { a: '1' } } }, { 'Idempotency-Key': 'k' });
    expect(res.status).toBe(201);
    expect((await res.json()).data.status).toBe('sent');
    expect(mocks.sms).toHaveBeenCalledWith(expect.anything(), 'account-1', { to: '+2348012345678', template: { id: 't', params: { a: '1' } }, idempotencyKey: 'k' });
    expect(mocks.whatsapp).not.toHaveBeenCalled();
  });
  it('an email goes to the email sender; a repeated key answers 200', async () => {
    mocks.email.mockResolvedValue({ channel: 'email', status: 'sent', to: 'a@b.test', duplicate: true });
    const res = await call({ channel: 'email', to: 'a@b.test', template: { id: 't' } });
    expect(res.status).toBe(200);
    expect(mocks.email).toHaveBeenCalled();
  });
  it('turns a send error into the error envelope', async () => {
    mocks.sms.mockRejectedValue(new TransactionalError('missing_params', 'Missing parameters: order_id', 400));
    const res = await call({ channel: 'sms', to: '+2348012345678', template: { id: 't' } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { code: 'missing_params', message: 'Missing parameters: order_id' } });
  });
  it('passes from on, and a bad one is a 400 invalid_from', async () => {
    mocks.email.mockResolvedValue({ channel: 'email', status: 'sent', to: 'a@b.test' });
    await call({ channel: 'email', from: 'hi@shop.com', to: 'a@b.test', template: { id: 't' } });
    expect(mocks.email).toHaveBeenCalledWith(expect.anything(), 'account-1', expect.objectContaining({ from: 'hi@shop.com' }));
    mocks.sms.mockRejectedValue(new TransactionalError('invalid_from', "'from' must be one of: ACME", 400));
    const res = await call({ channel: 'sms', from: 'NOPE', to: '+2348012345678', template: { id: 't' } });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('invalid_from');
    expect((await call({ channel: 'sms', from: 42, to: '+2348012345678', template: { id: 't' } })).status).toBe(400);
  });
  it('passes contact_id on, and maps its errors', async () => {
    mocks.email.mockResolvedValue({ channel: 'email', status: 'sent', to: 'a@b.test' });
    await call({ channel: 'email', to: 'a@b.test', contact_id: 'c-1', template: { id: 't' } });
    expect(mocks.email).toHaveBeenCalledWith(expect.anything(), 'account-1', expect.objectContaining({ contactId: 'c-1' }));
    mocks.email.mockRejectedValue(new TransactionalError('missing_contact', 'needs contact_id', 400));
    expect((await call({ channel: 'email', to: 'a@b.test', template: { id: 't' } })).status).toBe(400);
    mocks.sms.mockRejectedValue(new TransactionalError('contact_not_found', 'none', 404));
    expect((await call({ channel: 'sms', to: '+2348012345678', contact_id: 'x', template: { id: 't' } })).status).toBe(404);
    expect((await call({ channel: 'sms', to: '+2348012345678', contact_id: 5, template: { id: 't' } })).status).toBe(400);
  });
  it('rejects an unknown channel', async () => {
    const res = await call({ channel: 'fax', to: 'x', template: {} });
    expect(res.status).toBe(400);
  });
});
