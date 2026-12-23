'use client';

import { use } from 'react';

import { SmsTemplateEditor } from '@/components/templates/sms-template-editor';

export default function SmsTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <SmsTemplateEditor id={id === 'new' ? null : id} />;
}
