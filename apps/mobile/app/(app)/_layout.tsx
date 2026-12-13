import { useEffect, useRef } from 'react';
import { Platform, Text, View, type ColorValue } from 'react-native';
import { Tabs, Redirect } from 'expo-router';
import Constants from 'expo-constants';
import { useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import NetInfo from '@react-native-community/netinfo';
import { Ionicons } from '@expo/vector-icons';
import type { ComponentProps } from 'react';
import { PERMISSIONS } from '@ti/shared';
import { syncOfflineQueue } from '../../src/services/sync.service';
import type { RootState } from '../../src/store';
import { SocketProvider, useSocket } from '../../src/context/socket.context';
import { useLoadPermissions, usePermissions } from '../../src/hooks/usePermissions';
import { colors } from '../../src/theme';
import { decodeJwt } from '../../src/utils/jwt';

type IconName = ComponentProps<typeof Ionicons>['name'];

function tabIcon(active: IconName, inactive: IconName) {
  // The tab bar hands us a ColorValue (string | opaque native colour), but the
  // icon wants a string, so fall back to the inactive colour for non-strings.
  // eslint-disable-next-line react/display-name
  return ({ focused, color }: { focused: boolean; color: ColorValue }) => (
    <Ionicons
      name={focused ? active : inactive}
      size={26}
      color={typeof color === 'string' ? color : colors.textSubtle}
    />
  );
}

function tamilTabLabel(label: string, isTamil: boolean) {
  if (!isTamil) return undefined;
  return ({ color }: { color: ColorValue | null }) => (
    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={{ color: typeof color === 'string' ? color : colors.textSubtle, fontSize: 10, fontWeight: '700', textAlign: 'center' }}>
      {label}
    </Text>
  );
}

function AppTabs() {
  const { t, i18n } = useTranslation();
  const isTamil = i18n.resolvedLanguage?.startsWith('ta') ?? i18n.language.startsWith('ta');
  const insets = useSafeAreaInsets();
  const { unreadMap } = useSocket();
  const { can } = usePermissions();
  const totalUnread = Object.values(unreadMap).reduce((sum, n) => sum + n, 0);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSubtle,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          height: 62 + insets.bottom,
          paddingTop: 6,
          paddingBottom: Math.max(insets.bottom, 8),
        },
        tabBarLabelStyle: { fontSize: isTamil ? 10 : 12, fontWeight: '700' },
        tabBarItemStyle: { minHeight: 48 },
      }}
    >
      <Tabs.Screen
        name="home/index"
        options={{ title: t('nav.home'), tabBarLabel: tamilTabLabel(t('nav.tabLabels.home'), isTamil), tabBarIcon: tabIcon('home', 'home-outline') }}
      />
      <Tabs.Screen
        name="projects"
        options={{ title: t('nav.projects'), tabBarLabel: tamilTabLabel(t('nav.tabLabels.projects'), isTamil), tabBarIcon: tabIcon('albums', 'albums-outline') }}
      />
      <Tabs.Screen
        name="tasks/index"
        options={{ title: t('nav.tasks'), tabBarLabel: tamilTabLabel(t('nav.tabLabels.tasks'), isTamil), tabBarIcon: tabIcon('checkbox', 'checkbox-outline') }}
      />
      <Tabs.Screen
        name="approvals/index"
        options={can(PERMISSIONS.APPROVALS_DECIDE)
          ? { title: t('approvals.title'), tabBarLabel: tamilTabLabel(t('nav.tabLabels.approvals'), isTamil), tabBarIcon: tabIcon('clipboard', 'clipboard-outline') }
          : { href: null }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: t('nav.chat'),
          tabBarLabel: tamilTabLabel(t('nav.tabLabels.chat'), isTamil),
          tabBarBadge: totalUnread > 0 ? totalUnread : undefined,
          tabBarIcon: tabIcon('chatbubbles', 'chatbubbles-outline'),
        }}
      />
      <Tabs.Screen
        name="profile/index"
        options={{ title: t('nav.profile'), tabBarLabel: tamilTabLabel(t('nav.tabLabels.profile'), isTamil), tabBarIcon: tabIcon('person-circle', 'person-circle-outline') }}
      />
      {/* Reached from Home and from a project, not from the tab bar. */}
      <Tabs.Screen name="blockers/index" options={{ href: null }} />
      <Tabs.Screen name="handovers/index" options={{ href: null }} />
    </Tabs>
  );
}

export default function AppLayout() {
  const token = useSelector((s: RootState) => s.auth.accessToken);
  const wasConnected = useRef<boolean | null>(null);
  useLoadPermissions();

  useEffect(() => {
    // Push registration is opt-in because Expo Go does not include the
    // notifications native module. Set this flag only for a native build.
    if (
      !token ||
      Platform.OS === 'web' ||
      Constants.appOwnership === 'expo' ||
      process.env.EXPO_PUBLIC_ENABLE_PUSH_NOTIFICATIONS !== 'true'
    ) return;

    import('../../src/services/notifications.service')
      .then(({ registerForPushNotifications }) => registerForPushNotifications())
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      const online = state.isConnected === true && state.isInternetReachable !== false;
      // Flush queued changes the moment we come back online.
      if (online && wasConnected.current !== true) {
        syncOfflineQueue().catch(() => {});
      }
      wasConnected.current = online;
    });
    return () => unsubscribe();
  }, []);

  if (!token) return <Redirect href="/login" />;
  // An admin reset this user's password: they must set a new one before using the app.
  if (decodeJwt(token)?.mustChangePassword === true) return <Redirect href="/change-password" />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SocketProvider>
        <AppTabs />
      </SocketProvider>
    </View>
  );
}
