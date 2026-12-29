'use client';

import { ImagePicker } from '@/components/media/image-picker';
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { toast } from 'sonner';
import {
  Plus,
  Trash2,
  Loader2,
  RefreshCw,
  AlertCircle,
  X,
  Pencil,
  RotateCcw,
  Upload,
  Code2,
  Eye,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  uploadAccountMedia,
  MEDIA_MAX_BYTES_BY_KIND,
} from '@/lib/storage/upload-media';
import {
  MEDIA_HEADER_SPECS,
  isMediaHeaderKind,
  type MediaHeaderKind,
} from '@/lib/whatsapp/media-header-types';
import { useAuth } from '@/hooks/use-auth';
import { fetchAccountTemplates } from '@/lib/settings/account-catalog';
import { canEditTemplateCategory } from '@/lib/whatsapp/template-category-edit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AiDraftBox } from '@/components/templates/ai-draft-box';
import { AiTextAssist } from '@/components/templates/ai-text-assist';
import { askAiTemplate } from '@/components/templates/ai-email-client';
import { UseViaApi } from '@/components/templates/use-via-api';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import { ChipTextEditor, type ChipTextHandle } from '@/components/templates/chip-text-editor';
import { VariablesList, WhatsAppPersonalize, WhatsAppVariableDialog, useVariableRefs } from '@/components/templates/whatsapp-variables';
import type { VariableMapping } from '@/lib/broadcasts/params';
import { tagLabel } from '@/lib/templates/variable-chips';
import { blanksIn, mappingLabel, removeVariable, renumber, type VariableDefaults } from '@/lib/whatsapp/template-variables';
import { Badge } from '@/components/ui/badge';
import { useTranslations } from 'next-intl';
import { canRetryTemplate } from '@/lib/whatsapp/template-retry-rules';
import { connectionName, useWhatsAppConnections } from '@/hooks/use-whatsapp-connections';
import { Card, CardContent } from '@/components/ui/card';
import { SettingsPanelHead } from './settings-panel-head';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type {
  MessageTemplate,
  TemplateButton,
  TemplateSampleValues,
} from '@/types';
import { templateStatusConfig } from '@/lib/template-status';
import {
  extractVariableIndices,
  TEMPLATE_LIMITS,
} from '@/lib/whatsapp/template-validators';

const CATEGORIES = ['Marketing', 'Utility', 'Authentication'] as const;
type HeaderFormat = 'none' | 'text' | 'image' | 'video' | 'document';
const HEADER_FORMATS: HeaderFormat[] = ['none', 'text', 'image', 'video', 'document'];

const categoryColors: Record<string, string> = {
  Marketing: 'bg-purple-600/20 text-purple-400 border-purple-600/30',
  Utility: 'bg-blue-600/20 text-blue-400 border-blue-600/30',
  Authentication: 'bg-amber-600/20 text-amber-400 border-amber-600/30',
};

/** What the AI writer sends back for the form. */
interface AiTemplate {
  name: string;
  category: MessageTemplate['category'];
  language: string;
  header_type?: 'text';
  header_content?: string;
  body_text: string;
  footer_text?: string;
  buttons?: TemplateButton[];
  sample_values?: { body?: string[] };
}

interface TemplateFormData {
  name: string;
  category: MessageTemplate['category'];
  language: string;
  header_format: HeaderFormat;
  header_content: string;
  header_media_url: string;
  header_sample: string;
  body_text: string;
  body_samples: string[];
  /** What each {{n}} stands for. */
  body_defaults: VariableDefaults;
  footer_text: string;
  buttons: TemplateButton[];
  /** Authentication only. */
  auth_security: boolean;
  auth_minutes: number;
}

const emptyForm: TemplateFormData = {
  name: '',
  category: 'Marketing',
  language: 'en_US',
  header_format: 'none',
  header_content: '',
  header_media_url: '',
  header_sample: '',
  body_text: '',
  body_samples: [],
  body_defaults: {},
  footer_text: '',
  buttons: [],
  auth_security: true,
  auth_minutes: 10,
};

const COMMON_LANGUAGE_CODES = [
  'en_US',
  'en_GB',
  'en',
  'es',
  'es_ES',
  'es_MX',
  'fr',
  'fr_FR',
  'de',
  'it',
  'pt_BR',
  'pt_PT',
  'nl',
  'pl',
  'ru',
  'tr',
  'lt',
];

function emptyButton(type: TemplateButton['type']): TemplateButton {
  switch (type) {
    case 'QUICK_REPLY':
      return { type: 'QUICK_REPLY', text: '' };
    case 'URL':
      return { type: 'URL', text: '', url: '' };
    case 'PHONE_NUMBER':
      return { type: 'PHONE_NUMBER', text: '', phone_number: '' };
    case 'COPY_CODE':
      return { type: 'COPY_CODE', text: '', example: '' };
    case 'OTP':
      return { type: 'OTP', text: 'Copy code', otp_type: 'COPY_CODE' };
  }
}

/** What the Templates table can ask of the WhatsApp dialogs when the manager runs without its own list (`headless`). */
export interface TemplateManagerHandle {
  openEdit: (id: string) => void;
  openEditDraft: (id: string) => void;
  askDelete: (id: string) => void;
  retry: (id: string) => void;
  sync: () => void;
  reload: () => void;
}
export interface TemplateManagerState { templates: MessageTemplate[]; loading: boolean; syncing: boolean }

export function TemplateManager({ embedded = false, createSignal = 0, headless = false, handle, onState }: { embedded?: boolean; createSignal?: number; headless?: boolean; handle?: Ref<TemplateManagerHandle>; onState?: (s: TemplateManagerState) => void } = {}) {
  const t = useTranslations('Settings.templates');
  // Meta's category ids (stored as-is) → display label in the UI language.
  const categoryLabel = (category: string) =>
    t.has(`categoryLabels.${category}`) ? t(`categoryLabels.${category}`) : category;
  const supabase = createClient();
  const { user, accountId, loading: authLoading } = useAuth();

  const [loading, setLoading] = useState(true);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [form, setForm] = useState<TemplateFormData>(emptyForm);
  // Non-null when the dialog is editing an existing row - switches the
  // submit handler from POST /submit to PATCH /[id] and changes the
  // dialog title + CTA. Set to the template id to pre-fill from a row.
  const [editingId, setEditingId] = useState<string | null>(null);
  // A draft that never reached WhatsApp (a failed submission): fixed up in the dialog and submitted fresh.
  const [draftEditId, setDraftEditId] = useState<MessageTemplate | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  // Several WhatsApp numbers: templates are approved per number, so list, sync and create per number.
  // With one number none of this shows.
  const { connections: waNumbers, multiple: hasManyNumbers } = useWhatsAppConnections();
  const [numberFilter, setNumberFilter] = useState<string>('all');
  const [createOnNumber, setCreateOnNumber] = useState<string>('');
  const activeNumber = hasManyNumbers && waNumbers.some((n) => n.id === numberFilter) ? numberFilter : 'all';
  const visibleTemplates = useMemo(
    () => (activeNumber === 'all' ? templates : templates.filter((x) => x.whatsapp_config_id === activeNumber)),
    [templates, activeNumber],
  );
  const numberLabel = (id: string | null | undefined) => {
    const n = id ? waNumbers.find((x) => x.id === id) : undefined;
    return n ? connectionName(n) : null;
  };
  const editingTemplate = templates.find((template) => template.id === editingId);
  // A template Meta is reviewing opens to read only.
  const readOnly = editingTemplate?.status === 'PENDING';
  const categoryLocked =
    editingTemplate !== undefined && !canEditTemplateCategory(editingTemplate.status);
  // Template selected for the confirm-delete dialog. The destructive
  // action goes through this two-step so a slip on the trash icon
  // doesn't take the template off Meta as well as locally.
  const [templateToDelete, setTemplateToDelete] =
    useState<MessageTemplate | null>(null);
  // Header-media upload (image #230; video/document #562). Uploads to the
  // account-scoped chat-media bucket and stores the public URL in
  // header_media_url; the submit route turns that into a Meta
  // Resumable-Upload handle.
  const [uploadingHeader, setUploadingHeader] = useState(false);
  const headerFileRef = useRef<HTMLInputElement>(null);

  const body = useRef<ChipTextHandle>(null);
  const tHub = useTranslations('TemplatesHub');
  const tAi = useTranslations('EmailEditor');
  const apiAllowed = useFeatureGate()('action.templateApi');
  const [apiOpen, setApiOpen] = useState(false);
  const apiTemplate = editingId ? templates.find((x) => x.id === editingId) : undefined;
  const showApi = !!apiTemplate && apiAllowed && apiTemplate.category === 'Utility' && apiTemplate.status === 'APPROVED';
  const { refs, fields: refFields, tags: refTags } = useVariableRefs(dialogOpen);
  const [chipEdit, setChipEdit] = useState<string | null>(null);

  // The body changed (typed, a chip moved or deleted): number the blanks again in order, and keep each blank's
  // choice and example with it.
  function onBodyChange(text: string) {
    setForm((prev) => {
      const r = renumber(text, prev.body_defaults);
      const samples = blanksIn(text).map((k) => prev.body_samples[Number(k) - 1] ?? '');
      return { ...prev, body_text: r.body, body_defaults: r.defaults, body_samples: samples };
    });
  }

  function chooseVariable(key: string, mapping: VariableMapping, sample: string) {
    setForm((prev) => {
      const at = blanksIn(prev.body_text).indexOf(key);
      const samples = [...prev.body_samples];
      if (at >= 0 && sample) samples[at] = sample;
      return { ...prev, body_defaults: { ...prev.body_defaults, [key]: mapping }, body_samples: samples };
    });
  }

  function addVariable(mapping: VariableMapping, sample: string) {
    // The next free number goes in at the cursor; the body change handler then numbers everything in order.
    const fresh = String(Math.max(0, ...blanksIn(form.body_text).map(Number)) + 1);
    setForm((prev) => ({ ...prev, body_defaults: { ...prev.body_defaults, [fresh]: mapping }, body_samples: [...prev.body_samples, sample] }));
    body.current?.insertTag(fresh);
  }

  // "Draft with AI" / "Edit with AI": fills the whole form; the owner reads it and submits.
  async function draft(instruction: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const hasBody = form.body_text.trim().length > 0;
    const out = await askAiTemplate<{ template: AiTemplate; variable_defaults: VariableDefaults }>(
      '/api/whatsapp/templates/ai',
      hasBody
        ? { mode: 'refine', instruction, current: { name: form.name, category: form.category, language: form.language, header_content: form.header_format === 'text' ? form.header_content : '', body_text: form.body_text, footer_text: form.footer_text, buttons: form.buttons, variable_defaults: form.body_defaults, sample_values: { body: form.body_samples }, locked: !!editingId } }
        : { mode: 'create', prompt: instruction },
    );
    if (!out.ok) return out;
    const a = out.data.template;
    setForm((prev) => ({
      ...prev,
      // A template already with Meta keeps its name, category and language.
      ...(editingId ? {} : { name: a.name, category: a.category, language: a.language }),
      ...(a.header_type === 'text' ? { header_format: 'text' as HeaderFormat, header_content: a.header_content ?? '' } : prev.header_format === 'text' || prev.header_format === 'none' ? { header_format: 'none' as HeaderFormat, header_content: '' } : {}),
      body_text: a.body_text,
      body_samples: a.sample_values?.body ?? [],
      body_defaults: out.data.variable_defaults ?? {},
      footer_text: a.footer_text ?? '',
      buttons: a.buttons ?? [],
    }));
    return { ok: true };
  }

  function dropVariable(key: string) {
    setForm((prev) => {
      const r = removeVariable(prev.body_text, key, prev.body_defaults);
      const order = blanksIn(prev.body_text).filter((k) => k !== key);
      return { ...prev, body_text: r.body, body_defaults: r.defaults, body_samples: order.map((k) => prev.body_samples[blanksIn(prev.body_text).indexOf(k)] ?? '') };
    });
  }

  const chipName = (inner: string) => (/^\d+$/.test(inner) ? mappingLabel(form.body_defaults[inner], refs) || t('variableN', { n: inner }) : tagLabel(inner));
  const chipNames = blanksIn(form.body_text).map((k) => `${k}:${mappingLabel(form.body_defaults[k], refs)}`).join('|');

  // Body variable indices - `[1, 2, 3]` for "{{1}} {{2}} {{3}}". We
  // re-run the extractor on every render to keep the sample-value rows
  // in sync with what the user typed.
  const bodyVarCount = useMemo(
    () => extractVariableIndices(form.body_text).length,
    [form.body_text],
  );
  const headerVarCount = useMemo(
    () =>
      form.header_format === 'text'
        ? extractVariableIndices(form.header_content).length
        : 0,
    [form.header_format, form.header_content],
  );

  // Resize body_samples so it always has exactly bodyVarCount entries.
  // (We mutate via setForm in an effect so React owns the state.)
  useEffect(() => {
    setForm((prev) => {
      if (prev.body_samples.length === bodyVarCount) return prev;
      const next = prev.body_samples.slice(0, bodyVarCount);
      while (next.length < bodyVarCount) next.push('');
      return { ...prev, body_samples: next };
    });
  }, [bodyVarCount]);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !accountId) {
      setLoading(false);
      return;
    }
    fetchTemplates(accountId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user?.id, accountId]);

  async function fetchTemplates(acctId: string) {
    try {
      setLoading(true);
      setTemplates(await fetchAccountTemplates(supabase, acctId));
    } catch (err) {
      console.error('Failed to fetch templates:', err);
      toast.error(t('toastLoadFailed'));
    } finally {
      setLoading(false);
    }
  }

  function buildSubmitPayload() {
    const sample_values: TemplateSampleValues = {};
    if (form.body_samples.some((v) => v.trim())) {
      sample_values.body = form.body_samples.map((v) => v.trim());
    }
    if (form.header_format === 'text' && form.header_sample.trim()) {
      sample_values.header = [form.header_sample.trim()];
    }

    if (form.category === 'Authentication') {
      return {
        name: form.name.trim(),
        category: form.category,
        language: form.language.trim() || 'en_US',
        body_text: '',
        auth_options: { add_security_recommendation: form.auth_security, code_expiration_minutes: form.auth_minutes, otp_type: 'COPY_CODE' },
        whatsapp_config_id: hasManyNumbers && !editingId && createOnNumber ? createOnNumber : undefined,
      };
    }

    return {
      name: form.name.trim(),
      category: form.category,
      language: form.language.trim() || 'en_US',
      header_type: form.header_format === 'none' ? undefined : form.header_format,
      header_content:
        form.header_format === 'text' ? form.header_content.trim() : undefined,
      header_media_url:
        form.header_format !== 'none' && form.header_format !== 'text'
          ? form.header_media_url.trim() || undefined
          : undefined,
      body_text: form.body_text.trim(),
      variable_defaults: Object.keys(form.body_defaults).length > 0 ? form.body_defaults : undefined,
      footer_text: form.footer_text.trim() || undefined,
      buttons: form.buttons.length > 0 ? form.buttons : undefined,
      sample_values:
        Object.keys(sample_values).length > 0 ? sample_values : undefined,
      // The number to create it on (only asked for with 2+ numbers).
      whatsapp_config_id: hasManyNumbers && !editingId && createOnNumber ? createOnNumber : undefined,
    };
  }

  function openEditDraft(template: MessageTemplate) {
    openEdit(template);
    setEditingId(null);
    setDraftEditId(template);
    setCreateOnNumber(template.whatsapp_config_id ?? '');
  }

  function openEdit(template: MessageTemplate) {
    setDraftEditId(null);
    setEditingId(template.id);
    setForm({
      name: template.name,
      category: template.category,
      language: template.language || 'en_US',
      header_format: (template.header_type ?? 'none') as HeaderFormat,
      header_content: template.header_content ?? '',
      header_media_url: template.header_media_url ?? '',
      header_sample: template.sample_values?.header?.[0] ?? '',
      body_text: template.body_text,
      body_samples: template.sample_values?.body ?? [],
      body_defaults: template.variable_defaults ?? {},
      footer_text: template.footer_text ?? '',
      buttons: template.buttons ?? [],
      auth_security: template.auth_config?.add_security_recommendation ?? true,
      auth_minutes: template.auth_config?.code_expiration_minutes ?? 10,
    });
    setDialogOpen(true);
  }

  function openCreate() {
    setEditingId(null);
    setDraftEditId(null);
    // Default to the number being viewed, else the first connected one.
    setCreateOnNumber(
      activeNumber !== 'all'
        ? activeNumber
        : (waNumbers.find((n) => n.status === 'connected') ?? waNumbers[0])?.id ?? '',
    );
    setForm(emptyForm);
    setDialogOpen(true);
  }

  // The Templates table lists the templates itself and asks this component for the dialogs.
  useImperativeHandle(handle, () => ({
    openEdit: (id) => { const x = templates.find((y) => y.id === id); if (x) openEdit(x); },
    openEditDraft: (id) => { const x = templates.find((y) => y.id === id); if (x) openEditDraft(x); },
    askDelete: (id) => { const x = templates.find((y) => y.id === id); if (x) setTemplateToDelete(x); },
    retry: (id) => { const x = templates.find((y) => y.id === id); if (x) void handleRetry(x); },
    sync: () => void handleSyncFromMeta(),
    reload: () => { if (accountId) void fetchTemplates(accountId); },
  }));
  useEffect(() => {
    onState?.({ templates, loading, syncing });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates, loading, syncing]);

  // The page's "Create template" button asks for a new WhatsApp template by bumping this number.
  useEffect(() => {
    if (createSignal > 0) openCreate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createSignal]);

  async function handleSubmit() {
    if (readOnly) return;
    // AUTHENTICATION is blocked by the persistent banner + disabled
    // submit button; this is a defensive second line of defense.
    try {
      setSubmitting(true);
      const isEdit = editingId !== null;
      const url = isEdit
        ? `/api/whatsapp/templates/${editingId}`
        : '/api/whatsapp/templates/submit';
      const res = await fetch(url, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildSubmitPayload()),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data?.error || t(isEdit ? 'editFailedHttp' : 'submitFailedHttp', { status: res.status }),
        );
      }
      // Refresh first, then close - re-opening the dialog
      // immediately should not show a stale list.
      if (accountId) await fetchTemplates(accountId);
      toast.success(
        data.dry_run
          ? isEdit
            ? t('toastSaveEditDry')
            : t('toastSaveNewDry')
          : isEdit
            ? t('toastSubmitEditSuccess')
            : t('toastSubmitNewSuccess'),
      );
      // Renaming a failed draft leaves the old one behind; remove it now that the new one went through.
      if (draftEditId && (draftEditId.name !== form.name || draftEditId.language !== form.language)) {
        await fetch(`/api/whatsapp/templates/${draftEditId.id}`, { method: 'DELETE' }).catch(() => null);
        if (accountId) await fetchTemplates(accountId);
      }
      setDialogOpen(false);
      setForm(emptyForm);
      setEditingId(null);
      setDraftEditId(null);
    } catch (err) {
      console.error('Submit error:', err);
      toast.error(err instanceof Error ? err.message : t('toastSubmitFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSyncFromMeta() {
    if (!user) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/whatsapp/templates/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(activeNumber === 'all' ? {} : { whatsapp_config_id: activeNumber }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || t('syncFailedHttp', { status: res.status }));
      }
      toast.success(
        t('toastSyncCount', { total: data.total }) +
          (data.inserted || data.updated
            ? t('toastSyncDetails', { inserted: data.inserted, updated: data.updated })
            : ''),
      );
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        const preview = data.errors.slice(0, 3).map(
          (e: { name: string; language: string; message: string }) =>
            `${e.name} (${e.language})`,
        );
        const suffix =
          data.errors.length > 3 ? t('syncMoreSuffix', { count: data.errors.length - 3 }) : '';
        toast.error(t('toastSyncFailed', { preview: preview.join(', ') + suffix }));
      }
      if (data.truncated) {
        // Use error (not warning) so the message survives long
        // enough to read - sonner's `warning` auto-dismisses on
        // the same short timer as `success`.
        toast.error(
          t('toastSyncTruncated'),
          { duration: 10000 },
        );
      }
      if (accountId) await fetchTemplates(accountId);
    } catch (err) {
      console.error('Template sync error:', err);
      toast.error(err instanceof Error ? err.message : t('toastSyncError'));
    } finally {
      setSyncing(false);
    }
  }

  async function handleRetry(template: { id: string; name: string }) {
    if (retryingId) return;
    setRetryingId(template.id);
    try {
      const res = await fetch(`/api/whatsapp/templates/${template.id}/retry`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t('toastRetryFailed'));
      toast.success(t('toastRetrySuccess', { name: template.name }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('toastRetryFailed'));
    } finally {
      if (accountId) await fetchTemplates(accountId);
      setRetryingId(null);
    }
  }

  async function confirmDelete() {
    const target = templateToDelete;
    if (!target || deletingId) return;
    setDeletingId(target.id);
    try {
      // Route handler scopes the Meta delete via hsm_id (so sibling
      // language variants survive) and falls through to remove the
      // local row. Local-only rows skip the Meta call.
      const res = await fetch(`/api/whatsapp/templates/${target.id}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || t('deleteFailedHttp', { status: res.status }));
      }
      toast.success(t('toastDeleteSuccess'));
      setTemplates((prev) => prev.filter((t) => t.id !== target.id));
      setTemplateToDelete(null);
    } catch (err) {
      console.error('Delete error:', err);
      toast.error(err instanceof Error ? err.message : t('toastDeleteError'));
    } finally {
      setDeletingId(null);
    }
  }

  // The patch type unions every field across button variants. The
  // conditional rendering below ensures only fields valid for the
  // current button's `type` reach this function, so the runtime
  // assertion + per-type spread preserves discriminated-union
  // invariants without forcing every call site to thread the type
  // through generics (which TS can't infer from a partial literal).
  type ButtonPatch = {
    text?: string;
    url?: string;
    phone_number?: string;
    example?: string;
  };
  function updateButton(index: number, patch: ButtonPatch) {
    setForm((prev) => {
      const current = prev.buttons[index];
      if (!current) return prev;
      const next = [...prev.buttons];
      // Per-variant spread keeps the discriminant pinned. Switch
      // exhaustiveness is enforced by TypeScript.
      switch (current.type) {
        case 'QUICK_REPLY':
          next[index] = {
            ...current,
            ...(patch.text !== undefined && { text: patch.text }),
          };
          break;
        case 'URL':
          next[index] = {
            ...current,
            ...(patch.text !== undefined && { text: patch.text }),
            ...(patch.url !== undefined && { url: patch.url }),
            ...(patch.example !== undefined && { example: patch.example }),
          };
          break;
        case 'PHONE_NUMBER':
          next[index] = {
            ...current,
            ...(patch.text !== undefined && { text: patch.text }),
            ...(patch.phone_number !== undefined && {
              phone_number: patch.phone_number,
            }),
          };
          break;
        case 'COPY_CODE':
          next[index] = {
            ...current,
            ...(patch.text !== undefined && { text: patch.text }),
            ...(patch.example !== undefined && { example: patch.example }),
          };
          break;
      }
      return { ...prev, buttons: next };
    });
  }

  function changeButtonType(index: number, type: TemplateButton['type']) {
    setForm((prev) => {
      const next = [...prev.buttons];
      next[index] = emptyButton(type);
      return { ...prev, buttons: next };
    });
  }

  function removeButton(index: number) {
    setForm((prev) => ({
      ...prev,
      buttons: prev.buttons.filter((_, i) => i !== index),
    }));
  }

  function addButton() {
    if (form.buttons.length >= TEMPLATE_LIMITS.maxButtonsTotal) return;
    setForm((prev) => ({
      ...prev,
      buttons: [...prev.buttons, emptyButton('QUICK_REPLY')],
    }));
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  const headerNeedsMedia =
    form.header_format !== 'none' && form.header_format !== 'text';
  const headerMediaKind: MediaHeaderKind | null = isMediaHeaderKind(
    form.header_format,
  )
    ? form.header_format
    : null;

  // Per-kind copy for the file picker. Kept as explicit key maps (not
  // `t(\`upload${kind}\`)`) so the catalogue scanner can see every key.
  const uploadLabelKey = {
    image: 'uploadImage',
    video: 'uploadVideo',
    document: 'uploadDocument',
  } as const;
  const uploadHintKey = {
    image: 'uploadHint',
    video: 'uploadHintVideo',
    document: 'uploadHintDocument',
  } as const;
  const invalidTypeKey = {
    image: 'toastInvalidImage',
    video: 'toastInvalidVideo',
    document: 'toastInvalidDocument',
  } as const;

  async function handleHeaderMediaFile(file: File, kind: MediaHeaderKind) {
    if (!MEDIA_HEADER_SPECS[kind].mimeTypes.includes(file.type)) {
      toast.error(t(invalidTypeKey[kind]));
      return;
    }
    // The upload lands in the chat-media bucket, whose 16 MB ceiling is
    // below Meta's 100 MB document cap - so this is the bucket-side
    // limit, not Meta's. A larger document can still be pasted as a link.
    const maxBytes = MEDIA_MAX_BYTES_BY_KIND[kind];
    if (file.size > maxBytes) {
      toast.error(
        t('toastMediaTooLarge', {
          size: (file.size / 1024 / 1024).toFixed(1),
          max: Math.round(maxBytes / 1024 / 1024),
        }),
      );
      return;
    }
    setUploadingHeader(true);
    try {
      const { publicUrl } = await uploadAccountMedia('chat-media', file);
      setForm((f) => ({ ...f, header_media_url: publicUrl }));
      toast.success(t('toastUploadSuccess'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('toastUploadFailed'));
    } finally {
      setUploadingHeader(false);
    }
  }

  return (
    <section className="animate-in fade-in-50 space-y-4 duration-200">
      {!headless && (
      <>
      {embedded ? (
        <div className="flex justify-end">
          <Button variant="outline" onClick={handleSyncFromMeta} disabled={syncing} title={t('syncTitle')}>
            <RefreshCw className={`size-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? t('syncing') : t('syncFromMeta')}
          </Button>
        </div>
      ) : (
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={handleSyncFromMeta}
              disabled={syncing}
              title={t('syncTitle')}
            >
              <RefreshCw className={`size-4 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? t('syncing') : t('syncFromMeta')}
            </Button>
            <Button onClick={openCreate}>
              <Plus className="size-4" />
              {t('newTemplate')}
            </Button>
          </div>
        }
      />
      )}

      {hasManyNumbers && (
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={t('numberFilterLabel')}>
          {[{ id: 'all', name: t('allNumbers') }, ...waNumbers.map((n) => ({ id: n.id, name: connectionName(n) }))].map((o) => (
            <button
              key={o.id}
              type="button"
              role="tab"
              aria-selected={activeNumber === o.id}
              onClick={() => setNumberFilter(o.id)}
              className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                activeNumber === o.id
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {o.name}
            </button>
          ))}
        </div>
      )}

      {visibleTemplates.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <p className="text-muted-foreground text-sm">{t('noTemplates')}</p>
            <p className="text-muted-foreground text-xs mt-1">
              {t('createFirst')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {visibleTemplates.map((template) => {
            const statusKey = template.status || 'DRAFT';
            const status = templateStatusConfig[statusKey];
            return (
              <Card key={template.id}>
                <CardContent className="flex items-start justify-between pt-4">
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-medium text-foreground">{template.name}</h3>
                      <Badge
                        className={`text-xs border ${categoryColors[template.category] || ''}`}
                      >
                        {categoryLabel(template.category)}
                      </Badge>
                      <Badge className={`text-xs border ${status.classes}`}>
                        {status.label}
                      </Badge>
                      {template.language && (
                        <span className="text-xs text-muted-foreground uppercase">
                          {template.language}
                        </span>
                      )}
                      {hasManyNumbers && activeNumber === 'all' && numberLabel(template.whatsapp_config_id) && (
                        <span className="text-xs text-muted-foreground">· {numberLabel(template.whatsapp_config_id)}</span>
                      )}
                      {template.quality_score && (
                        <span
                          className={`text-[10px] uppercase font-medium ${
                            template.quality_score === 'GREEN'
                              ? 'text-emerald-400'
                              : template.quality_score === 'YELLOW'
                                ? 'text-yellow-400'
                                : 'text-red-400'
                          }`}
                          title={t('qualityScoreTitle')}
                        >
                          {template.quality_score}
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground line-clamp-2">
                      {template.body_text}
                    </p>
                    {template.footer_text && (
                      <p className="text-xs text-muted-foreground italic">
                        {template.footer_text}
                      </p>
                    )}
                    {(template.rejection_reason || template.submission_error) && (
                      <div className="flex items-start gap-1.5 text-xs text-red-400 bg-red-950/20 border border-red-900/40 rounded px-2 py-1.5">
                        <AlertCircle className="size-3.5 mt-0.5 shrink-0" />
                        <span>
                          {template.rejection_reason || template.submission_error}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0 ml-2">
                    {statusKey === 'APPROVED' && template.category !== 'Authentication' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openEdit(template)}
                        title={t('editTitle')}
                        aria-label={t('editLabel')}
                        className="text-muted-foreground hover:text-primary hover:bg-primary/10 h-8 px-2"
                      >
                        <Pencil className="size-3.5" />
                        {t('edit')}
                      </Button>
                    )}
                    {statusKey === 'PENDING' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openEdit(template)}
                        className="text-muted-foreground hover:text-primary hover:bg-primary/10 h-8 px-2"
                      >
                        <Eye className="size-3.5" />
                        {t('view')}
                      </Button>
                    )}
                    {canRetryTemplate(template) && !template.meta_template_id && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openEditDraft(template)}
                        title={t('editTitle')}
                        aria-label={t('editLabel')}
                        className="text-muted-foreground hover:text-primary hover:bg-primary/10 h-8 px-2"
                      >
                        <Pencil className="size-3.5" />
                        {t('edit')}
                      </Button>
                    )}
                    {canRetryTemplate(template) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleRetry(template)}
                        disabled={retryingId === template.id}
                        title={t('retryTitle')}
                        className="text-muted-foreground hover:text-primary hover:bg-primary/10 h-8 px-2"
                      >
                        {retryingId === template.id ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="size-3.5" />
                        )}
                        {t('retry')}
                      </Button>
                    )}
                    {(statusKey === 'REJECTED' || statusKey === 'PAUSED') && !canRetryTemplate(template) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openEdit(template)}
                        title={t('resubmitTitle')}
                        aria-label={t('resubmitLabel')}
                        className="text-muted-foreground hover:text-primary hover:bg-primary/10 h-8 px-2"
                      >
                        <RotateCcw className="size-3.5" />
                        {t('resubmit')}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setTemplateToDelete(template)}
                      disabled={deletingId === template.id}
                      aria-label={
                        template.meta_template_id
                          ? t('deleteMetaLocallyAria')
                          : t('deleteLocallyAria')
                      }
                      title={
                        template.meta_template_id
                          ? t('deleteMetaLocallyTitle')
                          : t('deleteLocallyTitle')
                      }
                      className="text-muted-foreground hover:text-red-400 hover:bg-red-950/30 h-8 w-8"
                    >
                      {deletingId === template.id ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Trash2 className="size-4" />
                      )}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      </>
      )}

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setEditingId(null);
            setDraftEditId(null);
            setForm(emptyForm);
          }
        }}
      >
        <DialogContent className="bg-popover border-border sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">
              {readOnly ? t('dialogViewTitle') : editingId || draftEditId ? t('dialogEditTitle') : t('dialogNewTitle')}
            </DialogTitle>
            {showApi && !readOnly ? (
              <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => setApiOpen(true)}>
                <Code2 className="size-4" /> {tHub('useViaApi')}
              </Button>
            ) : null}
            <DialogDescription className="text-muted-foreground">
              {readOnly
                ? t('pendingReviewNote')
                : editingId
                ? t('dialogEditDesc')
                : t('dialogNewDesc')}
            </DialogDescription>
          </DialogHeader>

          {form.category !== 'Authentication' && !readOnly && (
            <AiDraftBox
              hasContent={form.body_text.trim().length > 0}
              placeholder={form.body_text.trim() ? tAi('aiEditPlaceholder') : tAi('aiWhatsappPlaceholder')}
              run={draft}
            />
          )}

          {hasManyNumbers && !editingId && (
            <div className="space-y-2">
              <Label className="text-muted-foreground">{t('createOnNumber')}</Label>
              <Select value={createOnNumber} onValueChange={(v) => setCreateOnNumber(v ?? '')}>
                <SelectTrigger className="w-full bg-muted border-border text-foreground">
                  <SelectValue placeholder={t('createOnNumber')} />
                </SelectTrigger>
                <SelectContent className="bg-popover border-border">
                  {waNumbers.map((n) => (
                    <SelectItem key={n.id} value={n.id} className="text-popover-foreground focus:bg-muted focus:text-popover-foreground">
                      {connectionName(n)}
                      {n.display_phone_number && connectionName(n) !== n.display_phone_number ? ` · ${n.display_phone_number}` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">{t('createOnNumberHint')}</p>
            </div>
          )}

          <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label className="text-muted-foreground">{t('templateName')}</Label>
              <Input
                placeholder={t('namePlaceholder')}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                disabled={editingId !== null}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground disabled:opacity-60 disabled:cursor-not-allowed"
              />
              <p className="text-[11px] text-muted-foreground">
                {editingId
                  ? t('nameFixed')
                  : t('nameHint')}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-muted-foreground">{t('category')}</Label>
                <Select
                  value={form.category}
                  onValueChange={(val) =>
                    setForm({
                      ...form,
                      category: val as MessageTemplate['category'],
                    })
                  }
                  disabled={categoryLocked}
                >
                  <SelectTrigger className="w-full bg-muted border-border text-foreground">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-popover border-border">
                    {CATEGORIES.map((cat) => (
                      <SelectItem
                        key={cat}
                        value={cat}
                        className="text-popover-foreground focus:bg-muted focus:text-popover-foreground"
                      >
                        {categoryLabel(cat)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {categoryLocked && (
                  <p className="text-[11px] text-muted-foreground">
                    {t('categoryFixed')}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label className="text-muted-foreground">{t('language')}</Label>
                <Input
                  list="template-language-codes"
                  placeholder="en_US"
                  value={form.language}
                  onChange={(e) =>
                    setForm({ ...form, language: e.target.value })
                  }
                  disabled={editingId !== null}
                  className="bg-muted border-border text-foreground placeholder:text-muted-foreground disabled:opacity-60 disabled:cursor-not-allowed"
                />
                <datalist id="template-language-codes">
                  {COMMON_LANGUAGE_CODES.map((code) => (
                    <option key={code} value={code} />
                  ))}
                </datalist>
                <p className="text-[11px] text-muted-foreground">
                  {editingId ? (
                    t('langFixed')
                  ) : (
                    <span>{t.rich('langHint', { code: (chunks) => <code>{chunks}</code> })}</span>
                  )}
                </p>
              </div>
            </div>

            {form.category === 'Authentication' ? (
              <div className="space-y-4 rounded-lg border border-border bg-muted/40 p-4">
                <div className="space-y-1">
                  <Label className="text-muted-foreground">{t('authPreviewLabel')}</Label>
                  <p className="rounded-md bg-background px-3 py-2 text-sm">
                    123456 {t('authPreviewBody')}
                    {form.auth_security ? ` ${t('authPreviewSecurity')}` : ''}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{t('authFixedHint')}</p>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.auth_security}
                    onChange={(e) => setForm({ ...form, auth_security: e.target.checked })}
                  />
                  {t('authSecurityToggle')}
                </label>
                <div className="space-y-2">
                  <Label className="text-muted-foreground">{t('authExpiry')}</Label>
                  <Input
                    type="number"
                    min={1}
                    max={90}
                    value={form.auth_minutes}
                    onChange={(e) => setForm({ ...form, auth_minutes: Math.max(1, Math.min(90, Number(e.target.value) || 10)) })}
                    className="w-32 bg-muted border-border text-foreground"
                  />
                  <p className="text-[11px] text-muted-foreground">{t('authExpiryHint')}</p>
                </div>
                <p className="text-xs text-muted-foreground">{t('authButtonHint')}</p>
              </div>
            ) : (
              <>
            <div className="space-y-2">
              <Label className="text-muted-foreground">{t('header')}</Label>
              <Select
                value={form.header_format}
                onValueChange={(val) =>
                  // Preserve header_content, header_media_url, and
                  // header_sample across format switches. The submit
                  // payload builder only reads the field that matches
                  // the active format, so an orphan value on a hidden
                  // field is harmless - and keeping it lets the user
                  // switch formats to compare without losing typing.
                  setForm({
                    ...form,
                    header_format: (val || 'none') as HeaderFormat,
                  })
                }
              >
                <SelectTrigger className="w-full bg-muted border-border text-foreground">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-popover border-border">
                  {HEADER_FORMATS.map((type) => (
                    <SelectItem
                      key={type}
                      value={type}
                      className="text-popover-foreground focus:bg-muted focus:text-popover-foreground"
                    >
                      {type === 'none'
                        ? t('headerNone')
                        : type === 'text'
                          ? t('headerText')
                          : type === 'image'
                            ? t('headerImage')
                            : type === 'video'
                              ? t('headerVideo')
                              : t('headerDocument')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {form.header_format === 'text' && (
                <div className="space-y-2 mt-2">
                  <Input
                    id="template-header-text"
                    aria-label={t('headerTextLabel')}
                    placeholder={t.raw('headerTextPlaceholder')}
                    value={form.header_content}
                    onChange={(e) =>
                      setForm({ ...form, header_content: e.target.value })
                    }
                    maxLength={TEMPLATE_LIMITS.headerTextMaxLength}
                    className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
                  />
                  {headerVarCount > 0 && (
                    <Input
                      id="template-header-sample"
                      aria-label={t('headerSampleAria')}
                      placeholder={t.raw('headerSamplePlaceholder')}
                      value={form.header_sample}
                      onChange={(e) =>
                        setForm({ ...form, header_sample: e.target.value })
                      }
                      className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
                    />
                  )}
                </div>
              )}

              {headerNeedsMedia && (
                <div className="space-y-2 mt-2">
                  {form.header_format === 'image' ? (
                    // Meta only accepts JPEG and PNG for an image header.
                    <ImagePicker
                      shape="wide"
                      allowedTypes={MEDIA_HEADER_SPECS.image.mimeTypes}
                      value={form.header_media_url || null}
                      onChange={(url) => setForm((f) => ({ ...f, header_media_url: url ?? '' }))}
                    />
                  ) : (
                    <>
                  {headerMediaKind && (
                          <div className="flex items-center gap-2">
                            <input
                              ref={headerFileRef}
                              type="file"
                              accept={MEDIA_HEADER_SPECS[headerMediaKind].mimeTypes.join(',')}
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) void handleHeaderMediaFile(f, headerMediaKind);
                                e.target.value = '';
                              }}
                            />
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={uploadingHeader}
                              onClick={() => headerFileRef.current?.click()}
                            >
                              {uploadingHeader ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Upload className="h-3.5 w-3.5" />
                              )}
                              {t(uploadLabelKey[headerMediaKind])}
                            </Button>
                            <span className="text-[11px] text-muted-foreground">
                              {t(uploadHintKey[headerMediaKind])}
                            </span>
                          </div>
                        )}
                        <Input
                          placeholder={t('mediaUrlPlaceholder', { format: form.header_format })}
                          value={form.header_media_url}
                          onChange={(e) =>
                            setForm({ ...form, header_media_url: e.target.value })
                          }
                          className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
                        />
                    </>
                  )}
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    {form.header_format === 'image'
                      ? t('imageHint')
                      : t('mediaHint')}
                    {form.header_format === 'video' &&
                      t('videoHint')}
                    {form.header_format === 'document' &&
                      t('documentHint')}
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">{t('bodyText')}</Label>
              <ChipTextEditor
                handleRef={body}
                rows={4}
                value={form.body_text}
                maxLength={TEMPLATE_LIMITS.bodyMaxLength}
                placeholder={t.raw('bodyPlaceholder')}
                onChange={onBodyChange}
                label={chipName}
                labelKey={chipNames}
                onChipClick={(_pos, inner) => /^\d+$/.test(inner) && setChipEdit(inner)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">
                  {t.raw('bodyHint')}
                </p>
                <div className="flex items-center gap-1.5">
                  <WhatsAppPersonalize utility={form.category === 'Utility'} fields={refFields} tags={refTags} onPick={addVariable} />
                  <AiTextAssist endpoint="/api/whatsapp/templates/ai" getText={() => form.body_text} onApply={onBodyChange} disabled={!form.body_text.trim()} />
                </div>
              </div>

              <VariablesList
                blanks={blanksIn(form.body_text)}
                defaults={form.body_defaults}
                samples={form.body_samples}
                refs={refs}
                fields={refFields}
                tags={refTags}
                onSample={(i, v) => setForm((prev) => { const next = [...prev.body_samples]; next[i] = v; return { ...prev, body_samples: next }; })}
                onChoose={chooseVariable}
                onRemove={dropVariable}
              />
              <WhatsAppVariableDialog
                open={chipEdit !== null}
                onOpenChange={(o) => !o && setChipEdit(null)}
                initial={chipEdit ? form.body_defaults[chipEdit] : undefined}
                fields={refFields}
                tags={refTags}
                title={t('variableEditTitle', { var: chipEdit ? `{{${chipEdit}}}` : '' })}
                saveLabel={t('variableSave')}
                onSave={(m, sm) => chipEdit && chooseVariable(chipEdit, m, sm)}
              />
            </div>

            <div className="space-y-2">
              <Label className="text-muted-foreground">{t('footer')}</Label>
              <Input
                placeholder={t('footerPlaceholder')}
                value={form.footer_text}
                onChange={(e) =>
                  setForm({ ...form, footer_text: e.target.value })
                }
                maxLength={TEMPLATE_LIMITS.footerMaxLength}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-muted-foreground">{t('buttons')}</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addButton}
                  disabled={form.buttons.length >= TEMPLATE_LIMITS.maxButtonsTotal}
                  className="border-border bg-transparent text-muted-foreground hover:bg-muted h-7 text-xs"
                >
                  <Plus className="size-3" />
                  {t('addButton')}
                </Button>
              </div>
              {form.buttons.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">
                  {t('buttonsLimit', { max: TEMPLATE_LIMITS.maxButtonsTotal })}
                </p>
              ) : (
                <div className="space-y-2">
                  {form.buttons.map((btn, i) => (
                    <div
                      key={i}
                      className="space-y-2 rounded border border-border bg-muted/50 p-2"
                    >
                      <div className="flex items-center gap-2">
                        <Select
                          value={btn.type}
                          onValueChange={(val) => {
                            // Same null guard as the Header Select
                            // (per PR 148): @base-ui Select fires
                            // onValueChange(null) on deselect.
                            if (!val) return;
                            changeButtonType(i, val as TemplateButton['type']);
                          }}
                        >
                          <SelectTrigger className="w-40 bg-muted border-border text-foreground h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="bg-popover border-border">
                            <SelectItem
                              value="QUICK_REPLY"
                              className="text-popover-foreground focus:bg-muted focus:text-popover-foreground"
                            >
                              {t('btnQuickReply')}
                            </SelectItem>
                            <SelectItem
                              value="URL"
                              className="text-popover-foreground focus:bg-muted focus:text-popover-foreground"
                            >
                              {t('btnUrl')}
                            </SelectItem>
                            <SelectItem
                              value="PHONE_NUMBER"
                              className="text-popover-foreground focus:bg-muted focus:text-popover-foreground"
                            >
                              {t('btnPhone')}
                            </SelectItem>
                            <SelectItem
                              value="COPY_CODE"
                              className="text-popover-foreground focus:bg-muted focus:text-popover-foreground"
                            >
                              {t('btnCopyCode')}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                        <Input
                          placeholder={t('btnLabelPlaceholder')}
                          value={btn.text}
                          maxLength={TEMPLATE_LIMITS.buttonTextMaxLength}
                          onChange={(e) =>
                            updateButton(i, { text: e.target.value })
                          }
                          className="flex-1 bg-muted border-border text-foreground placeholder:text-muted-foreground h-8 text-xs"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => removeButton(i)}
                          className="text-muted-foreground hover:text-red-400 hover:bg-red-950/30 size-7"
                        >
                          <X className="size-3.5" />
                        </Button>
                      </div>
                      {btn.type === 'URL' && (
                        <div className="space-y-1 pl-1">
                          <Input
                            placeholder={t.raw('urlPlaceholder')}
                            value={btn.url}
                            onChange={(e) =>
                              updateButton(i, { url: e.target.value })
                            }
                            className="bg-muted border-border text-foreground placeholder:text-muted-foreground h-8 text-xs"
                          />
                          {extractVariableIndices(btn.url).length > 0 && (
                            <Input
                              placeholder={t.raw('urlSamplePlaceholder')}
                              value={btn.example ?? ''}
                              onChange={(e) =>
                                updateButton(i, { example: e.target.value })
                              }
                              className="bg-muted border-border text-foreground placeholder:text-muted-foreground h-8 text-xs"
                            />
                          )}
                        </div>
                      )}
                      {btn.type === 'PHONE_NUMBER' && (
                        <Input
                          placeholder={t('phonePlaceholder')}
                          value={btn.phone_number}
                          onChange={(e) =>
                            updateButton(i, { phone_number: e.target.value })
                          }
                          className="bg-muted border-border text-foreground placeholder:text-muted-foreground h-8 text-xs"
                        />
                      )}
                      {btn.type === 'COPY_CODE' && (
                        <Input
                          placeholder={t('codePlaceholder')}
                          value={btn.example}
                          onChange={(e) =>
                            updateButton(i, { example: e.target.value })
                          }
                          className="bg-muted border-border text-foreground placeholder:text-muted-foreground h-8 text-xs"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
              </>
            )}
          </div>
          </fieldset>

          <DialogFooter className="sticky -bottom-4 z-10 bg-popover border-border">
            <Button
              variant="outline"
              onClick={() => setDialogOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {readOnly ? t('close') : t('cancel')}
            </Button>
            {readOnly ? null : <Button
              onClick={handleSubmit}
              disabled={submitting || (hasManyNumbers && !editingId && !createOnNumber)}
              className="bg-primary hover:bg-primary/90 text-primary-foreground"
            >
              {submitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {editingId ? t('saving') : t('submitting')}
                </>
              ) : editingId ? (
                t('saveResubmit')
              ) : (
                t('submitApproval')
              )}
            </Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <UseViaApi open={apiOpen} onOpenChange={setApiOpen} template={apiTemplate ? { channel: 'whatsapp', id: apiTemplate.id, name: apiTemplate.name, language: apiTemplate.language, body: apiTemplate.body_text } : null} />

      {/* Confirm-delete dialog. Surfacing the meta_template_id case
          separately so users understand a real Meta delete is happening,
          not just a local cleanup. */}
      <Dialog
        open={templateToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setTemplateToDelete(null);
        }}
      >
        <DialogContent className="bg-popover border-border sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">{t('deleteDialogTitle')}</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {templateToDelete?.meta_template_id
                ? t('deleteMetaDesc', { name: templateToDelete.name })
                : t('deleteLocalDesc', { name: templateToDelete?.name || '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="bg-popover border-border">
            <Button
              variant="outline"
              onClick={() => setTemplateToDelete(null)}
              disabled={deletingId !== null}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              onClick={confirmDelete}
              disabled={deletingId !== null}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {deletingId !== null ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t('deleting')}
                </>
              ) : (
                t('delete')
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
