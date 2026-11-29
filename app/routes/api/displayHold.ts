import type { Route } from './+types/displayHold';
import { resolveAccess, setDisplayHold } from '~/lib/access.server';
import { DomainError } from '~/lib/errors';

/** The display sets its own hold time from its screen menu. */
export async function action({ request, params: { linkId } }: Route.ActionArgs) {
  const link = await resolveAccess(request, linkId, 'DISPLAY');
  if (!link) return new Response(null, { status: 403 });
  const seconds = Number((await request.formData()).get('holdSeconds'));
  try {
    await setDisplayHold(link.competitionId, link.id, seconds);
  } catch (error) {
    if (error instanceof DomainError) return new Response(null, { status: 400 });
    throw error;
  }
  return new Response(null, { status: 204 });
}
