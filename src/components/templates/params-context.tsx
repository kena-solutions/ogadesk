'use client';

import { createContext, useContext } from 'react';

import type { TemplateCategory } from '@/lib/templates/categories';
import type { TemplateParam } from '@/lib/templates/params';

export interface TemplateParamsValue {
  /** True while editing a transactional email or SMS template: its parameters are offered in Personalize. */
  on: boolean;
  /** The parameters the text uses now. */
  params: TemplateParam[];
  /** Keeps the example value of a parameter (the dialog calls it when one is chosen or made). */
  setSample: (key: string, sample: string) => void;
  /** Applies what the AI decided about the template itself: its category, and its name when it has none yet. */
  applyAi?: (a: { name: string; category: TemplateCategory }) => void;
}

const OFF: TemplateParamsValue = { on: false, params: [], setSample: () => undefined };
const Ctx = createContext<TemplateParamsValue>(OFF);

/** The parameters of the template being edited, for the Personalize dialog anywhere below it. */
export const TemplateParamsProvider = Ctx.Provider;
export const useTemplateParams = () => useContext(Ctx);
