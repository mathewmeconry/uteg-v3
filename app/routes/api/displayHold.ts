import type { Route } from './+types/displayHold';
import { resolveAccess, setDisplayHold } from '~/lib/access.server';
import { DomainError } from '~/lib/errors';

/** The display sets its own hold time from its screen menu. */
export async function action({ request, params: { linkId } }: Route.ActionArgs) {
  const link = await resolveAccess(request, linkId, 'DISPLAY');
  if (!link) return new Response(null, { status: 403 });
  const formData = await request.formData().catch(() => null);
  if (!formData) return new Response(null, { status: 400 });
  try {
    await setDisplayHold(link.competitionId, link.id, Number(formData.get('holdSeconds')));
  } catch (error) {
    if (error instanceof DomainError) return new Response(null, { status: 400 });
    throw error;
  }
  return new Response(null, { status: 204 });
}
