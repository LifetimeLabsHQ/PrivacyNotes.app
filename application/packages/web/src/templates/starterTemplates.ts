/**
 * Optional 1-click starter templates shown only when the user has zero
 * templates (never pre-seeded into vaults automatically).
 * Lazy-loaded inside `TemplatesModal.tsx`.
 * Spec: docs/internal/specs/templates.md (section 5.2)
 */
import type { TemplateTargetType } from './templateMeta';

export interface StarterTemplateDef {
  id: string;
  nameKey: string;
  descKey: string;
  targetType: TemplateTargetType;
  defaultTitle: string;
  tags: string[];
  body: string;
}

export const STARTER_TEMPLATES: readonly StarterTemplateDef[] = [
  {
    id: 'meeting',
    nameKey: 'notes:templates.starter.meetingName',
    descKey: 'notes:templates.starter.meetingDesc',
    targetType: 'note',
    defaultTitle: '{{ask:Meeting topic}} - {{date:YYYY-MM-DD}}',
    tags: ['meeting'],
    body: [
      '**Date:** {{date}} {{time}}',
      '**Attendees:** {{cursor}}',
      '',
      '## Agenda',
      '- ',
      '',
      '## Notes',
      '- ',
      '',
      '## Action items',
      '- [ ] Share recap by {{date+1d:MMM D}}',
    ].join('\n'),
  },
  {
    id: 'weekly',
    nameKey: 'shell:calendar.seedWeeklyReview',
    descKey: 'notes:templates.starter.weeklyDesc',
    targetType: 'journal',
    defaultTitle: 'Weekly review {{week}}',
    tags: ['review'],
    body: [
      '**Week:** {{bow}} - {{eow}}',
      '',
      '## Wins',
      '1. {{cursor}}',
      '2. ',
      '3. ',
      '',
      '## What slowed me down',
      '- ',
      '',
      '## Top 3 priorities next week',
      '- [ ] ',
      '- [ ] ',
      '- [ ] ',
    ].join('\n'),
  },
  {
    id: 'packing',
    nameKey: 'notes:templates.starter.packingName',
    descKey: 'notes:templates.starter.packingDesc',
    targetType: 'task',
    defaultTitle: 'Packing list - {{ask:Trip destination}}',
    tags: ['travel'],
    body: [
      '## Essentials',
      '- [ ] Passport / ID',
      '- [ ] Phone + charger',
      '- [ ] Wallet & cards',
      '- [ ] Medications',
      '',
      '## Clothes',
      '- [ ] {{cursor}}',
    ].join('\n'),
  },
];
