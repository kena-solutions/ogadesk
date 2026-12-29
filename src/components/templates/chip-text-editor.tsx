'use client';

import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';

import { Variable } from '@/components/templates/variable-node';
import { docToText, textToDoc } from '@/lib/templates/chip-text';
import { cn } from '@/lib/utils';

export interface ChipTextHandle {
  /** Writes at the cursor (replacing a selection). */
  insertText: (text: string) => void;
  /** Writes a {{tag}} at the cursor as a chip; `inner` is the tag without braces. */
  insertTag: (inner: string) => void;
  /** Replaces the chip at this position with another tag. */
  setChip: (pos: number, inner: string) => void;
  focus: () => void;
}

/**
 * A text box where each {{tag}} is a small named chip (drag it, click it to change it), like the email editor's text.
 * Text in, text out: the value is the same plain text as before, so nothing saved or sent changes.
 */
export function ChipTextEditor({ value, onChange, disabled, maxLength, placeholder, rows = 6, label, labelKey, onChipClick, handleRef, id, className }: {
  value: string;
  onChange: (text: string) => void;
  disabled?: boolean;
  maxLength?: number;
  placeholder?: string;
  rows?: number;
  /** Names a chip from the inside of its tag (default: the email editor's names). */
  label?: (inner: string) => string;
  /** Changes when the names `label` gives have changed, so the chips already shown are renamed. */
  labelKey?: string;
  onChipClick?: (pos: number, inner: string) => void;
  handleRef?: Ref<ChipTextHandle>;
  id?: string;
  className?: string;
}) {
  const last = useRef(value);
  const labelRef = useRef(label);
  const clickRef = useRef(onChipClick);
  useEffect(() => {
    labelRef.current = label;
    clickRef.current = onChipClick;
  });
  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    content: textToDoc(value),
    extensions: [
      StarterKit.configure({ blockquote: false, bold: false, bulletList: false, code: false, codeBlock: false, heading: false, horizontalRule: false, italic: false, listItem: false, listKeymap: false, orderedList: false, strike: false, underline: false, link: false }),
      // eslint-disable-next-line react-hooks/refs -- read later, when a chip is drawn
      Variable.configure({ typeToChip: true, label: label ? (inner: string) => labelRef.current?.(inner) ?? inner : undefined }),
      Placeholder.configure({ placeholder: placeholder ?? '' }),
    ],
    editorProps: {
      attributes: { ...(id ? { id } : {}), class: 'outline-none' },
      handleClickOn: (_view, _pos, node, nodePos) => {
        if (node.type.name !== 'variable' || !clickRef.current) return false;
        clickRef.current(nodePos, node.attrs.tag as string);
        return true;
      },
      handleKeyDown: (view, e) => {
        // A line break, not a new paragraph: these messages are line based.
        if (e.key !== 'Enter' || e.isComposing) return false;
        view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.nodes.hardBreak!.create()).scrollIntoView());
        return true;
      },
    },
    onUpdate: ({ editor: e }) => {
      let text = docToText(e.getJSON());
      if (maxLength && text.length > maxLength) {
        e.commands.undo();
        text = docToText(e.getJSON());
      }
      last.current = text;
      onChange(text);
    },
  });

  useEffect(() => void editor?.setEditable(!disabled), [editor, disabled]);
  // Text changed from outside (an example, the AI, a reset): show it.
  useEffect(() => {
    if (!editor || value === last.current) return;
    last.current = value;
    editor.commands.setContent(textToDoc(value), { emitUpdate: false });
  }, [editor, value]);

  // The names changed (a variable was chosen or edited): draw the chips again.
  useEffect(() => {
    if (!editor || labelKey === undefined) return;
    editor.commands.setContent(textToDoc(last.current), { emitUpdate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labelKey]);

  useImperativeHandle(handleRef, () => ({
    insertText: (text) => void editor?.chain().focus().insertContent(text).run(),
    insertTag: (inner) => void editor?.chain().focus().insertContent([{ type: 'variable', attrs: { tag: inner.replace(/^\{\{\s*|\s*\}\}$/g, '').trim() } }, { type: 'text', text: ' ' }]).run(),
    setChip: (pos, inner) => void editor?.chain().focus().setNodeSelection(pos).updateAttributes('variable', { tag: inner.replace(/^\{\{\s*|\s*\}\}$/g, '').trim() }).run(),
    focus: () => void editor?.commands.focus(),
  }), [editor]);

  return (
    <div
      className={cn(
        'border-input bg-background focus-within:ring-ring/40 w-full rounded-md border px-3 py-2 text-sm focus-within:ring-2',
        disabled && 'cursor-not-allowed opacity-60',
        '[&_.ProseMirror]:max-h-72 [&_.ProseMirror]:overflow-y-auto [&_.ProseMirror]:whitespace-pre-wrap [&_.ProseMirror]:break-words',
        '[&_.ProseMirror_p]:m-0 [&_.ProseMirror_p.is-editor-empty:first-child::before]:text-muted-foreground [&_.ProseMirror_p.is-editor-empty:first-child::before]:pointer-events-none [&_.ProseMirror_p.is-editor-empty:first-child::before]:float-left [&_.ProseMirror_p.is-editor-empty:first-child::before]:h-0 [&_.ProseMirror_p.is-editor-empty:first-child::before]:content-[attr(data-placeholder)]',
        className,
      )}
      style={{ minHeight: `${rows * 1.5 + 1}em` }}
      onClick={() => !disabled && editor && !editor.isFocused && editor.commands.focus('end')}
    >
      <EditorContent editor={editor} />
    </div>
  );
}
