// Decisions of the "Keep editing / Leave without saving" guard, kept pure so they
// can be tested without React or the router. `ui/LeaveGuard.tsx` applies the effects.
//
//  - A blocked navigation opens the dialog; a screen already on its way out ignores it.
//  - Keep editing only closes the dialog. Nothing else changes, so every field keeps its value.
//  - Leave releases the guard and repeats the blocked navigation exactly once, whatever
//    is tapped afterwards.
//  - allow() releases the guard for a deliberate navigation after a confirmed save and
//    says whether that navigation may still happen: never once the user has chosen to leave.
//  - clean (the form matches what is saved again) re-arms a guard that allow() released,
//    unless the screen is leaving.

export type LeaveState = { blocked: boolean; released: boolean; leaving: boolean };
export type LeaveEvent = 'blocked' | 'keep' | 'leave' | 'allow' | 'clean';
/** release: stop preventing removal now · repeat: re-dispatch the blocked navigation · proceed: the caller may navigate. */
export type LeaveEffect = 'release' | 'repeat' | 'proceed';
export const LEAVE_IDLE: LeaveState = { blocked: false, released: false, leaving: false };

export function leaveStep(state: LeaveState, event: LeaveEvent): { state: LeaveState; effects: LeaveEffect[] } {
  const same = { state, effects: [] as LeaveEffect[] };
  switch (event) {
    case 'blocked':
      return state.leaving || state.released ? same : { state: { ...state, blocked: true }, effects: [] };
    case 'keep':
      return state.blocked ? { state: { ...state, blocked: false }, effects: [] } : same;
    case 'leave':
      if (!state.blocked || state.leaving) return same; // one navigation only, even on a double tap
      return { state: { blocked: false, released: true, leaving: true }, effects: ['release', 'repeat'] };
    case 'allow':
      if (state.leaving) return same; // the user already left this screen: never navigate it twice
      return { state: { blocked: false, released: true, leaving: false }, effects: ['release', 'proceed'] };
    case 'clean':
      return state.released && !state.leaving ? { state: { ...state, released: false }, effects: [] } : same;
  }
}
