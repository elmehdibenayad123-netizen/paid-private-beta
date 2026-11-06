import { Tabs } from 'expo-router/js-tabs';
import { tabIcon, tabLabel, tabOptions } from '../../ui/tabs.tsx';

export default function CompanyTabs() {
  return (
    <Tabs screenOptions={{ ...tabOptions, tabBarLabel: tabLabel as any }}>
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: tabIcon('home') }} />
      <Tabs.Screen name="inbox" options={{ title: 'Inbox', tabBarIcon: tabIcon('inbox') }} />
      <Tabs.Screen name="services" options={{ title: 'Services', tabBarIcon: tabIcon('services') }} />
      <Tabs.Screen name="jobs" options={{ title: 'Jobs', tabBarIcon: tabIcon('jobs') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: tabIcon('account') }} />
    </Tabs>
  );
}
