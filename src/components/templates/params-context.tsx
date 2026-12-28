'use client';

import { createContext, useContext } from 'react';

import type { TemplateParam } from '@/lib/templates/params';

const Ctx = createContext<TemplateParam[]>([]);

/** The parameters of the template being edited, for the Personalize dialog anywhere below it. Empty = none to offer. */
export const TemplateParamsProvider = Ctx.Provider;
export const useTemplateParams = () => useContext(Ctx);
