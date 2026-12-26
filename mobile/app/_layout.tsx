import 'react-native-gesture-handler';

import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Stack } from 'expo-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as Sentry from '@sentry/react-native';

import { loadProfile } from '@/auth/profile';
import { useSession } from '@/auth/store';
import { FontProvider, useFontState } from '@/design/fonts';
import { ThemeProvider, usePalette } from '@/design/theme';

const SENTRY_DSN =
  process.env.EXPO_PUBLIC_SENTRY_DSN ??
  'https://eeaa38b24675b4f036e00f2de8fdc741@o4512658475778048.ingest.de.sentry.io/4512658520997968';

Sentry.init({
  dsn: SENTRY_DSN,
  enabled: Boolean(SENTRY_DSN),
  environment: __DEV__ ? 'development' : 'production',
  // KVKK uyumu için varsayılan kapalı
  sendDefaultPii: false,
  tracesSampleRate: __DEV__ ? 1.0 : 0.1,
  profilesSampleRate: __DEV__ ? 1.0 : 0.1,
  integrations: [Sentry.mobileReplayIntegration()],
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,
});

const queryClient = new QueryClient();

function Boot() {
  const palette = usePalette();
  const { settled } = useFontState();
  const hydrate = useSession((state) => state.hydrate);
  const ready = useSession((state) => state.ready);
  const access = useSession((state) => state.access);
  const account = useSession((state) => state.account);
  useEffect(() => {
    hydrate();
  }, [hydrate]);
  useEffect(() => {
    if (!ready || !access || account) return;
    loadProfile().catch(() => undefined);
  }, [ready, access, account]);
  if (!ready || !settled) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.paper }}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }
  return <Stack screenOptions={{ headerShown: false }} />;
}

function RootLayout() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <FontProvider>
            <Boot />
          </FontProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

export default Sentry.wrap(RootLayout);
