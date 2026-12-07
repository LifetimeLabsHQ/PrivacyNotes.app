/**
 * The persona picture for parts on the boot path (the login form and view):
 * its drawing code loads only when a picture shows, as in list rows.
 * Spec: docs/contrib/personas.md (section 7.3)
 */
import { lazy, Suspense, type ComponentProps } from 'react';

const PersonaAvatar = lazy(() => import('./PersonaAvatar').then((m) => ({ default: m.PersonaAvatar })));

export function PersonaAvatarLazy(props: ComponentProps<typeof PersonaAvatar>) {
  return (
    <Suspense fallback={<span aria-hidden="true" className="inline-block shrink-0" style={{ width: props.size, height: props.size }} />}>
      <PersonaAvatar {...props} />
    </Suspense>
  );
}
