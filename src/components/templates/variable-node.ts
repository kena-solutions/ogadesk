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
    return ({ node }) => {
      const dom = document.createElement('span');
      dom.contentEditable = 'false';
      dom.draggable = true;
      dom.setAttribute('data-drag-handle', '');
      dom.setAttribute('style', CHIP);
      const show = (tag: string) => {
        dom.textContent = tagLabel(tag);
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
