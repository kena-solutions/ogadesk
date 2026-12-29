import { nodeInputRule, nodePasteRule } from '@tiptap/core';
import { Node } from '@tiptap/react';

import { tagLabel } from '@/lib/templates/variable-chips';

const CHIP = 'display:inline-block;background:#f3eed8;border:1px solid #d6ccb0;border-radius:6px;padding:0 6px;line-height:1.5;font-size:0.92em;color:#4b5563;cursor:grab;user-select:none';

/**
 * A {{tag}} as one small named chip you can click. It is saved as the plain {{tag}} text (the block editor turns
 * the markup back with chipsToTags), so nothing about stored emails changes.
 */
export const Variable = Node.create({
  name: 'variable',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: true,
  addOptions() {
    // `label` names a chip (WhatsApp's {{1}} is shown by what it stands for); `typeToChip` turns a typed {{…}} into a chip.
    return { label: undefined as ((tag: string) => string) | undefined, typeToChip: false };
  },
  addInputRules() {
    if (!this.options.typeToChip) return [];
    return [nodeInputRule({ find: /\{\{([^{}<>]{1,200})\}\}$/, type: this.type, getAttributes: (m) => ({ tag: (m[1] ?? '').trim() }) })];
  },
  addPasteRules() {
    if (!this.options.typeToChip) return [];
    return [nodePasteRule({ find: /\{\{([^{}<>]{1,200})\}\}/g, type: this.type, getAttributes: (m) => ({ tag: (m[1] ?? '').trim() }) })];
  },
  addAttributes() {
    return { tag: { default: '', parseHTML: (el) => el.getAttribute('data-variable') ?? '' } };
  },
  parseHTML() {
    return [{ tag: 'span[data-variable]' }];
  },
  renderHTML({ node }) {
    return ['span', { 'data-variable': node.attrs.tag as string }, `{{${node.attrs.tag as string}}}`];
  },
  addNodeView() {
    const label = this.options.label ?? tagLabel;
    return ({ node }) => {
      const dom = document.createElement('span');
      dom.contentEditable = 'false';
      dom.draggable = true;
      dom.setAttribute('data-drag-handle', '');
      dom.setAttribute('style', CHIP);
      const show = (tag: string) => {
        dom.textContent = label(tag);
        dom.title = `{{ ${tag} }}`;
      };
      show(node.attrs.tag as string);
      return {
        dom,
        update: (next) => {
          if (next.type !== node.type) return false;
          show(next.attrs.tag as string);
          return true;
        },
      };
    };
  },
});
