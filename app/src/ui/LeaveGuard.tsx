import { useEffect, useId, useRef, useState } from 'react';
import { Modal, StyleSheet, View } from 'react-native';
import { usePreventRemove } from 'expo-router';
import { Button, T, useReducedMotion } from './components.tsx';
import { color, radius, space, CONTENT_MAX } from './theme.ts';
import { LEAVE_IDLE, leaveStep, type LeaveEvent, type LeaveState } from '../domain/leave.ts';

/**
 * Guards an editor screen with unsaved changes. Any attempt to remove the screen
 * through the router — header Back, browser Back, Android hardware/gesture Back,
 * or an in-app back/replace — is held and the user chooses:
 *  - Keep editing: nothing changes; every field keeps its exact value.
 *  - Leave without saving: the guard is released and the original navigation is
 *    re-dispatched exactly once, reaching its intended destination.
 * On the web the browser also warns before a reload or tab close while `dirty`.
 *
 * `allow()` releases the guard synchronously before a deliberate navigation after a
 * confirmed save and returns whether that navigation may happen: false once the user
 * has already chosen to leave or the screen is gone, so a late confirmation never
 * navigates twice. The guard never touches pending commands: an in-flight or
 * unconfirmed save stays in Pending actions whatever the user chooses (`note` says so).
 *
 * Decisions live in `domain/leave.ts`; this hook only applies them to the router.
 */
export function useLeaveGuard(dirty: boolean, { what, note }: { what: string; note?: string | null }) {
  const [state, setState] = useState<LeaveState>(LEAVE_IDLE);
  const live = useRef(state); // handlers decide synchronously, before React re-renders
  const repeat = useRef<null | (() => void)>(null);
  const mounted = useRef(true);
  const reduced = useReducedMotion();
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const apply = (event: LeaveEvent) => {
    const next = leaveStep(live.current, event);
    if (next.state !== live.current) { live.current = next.state; setState(next.state); }
    return next.effects;
  };
  const prevent = dirty && !state.released && !state.leaving;
  const release = usePreventRemove(prevent, blocked => {
    apply('blocked');
    if (live.current.blocked) repeat.current = blocked.repeat; // always the latest blocked action
  });
  // A form that matches what is saved again re-arms a guard that allow() released (after every render; idempotent).
  useEffect(() => { if (!dirty) apply('clean'); });

  const keep = () => { apply('keep'); };
  const leave = () => {
    const effects = apply('leave');
    if (!effects.includes('repeat')) return; // one navigation only, even on a double tap
    const go = repeat.current; repeat.current = null;
    release(); // prevention off synchronously, in step with the state above
    go?.();    // re-dispatches the original action
  };
  const allow = (): boolean => {
    if (!mounted.current) return false;
    const effects = apply('allow');
    if (effects.includes('release')) { repeat.current = null; release(); }
    return effects.includes('proceed');
  };

  const dialog = (
    <Modal visible={state.blocked} transparent animationType={reduced ? 'none' : 'fade'} onRequestClose={keep}>
      {/* Tapping outside keeps editing. Not focusable and hidden from assistive tech: the dialog has its own Keep editing button. */}
      <View style={styles.scrim} onStartShouldSetResponder={() => true} onResponderRelease={keep} accessible={false} importantForAccessibility="no-hide-descendants" />
      <View style={styles.center} pointerEvents="box-none">
        <View style={styles.dialog} role="alertdialog" aria-modal accessibilityViewIsModal aria-labelledby={`${id}-title`}
          {...({ 'aria-describedby': `${id}-body` } as object) /* web only; not in the View prop types */}>
          <T v="heading" accessibilityRole="header" nativeID={`${id}-title`}>Leave without saving?</T>
          <T v="body" nativeID={`${id}-body`}>{`Your changes to ${what} haven’t been saved. If you leave now, they’ll be discarded.`}</T>
          {note ? <T v="caption" c={color.muted}>{note}</T> : null}
          {/* First in focus order: keeping is the safe default, and Escape or hardware Back do the same. */}
          <Button title="Keep editing" onPress={keep} />
          <Button title="Leave without saving" kind="danger" onPress={leave} />
        </View>
      </View>
    </Modal>
  );
  return { dialog, allow };
}

const styles = StyleSheet.create({
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(16,55,47,0.35)' },
  center: { flex: 1, justifyContent: 'center', padding: space.lg },
  dialog: { width: '100%', maxWidth: CONTENT_MAX - 200, alignSelf: 'center', backgroundColor: color.surface, borderRadius: radius.lg, padding: space.xl, gap: space.md },
});
