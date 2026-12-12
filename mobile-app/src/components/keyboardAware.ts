import { useEffect, useRef } from 'react';
import {
  DeviceEventEmitter,
  Keyboard,
  TextInput,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
} from 'react-native';

/**
 * Keeps the focused text field above the keyboard on every form screen.
 * Android draws edge-to-edge, so the window no longer shrinks for the keyboard by itself:
 * the layouts use a KeyboardAvoidingView (padding) on both platforms, and this hook scrolls the
 * focused field into view when the keyboard opens or the user moves to another field.
 */
const FOCUS_EVENT = 'kd:inputFocus';
const GAP = 24; // space left between the field and the keyboard

/** Call from a text field's onFocus so the open form scrolls it into view. */
export function notifyInputFocus() {
  DeviceEventEmitter.emit(FOCUS_EVENT);
}

export function useKeyboardAwareScroll() {
  const scrollRef = useRef<ScrollView>(null);
  const offset = useRef(0);
  const keyboardTop = useRef<number | null>(null);

  useEffect(() => {
    const ensureVisible = () => {
      const top = keyboardTop.current;
      const input = TextInput.State.currentlyFocusedInput?.() as unknown as
        | { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void }
        | null;
      if (top == null || !input?.measureInWindow) return;
      input.measureInWindow((_x, y, _w, h) => {
        const overlap = y + h + GAP - top;
        if (overlap > 0) scrollRef.current?.scrollTo({ y: offset.current + overlap, animated: true });
      });
    };
    // Give the layout a moment to shrink above the keyboard before measuring.
    const later = () => setTimeout(ensureVisible, 120);

    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      keyboardTop.current = e.endCoordinates.screenY;
      later();
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTop.current = null;
    });
    const focus = DeviceEventEmitter.addListener(FOCUS_EVENT, later);
    return () => {
      show.remove();
      hide.remove();
      focus.remove();
    };
  }, []);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
  };

  return { scrollRef, onScroll };
}
