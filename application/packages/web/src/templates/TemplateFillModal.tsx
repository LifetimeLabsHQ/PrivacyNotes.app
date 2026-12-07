import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardText } from '../icons';
import { Button, Modal, ModalFooter, SETTINGS_TRACK, Select, TextField, settingsSegClass } from '../ui';
import type { TemplatePrompt } from './templateEngine';

export interface TemplateFillModalProps {
  templateName: string;
  mode: 'create' | 'insert';
  prompts: readonly TemplatePrompt[];
  onSubmit: (answers: Record<string, string>) => void;
  onCancel: () => void;
}

/**
 * Single-step fill-in dialog shown only when a template uses inline prompt
 * tokens (`{{ask:...}}`, `{{pick:...}}`, `{{ask-date:...}}`, `{{ask-time:...}}`,
 * `{{ask-num:...}}`). Deduplicated prompts are collected once and applied across
 * both title and body.
 * Spec: docs/internal/specs/templates.md (section 4.2)
 */
export function TemplateFillModal({
  templateName,
  mode,
  prompts,
  onSubmit,
  onCancel,
}: TemplateFillModalProps) {
  const { t } = useTranslation('notes');
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(prompts.map((p) => [p.key, p.defaultValue])),
  );

  const setField = (key: string, next: string) => {
    setValues((prev) => ({ ...prev, [key]: next }));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(values);
  };

  return (
    <Modal
      onClose={onCancel}
      title={templateName || t('templates.fillTitle')}
      icon={<ClipboardText />}
      className="max-w-md p-6"
      layer="z-[60]"
    >
      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        <div className="max-h-[60vh] space-y-3 overflow-y-auto pe-0.5">
          {prompts.map((prompt, idx) => {
            const val = values[prompt.key] ?? '';
            if (prompt.kind === 'pick' && prompt.options) {
              if (prompt.options.length <= 5) {
                return (
                  <div key={prompt.key} className="min-w-0">
                    <p className="mb-1 text-small font-medium text-pn-muted" dir="auto">{prompt.label}</p>
                    <div className={`${SETTINGS_TRACK} flex flex-wrap gap-1`} role="radiogroup" aria-label={prompt.label}>
                      {prompt.options.map((opt) => {
                        const on = val === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            autoFocus={idx === 0 && on}
                            onClick={() => setField(prompt.key, opt)}
                            className={`flex-1 min-w-fit ${settingsSegClass(on)}`}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              }
              return (
                <div key={prompt.key} className="min-w-0">
                  <label className="mb-1 block text-small font-medium text-pn-muted" dir="auto">
                    {prompt.label}
                  </label>
                  <Select
                    autoFocus={idx === 0}
                    value={val}
                    onChange={(e) => setField(prompt.key, e.target.value)}
                    className="w-full"
                  >
                    {prompt.options.map((opt) => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </Select>
                </div>
              );
            }

            const inputType = prompt.kind === 'date'
              ? 'date'
              : prompt.kind === 'time'
                ? 'time'
                : prompt.kind === 'number'
                  ? 'number'
                  : 'text';

            return (
              <TextField
                key={prompt.key}
                label={prompt.label}
                type={inputType}
                autoFocus={idx === 0}
                value={val}
                onChange={(e) => setField(prompt.key, e.target.value)}
              />
            );
          })}
        </div>

        <ModalFooter>
          <Button action="cancel" onClick={onCancel} />
          <Button action={mode === 'create' ? 'create' : 'apply'} type="submit">
            {mode === 'create' ? t('common:actions.create') : t('media:pdfEdit.insertIntoNote')}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
