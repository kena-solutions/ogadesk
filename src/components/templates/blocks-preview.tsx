'use client';

import { useMemo } from 'react';

import { blockRows, type Block, type PageStyle } from '@/lib/templates/blocks';
import { sanitizeEmailHtml } from '@/lib/templates/html';

/** A few blocks drawn small, by the same writer that makes the email, so a section's card looks like the section. */
export function BlocksPreview({ blocks, style, width }: { blocks: Block[]; style: PageStyle; width: number }) {
  const html = useMemo(() => sanitizeEmailHtml(blocks.map((b) => blockRows(b, style, { preview: true })).join('')).html, [blocks, style]);
  return (
    <div aria-hidden className="pointer-events-none overflow-hidden rounded-md" style={{ width, backgroundColor: style.contentBackground }}>
      <table role="presentation" cellPadding={0} cellSpacing={0} className="[&_img]:inline-block [&_table[align=center]]:mx-auto [&_table[align=right]]:ml-auto" style={{ width: 600, zoom: width / 600 }}>
        <tbody dangerouslySetInnerHTML={{ __html: html }} />
      </table>
    </div>
  );
}
