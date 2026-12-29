'use client';

import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Clapperboard, Code2, Heading1, ImageIcon, Menu, Minus, MousePointerClick, MoveVertical, Share2, ShoppingBag, Star, Type } from 'lucide-react';
import { useTranslations } from 'next-intl';

import type { Place } from '@/lib/templates/block-tree';
import { COLUMN_LAYOUTS, type Block, type BlockType } from '@/lib/templates/blocks';
import { cn } from '@/lib/utils';

export type ColumnsBlock = Extract<Block, { type: 'columns' }>;
export const cellId = (colId: string, index: number) => `cell:${colId}:${index}`;
export const parseCellId = (id: string): { parent: string; cell: number } | null => {
  const m = /^cell:(.+):(\d+)$/.exec(id);
  return m ? { parent: m[1]!, cell: Number(m[2]) } : null;
};

/** Every block that can go in a column (one level of columns only), in the order of the left panel. */
export const PALETTE: { type: BlockType; icon: typeof Type; label: string }[] = [
  { type: 'title', icon: Heading1, label: 'blockTitle' },
  { type: 'text', icon: Type, label: 'blockText' },
  { type: 'image', icon: ImageIcon, label: 'blockImage' },
  { type: 'video', icon: Clapperboard, label: 'blockVideo' },
  { type: 'product', icon: ShoppingBag, label: 'blockProduct' },
  { type: 'button', icon: MousePointerClick, label: 'blockButton' },
  { type: 'logo', icon: Star, label: 'blockLogo' },
  { type: 'social', icon: Share2, label: 'blockSocial' },
  { type: 'navigation', icon: Menu, label: 'blockNavigation' },
  { type: 'html', icon: Code2, label: 'blockHtml' },
  { type: 'divider', icon: Minus, label: 'blockDivider' },
  { type: 'spacer', icon: MoveVertical, label: 'blockSpacer' },
];


function Cell({ col, index, dropAt, renderBlock, onQuickAdd, disabled, showAdd }: { showAdd?: boolean; col: ColumnsBlock; index: number; dropAt: Place | null; renderBlock: (b: Block) => React.ReactNode; onQuickAdd: (parent: string, cell: number, type: BlockType) => void; disabled?: boolean }) {
  const t = useTranslations('EmailEditor');
  const { setNodeRef, isOver } = useDroppable({ id: cellId(col.id, index) });
  const blocks = col.cells[index] ?? [];
  const here = dropAt && dropAt.parent === col.id && dropAt.cell === index ? dropAt.index : null;
  const line = <div className="bg-primary mx-2 h-0.5 rounded" />;
  return (
    <div
      ref={setNodeRef}
      data-cell
      style={{ backgroundColor: col.backgrounds[index] || undefined, padding: `0 ${col.gap / 2}px` }}
      className={cn('group/cell relative min-h-16 min-w-0 flex-1 basis-0', isOver && 'bg-primary/5 outline-primary/40 outline outline-1 -outline-offset-1')}
    >
      <SortableContext items={blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
        {blocks.map((b, j) => (
          <div key={b.id} onClick={(e) => e.stopPropagation()}>
            {here === j ? line : null}
            {renderBlock(b)}
          </div>
        ))}
      </SortableContext>
      {here !== null && here >= blocks.length ? line : null}
      {blocks.length > 0 && !disabled ? (
        // Over a cell (or while its column is selected) every block type is one click away.
        <div className={cn('mx-2 my-1 flex-wrap justify-center gap-1 rounded-md border bg-white/90 p-1', showAdd ? 'flex' : 'hidden group-hover/cell:flex')} onPointerDown={(e) => e.stopPropagation()}>
          {PALETTE.map(({ type, icon: Icon, label }) => (
            <button key={type} type="button" title={t(label as 'blockText')} aria-label={t(label as 'blockText')} onClick={(e) => (e.stopPropagation(), onQuickAdd(col.id, index, type))} className="hover:bg-muted rounded-md p-1.5 text-neutral-700">
              <Icon className="size-4" />
            </button>
          ))}
        </div>
      ) : null}
      {blocks.length === 0 ? (
        <div className="m-2 flex flex-col items-center gap-2 rounded-md border border-dashed bg-white/60 p-3 text-center text-xs text-neutral-600">
          <span>{t('colSelectType')}</span>
          {!disabled ? (
            <span className="flex flex-wrap justify-center gap-1.5">
              {PALETTE.map(({ type, icon: Icon, label }) => (
                <button key={type} type="button" title={t(label as 'blockText')} aria-label={t(label as 'blockText')} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => (e.stopPropagation(), onQuickAdd(col.id, index, type))} className="hover:bg-muted rounded-md border bg-white p-1.5">
                  <Icon className="size-4" />
                </button>
              ))}
            </span>
          ) : null}
          <span className="text-[11px] text-neutral-400">{t('colDropHere')}</span>
        </div>
      ) : null}
    </div>
  );
}

/** The inside of a Columns block on the canvas: real cells you can drop into, stacked on the mobile view. */
export function ColumnsBody({ col, device, dropAt, renderBlock, onQuickAdd, disabled, selected }: { selected?: boolean; col: ColumnsBlock; device: 'desktop' | 'mobile'; dropAt: Place | null; renderBlock: (b: Block) => React.ReactNode; onQuickAdd: (parent: string, cell: number, type: BlockType) => void; disabled?: boolean }) {
  return (
    <div className={cn('flex', device === 'mobile' && 'flex-col')} style={{ backgroundColor: col.background || undefined }}>
      {col.cells.map((_, i) => (
        <div key={i} className="min-w-0" style={{ flexBasis: device === 'mobile' ? undefined : `${COLUMN_LAYOUTS[col.layout][i] ?? 100}%`, flexGrow: 0, flexShrink: 0 }}>
          <Cell col={col} index={i} dropAt={dropAt} renderBlock={renderBlock} onQuickAdd={onQuickAdd} disabled={disabled} showAdd={selected} />
        </div>
      ))}
    </div>
  );
}
