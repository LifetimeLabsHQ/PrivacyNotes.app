/**
 * The identity and persona forms, loaded as one lazy chunk: the two share
 * almost every import, and two separate lazy entries made the build split a
 * shared chunk onto the boot path. Spec: docs/contrib/personas.md (section 10)
 */
export { IdentityForm, IdentityViewBody } from './IdentityForm';
export { PersonaForm } from './PersonaForm';
export { PersonaViewBody } from './PersonaView';
