import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../state/AppState';
import { Check } from './icons';
import { color, font } from './theme';

/** The short message at the top ("Added · Daniel has it" with View / Undo), clear of sheets and the tab bar. */
export function ToastHost() {
  const { toast, hideToast } = useApp();
  const insets = useSafeAreaInsets();
  if (!toast) return null;
  return (
    <View pointerEvents="box-none" style={[st.wrap, { top: insets.top + 12 }]}>
      <View style={st.toast} accessibilityRole="alert" accessibilityLiveRegion="polite">
        <Check />
        <Text style={st.text}>{toast.message}</Text>
        {toast.actions?.map((a) => (
          <Pressable
            key={a.label}
            accessibilityRole="button"
            onPress={() => {
              hideToast();
              a.onPress();
            }}
            style={st.action}
          >
            <Text style={st.actionText}>{a.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: {
    width: '100%',
    maxWidth: 480,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: color.primary,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 14,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  text: { flex: 1, color: color.white, fontFamily: font.semibold, fontSize: 14 },
  action: { minHeight: 36, paddingHorizontal: 10, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.16)', justifyContent: 'center' },
  actionText: { color: color.white, fontFamily: font.bold, fontSize: 14 },
});
