'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import { Color } from '@tiptap/extension-color';
import { TextStyle } from '@tiptap/extension-text-style';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import {
  AlignCenter, AlignLeft, AlignRight, Bold, Eraser, Highlighter, ImageIcon, Italic, Link2, List, ListOrdered, Minus, Palette, Quote, Redo2, Smile, Strikethrough, Table2, Underline, Undo2,
} from 'lucide-react';

import { VariablePicker } from '@/components/templates/variable-picker';
import { Variable } from '@/components/templates/variable-node';
import { cn } from '@/lib/utils';

const EMOJI = ['😀', '😊', '👍', '🙏', '🎉', '❤️', '🔥', '✅', '📦', '🚚', '📅', '💳', '🎁', '⭐', '👋', '🛒'];
const COLORS = ['#111827', '#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#2563eb', '#7c3aed', '#6b7280'];

function Tool({ label, active, onClick, children, disabled }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn('hover:bg-muted inline-flex size-8 items-center justify-center rounded-md disabled:opacity-40', active && 'bg-muted text-primary')}
    >
      {children}
    </button>
  );
}

/** The formatting bar. `compact` (the block editor's in-place text) leaves out pictures, tables, quotes and rules; `extra` is put at the end. */
export function Toolbar({ editor, compact, extra }: { editor: Editor; compact?: boolean; extra?: React.ReactNode }) {
  const t = useTranslations('EmailEditor');
  const [menu, setMenu] = useState<'color' | 'highlight' | 'emoji' | null>(null);
  const [, force] = useState(0);
  // The toolbar's pressed states follow the cursor.
  useEffect(() => {
    const update = () => force((n) => n + 1);
    editor.on('transaction', update);
    return () => void editor.off('transaction', update);
  }, [editor]);
  const chain = () => editor.chain().focus();

  function link() {
    const previous = editor.getAttributes('link').href as string | undefined;
    const url = window.prompt(t('linkPrompt'), previous ?? 'https://');
    if (url === null) return;
    if (!url.trim()) return void chain().unsetLink().run();
    chain().extendMarkRange('link').setLink({ href: url.trim() }).run();
  }
  function image() {
    const url = window.prompt(t('imagePrompt'), 'https://');
    if (url && /^https:\/\//i.test(url.trim())) chain().setImage({ src: url.trim() }).run();
  }
  const heading = editor.isActive('heading', { level: 1 }) ? 'h1' : editor.isActive('heading', { level: 2 }) ? 'h2' : editor.isActive('heading', { level: 3 }) ? 'h3' : 'p';

  return (
    <div className="relative flex flex-wrap items-center gap-0.5 border-b p-1.5">
      <select
        value={heading}
        aria-label={t('textStyle')}
        onChange={(e) => {
          const v = e.target.value;
          if (v === 'p') chain().setParagraph().run();
          else chain().toggleHeading({ level: Number(v[1]) as 1 | 2 | 3 }).run();
        }}
        className="border-input bg-background mr-1 h-8 rounded-md border px-2 text-sm"
      >
        <option value="p">{t('paragraph')}</option>
        <option value="h1">{t('heading1')}</option>
        <option value="h2">{t('heading2')}</option>
        <option value="h3">{t('heading3')}</option>
      </select>
      <Tool label={t('bold')} active={editor.isActive('bold')} onClick={() => chain().toggleBold().run()}><Bold className="size-4" /></Tool>
      <Tool label={t('italic')} active={editor.isActive('italic')} onClick={() => chain().toggleItalic().run()}><Italic className="size-4" /></Tool>
      <Tool label={t('underline')} active={editor.isActive('underline')} onClick={() => chain().toggleUnderline().run()}><Underline className="size-4" /></Tool>
      <Tool label={t('strike')} active={editor.isActive('strike')} onClick={() => chain().toggleStrike().run()}><Strikethrough className="size-4" /></Tool>
      <Tool label={t('textColor')} onClick={() => setMenu(menu === 'color' ? null : 'color')}><Palette className="size-4" /></Tool>
      <Tool label={t('highlight')} active={editor.isActive('highlight')} onClick={() => setMenu(menu === 'highlight' ? null : 'highlight')}><Highlighter className="size-4" /></Tool>
      <Tool label={t('link')} active={editor.isActive('link')} onClick={link}><Link2 className="size-4" /></Tool>
      {compact ? null : <Tool label={t('image')} onClick={image}><ImageIcon className="size-4" /></Tool>}
      <Tool label={t('emoji')} onClick={() => setMenu(menu === 'emoji' ? null : 'emoji')}><Smile className="size-4" /></Tool>
      <span className="bg-border mx-1 h-5 w-px" />
      <Tool label={t('alignLeft')} active={editor.isActive({ textAlign: 'left' })} onClick={() => chain().setTextAlign('left').run()}><AlignLeft className="size-4" /></Tool>
      <Tool label={t('alignCenter')} active={editor.isActive({ textAlign: 'center' })} onClick={() => chain().setTextAlign('center').run()}><AlignCenter className="size-4" /></Tool>
      <Tool label={t('alignRight')} active={editor.isActive({ textAlign: 'right' })} onClick={() => chain().setTextAlign('right').run()}><AlignRight className="size-4" /></Tool>
      <Tool label={t('bulletList')} active={editor.isActive('bulletList')} onClick={() => chain().toggleBulletList().run()}><List className="size-4" /></Tool>
      <Tool label={t('numberedList')} active={editor.isActive('orderedList')} onClick={() => chain().toggleOrderedList().run()}><ListOrdered className="size-4" /></Tool>
      {compact ? null : (
        <>
          <Tool label={t('quote')} active={editor.isActive('blockquote')} onClick={() => chain().toggleBlockquote().run()}><Quote className="size-4" /></Tool>
          <Tool label={t('divider')} onClick={() => chain().setHorizontalRule().run()}><Minus className="size-4" /></Tool>
          <Tool label={t('table')} onClick={() => chain().insertTable({ rows: 2, cols: 2, withHeaderRow: false }).run()}><Table2 className="size-4" /></Tool>
        </>
      )}
      <Tool label={t('clearFormatting')} onClick={() => chain().unsetAllMarks().clearNodes().run()}><Eraser className="size-4" /></Tool>
      <span className="bg-border mx-1 h-5 w-px" />
      <Tool label={t('undo')} disabled={!editor.can().undo()} onClick={() => chain().undo().run()}><Undo2 className="size-4" /></Tool>
      <Tool label={t('redo')} disabled={!editor.can().redo()} onClick={() => chain().redo().run()}><Redo2 className="size-4" /></Tool>
      <span className="ml-auto flex items-center gap-1">
        {extra}
        <VariablePicker onPick={(tag) => (editor.schema.nodes.variable ? chain().insertContent({ type: 'variable', attrs: { tag: tag.replace(/^\{\{\s*|\s*\}\}$/g, '') } }).run() : chain().insertContent(tag).run())} />
      </span>
      {menu === 'emoji' ? (
        <div className="bg-popover absolute top-11 left-2 z-10 grid grid-cols-8 gap-1 rounded-lg border p-2 shadow-md">
          {EMOJI.map((e) => (
            <button key={e} type="button" className="hover:bg-muted rounded p-1 text-lg" onClick={() => (chain().insertContent(e).run(), setMenu(null))}>{e}</button>
          ))}
        </div>
      ) : null}
      {menu === 'color' || menu === 'highlight' ? (
        <div className="bg-popover absolute top-11 left-2 z-10 flex gap-1 rounded-lg border p-2 shadow-md">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={c}
              className="size-6 rounded-full border"
              style={{ backgroundColor: c }}
              onClick={() => {
                if (menu === 'color') chain().setColor(c).run();
                else chain().toggleHighlight({ color: c }).run();
                setMenu(null);
              }}
            />
          ))}
          <button type="button" className="text-muted-foreground px-1 text-xs underline" onClick={() => (menu === 'color' ? chain().unsetColor().run() : chain().unsetHighlight().run(), setMenu(null))}>
            {t('none')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** What the editors understand; also used for the block editor's in-place text. */
export const editorExtensions = ({ variables = false }: { variables?: boolean } = {}) => [
  StarterKit.configure({ link: { openOnClick: false, autolink: true } }),
  Image,
  TextStyle,
  Color,
  Highlight.configure({ multicolor: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  Table,
  TableRow,
  TableHeader,
  TableCell,
  ...(variables ? [Variable] : []),
];

/** The Simple editor: write like in a document. Reports html on every change; the server cleans it again on save. */
export function SimpleEmailEditor({ html, onChange, disabled }: { html: string; onChange: (html: string) => void; disabled?: boolean }) {
  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    content: html,
    extensions: editorExtensions(),
    editorProps: { attributes: { class: 'min-h-[320px] p-4 text-[15px] leading-relaxed outline-none [&_h1]:mb-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:font-bold [&_h3]:mb-2 [&_h3]:text-lg [&_h3]:font-semibold [&_p]:mb-3 [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:mb-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_a]:text-blue-600 [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_hr]:my-4 [&_img]:max-w-full [&_table]:border-collapse [&_td]:min-w-12 [&_td]:border [&_td]:p-2 [&_th]:border [&_th]:p-2 [&_mark]:px-0.5' } },
    onUpdate: ({ editor: e }) => onChange(e.isEmpty ? '' : e.getHTML()),
  });
  useEffect(() => void editor?.setEditable(!disabled), [editor, disabled]);
  if (!editor) return <div className="min-h-[360px] rounded-lg border" />;
  return (
    <div className="bg-background rounded-lg border">
      {disabled ? null : <Toolbar editor={editor} />}
      <EditorContent editor={editor} />
    </div>
  );
}
