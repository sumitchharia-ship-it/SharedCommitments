import { Newsreader_500Medium } from '@expo-google-fonts/newsreader/500Medium';
import { PlusJakartaSans_400Regular } from '@expo-google-fonts/plus-jakarta-sans/400Regular';
import { PlusJakartaSans_500Medium } from '@expo-google-fonts/plus-jakarta-sans/500Medium';
import { PlusJakartaSans_600SemiBold } from '@expo-google-fonts/plus-jakarta-sans/600SemiBold';
import { PlusJakartaSans_700Bold } from '@expo-google-fonts/plus-jakarta-sans/700Bold';
import { useFonts } from 'expo-font';
import Stack from 'expo-router/stack';
import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Backend } from '../data/backend';
import { DemoBackend } from '../data/demoBackend';
import { makeClient, supabaseConfig, SupabaseBackend } from '../data/supabaseBackend';
import { AppProvider, useApp } from '../state/AppState';
import { NotifyHost } from '../notify/NotifyHost';
import { Onboarding } from '../screens/Onboarding';
import { ToastHost } from '../ui/Toast';
import { color } from '../ui/theme';

function chooseBackend(): Backend {
  const cfg = supabaseConfig();
  // No Supabase project configured: run the in-memory demo with Priya and Daniel.
  return cfg ? new SupabaseBackend(makeClient(cfg.url, cfg.key)) : new DemoBackend();
}

function Gate() {
  const { loading, snapshot, backend } = useApp();
  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: color.bg }}>
        <ActivityIndicator color={color.primary} />
      </View>
    );
  }
  if (!snapshot && backend instanceof SupabaseBackend) return <Onboarding backend={backend} />;
  return (
    <>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bg } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="commitment/[id]" />
        <Stack.Screen name="add" options={{ presentation: 'transparentModal', animation: 'slide_from_bottom' }} />
        <Stack.Screen
          name="cant-do/[id]"
          options={{ presentation: 'transparentModal', animation: 'slide_from_bottom' }}
        />
      </Stack>
      <NotifyHost />
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    Newsreader_500Medium,
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
  });
  const backend = useMemo(chooseBackend, []);
  if (!fontsLoaded) return <View style={{ flex: 1, backgroundColor: color.bg }} />;
  return (
    <SafeAreaProvider>
      <AppProvider backend={backend}>
        <StatusBar style="dark" />
        <View style={{ flex: 1, backgroundColor: color.bg }}>
          <Gate />
          <ToastHost />
        </View>
      </AppProvider>
    </SafeAreaProvider>
  );
}
