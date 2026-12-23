'use client';

import { use } from 'react';

import { EmailTemplateEditor } from '@/components/templates/email-template-editor';

export default function EmailTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <EmailTemplateEditor id={id === 'new' ? null : id} />;
}
